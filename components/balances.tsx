"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { Notice, Primary } from "@/components/kit";
import { apiGet, ensureSession, messageFrom } from "@/lib/client/api";
import { formatDisplay, parseBalances, parseTokens, BALANCE_REFRESH } from "@/lib/client/pocket";

export function PocketBalances() {
  const { address } = useAccount();
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!address) return;
    setBusy(true);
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
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (address) void load();
    function onRefresh() {
      if (address) void load();
    }
    window.addEventListener(BALANCE_REFRESH, onRefresh);
    return () => window.removeEventListener(BALANCE_REFRESH, onRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  return (
    <div className="rounded-card border border-line bg-surface-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="display text-xl">Pocket balances</h2>
        <Primary disabled={!address || busy} onClick={load}>
          Refresh
        </Primary>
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