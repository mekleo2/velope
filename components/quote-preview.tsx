"use client";

import { useState } from "react";
import { Primary } from "@/components/kit";
import { feeLine } from "@/lib/client/suite";
import type { QuoteEnvelope } from "@/lib/types";

export function QuotePreview({
  fromSymbol,
  toSymbol,
  quote,
  hygiene,
  onCancel,
  onConfirm,
  busy,
}: {
  fromSymbol: string;
  toSymbol: string;
  quote: QuoteEnvelope | null;
  hygiene?: { level: "ok" | "warn"; text: string };
  onCancel: () => void;
  onConfirm: () => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/60 p-4 sm:items-center">
      <div className="w-full max-w-lg rounded-card border border-line bg-surface p-4">
        <h2 className="display text-2xl">Review before signing</h2>
        <p className="mt-2 text-sm">{feeLine(fromSymbol, toSymbol)}</p>
        <p className="text-sm text-muted">
          Estimated out {quote?.quote?.amountOutFormatted ?? quote?.quote?.minAmountOut ?? "from the signed quote"}. Refunds
          return to the pocket (CONFIDENTIAL_INTENTS), not to the connected wallet.
        </p>
        {hygiene ? <p className={`text-sm ${hygiene.level === "warn" ? "text-accent" : "text-ok"}`}>{hygiene.text}</p> : null}
        <button type="button" className="text-sm text-accent" onClick={() => setOpen((value) => !value)}>
          {open ? "Hide trust note" : "Trust and compliance"}
        </button>
        {open ? (
          <p className="text-sm text-muted">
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
