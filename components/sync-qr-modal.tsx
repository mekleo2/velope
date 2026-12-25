"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { messageFrom } from "@/lib/client/api";
import { copyText } from "@/components/feedback";
import { createSyncPayload, peekLocalAddress, peekLocalKey } from "@/lib/client/localPocket";
import { encodeSyncQr } from "@/lib/client/syncQr";

export function SyncQrModal({ onClose }: { onClose: () => void }) {
  const [txCount, setTxCount] = useState(0);
  const [contactCount, setContactCount] = useState(0);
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
        const payload = createSyncPayload();
        setTxCount(payload.transactions.length);
        setContactCount(payload.contacts.length);
        const frames = await encodeSyncQr(payload, key);
        const QR = await import("qrcode");
        const urls = await Promise.all(
          frames.map((value) =>
            QR.toDataURL(value, {
              margin: 2,
              width: 360,
              errorCorrectionLevel: "L",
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
        {parts.length ? (
          <p className="text-xs text-muted">
            {txCount} {txCount === 1 ? "transaction" : "transactions"} · {contactCount} {contactCount === 1 ? "contact" : "contacts"} · {parts.length} {parts.length === 1 ? "QR frame" : "QR frames"}
          </p>
        ) : null}
        {txCount > 0 ? <p className="text-xs text-muted">Compact records only — full receipts stay in .vpvault.</p> : null}
        <div className="flex min-h-56 items-center justify-center rounded-xl bg-white p-3">
          {images[index] ? (
            <img src={images[index]} alt={`Encrypted sync QR, part ${index + 1} of ${images.length}`} className="h-auto w-full max-w-[340px]" draggable={false} />
          ) : (
            <p className="px-4 text-center text-sm text-[#3a3428]">{error ? "Could not build a sync code." : "Encrypting on this device…"}</p>
          )}
        </div>
        {parts.length === 1 ? (
          <>
            <p className="text-sm text-secondary">Scan this once from Activity → Vault & Backup → Scan sync QR on your other device.</p>
            <button
              type="button"
              className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
              onClick={() => {
                void copyText(parts[0])
                  .then(() => {
                    setCopied("Code copied");
                    window.setTimeout(() => setCopied(""), 1600);
                  })
                  .catch((reason) => setError(messageFrom(reason)));
              }}
            >
              {copied || "Copy sync code"}
            </button>
          </>
        ) : parts.length > 1 ? (
          <>
            <p className="text-sm text-secondary" aria-live="polite">
              Hold camera steady — capturing automatically (Part {index + 1} of {parts.length})
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => setIndex((value) => (value - 1 + parts.length) % parts.length)}>
                Previous
              </button>
              <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => setPlaying((value) => !value)}>
                {playing ? "Pause" : "Play"}
              </button>
              <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => setIndex((value) => (value + 1) % parts.length)}>
                Next
              </button>
              <button
                type="button"
                className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
                onClick={() => {
                  void copyText(parts[index] ?? parts[0])
                    .then(() => {
                      setCopied("Frame copied");
                      window.setTimeout(() => setCopied(""), 1600);
                    })
                    .catch((reason) => setError(messageFrom(reason)));
                }}
              >
                {copied || "Copy this frame"}
              </button>
            </div>
          </>
        ) : null}
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(dialog, document.body);
}
