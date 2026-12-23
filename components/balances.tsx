"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { Notice } from "@/components/kit";
import { RefreshButton } from "@/components/feedback";
import { useActivePocket } from "@/components/pocket-mode";
import { apiGet, ensureSession, messageFrom } from "@/lib/client/api";
import { formatDisplay, parseBalances, parseTokens, ACTIVITY_REFRESH, BALANCE_REFRESH } from "@/lib/client/pocket";

export function PocketBalances() {
  const { address: wallet } = useAccount();
  const pocket = useActivePocket();
  const address = pocket.address ?? (pocket.mode === "external" ? wallet : undefined);
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState("");

  async function load() {
    if (!address) throw new Error(pocket.mode === "local" ? "Unlock the private pocket first." : "Connect a wallet first.");
    setError("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      const [tokenPayload, balancePayload] = await Promise.all([
        apiGet("/api/tokens"),
        apiGet("/api/balances", session),
      ]);
      const balances = parseBalances(balancePayload, parseTokens(tokenPayload));
      setLines(
        balances.length
          ? balances.map((row) => `${formatDisplay(row.raw, row.decimals)} ${row.symbol}`)
          : ["No confidential balance yet."],
      );
    } catch (reason) {
      setLines([]);
      const message = messageFrom(reason);
      setError(message);
      throw new Error(message);
    }
  }

  useEffect(() => {
    if (address) void load().catch(() => undefined);
    function onRefresh() {
      if (address) void load().catch(() => undefined);
    }
    window.addEventListener(BALANCE_REFRESH, onRefresh);
    return () => window.removeEventListener(BALANCE_REFRESH, onRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  return (
    <div className="rounded-card border border-line bg-surface-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="display text-xl">Pocket balances</h2>
        <RefreshButton
          onRefresh={async () => {
            await load();
            window.dispatchEvent(new Event(ACTIVITY_REFRESH));
          }}
        />
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {lines.map((line) => (
          <li key={line} className="discreet">{line}</li>
        ))}
      </ul>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}