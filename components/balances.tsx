"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { Notice } from "@/components/ui";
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
  const [updatedAt, setUpdatedAt] = useState(0);
  const inflight = useRef(false);
  const locked = pocket.mode === "local" && !pocket.local.unlocked;

  async function load(quiet = false) {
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
    if (!quiet) setError("");
    if (quiet && inflight.current) return;
    inflight.current = true;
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
      setError("");
      setUpdatedAt(Date.now());
    } catch (reason) {
      if (quiet) return;
      setLines([]);
      const message = messageFrom(reason);
      setError(message);
      throw new Error(message);
    } finally {
      inflight.current = false;
    }
  }

  useEffect(() => {
    if (locked) {
      setLines([]);
      setError("");
      setUpdatedAt(0);
      return;
    }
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
  }, [address, pocket.sessionStatus, pocket.local.ready, pocket.local.saved, pocket.local.unlocked, isConnected, pocket.mode, locked]);

  useEffect(() => {
    if (locked) return;
    const ready = Boolean(address) && pocket.sessionStatus !== "opening" && !(pocket.mode === "local" && pocket.sessionStatus === "failed");
    if (!ready) return;
    let timer = 0;
    function arm() {
      window.clearInterval(timer);
      if (document.hidden) return;
      timer = window.setInterval(() => {
        if (!document.hidden) void load(true);
      }, 15000);
    }
    function onVisible() {
      if (document.hidden) {
        window.clearInterval(timer);
        return;
      }
      void load(true);
      arm();
    }
    arm();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, pocket.sessionStatus, pocket.mode, locked]);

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

  return (
    <div className="rounded-xl border border-line bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium">Pocket balances</h2>
        <RefreshButton
          compact
          updatedAt={updatedAt}
          onRefresh={async () => {
            await load();
            window.dispatchEvent(new Event(ACTIVITY_REFRESH));
          }}
        />
      </div>
      <ul className="mt-4 divide-y divide-line">
        {lines.map((line) => {
          const parts = line.split(" ");
          const symbol = parts.length > 1 && !line.startsWith("No ") && !line.startsWith("Opening") ? parts.pop() : "";
          const amount = symbol ? parts.join(" ") : line;
          return (
            <li key={line} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="text-secondary">{symbol || "Balance"}</span>
              <span className="discreet font-mono tabular-nums">{amount}</span>
            </li>
          );
        })}
      </ul>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}