"use client";

import { useState } from "react";
import Link from "next/link";
import { Primary } from "@/components/kit";
import { formatPretty, formatUnits } from "@/lib/client/pocket";
import { feeSummary } from "@/lib/client/suite";
import type { QuoteEnvelope } from "@/lib/types";

function humanFormatted(value: string | undefined) {
  if (!value || (/^\d+$/.test(value) && value.length > 8)) return "";
  return formatPretty(value);
}

function humanAtomic(value: string | undefined, decimals?: number) {
  if (!value || !/^\d+$/.test(value) || typeof decimals !== "number") return "";
  return formatPretty(formatUnits(value, decimals));
}

export type ReviewPhase = "review" | "signing" | "sent";

export type SentPayment = {
  amount: string;
  token: string;
  recipient: string;
  phase?: "sent" | "funding" | "ready" | "failed";
  detail?: string;
};

function shortRecipient(address: string) {
  const value = address.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(value)) return value;
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

function Check() {
  return (
    <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5 11 15.5 16.5 9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function QuotePreview({
  fromSymbol,
  toSymbol,
  quote,
  hygiene,
  fromDecimals,
  toDecimals,
  exactOutput = false,
  onCancel,
  onConfirm,
  busy,
  phase = "review",
  sent,
  receiptHref = "/activity",
  onDone,
  error,
  batch,
  signDisabled = false,
}: {
  fromSymbol: string;
  toSymbol: string;
  quote: QuoteEnvelope | null;
  hygiene?: { level: "ok" | "warn"; text: string };
  fromDecimals?: number;
  toDecimals?: number;
  exactOutput?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  busy: boolean;
  phase?: ReviewPhase;
  sent?: SentPayment | null;
  receiptHref?: string;
  onDone?: () => void;
  error?: string;
  batch?: { count: number; total: string; lines: string[]; fees: string } | null;
  signDisabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const signing = phase === "signing";
  const dismiss = phase === "sent" ? onDone : signing ? undefined : onCancel;

  if (phase === "sent") {
    const amount = sent?.amount?.trim() ?? "";
    const token = sent?.token?.trim() ?? "";
    const recipient = sent?.recipient ? shortRecipient(sent.recipient) : "";
    const summary = [amount, token].filter(Boolean).join(" ");
    const line = summary && recipient ? `${summary} -> ${recipient}` : summary || recipient;
    const heading = sent?.phase === "funding" ? "Funding on BSC..." : sent?.phase === "ready" ? "Ready to claim" : sent?.phase === "failed" ? "Funding failed" : "Payment sent";
    return (
      <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center" onClick={() => onDone?.()}>
        <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#141619] p-5 text-center" role="dialog" aria-modal="true" aria-label={heading} onClick={(event) => event.stopPropagation()}>
          <div className={`mx-auto flex h-14 w-14 items-center justify-center ${sent?.phase === "failed" ? "text-danger" : "text-ok"}`}>
            <Check />
          </div>
          <h2 className="mt-2 text-xl font-medium">{heading}</h2>
          {line ? <p className="discreet mt-2 font-mono text-sm tabular-nums">{line}</p> : null}
          {sent?.detail ? <p className="mt-2 text-sm text-secondary">{sent.detail}</p> : null}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href={receiptHref} className="inline-flex h-11 items-center rounded-lg border border-white/10 px-4 text-sm hover:bg-[#22262C]" onClick={() => onDone?.()}>
              View receipt
            </Link>
            <Primary type="button" onClick={() => onDone?.()}>Done</Primary>
          </div>
        </div>
      </div>
    );
  }

  const maxSpend = exactOutput ? humanAtomic(quote?.quote?.maxAmountIn, fromDecimals) : "";
  const spend = maxSpend || humanFormatted(quote?.quote?.amountInFormatted) || humanAtomic(quote?.quote?.amountIn, fromDecimals);
  const estimated = humanFormatted(quote?.quote?.amountOutFormatted) || humanAtomic(quote?.quote?.amountOut, toDecimals);
  const minimum = humanAtomic(quote?.quote?.minAmountOut, toDecimals);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center" onClick={() => dismiss?.()}>
      <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#141619] p-5" role="dialog" aria-modal="true" aria-label={signing ? "Signing and sending" : "Review before signing"} onClick={(event) => event.stopPropagation()}>
        <h2 className="text-xl font-medium">{signing ? "Signing & sending…" : "Review before signing"}</h2>
        <dl className="mt-4 grid gap-2 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-secondary">You spend</dt>
            <dd className="discreet text-right font-mono tabular-nums">{spend ? `${maxSpend ? "~" : ""}${spend} ${fromSymbol}` : fromSymbol}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-secondary">Estimated receive</dt>
            <dd className="discreet text-right font-mono tabular-nums">{estimated ? `~${estimated} ${toSymbol}` : toSymbol}</dd>
          </div>
          {minimum ? (
            <div className="flex justify-between gap-3">
              <dt className="text-secondary">Minimum receive</dt>
              <dd className="discreet text-right font-mono tabular-nums">{minimum} {toSymbol}</dd>
            </div>
          ) : null}
          <div className="flex items-start justify-between gap-3">
            <dt className="text-secondary">Fees</dt>
            <dd className="min-w-0 text-right break-words">{feeSummary(quote, { fromSymbol, toSymbol, fromDecimals, toDecimals })}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-secondary">Refunds</dt>
            <dd className="text-right">Return to pocket</dd>
          </div>
        </dl>
        {batch ? (
          <div className="mt-3 grid gap-2 text-sm">
            <p>{batch.count} recipient{batch.count === 1 ? "" : "s"} · total spend {batch.total}</p>
            <ul className="grid gap-1 font-mono text-xs">
              {batch.lines.map((line) => <li key={line} className="break-all">{line}</li>)}
            </ul>
            <p className="break-words text-secondary">{batch.fees}</p>
            <p className="text-secondary">Signing executes each recipient sequentially and stops cleanly if any row fails.</p>
          </div>
        ) : null}
        {hygiene ? <p className={`mt-2 text-sm ${hygiene.level === "warn" ? "text-accent" : "text-ok"}`}>{hygiene.text}</p> : null}
        {signing ? <p className="mt-3 text-sm text-muted">Waiting for the signature. This window stays open.</p> : null}
        {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
        {signing ? null : (
          <>
            <button type="button" className="mt-3 flex items-center gap-2 text-sm text-accent" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
              <span className={`inline-block transition ${open ? "rotate-90" : ""}`}>▸</span>
              Trust and compliance
            </button>
            {open ? (
              <p className="mt-2 text-sm text-muted">
                Confidential balances run in a permissioned validator and TEE model. Ingress can be screened before it
                enters the pocket. A payout on BSC is public. Velope does not claim the public chain is hidden, and a
                receipt is exported only when you choose.
              </p>
            ) : null}
            <div className="mt-4 flex gap-2">
              <button type="button" className="h-11 rounded-lg border border-white/10 bg-[#1B1E23] px-4 text-sm hover:bg-[#22262C]" onClick={onCancel}>
                Cancel
              </button>
              <Primary disabled={busy || signDisabled} onClick={onConfirm}>
                Sign
              </Primary>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
