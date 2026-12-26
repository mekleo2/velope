"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { useActivePocket } from "@/components/pocket-mode";
import { apiGet, ensureSession, messageFrom } from "@/lib/client/api";
import {
  BALANCE_REFRESH,
  parseBalances,
  parseTokens,
  spendableBalances,
  type PocketBalance,
} from "@/lib/client/pocket";
import type { QuoteEnvelope } from "@/lib/types";

type CreditState = "idle" | "watching" | "credited";

type SharedDeposit = {
  account: string;
  quote: QuoteEnvelope;
  qr: string;
};

type BalanceStore = {
  balances: PocketBalance[];
  spendable: PocketBalance[];
  updatedAt: number;
  loading: boolean;
  error: string;
  ready: boolean;
  creditState: CreditState;
  deposit: SharedDeposit | null;
  refreshBalances: (quiet?: boolean) => Promise<PocketBalance[]>;
  rememberDeposit: (account: string, quote: QuoteEnvelope, qr?: string) => void;
  watchBnbCredit: () => void;
  dismissCredit: () => void;
};

const BalanceContext = createContext<BalanceStore | null>(null);

function bnbRaw(rows: PocketBalance[]) {
  const row = rows.find((item) => item.symbol.toUpperCase() === "BNB");
  try {
    return BigInt(row?.raw && /^\d+$/.test(row.raw) ? row.raw : "0");
  } catch {
    return 0n;
  }
}

export function BalanceProvider({ children }: { children: React.ReactNode }) {
  const { address: wallet, isConnected } = useAccount();
  const pocket = useActivePocket();
  const address = pocket.address ?? (pocket.mode === "external" ? wallet : undefined);
  const locked = pocket.mode === "local" && !pocket.local.unlocked;
  const [balances, setBalances] = useState<PocketBalance[]>([]);
  const [updatedAt, setUpdatedAt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [creditState, setCreditState] = useState<CreditState>("idle");
  const [deposit, setDeposit] = useState<SharedDeposit | null>(null);
  const balancesRef = useRef(balances);
  const inflight = useRef(false);
  const seen = useRef("");
  const watchTimer = useRef(0);
  balancesRef.current = balances;

  const refreshBalances = useCallback(async (quiet = false) => {
    if (locked) return balancesRef.current;
    if (pocket.mode === "local" && !pocket.local.ready) return balancesRef.current;
    if (pocket.sessionStatus === "opening" || (pocket.mode === "local" && pocket.sessionStatus === "failed")) {
      return balancesRef.current;
    }
    if (!address) {
      if (!quiet && !(pocket.local.saved && !isConnected)) {
        const message = pocket.mode === "local" ? "Unlock the private pocket first." : "Connect a wallet first.";
        setError(message);
        throw new Error(message);
      }
      return balancesRef.current;
    }
    if (quiet && inflight.current) return balancesRef.current;
    inflight.current = true;
    if (!quiet) setLoading(true);
    if (!quiet) setError("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      const [tokenPayload, balancePayload] = await Promise.all([
        apiGet("/api/tokens"),
        apiGet("/api/balances", session),
      ]);
      const next = parseBalances(balancePayload, parseTokens(tokenPayload));
      balancesRef.current = next;
      setBalances(next);
      setReady(true);
      setError("");
      setUpdatedAt(Date.now());
      return next;
    } catch (reason) {
      if (quiet) return balancesRef.current;
      const message = messageFrom(reason);
      setError(message);
      throw new Error(message);
    } finally {
      inflight.current = false;
      setLoading(false);
    }
  }, [address, isConnected, locked, pocket.local.ready, pocket.local.saved, pocket.mode, pocket.sessionStatus]);

  const dismissCredit = useCallback(() => {
    window.clearInterval(watchTimer.current);
    setCreditState("idle");
  }, []);

  const rememberDeposit = useCallback((nextAccount: string, quote: QuoteEnvelope, qr = "") => {
    const id = nextAccount.toLowerCase();
    const active = (pocket.address ?? "").toLowerCase();
    if (locked || !active || active !== id) return;
    setDeposit((current) => {
      const nextQr = qr || (current?.account === id ? current.qr : "");
      if (current?.account === id && current.quote === quote && current.qr === nextQr) return current;
      return { account: id, quote, qr: nextQr };
    });
  }, [locked, pocket.address]);

  const watchBnbCredit = useCallback(() => {
    window.clearInterval(watchTimer.current);
    const before = bnbRaw(balancesRef.current);
    setCreditState("watching");
    const started = Date.now();
    const tick = () => {
      if (Date.now() - started > 60_000) {
        window.clearInterval(watchTimer.current);
        return;
      }
      void refreshBalances(true).then((rows) => {
        if (bnbRaw(rows) > before) {
          window.clearInterval(watchTimer.current);
          setCreditState("credited");
        }
      }).catch(() => undefined);
    };
    tick();
    watchTimer.current = window.setInterval(tick, 8000);
  }, [refreshBalances]);

  useEffect(() => {
    if (!address || locked) {
      setDeposit(null);
      balancesRef.current = [];
      setBalances([]);
      setReady(false);
      setUpdatedAt(0);
      setError("");
      setCreditState("idle");
      return;
    }
    const id = address.toLowerCase();
    setDeposit((current) => (current?.account === id ? current : null));
  }, [address, locked]);

  useEffect(() => {
    if (!address) return;
    const id = address.toLowerCase();
    if (seen.current && seen.current !== id) {
      balancesRef.current = [];
      setBalances([]);
      setReady(false);
      setUpdatedAt(0);
      setError("");
      setCreditState("idle");
    }
    seen.current = id;
  }, [address]);

  useEffect(() => {
    if (locked || !address) return;
    if (pocket.sessionStatus === "opening" || (pocket.mode === "local" && pocket.sessionStatus === "failed")) return;
    void refreshBalances(balancesRef.current.length > 0).catch(() => undefined);
  }, [address, locked, pocket.mode, pocket.sessionStatus, refreshBalances]);

  useEffect(() => {
    function onRefresh() {
      void refreshBalances(balancesRef.current.length > 0).catch(() => undefined);
    }
    window.addEventListener(BALANCE_REFRESH, onRefresh);
    return () => window.removeEventListener(BALANCE_REFRESH, onRefresh);
  }, [refreshBalances]);

  useEffect(() => {
    if (locked || !address) return;
    if (pocket.sessionStatus === "opening" || (pocket.mode === "local" && pocket.sessionStatus === "failed")) return;
    let timer = 0;
    function arm() {
      window.clearInterval(timer);
      if (document.hidden) return;
      timer = window.setInterval(() => {
        if (!document.hidden) void refreshBalances(true);
      }, 15000);
    }
    function onVisible() {
      if (document.hidden) {
        window.clearInterval(timer);
        return;
      }
      void refreshBalances(true);
      arm();
    }
    arm();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [address, locked, pocket.sessionStatus, pocket.mode, refreshBalances]);

  useEffect(() => () => window.clearInterval(watchTimer.current), []);

  const value: BalanceStore = {
    balances,
    spendable: spendableBalances(balances),
    updatedAt,
    loading,
    error,
    ready,
    creditState,
    deposit,
    refreshBalances,
    rememberDeposit,
    watchBnbCredit,
    dismissCredit,
  };

  return <BalanceContext.Provider value={value}>{children}</BalanceContext.Provider>;
}

export function usePocketBalances() {
  const value = useContext(BalanceContext);
  if (!value) throw new Error("Pocket balances are unavailable.");
  return value;
}

export function CreditBanner({
  note,
  onDismiss,
}: {
  note: { amount: string; txHash?: string } | null;
  onDismiss: () => void;
}) {
  const { creditState } = usePocketBalances();
  if (!note) return null;
  const credited = creditState === "credited";
  return (
    <div className="rounded-xl border border-[rgba(212,175,106,0.45)] bg-[#1B1E23] p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <p>
          Reclaimed ~{note.amount} BNB
          {note.txHash ? (
            <>
              {" · "}
              <a className="text-accent" href={`https://bscscan.com/tx/${note.txHash}`} target="_blank" rel="noreferrer">
                View on BscScan
              </a>
            </>
          ) : null}
          {" · "}
          {credited ? "Credited to your pocket ✓" : "Crediting back to your pocket (~20–45s)..."}
        </p>
        <button
          type="button"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15 text-secondary hover:border-white/40 hover:text-fg"
          aria-label="Dismiss"
          onClick={onDismiss}
        >
          ×
        </button>
      </div>
    </div>
  );
}
