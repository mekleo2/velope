"use client";

import { useEffect, useRef, useState } from "react";
import { LimitOrderForm, LimitOrderProvider, ActiveLimitOrders, LIMIT_ORDERS_ENABLED } from "@/components/limit-orders";
import { useActivePocket } from "@/components/pocket-mode";
import { useDiscreet, CafeMask, CAFE_AMOUNT } from "@/components/discreet";
import { QuotePreview } from "@/components/quote-preview";
import { TokenCombobox } from "@/components/token-combobox";
import { PocketBalances } from "@/components/balances";
import { usePocketBalances } from "@/components/balance-store";
import { Field, Notice, PercentInput, Primary, Segmented, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { formatDisplay, formatPretty, amountsShortfall, maxSpendAmount, parseTokens, parseUnits, pollStatus, preferredSpendAsset, quoteOf, quoteSpend, requestBalanceRefresh, signIntent, spendAtoms } from "@/lib/client/pocket";
import { defaultWeights, splitAmounts, tranchePreviews } from "@/lib/client/split";
import { saveActiveRecord } from "@/lib/client/localPocket";

import type { QuoteEnvelope, TokenInfo } from "@/lib/types";

function isBscChain(blockchain: string) {
  const chain = blockchain.toLowerCase();
  return chain === "bsc" || chain === "bnb";
}

function defaultSwapTarget(fromAssetId: string, tokenList: TokenInfo[], rows: Array<{ assetId: string; symbol: string }>) {
  const symbol = rows.find((row) => row.assetId === fromAssetId)?.symbol.toUpperCase() ?? "";
  const preferred = symbol === "USDT" || symbol === "USDC" ? "BNB" : symbol === "BNB" ? "USDT" : "";
  const bsc = tokenList.filter((token) => token.assetId !== fromAssetId && isBscChain(token.blockchain) && !/deprecated/i.test(`${token.assetId} ${token.symbol}`));
  if (preferred) {
    const match = bsc.find((token) => token.symbol.toUpperCase() === preferred);
    if (match) return match.assetId;
  }
  return bsc.find((token) => token.symbol.toUpperCase() === "USDT")?.assetId ?? bsc[0]?.assetId ?? "";
}

function positiveBalance(raw: string) {
  try {
    return BigInt(raw) > 0n;
  } catch {
    return false;
  }
}

function heldQuick(rows: Array<{ assetId: string; symbol: string; raw: string; blockchain: string }>, symbol: string) {
  const key = symbol.toUpperCase();
  const matches = rows.filter((row) => {
    if (!positiveBalance(row.raw)) return false;
    const name = row.symbol.toUpperCase().trim();
    const head = name.split(/[^A-Z0-9]/)[0] ?? "";
    return name === key || head === key;
  });
  return matches.find((row) => isBscChain(row.blockchain)) ?? matches[0];
}

function bscQuick(tokenList: TokenInfo[], symbol: string, exclude: string) {
  return tokenList.find((token) => token.assetId !== exclude && token.symbol.toUpperCase() === symbol && isBscChain(token.blockchain) && !/deprecated/i.test(token.symbol)) ?? null;
}

export default function SwapPage() {
  const { address, signMessageAsync, mode: signerMode } = useActivePocket();
  const { spendable: balances, ready: balancesReady } = usePocketBalances();
  const hideBalances = useDiscreet().on;
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<QuoteEnvelope | null>(null);
  const [mode, setMode] = useState<"market" | "limit">("market");
  const [splitOn, setSplitOn] = useState(false);
  const [weights, setWeights] = useState(defaultWeights(3));
  const [tranches, setTranches] = useState<string[]>([]);
  const [trancheIndex, setTrancheIndex] = useState(0);
  const spendRef = useRef("");
  const fromTouched = useRef(false);

  useEffect(() => {
    let active = true;
    apiGet("/api/tokens")
      .then((payload) => {
        if (active) setTokens(parseTokens(payload));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!balances.length) return;
    setFromId((current) => {
      if (fromTouched.current && balances.some((row) => row.assetId === current)) return current;
      return preferredSpendAsset(balances) || current;
    });
  }, [balances]);

  useEffect(() => {
    if (!fromId || tokens.length === 0) return;
    setToId((current) => {
      const chosen = tokens.find((token) => token.assetId === current);
      if (chosen && isBscChain(chosen.blockchain) && current !== fromId) return current;
      return defaultSwapTarget(fromId, tokens, balances);
    });
  }, [balances, fromId, tokens]);

  const sourceBalance = balances.find((row) => row.assetId === fromId);
  const totalPct = weights.reduce((sum, weight) => sum + weight, 0);
  const previews = sourceBalance ? tranchePreviews(amount, weights, sourceBalance.decimals) : weights.map(() => "");
  const quick = ["BNB", "USDT", "USDC"] as const;
  const soon = ["ETH", "SOL", "BTC"] as const;
  const soonPill = "inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-lg border border-white/10 px-2.5 text-xs text-muted opacity-60";

  function prepareTranches() {
    try {
      if (!sourceBalance) throw new Error("Choose the pocket asset first.");
      setTranches(splitAmounts(amount, weights, sourceBalance.decimals));
      setTrancheIndex(0);
      setError("");
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function swap() {
    if (!address) return;
    const from = balances.find((row) => row.assetId === fromId);
    const to = tokens.find((token) => token.assetId === toId);
    if (!from || !to) {
      setError("Choose a pocket asset and a destination token.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      const spend = tranches.length ? tranches[trancheIndex] ?? "" : amount;
      spendRef.current = spend;
      const units = parseUnits(spend, from.decimals);
      if (BigInt(units) > BigInt(from.raw)) {
        const gap = amountsShortfall(from.symbol, BigInt(units), BigInt(from.raw), from.decimals);
        if (gap) throw new Error(gap);
      }
      const quoted = await apiPost("/api/quote", {
        kind: "swap",
        account: address.toLowerCase(),
        originAsset: from.assetId,
        destinationAsset: to.assetId,
        amount: parseUnits(spend, from.decimals),
        slippageTolerance: 100,
      });
      const envelope = quoteOf(quoted);
      const depositAddress = envelope?.quote?.depositAddress;
      if (!depositAddress) throw new Error("Verified quote did not include a deposit address.");
      const spendView = quoteSpend(envelope, false, from.decimals);
      if (spendView) {
        const gap = amountsShortfall(from.symbol, spendAtoms(spendView, from.decimals), BigInt(from.raw), from.decimals);
        if (gap) throw new Error(gap);
      }
      setPending(envelope);
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function confirmSwap() {
    const source = balances.find((row) => row.assetId === fromId);
    const target = tokens.find((token) => token.assetId === toId);
    if (!address || !pending?.quote?.depositAddress || !source || !target) return;
    setBusy(true);
    setError("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      const spendView = quoteSpend(pending, false, source.decimals);
      if (spendView) {
        const gap = amountsShortfall(source.symbol, spendAtoms(spendView, source.decimals), BigInt(source.raw), source.decimals);
        if (gap) throw new Error(gap);
      }
      await signIntent({
        depositAddress: pending.quote.depositAddress,
        signer: address,
        signMessageAsync,
        session,
        depositMemo: pending.quote.depositMemo,
      });
      const status = await pollStatus(pending.quote.depositAddress, pending.quote.depositMemo);
      await saveActiveRecord(signerMode, address.toLowerCase(), {
          id: crypto.randomUUID(),
          kind: "swap",
          createdAt: new Date().toISOString(),
          memo: tranches.length ? `Split tranche ${trancheIndex + 1}` : "Private rebalance",
          amount: spendRef.current || amount,
          symbol: `${source.symbol} to ${target.symbol}`,
          assetId: source.assetId,
          depositAddress: pending.quote.depositAddress,
          status: String((status?.statusPayload as { status?: string } | undefined)?.status ?? "PROCESSING"),
          signedQuote: pending,
          statusPayload: status,
        });
      setPending(null);
      requestBalanceRefresh();
      const next = trancheIndex + 1;
      if (tranches.length && next < tranches.length) {
        setTrancheIndex(next);
        setNote(`Tranche ${trancheIndex + 1} of ${tranches.length} signed. Review the next one.`);
      } else {
        setAmount("");
        fromTouched.current = false;
        const nextFrom = preferredSpendAsset(balances);
        setFromId(nextFrom);
        setToId(defaultSwapTarget(nextFrom, tokens, balances));
        setTranches([]);
        setTrancheIndex(0);
        setNote("Swap submitted inside the pocket. No BSC transaction was broadcast.");
      }
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  const workspace = (
    <div className="grid items-start gap-6 lg:grid-cols-12">
      <aside className="hidden xl:sticky xl:top-24 xl:col-span-3 xl:block">
        <PocketBalances />
      </aside>
      <div className="lg:col-span-7 xl:col-span-5">
        <section className="rounded-xl border border-line bg-surface p-5 sm:p-6">
          {LIMIT_ORDERS_ENABLED ? (
          <Segmented
            value={mode}
            onChange={(id) => setMode(id === "limit" ? "limit" : "market")}
            options={[
              { id: "market", label: "Market Swap" },
              { id: "limit", label: "Limit Orders" },
            ]}
          />
          ) : null}
          {mode === "limit" && LIMIT_ORDERS_ENABLED ? <LimitOrderForm /> : (
            <div className={`${LIMIT_ORDERS_ENABLED ? "mt-5" : ""} grid gap-4`}>
              <div className="rounded-xl bg-[#1B1E23] p-4">
                <div className="flex items-center gap-2">
                  <p className="text-xs text-secondary">From</p>
                  {balancesReady && balances.length === 0 ? <p className="text-xs text-muted">(0 balance)</p> : null}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {quick.map((label) => {
                    const held = heldQuick(balances, label);
                    return (
                      <button key={label} type="button" disabled={!held} className={`h-8 rounded-lg border px-2.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 ${fromId && held?.assetId === fromId ? "border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "border-white/10 text-secondary"}`} onClick={() => { if (!held) return; fromTouched.current = true; setFromId(held.assetId); }}>
                        {label}
                      </button>
                    );
                  })}
                  {soon.map((label) => (
                    <button key={label} type="button" disabled title="Soon" className={soonPill}>
                      {label}
                      <span className="rounded bg-white/10 px-1 text-[10px] uppercase tracking-wide">Soon</span>
                    </button>
                  ))}
                </div>
                <select id="swap-from" name="from" className={`${inputClass} mt-3`} value={fromId} onChange={(event) => { fromTouched.current = true; setFromId(event.target.value); }}>
                  <option value="">Choose</option>
                  {balances.map((row) => (
                    <option key={row.assetId} value={row.assetId}>
                      {row.symbol} · {hideBalances ? CAFE_AMOUNT : formatDisplay(row.raw, row.decimals)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="rounded-xl bg-[#1B1E23] p-4">
                <p className="text-xs text-secondary">To</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {quick.map((label) => {
                    const token = bscQuick(tokens, label, fromId);
                    return (
                      <button key={label} type="button" disabled={!token} className={`h-8 rounded-lg border px-2.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 ${token && toId === token.assetId ? "border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "border-white/10 text-secondary"}`} onClick={() => token && setToId(token.assetId)}>
                        {label}
                      </button>
                    );
                  })}
                  {soon.map((label) => (
                    <button key={label} type="button" disabled title="Soon" className={soonPill}>
                      {label}
                      <span className="rounded bg-white/10 px-1 text-[10px] uppercase tracking-wide">Soon</span>
                    </button>
                  ))}
                </div>
                <div className="mt-3">
                  <TokenCombobox variant="destination" tokens={tokens} value={toId} exclude={fromId} onChange={setToId} showPills={false} spanCard />
                </div>
              </div>
              <Field label="Amount">
                <div className="flex gap-2">
                  <input id="swap-amount" name="amount" autoComplete="off" className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
                  <button type="button" className="h-10 shrink-0 rounded-lg border border-white/10 px-3 text-sm" onClick={() => {
                    const source = balances.find((row) => row.assetId === fromId);
                    if (source) setAmount(maxSpendAmount(source.raw, source.decimals, source.symbol));
                  }}>
                    Max
                  </button>
                </div>
              </Field>
              <div className="rounded-xl border border-white/10">
                <button type="button" className="flex h-11 w-full items-center justify-between px-3 text-sm" onClick={() => setSplitOn((value) => !value)} aria-expanded={splitOn}>
                  <span>Privacy split (Split-entry)</span>
                  <span className="text-secondary">{splitOn ? "On" : "Off"}</span>
                </button>
                {splitOn ? (
                  <div className="grid gap-3 border-t border-white/10 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {[2, 3, 4, 5].map((count) => (
                        <button key={count} type="button" className={`h-8 rounded-lg border px-2.5 text-xs ${weights.length === count ? "border-emerald-400/40 bg-[#22262C] text-emerald-200" : "border-white/10 text-secondary"}`} onClick={() => { setWeights(defaultWeights(count)); setTranches([]); }}>
                          {count}
                        </button>
                      ))}
                      <span className={`tag ${Math.abs(totalPct - 100) <= 0.05 ? "border-emerald-400/40 text-ok" : "text-warn"}`}>
                        {Number.isInteger(totalPct) ? totalPct : totalPct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
                      {weights.map((weight, index) => (
                        <label key={index} className="text-xs text-muted">
                          {index + 1}
                          <PercentInput value={String(weight)} onChange={(next) => {
                            setTranches([]);
                            setWeights((current) => current.map((item, itemIndex) => itemIndex === index ? Number(next) : item));
                          }} />
                          <span className="mt-1 block"><CafeMask>{previews[index] ? `≈ ${previews[index]} ${sourceBalance?.symbol ?? ""}` : "—"}</CafeMask></span>
                        </label>
                      ))}
                    </div>
                    {tranches.length ? (
                      <p className="text-sm text-secondary">Next: Tranche {trancheIndex + 1} of {tranches.length} — {formatPretty(tranches[trancheIndex] ?? "")} {sourceBalance?.symbol ?? ""} ({weights[trancheIndex]}%)</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {splitOn && !tranches.length ? (
                <Primary type="button" onClick={prepareTranches}>Preview tranches</Primary>
              ) : (
                <Primary disabled={!address || busy} onClick={swap}>
                  {tranches.length ? `Review tranche ${trancheIndex + 1}` : "Review swap"}
                </Primary>
              )}
              {note ? <Notice tone="ok">{note}</Notice> : null}
              {error ? <Notice tone="danger">{error}</Notice> : null}
            </div>
          )}
        </section>
      </div>
      <aside className="grid gap-4 lg:sticky lg:top-24 lg:col-span-5 xl:col-span-4">
        <div className="xl:hidden">
          <PocketBalances />
        </div>
        {mode === "limit" && LIMIT_ORDERS_ENABLED ? <ActiveLimitOrders /> : (
          <section className="rounded-xl border border-line bg-surface p-5">
            <h2 className="text-base font-medium">Private swap</h2>
            <ul className="mt-4 grid gap-2 text-sm text-secondary">
              <li>Off-chain settlement inside the pocket.</li>
              <li>Refunds stay in the pocket.</li>
              <li className="text-ok">0 BSC gas.</li>
            </ul>
            {sourceBalance ? <p className="mt-4 font-mono text-sm tabular-nums"><CafeMask>{formatDisplay(sourceBalance.raw, sourceBalance.decimals)}</CafeMask> {sourceBalance.symbol} available</p> : null}
          </section>
        )}
      </aside>
    </div>
  );

  return (
    <Shell>
      {mode === "limit" && LIMIT_ORDERS_ENABLED ? <LimitOrderProvider>{workspace}</LimitOrderProvider> : workspace}
      {pending ? (
        <QuotePreview
          fromSymbol={sourceBalance?.symbol ?? ""}
          toSymbol={tokens.find((token) => token.assetId === toId)?.symbol ?? ""}
          fromDecimals={sourceBalance?.decimals}
          toDecimals={tokens.find((token) => token.assetId === toId)?.decimals}
          quote={pending}
          busy={busy}
          onCancel={() => setPending(null)}
          onConfirm={confirmSwap}
        />
      ) : null}
    </Shell>
  );
}
