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
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const valid = /^\d+(\.\d+)?$/.test(amount.trim()) && Number(amount) > 0;
  const noteQuery = note.trim() ? `&note=${encodeURIComponent(note.trim().slice(0, 80))}` : "";
  const link = valid && typeof window !== "undefined" ? `${window.location.origin}/pay?to=${address}&token=${symbol}&amount=${amount.trim()}${noteQuery}` : "";
  const report = useRef(onEncode);
  report.current = onEncode;

  useEffect(() => {
    report.current(link || null);
  }, [link, valid, amount, symbol, note]);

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
    <div className="grid gap-3 border-t border-line pt-4">
      <div>
        <p className="text-sm font-medium">Request payment</p>
        <p className="mt-1 text-sm text-secondary">Optional amount and note. The raw link stays behind Copy and Share.</p>
      </div>
      <div className="flex flex-wrap gap-1 rounded-lg bg-surface-2 p-1">
        {CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            className={`seg flex-1 ${symbol === choice ? "seg-on" : ""}`}
            onClick={() => setSymbol(choice)}
          >
            {choice}
          </button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input
          className="h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm discreet"
          inputMode="decimal"
          autoComplete="off"
          placeholder="Amount, optional"
          aria-label="Requested amount"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <button type="button" className="h-10 rounded-lg border border-line px-3 text-sm" onClick={() => { setAmount(""); setNote(""); }}>
          Clear
        </button>
      </div>
      <input
        className="h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm discreet"
        placeholder="Note / reference, optional"
        autoComplete="off"
        aria-label="Payment note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={80}
      />
      {valid ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="tag">Velope payment QR</span>
          <p className="discreet text-sm text-secondary">Requesting {amount.trim()} {symbol} · BSC</p>
          <button
            type="button"
            className={`inline-flex h-10 items-center rounded-lg border px-3 text-sm ${copied ? "border-ok text-ok" : "border-line"}`}
            onClick={() => {
              void copyText(link).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              });
            }}
          >
            {copied ? "Link copied" : "Copy link"}
          </button>
          <button type="button" className="inline-flex h-10 items-center rounded-lg border border-line px-3 text-sm" onClick={() => void share()}>
            Share
          </button>
        </div>
      ) : null}
    </div>
  );
}
