"use client";

import { useState } from "react";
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
}) {
  const [open, setOpen] = useState(false);
  const maxSpend = exactOutput ? humanAtomic(quote?.quote?.maxAmountIn, fromDecimals) : "";
  const spend = maxSpend || humanFormatted(quote?.quote?.amountInFormatted) || humanAtomic(quote?.quote?.amountIn, fromDecimals);
  const estimated = humanFormatted(quote?.quote?.amountOutFormatted) || humanAtomic(quote?.quote?.amountOut, toDecimals);
  const minimum = humanAtomic(quote?.quote?.minAmountOut, toDecimals);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center" onClick={onCancel}>
      <div className="w-full max-w-lg rounded-card border border-line bg-surface p-4" onClick={(event) => event.stopPropagation()}>
        <h2 className="display text-2xl">Review before signing</h2>
        <dl className="mt-3 grid gap-2 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">You spend</dt>
            <dd className="discreet text-right">{spend ? `${maxSpend ? "~" : ""}${spend} ${fromSymbol}` : fromSymbol}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Estimated receive</dt>
            <dd className="discreet text-right">{estimated ? `~${estimated} ${toSymbol}` : toSymbol}</dd>
          </div>
          {minimum ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Minimum receive</dt>
              <dd className="discreet text-right">{minimum} {toSymbol}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Fees</dt>
            <dd className="text-right">{feeSummary(fromSymbol, toSymbol)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Refunds</dt>
            <dd className="text-right">Return to pocket (CONFIDENTIAL_INTENTS)</dd>
          </div>
        </dl>
        {hygiene ? <p className={`mt-2 text-sm ${hygiene.level === "warn" ? "text-accent" : "text-ok"}`}>{hygiene.text}</p> : null}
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
        <div className="mt-3 flex gap-2">
          <button type="button" className="min-h-11 rounded-full border border-line px-4" onClick={onCancel}>
            Cancel
          </button>
          <Primary disabled={busy} onClick={onConfirm}>
            Sign
          </Primary>
        </div>
      </div>
    </div>
  );
}