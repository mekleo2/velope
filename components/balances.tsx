"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { Notice } from "@/components/kit";
import { RefreshButton } from "@/components/feedback";
import { useActivePocket } from "@/components/pocket-mode";
import { apiGet, ensureSession, messageFrom } from "@/lib/client/api";
import { formatDisplay, parseBalances, parseTokens, ACTIVITY_REFRESH, BALANCE_REFRESH } from "@/lib/client/pocket";

export function PocketBalances() {
  const { address: wallet, isConnected } = useAccount();
  const pocket = useActivePocket();
  const address = pocket.address ?? (pocket.mode === "external" ? wallet : undefined);
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState("");

  async function load() {
    if (!pocket.local.ready && pocket.mode === "local") return;
    if (pocket.sessionStatus === "opening") {
      setLines(["Opening the pocket session…"]);
      setError("");
      return;
    }
    if (pocket.sessionStatus === "failed" && pocket.mode === "local") {
      setLines([]);
      setError("");
      return;
    }
    if (!address) {
      setLines([]);
      if (pocket.local.saved && !isConnected) {
        setError("");
        return;
      }
      throw new Error(pocket.mode === "local" ? "Unlock the private pocket first." : "Connect a wallet first.");
    }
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
    const localPending = pocket.mode === "local" && pocket.local.unlocked && pocket.sessionStatus !== "ready";
    if (localPending && pocket.sessionStatus !== "failed") {
      setLines(["Opening the pocket session…"]);
      setError("");
    } else if (!address && pocket.local.saved && !isConnected) {
      setLines([]);
      setError("");
    } else if (address && pocket.sessionStatus !== "opening" && !(pocket.mode === "local" && pocket.sessionStatus === "failed")) {
      void load().catch(() => undefined);
    }
    function onRefresh() {
      if (address) void load().catch(() => undefined);
    }
    window.addEventListener(BALANCE_REFRESH, onRefresh);
    return () => window.removeEventListener(BALANCE_REFRESH, onRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, pocket.sessionStatus, pocket.local.ready, pocket.local.saved, pocket.local.unlocked, isConnected, pocket.mode]);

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