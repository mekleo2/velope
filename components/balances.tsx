"use client";

import { useState } from "react";
import { useAccount } from "wagmi";
import { Notice, Primary } from "@/components/kit";
import { apiGet, ensureSession, messageFrom } from "@/lib/client/api";
import { formatUnits, parseBalances, parseTokens } from "@/lib/client/pocket";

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
      if (!session) throw new Error("Unlock the pocket on Receive first.");
      const tokens = parseTokens(await apiGet("/api/tokens"));
      const balances = parseBalances(await apiGet("/api/balances", session), tokens);
      setLines(
        balances.length
          ? balances.map((row) => `${formatUnits(row.raw, row.decimals)} ${row.symbol}`)
          : ["No confidential balance yet."],
      );
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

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
          <li key={line}>{line}</li>
        ))}
      </ul>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}
