"use client";

import Link from "next/link";
import { Notice } from "@/components/ui";
import { RefreshButton } from "@/components/feedback";
import { useActivePocket } from "@/components/pocket-mode";
import { usePocketBalances } from "@/components/balance-store";
import { CafeMask } from "@/components/discreet";
import { formatDisplay, ACTIVITY_REFRESH } from "@/lib/client/pocket";

export function PocketBalances() {
  const pocket = useActivePocket();
  const { balances, updatedAt, loading, error, ready, refreshBalances } = usePocketBalances();
  const locked = pocket.mode === "local" && !pocket.local.unlocked;
  const opening = pocket.mode === "local" && pocket.local.unlocked && pocket.sessionStatus === "opening";

  if (locked) {
    return (
      <div className="rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-medium">Pocket balances</h2>
        <p className="mt-3 text-sm text-secondary">Pocket is locked</p>
        <Link href="/" className="mt-4 inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover">
          Unlock
        </Link>
      </div>
    );
  }

  const lines = balances.length
    ? balances.map((row) => ({ symbol: row.symbol, amount: formatDisplay(row.raw, row.decimals), key: row.assetId, mask: true }))
    : opening
      ? [{ symbol: "Balance", amount: "Opening the pocket session…", key: "opening", mask: false }]
      : ready
        ? [{ symbol: "Balance", amount: "No confidential balance yet.", key: "empty", mask: false }]
        : error
          ? []
          : [{ symbol: "Balance", amount: "Loading balances…", key: "loading", mask: false }];

  return (
    <div className="rounded-xl border border-line bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium">Pocket balances</h2>
        <RefreshButton
          compact
          busy={loading}
          updatedAt={updatedAt}
          onRefresh={async () => {
            await refreshBalances();
            window.dispatchEvent(new Event(ACTIVITY_REFRESH));
          }}
        />
      </div>
      <ul className="mt-4 divide-y divide-line">
        {lines.map((line) => (
          <li key={line.key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <span className="text-secondary">{line.symbol}</span>
            <span className="font-mono tabular-nums">{line.mask ? <CafeMask>{line.amount}</CafeMask> : line.amount}</span>
          </li>
        ))}
      </ul>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}
