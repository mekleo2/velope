"use client";

import { useEffect, useRef, useState } from "react";
import { copyText } from "@/components/feedback";

const CHOICES = ["USDT", "USDC", "BNB"] as const;

export function RequestAmount({
  address,
  onEncode,
}: {
  address: string;
  onEncode: (payload: string | null) => void;
}) {
  const [symbol, setSymbol] = useState<(typeof CHOICES)[number]>("USDT");
  const [amount, setAmount] = useState("");
  const [copied, setCopied] = useState(false);
  const valid = /^\d+(\.\d+)?$/.test(amount.trim()) && Number(amount) > 0;
  const link = valid && typeof window !== "undefined" ? `${window.location.origin}/pay?to=${address}&token=${symbol}&amount=${amount.trim()}` : "";
  const report = useRef(onEncode);
  report.current = onEncode;

  useEffect(() => {
    report.current(link || null);
  }, [link, valid, amount, symbol]);

  async function share() {
    if (!link) return;
    const data = { title: "Velope payment request", text: `Pay ${amount.trim()} ${symbol} on BSC`, url: link };
    if (typeof navigator.share === "function") {
      try {
        await navigator.share(data);
        return;
      } catch (reason) {
        if (reason instanceof Error && reason.name === "AbortError") return;
      }
    }
    await copyText(link);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">Request specific amount</p>
      <div className="flex flex-wrap gap-2">
        {CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            className={`min-h-11 rounded-full px-3 text-sm ${symbol === choice ? "bg-accent text-accent-ink" : "border border-line"}`}
            onClick={() => setSymbol(choice)}
          >
            {choice}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          className="min-h-11 w-full rounded-xl border border-line bg-bg px-3 text-sm discreet"
          inputMode="decimal"
          placeholder="Amount, optional"
          aria-label="Requested amount"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        {amount ? (
          <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => setAmount("")}>
            Clear
          </button>
        ) : null}
      </div>
      {valid ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <p className="text-sm">Velope payment QR</p>
          <p className="discreet text-sm">Requesting {amount.trim()} {symbol} · BSC</p>
          <button
            type="button"
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-3 ${copied ? "border-ok text-ok" : "border-line"}`}
            aria-label={copied ? "Link copied" : "Copy payment link"}
            title={copied ? "Link copied" : "Copy payment link"}
            onClick={() => {
              void copyText(link).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              });
            }}
          >
            {copied ? (
              <span className="text-sm">Link copied</span>
            ) : (
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M5 15V5a2 2 0 0 1 2-2h10" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-line px-3"
            aria-label="Share payment link"
            title="Share payment link"
            onClick={() => void share()}
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <path d="M8.6 13.5 15.4 17.5M15.4 6.5 8.6 10.5" />
            </svg>
          </button>
        </div>
      ) : null}
    </div>
  );
}
