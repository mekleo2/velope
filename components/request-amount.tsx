"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { copyText } from "@/components/feedback";
import { CafeMask } from "@/components/discreet";
import { orderedBscTokens } from "@/components/one-click-networks";
import type { TokenInfo } from "@/lib/types";

const QUICK = ["USDT", "USDC", "BNB"] as const;

export function RequestAmount({
  address,
  tokens = [],
  onEncode,
}: {
  address: string;
  tokens?: TokenInfo[];
  onEncode: (payload: string | null) => void;
}) {
  const [symbol, setSymbol] = useState("USDT");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const extras = useMemo(
    () => orderedBscTokens(tokens).filter((token) => !QUICK.includes(token.symbol.toUpperCase() as (typeof QUICK)[number])),
    [tokens],
  );
  const extraActive = !QUICK.includes(symbol.toUpperCase() as (typeof QUICK)[number]);
  const needle = query.trim().toLowerCase();
  const filtered = extras.filter((token) => `${token.symbol} ${token.blockchain}`.toLowerCase().includes(needle));
  const valid = /^\d+(\.\d+)?$/.test(amount.trim()) && Number(amount) > 0;
  const noteQuery = note.trim() ? `&note=${encodeURIComponent(note.trim().slice(0, 80))}` : "";
  const link = valid && typeof window !== "undefined" ? `${window.location.origin}/pay?to=${address}&token=${encodeURIComponent(symbol)}&amount=${amount.trim()}${noteQuery}` : "";
  const report = useRef(onEncode);
  report.current = onEncode;

  useEffect(() => {
    report.current(link || null);
  }, [link, valid, amount, symbol, note]);

  useEffect(() => {
    if (!moreOpen) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setMoreOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [moreOpen]);

  function pickQuick(next: (typeof QUICK)[number]) {
    setSymbol(next);
    setMoreOpen(false);
    setQuery("");
  }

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
      <div ref={rootRef} className="relative">
        <div className="flex flex-nowrap gap-1 rounded-lg bg-surface-2 p-1">
          {QUICK.map((choice) => (
            <button
              key={choice}
              type="button"
              className={`seg min-w-0 flex-1 ${symbol === choice ? "seg-on" : ""}`}
              onClick={() => pickQuick(choice)}
            >
              {choice}
            </button>
          ))}
          <button
            type="button"
            className={`seg shrink-0 px-2 ${extraActive ? "seg-on" : ""}`}
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((open) => !open)}
          >
            {extraActive ? `${symbol} ▾` : "+ More"}
          </button>
        </div>
        {moreOpen ? (
          <div className="thin-scroll absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-line bg-[#141619] p-2 shadow-xl">
            <input
              className="mb-2 h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm"
              value={query}
              autoComplete="off"
              placeholder="Search BSC token"
              aria-label="Search BSC token"
              onChange={(event) => setQuery(event.target.value)}
            />
            <ul className="grid">
              {filtered.map((token) => (
                <li key={token.assetId}>
                  <button
                    type="button"
                    className="flex min-h-10 w-full items-center rounded-lg px-2 text-left text-sm hover:bg-[#1B1E23]"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setSymbol(token.symbol);
                      setMoreOpen(false);
                      setQuery("");
                    }}
                  >
                    {token.symbol}
                  </button>
                </li>
              ))}
              {filtered.length === 0 ? <li className="px-2 py-2 text-sm text-muted">No other BSC tokens yet.</li> : null}
            </ul>
            <p className="px-2 pt-2 text-[11px] text-muted">Only 1Click-supported BSC assets credit automatically to your pocket.</p>
          </div>
        ) : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input
          className="h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm"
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
        className="h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm"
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
          <p className="text-sm text-secondary">Requesting <CafeMask>{amount.trim()} {symbol}</CafeMask> · BSC</p>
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
