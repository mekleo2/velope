"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { messageFrom } from "@/lib/client/api";
import { copyText } from "@/components/feedback";
import { createSyncPayload, peekLocalAddress, peekLocalKey } from "@/lib/client/localPocket";
import { encodeSyncQr } from "@/lib/client/syncQr";

export function SyncQrModal({ onClose }: { onClose: () => void }) {
  const [parts, setParts] = useState<string[]>([]);
  const [images, setImages] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const address = peekLocalAddress();

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false);
    void (async () => {
      try {
        const key = peekLocalKey();
        if (!key) throw new Error("Unlock the private pocket first.");
        const frames = await encodeSyncQr(createSyncPayload(), key);
        const QR = await import("qrcode");
        const urls = await Promise.all(
          frames.map((value) =>
            QR.toDataURL(value, {
              margin: 2,
              width: 360,
              errorCorrectionLevel: "M",
              color: { dark: "#14110B", light: "#FFFFFF" },
            }),
          ),
        );
        if (!active) return;
        setParts(frames);
        setImages(urls);
      } catch (reason) {
        if (active) setError(messageFrom(reason));
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!playing || images.length < 2) return;
    const timer = window.setInterval(() => {
      setIndex((value) => (value + 1) % images.length);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playing, images.length]);

  const short = address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "";
  const dialog = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Encrypted sync QR"
      onClick={onClose}
    >
      <div className="grid max-h-[90dvh] w-full max-w-md gap-3 overflow-y-auto rounded-xl border border-white/10 bg-[#141619] p-4" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-medium">Sync QR</h2>
          <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="text-sm text-secondary">
          Show this to the other device. Both must have this pocket unlocked. The code carries history, memos, contacts, and backup status — never the key or passphrase. Nothing is uploaded.
        </p>
        {short ? <p className="font-mono text-xs text-muted">Pocket {short}</p> : null}
        <div className="flex min-h-56 items-center justify-center rounded-xl bg-white p-3">
          {images[index] ? (
            <img src={images[index]} alt={`Encrypted sync QR, part ${index + 1} of ${images.length}`} className="h-auto w-full max-w-[340px]" draggable={false} />
          ) : (
            <p className="px-4 text-center text-sm text-[#3a3428]">{error ? "Could not build a sync code." : "Encrypting on this device…"}</p>
          )}
        </div>
        {parts.length ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
              onClick={() => {
                const frame = parts[index] ?? parts[0];
                void copyText(frame)
                  .then(() => {
                    setCopied(parts.length > 1 ? "Frame copied" : "Code copied");
                    window.setTimeout(() => setCopied(""), 1600);
                  })
                  .catch((reason) => setError(messageFrom(reason)));
              }}
            >
              {copied || (parts.length > 1 ? "Copy this frame" : "Copy code")}
            </button>
            {parts.length > 1 ? (
              <button
                type="button"
                className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
                onClick={() => {
                  void copyText(parts.join("\n"))
                    .then(() => {
                      setCopied("All frames copied");
                      window.setTimeout(() => setCopied(""), 1600);
                    })
                    .catch((reason) => setError(messageFrom(reason)));
                }}
              >
                Copy all frames
              </button>
            ) : null}
          </div>
        ) : null}
        {images.length > 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-secondary" aria-live="polite">
              Part {index + 1} of {images.length}. Keep this screen open until the other camera has every part, then swap directions if both devices have new activity.
            </p>
            <div className="flex gap-2">
              <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => setIndex((value) => (value - 1 + images.length) % images.length)}>
                Previous
              </button>
              <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => setPlaying((value) => !value)}>
                {playing ? "Pause" : "Play"}
              </button>
              <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => setIndex((value) => (value + 1) % images.length)}>
                Next
              </button>
            </div>
          </div>
        ) : images.length === 1 ? (
          <p className="text-sm text-secondary">One code. Scan it from the other device, then swap directions if that device also has new activity.</p>
        ) : null}
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(dialog, document.body);
}
