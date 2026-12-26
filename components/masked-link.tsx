"use client";

import { useState } from "react";
import { copyText } from "@/components/feedback";

export function maskClaimUrl(url: string) {
  const [base, hash = ""] = url.split("#");
  if (hash.length < 12) return url;
  return `${base}#${hash.slice(0, 6)}••••${hash.slice(-4)}`;
}

const UNSAFE_URL = /javascript\s*:|data\s*:|vbscript\s*:/i;

export function MaskedLink({ url }: { url: string }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const shareable = !UNSAFE_URL.test(url);
  return (
    <div className="grid justify-items-center gap-3 text-center">
      {shown ? <p className="w-full break-all rounded-lg border border-white/10 bg-[#1B1E23] px-3 py-2 text-left font-mono text-xs">{url}</p> : null}
      <button
        type="button"
        className="inline-flex h-11 min-w-40 items-center justify-center rounded-lg bg-accent px-5 text-sm font-medium text-accent-ink hover:bg-accent-hover"
        onClick={() => {
          void copyText(url).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          });
        }}
      >
        {copied ? "Copied ✓" : "Copy link"}
      </button>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button type="button" className="inline-flex h-10 items-center rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => setShown((value) => !value)}>
          {shown ? "Hide link" : "Reveal link"}
        </button>
        {shareable ? (
          <a className="inline-flex h-10 items-center rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" href={`https://t.me/share/url?url=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer">
            Telegram
          </a>
        ) : null}
        {shareable ? (
          <a className="inline-flex h-10 items-center rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" href={`https://wa.me/?text=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer">
            WhatsApp
          </a>
        ) : null}
      </div>
    </div>
  );
}
