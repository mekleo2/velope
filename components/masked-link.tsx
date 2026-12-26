"use client";

import { useState } from "react";
import { CopyButton } from "@/components/feedback";

export function maskClaimUrl(url: string) {
  const [base, hash = ""] = url.split("#");
  if (hash.length < 12) return url;
  return `${base}#${hash.slice(0, 6)}••••${hash.slice(-4)}`;
}

const UNSAFE_URL = /javascript\s*:|data\s*:|vbscript\s*:/i;

export function MaskedLink({ url }: { url: string }) {
  const [shown, setShown] = useState(false);
  const shareable = !UNSAFE_URL.test(url);
  return (
    <div className="discreet grid gap-2">
      <p className="break-all font-mono text-xs">{shown ? url : maskClaimUrl(url)}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => setShown((value) => !value)}>
          {shown ? "Hide link" : "Reveal link"}
        </button>
        <CopyButton value={url}>Copy link</CopyButton>
        {shareable ? (
          <a className="min-h-11 rounded-full border border-line px-3 py-2 text-sm" href={`https://t.me/share/url?url=${encodeURIComponent(url)}`}>
            Telegram
          </a>
        ) : null}
        {shareable ? (
          <a className="min-h-11 rounded-full border border-line px-3 py-2 text-sm" href={`https://wa.me/?text=${encodeURIComponent(url)}`}>
            WhatsApp
          </a>
        ) : null}
      </div>
    </div>
  );
}
