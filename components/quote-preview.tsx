"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { CafeMask } from "@/components/discreet";
import { Primary } from "@/components/kit";
import { CashLinkActions } from "@/components/cash-link-actions";
import { formatPretty, formatUnits, quoteSpend } from "@/lib/client/pocket";
import { feeSummary } from "@/lib/client/suite";
import type { QuoteEnvelope } from "@/lib/types";

function Kv({ label, children, mono = false, mask = false }: { label: string; children: ReactNode; mono?: boolean; mask?: boolean }) {
  const body = mono || mask ? <CafeMask>{children}</CafeMask> : children;
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="shrink-0 text-secondary">{label}</dt>
      <dd className={`min-w-0 break-words text-right ${mono ? "font-mono tabular-nums" : ""}`}>{body}</dd>
    </div>
  );
}

function Amount({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>;
}

function FeeReadout({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line) => {
        const gap = line.lastIndexOf(" ");
        const tail = gap >= 0 ? line.slice(gap + 1) : "";
        const amount = tail.includes("\u00a0");
        return (
          <span key={line} className="block tabular-nums">
            {amount ? (
              <>
                {line.slice(0, gap)} <Amount>{tail}</Amount>
              </>
            ) : (
              line
            )}
          </span>
        );
      })}
    </>
  );
}

function humanFormatted(value: string | undefined) {
  if (!value || (/^\d+$/.test(value) && value.length > 8)) return "";
  return formatPretty(value);
}

function humanAtomic(value: string | undefined, decimals?: number) {
  if (!value || !/^\d+$/.test(value) || typeof decimals !== "number") return "";
  return formatPretty(formatUnits(value, decimals));
}

export type ReviewPhase = "quoting" | "review" | "signing" | "sent";

export type SentPayment = {
  amount: string;
  token: string;
  recipient: string;
  phase?: "sent" | "funding" | "ready" | "failed" | "claimed" | "cancelled";
  detail?: string;
  claimUrl?: string;
  recordId?: string;
  txHash?: string;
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
  quoting = false,
  progress = "",
  account = "",
  onCashResolved,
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
  batch?: { count: number; spend: string; receive: string; fees: string; lines: string[] } | null;
  signDisabled?: boolean;
  quoting?: boolean;
  progress?: string;
  account?: string;
  onCashResolved?: (result: { status: "CLAIMED" | "CANCELLED"; txHash?: string; note: string; reclaimed?: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const signing = phase === "signing";
  const dismiss = phase === "sent" || signing || quoting ? undefined : onCancel;

  if (phase === "sent") {
    const amount = sent?.amount?.trim() ?? "";
    const token = sent?.token?.trim() ?? "";
    const recipient = sent?.recipient ? shortRecipient(sent.recipient) : "";
    const summary = [amount, token].filter(Boolean).join(" ");
    const line = summary && recipient ? `${summary} -> ${recipient}` : summary || recipient;
    const heading =
      sent?.phase === "funding"
        ? "Funding on BSC..."
        : sent?.phase === "ready"
          ? "Ready to claim"
          : sent?.phase === "failed"
            ? "Funding failed"
            : sent?.phase === "cancelled"
              ? "Cash link cancelled"
              : sent?.phase === "claimed"
                ? "Already claimed"
                : "Payment sent";
    return (
      <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center">
        <div className="relative w-full max-w-lg rounded-xl border border-white/10 bg-[#141619] p-6 text-center" role="dialog" aria-modal="true" aria-label={heading}>
          <button
            type="button"
            className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 text-lg leading-none text-secondary transition hover:border-white/40 hover:bg-[#22262C] hover:text-fg"
            aria-label="Close"
            onClick={() => onDone?.()}
          >
            ×
          </button>
          <div className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-white/10 ${sent?.phase === "failed" ? "text-danger" : "text-ok"}`}>
            <Check />
          </div>
          <h2 className="mt-3 text-xl font-medium">{heading}</h2>
          {sent?.phase === "ready" ? (
            <>
              {line ? <p className="mx-auto mt-2 max-w-full truncate text-sm">{`${summary} funded on BSC${recipient ? ` · ${recipient}` : ""}`}</p> : null}
              <p className="mt-1 text-sm text-muted">Link hidden by default — copy or share directly.</p>
              {sent.claimUrl && onCashResolved ? (
                <div className="mt-4">
                  <CashLinkActions url={sent.claimUrl} phase="ready" account={account} variant="modal" onResolved={onCashResolved} />
                </div>
              ) : null}
            </>
          ) : (
            <>
              {line ? <p className="mt-2 font-mono text-sm tabular-nums"><CafeMask>{line}</CafeMask></p> : null}
              {sent?.detail ? <p className="mt-2 text-sm text-secondary">{sent.detail}</p> : null}
            </>
          )}
          {sent?.txHash ? (
            <p className="mt-3 text-sm">
              <a className="text-accent" href={`https://bscscan.com/tx/${sent.txHash}`} target="_blank" rel="noreferrer">
                View on BscScan
              </a>
            </p>
          ) : null}
          <div className="mt-5 flex items-center justify-center gap-3">
            <Link href={receiptHref} className="inline-flex h-10 items-center rounded-lg border border-white/10 px-4 text-sm hover:bg-[#22262C]" onClick={() => onDone?.()}>
              View receipt
            </Link>
            {sent?.phase === "ready" ? (
              <button type="button" className="h-10 px-3 text-sm text-secondary hover:text-fg" onClick={() => onDone?.()}>
                Done
              </button>
            ) : (
              <Primary type="button" onClick={() => onDone?.()}>Done</Primary>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (quoting) {
    return (
      <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center">
        <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#141619] p-5" role="dialog" aria-modal="true" aria-label="Quoting recipients">
          <h2 className="text-xl font-medium">Quoting recipients...</h2>
          <div className="mt-4 flex items-center gap-3 text-sm text-secondary">
            <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-accent" aria-hidden="true" />
            Fetching a quote for each recipient.
          </div>
        </div>
      </div>
    );
  }

  const spendView = quoteSpend(quote, exactOutput, fromDecimals);
  const spend = spendView?.human || humanFormatted(quote?.quote?.amountInFormatted) || humanAtomic(quote?.quote?.amountIn, fromDecimals);
  const spendLabel = spendView?.ceiling ? "You spend (max)" : "You spend";
  const estimated = humanFormatted(quote?.quote?.amountOutFormatted) || humanAtomic(quote?.quote?.amountOut, toDecimals);
  const minimum = humanAtomic(quote?.quote?.minAmountOut, toDecimals);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center" onClick={() => dismiss?.()}>
      <div className="w-full max-w-lg overflow-x-hidden rounded-xl border border-white/10 bg-[#141619] p-5" role="dialog" aria-modal="true" aria-label={signing ? "Signing and sending" : "Review before signing"} onClick={(event) => event.stopPropagation()}>
        <h2 className="text-xl font-medium">{signing ? "Signing & sending…" : "Review before signing"}</h2>
        {batch ? (
          <div className="mt-4 grid gap-3 text-sm">
            <dl className="grid gap-2">
              <Kv label="Recipients" mono>
                <Amount>{batch.count}</Amount>
              </Kv>
              <Kv label="Total spend" mono>
                <Amount>{batch.spend}</Amount>
              </Kv>
              <Kv label="Total estimated receive" mono>
                <Amount>{batch.receive}</Amount>
              </Kv>
              <Kv label="Total fees" mask>
                <FeeReadout text={batch.fees} />
              </Kv>
            </dl>
            <ul className="grid gap-1 font-mono text-xs">
              {batch.lines.map((line) => <li key={line} className="break-all"><CafeMask kind="secret">{line}</CafeMask></li>)}
            </ul>
            <p className="text-secondary">Signing executes each recipient sequentially and stops cleanly if any row fails.</p>
          </div>
        ) : (
          <dl className="mt-4 grid gap-2 text-sm">
            <Kv label={spendLabel} mono>
              <Amount>{spend ? `${spend} ${fromSymbol}` : fromSymbol}</Amount>
            </Kv>
            <Kv label="Estimated receive" mono>
              <Amount>{estimated ? `~${estimated} ${toSymbol}` : toSymbol}</Amount>
            </Kv>
            {minimum ? (
              <Kv label="Minimum receive" mono>
                <Amount>{minimum} {toSymbol}</Amount>
              </Kv>
            ) : null}
            <Kv label="Fees" mask>
              <FeeReadout text={feeSummary(quote, { fromSymbol, toSymbol, fromDecimals, toDecimals })} />
            </Kv>
            <Kv label="Refunds">Return to pocket</Kv>
          </dl>
        )}
        {hygiene ? <p className={`mt-2 text-sm ${hygiene.level === "warn" ? "text-accent" : "text-ok"}`}>{hygiene.text}</p> : null}
        {signing ? <p className="mt-3 text-sm text-muted">{progress || "Signing locally..."}</p> : null}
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
