"use client";

import { useState } from "react";

export function maskClaimUrl(url: string) {
  const [base, hash = ""] = url.split("#");
  if (hash.length < 12) return url;
  return `${base}#${hash.slice(0, 6)}••••${hash.slice(-4)}`;
}

export function MaskedLink({ url }: { url: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="discreet grid gap-2">
      <p className="break-all font-mono text-xs">{shown ? url : maskClaimUrl(url)}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => setShown((value) => !value)}>
          {shown ? "Hide" : "Reveal"}
        </button>
        <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => navigator.clipboard.writeText(url)}>
          Copy
        </button>
        <a className="min-h-11 rounded-full border border-line px-3 py-2 text-sm" href={`https://t.me/share/url?url=${encodeURIComponent(url)}`}>
          Telegram
        </a>
        <a className="min-h-11 rounded-full border border-line px-3 py-2 text-sm" href={`https://wa.me/?text=${encodeURIComponent(url)}`}>
          WhatsApp
        </a>
      </div>
    </div>
  );
}
