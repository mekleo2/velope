"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Scanner, type IScannerHandle } from "@yudiel/react-qr-scanner";
import { BarcodeDetector } from "barcode-detector/ponyfill";
import { apiGet, messageFrom } from "@/lib/client/api";
import { parseTokens, ACTIVITY_REFRESH } from "@/lib/client/pocket";
import { isPaymentQr, parsePaymentQr } from "@/lib/client/paymentQr";
import { applyLocalSync, peekLocalAddress, peekLocalKey } from "@/lib/client/localPocket";
import { isSyncQrText, openSyncPackage, SyncInbox, syncApplyMessage } from "@/lib/client/syncQr";
import type { TokenInfo } from "@/lib/types";

function stopStream(handle: IScannerHandle | null) {
  handle?.getStream()?.getTracks().forEach((track) => track.stop());
}

function BrassFinder() {
  return (
    <div className="pointer-events-none absolute inset-8" aria-hidden="true">
      <span className="absolute left-0 top-0 h-7 w-7 border-l-2 border-t-2 border-[#D4AF6A]" />
      <span className="absolute right-0 top-0 h-7 w-7 border-r-2 border-t-2 border-[#D4AF6A]" />
      <span className="absolute bottom-0 left-0 h-7 w-7 border-b-2 border-l-2 border-[#D4AF6A]" />
      <span className="absolute bottom-0 right-0 h-7 w-7 border-b-2 border-r-2 border-[#D4AF6A]" />
    </div>
  );
}

type LiveDetector = { detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>> };

function liveDetector() {
  const Barcode = (globalThis as { BarcodeDetector?: new (options: { formats: string[] }) => LiveDetector }).BarcodeDetector;
  if (!Barcode) return null;
  try {
    return new Barcode({ formats: ["qr_code"] });
  } catch {
    return null;
  }
}

function SyncCamera({ onCode, onBlocked, onReady }: { onCode: (value: string) => void; onBlocked: () => void; onReady: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  const onBlockedRef = useRef(onBlocked);
  const onReadyRef = useRef(onReady);
  onCodeRef.current = onCode;
  onBlockedRef.current = onBlocked;
  onReadyRef.current = onReady;

  useEffect(() => {
    const video = videoRef.current;
    let stop = false;
    let frame = 0;
    let stream: MediaStream | null = null;
    let scanning = false;
    let last = 0;
    let readySent = false;
    const tools: {
      detector: LiveDetector | null;
      jsQR: ((data: Uint8ClampedArray, width: number, height: number, options?: { inversionAttempts?: "dontInvert" }) => { data: string } | null) | null;
      canvas: HTMLCanvasElement;
      context: CanvasRenderingContext2D | null;
    } = {
      detector: null,
      jsQR: null,
      canvas: document.createElement("canvas"),
      context: null,
    };
    tools.context = tools.canvas.getContext("2d", { willReadFrequently: true });
    async function scanOnce() {
      if (stop || !video) return;
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) return;
      if (!readySent) {
        readySent = true;
        onReadyRef.current();
      }
      if (!tools.jsQR || !tools.context) return;
      let raw = "";
      if (tools.detector) {
        try {
          const found = await tools.detector.detect(video);
          raw = found.find((item) => item.rawValue)?.rawValue ?? "";
        } catch {
          raw = "";
        }
      }
      if (!raw) {
        const side = Math.min(width, height);
        const sx = Math.floor((width - side) / 2);
        const sy = Math.floor((height - side) / 2);
        const out = Math.max(side, 640);
        tools.canvas.width = out;
        tools.canvas.height = out;
        tools.context.drawImage(video, sx, sy, side, side, 0, 0, out, out);
        const image = tools.context.getImageData(0, 0, out, out);
        raw = tools.jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" })?.data ?? "";
      }
      if (raw) onCodeRef.current(raw);
    }
    async function run() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (stop || !video) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        tools.detector = liveDetector();
        tools.jsQR = (await import("jsqr")).default;
        const loop = (now: number) => {
          if (stop) return;
          frame = window.requestAnimationFrame(loop);
          if (scanning || now - last < 150) return;
          last = now;
          scanning = true;
          void scanOnce().finally(() => {
            scanning = false;
          });
        };
        frame = window.requestAnimationFrame(loop);
      } catch {
        if (!stop) onBlockedRef.current();
      }
    }
    void run();
    return () => {
      stop = true;
      window.cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <>
      <video ref={videoRef} className="aspect-square w-full bg-black object-cover" muted playsInline autoPlay />
      <BrassFinder />
    </>
  );
}

export function QrScannerModal({ onClose, mode = "payment" }: { onClose: () => void; mode?: "payment" | "sync" }) {
  const router = useRouter();
  const scanner = useRef<IScannerHandle>(null);
  const tokensRef = useRef<TokenInfo[]>([]);
  const doneRef = useRef(false);
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [error, setError] = useState("");
  const [syncNote, setSyncNote] = useState(mode === "sync" ? "Point at Sync QR..." : "");
  const [twoWay, setTwoWay] = useState(false);
  const [paste, setPaste] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [cameraReady, setCameraReady] = useState(false);
  const [done, setDone] = useState(false);
  const inboxRef = useRef(new SyncInbox());
  const openingRef = useRef(false);

  useEffect(() => {
    return () => stopStream(scanner.current);
  }, []);

  useEffect(() => {
    if (mode !== "payment") return;
    let active = true;
    const handle = scanner.current;
    apiGet("/api/tokens")
      .then((payload) => {
        if (active) setTokens(parseTokens(payload));
      })
      .catch(() => {
        if (active) setError("The token list is unavailable. Try the upload again in a moment.");
      });
    return () => {
      active = false;
      stopStream(handle);
    };
  }, [mode]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      stopStream(scanner.current);
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  tokensRef.current = tokens;

  function finish(raw: string) {
    if (doneRef.current) return;
    const text = raw.trim();
    if (isSyncQrText(text)) {
      if (mode !== "sync") {
        setError("This is a Vault Sync QR. Open Activity → Vault & Backup → Scan sync QR.");
        return;
      }
      void acceptSync(text);
      return;
    }
    if (mode === "sync") {
      setError("Not a valid Velope Sync QR code.");
      return;
    }
    if (!tokensRef.current.length && !/^0x[a-fA-F0-9]{40}$/.test(text)) {
      setError("The token list is still loading. Try again in a moment.");
      return;
    }
    const parsed = parsePaymentQr(text, tokensRef.current);
    if (!isPaymentQr(parsed)) {
      setError(parsed.error);
      return;
    }
    setDone(true);
    doneRef.current = true;
    stopStream(scanner.current);
    const params = new URLSearchParams();
    params.set("to", parsed.recipient);
    if (parsed.tokenSymbol) params.set("token", parsed.tokenSymbol);
    if (parsed.amount) params.set("amount", parsed.amount);
    if (parsed.chainWarning) params.set("warn", parsed.chainWarning);
    params.set("src", parsed.source);
    const href = `/pay?${params.toString()}`;
    window.dispatchEvent(new CustomEvent("velope-payment-request", { detail: { href, scan: Date.now() } }));
    onClose();
    router.push(href);
  }

  async function acceptSync(text: string) {
    if (doneRef.current || openingRef.current) return;
    const key = peekLocalKey();
    const address = peekLocalAddress();
    if (!key || !address) {
      setError("Unlock this same pocket on this device, then scan the sync code.");
      return;
    }
    let step: { got: number; count: number; packed: Uint8Array | null };
    try {
      step = inboxRef.current.push(text);
    } catch (reason) {
      setError(messageFrom(reason));
      return;
    }
    setError("");
    if (!step.packed) {
      setSyncNote(`Captured ${step.got} of ${step.count} frames ✓`);
      return;
    }
    openingRef.current = true;
    setSyncNote("Opening encrypted sync…");
    try {
      const payload = await openSyncPackage(step.packed, key, address);
      const result = await applyLocalSync(payload);
      window.dispatchEvent(new Event(ACTIVITY_REFRESH));
      doneRef.current = true;
      setDone(true);
      stopStream(scanner.current);
      setTwoWay(true);
      setSyncNote(`${syncApplyMessage(result)} Show a sync QR on this device and scan it on the other one so both sides match.`);
    } catch (reason) {
      openingRef.current = false;
      inboxRef.current.reset();
      setSyncNote("");
      setError(messageFrom(reason));
    }
  }

  async function onFile(file: File) {
    setError("");
    try {
      const bitmap = await createImageBitmap(file);
      let raw = "";
      if (mode === "sync") {
        const native = liveDetector();
        if (native) {
          try {
            const found = await native.detect(bitmap);
            raw = found.find((item) => item.rawValue)?.rawValue ?? "";
          } catch {
            raw = "";
          }
        }
        if (!raw) {
          const canvas = document.createElement("canvas");
          const side = Math.min(bitmap.width, bitmap.height);
          const sx = Math.floor((bitmap.width - side) / 2);
          const sy = Math.floor((bitmap.height - side) / 2);
          const out = Math.max(side, 640);
          canvas.width = out;
          canvas.height = out;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          if (!context) throw new Error("unreadable");
          context.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out);
          const image = context.getImageData(0, 0, out, out);
          const jsQR = (await import("jsqr")).default;
          raw = jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" })?.data ?? "";
        }
      } else {
        const detector = new BarcodeDetector({ formats: ["qr_code"] });
        const found = await detector.detect(bitmap);
        raw = found[0]?.rawValue ?? "";
      }
      bitmap.close();
      if (!raw) {
        setError("No QR code was found in that image.");
        return;
      }
      finish(raw);
    } catch {
      setError("That image could not be read. Try another PNG, JPG, or WebP.");
    }
  }

  const dialog = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "sync" ? "Scan sync QR" : "Scan QR"}
      onClick={() => {
        stopStream(scanner.current);
        onClose();
      }}
    >
      <div className="grid max-h-[90dvh] w-full max-w-md gap-3 overflow-y-auto rounded-xl border border-white/10 bg-[#141619] p-4" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-medium">{mode === "sync" ? "Scan sync QR" : "Scan QR"}</h2>
          <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => { stopStream(scanner.current); onClose(); }}>
            Close
          </button>
        </div>
        <div className="relative overflow-hidden rounded-xl border border-white/10 bg-black">
          {done || cameraError ? (
            <div className="flex min-h-56 items-center justify-center p-4 text-center text-sm text-muted">
              {cameraError || syncNote || "Camera stopped."}
            </div>
          ) : mode === "sync" ? (
            <SyncCamera
              onCode={(raw) => finish(raw)}
              onBlocked={() => setCameraError("Camera permission was denied or no camera is available. Upload a QR image instead.")}
              onReady={() => setCameraReady(true)}
            />
          ) : (
            <>
              <Scanner
                ref={scanner}
                formats={["qr_code"]}
                constraints={{ facingMode: { ideal: "environment" } }}
                components={{ finder: false }}
                sound={false}
                onScan={(codes) => {
                  const raw = codes[0]?.rawValue;
                  if (raw) finish(raw);
                }}
                onError={(scannerError) => {
                  const blocked = scannerError.kind === "permission-denied" || scannerError.kind === "no-camera" || scannerError.kind === "in-use" || scannerError.kind === "insecure-context" || scannerError.kind === "unsupported" || scannerError.kind === "security";
                  if (!blocked) return;
                  stopStream(scanner.current);
                  setCameraError(scannerError.kind === "in-use"
                    ? "The camera is in use by another app. Upload a QR image instead."
                    : "Camera permission was denied or no camera is available. Upload a QR image instead.");
                }}
              />
              <BrassFinder />
            </>
          )}
        </div>
        {mode === "sync" && !done && !cameraError ? (
          <p className="text-sm text-secondary" aria-live="polite">
            {cameraReady ? "Camera ready — hold steady 15–25 cm from screen" : "Starting the camera…"}
          </p>
        ) : null}
        <label className="inline-flex h-11 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-[#1B1E23] px-3 text-sm hover:bg-[#22262C]">
          Upload QR image
          <input
            className="sr-only"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              input.value = "";
              if (file) void onFile(file);
            }}
          />
        </label>
        {mode === "sync" ? (
          <>
            <label className="grid gap-1 text-sm text-secondary">
              Paste full sync code
              <textarea
                className="min-h-16 w-full rounded-lg border border-white/10 bg-[#1B1E23] px-3 py-2 text-xs text-fg"
                value={paste}
                placeholder="Paste the full sync code — one or more vpsync1: frames"
                onChange={(event) => setPaste(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C] disabled:cursor-not-allowed disabled:opacity-60"
              disabled={!paste.trim()}
              onClick={() => {
                for (const line of paste.split(/\s+/)) {
                  if (line) finish(line);
                }
              }}
            >
              Use pasted code
            </button>
            {twoWay ? (
              <button
                type="button"
                className="h-10 rounded-lg bg-accent px-3 text-sm font-medium text-accent-ink hover:bg-accent-hover"
                onClick={() => {
                  stopStream(scanner.current);
                  onClose();
                  window.dispatchEvent(new Event("velope-open-sync-qr"));
                }}
              >
                Show sync QR back
              </button>
            ) : null}
            {syncNote && !done ? <p className="text-sm text-secondary" aria-live="polite">{syncNote}</p> : null}
          </>
        ) : null}
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(dialog, document.body);
}
