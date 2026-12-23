"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Scanner, type IScannerHandle } from "@yudiel/react-qr-scanner";
import { BarcodeDetector } from "barcode-detector/ponyfill";
import { apiGet } from "@/lib/client/api";
import { parseTokens } from "@/lib/client/pocket";
import { isPaymentQr, parsePaymentQr } from "@/lib/client/paymentQr";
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

export function QrScannerModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const scanner = useRef<IScannerHandle>(null);
  const tokensRef = useRef<TokenInfo[]>([]);
  const doneRef = useRef(false);
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [error, setError] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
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

  async function onFile(file: File) {
    setError("");
    try {
      const bitmap = await createImageBitmap(file);
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      const found = await detector.detect(bitmap);
      bitmap.close();
      const raw = found[0]?.rawValue;
      if (!raw) {
        setError("No QR code was found in that image.");
        return;
      }
      finish(raw);
    } catch {
      setError("That image could not be read. Try another PNG, JPG, or WebP.");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-label="Scan QR">
      <div className="grid w-full max-w-md gap-3 rounded-xl border border-white/10 bg-[#141619] p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-medium">Scan QR</h2>
          <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => { stopStream(scanner.current); onClose(); }}>
            Close
          </button>
        </div>
        <div className="relative overflow-hidden rounded-xl border border-white/10 bg-black">
          {done || cameraError ? (
            <div className="flex min-h-56 items-center justify-center p-4 text-center text-sm text-muted">
              {cameraError || "Camera stopped."}
            </div>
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
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    </div>
  );
}
