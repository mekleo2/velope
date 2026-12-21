"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { LimitOrders } from "@/components/limit-orders";
import { QuotePreview } from "@/components/quote-preview";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { formatDisplay, formatUnits, parseBalances, parseTokens, parseUnits, pinnedBscTokens, pollStatus, quoteOf, requestBalanceRefresh, signIntent, spendableBalances, BALANCE_REFRESH, type PocketBalance } from "@/lib/client/pocket";
import { defaultWeights, splitAmounts } from "@/lib/client/split";
import { readUnlockSignature } from "@/lib/client/session";
import { saveActivity } from "@/lib/client/vault";

import type { QuoteEnvelope, TokenInfo } from "@/lib/types";

export default function SwapPage() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [balances, setBalances] = useState<PocketBalance[]>([]);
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

  useEffect(() => {
    if (!address) return;
    let active = true;
    ensureSession(address.toLowerCase())
      .then(async (session) => {
        if (!session) throw new Error("Unlock the pocket first.");
        const [tokenPayload, balancePayload] = await Promise.all([
          apiGet("/api/tokens"),
          apiGet("/api/balances", session),
        ]);
        if (!active) return;
        const nextTokens = parseTokens(tokenPayload);
        setTokens(nextTokens);
        setBalances(spendableBalances(parseBalances(balancePayload, nextTokens)));
      })
      .catch((reason) => {
        if (active) setError(messageFrom(reason));
      });
    return () => {
      active = false;
    };
  }, [address]);

  useEffect(() => {
    function onRefresh() {
      if (!address) return;
      ensureSession(address.toLowerCase()).then(async (session) => {
        if (!session) return;
        const [tokenPayload, balancePayload] = await Promise.all([apiGet("/api/tokens"), apiGet("/api/balances", session)]);
        const nextTokens = parseTokens(tokenPayload);
        setTokens(nextTokens);
        setBalances(spendableBalances(parseBalances(balancePayload, nextTokens)));
      }).catch(() => undefined);
    }
    window.addEventListener(BALANCE_REFRESH, onRefresh);
    return () => window.removeEventListener(BALANCE_REFRESH, onRefresh);
  }, [address]);

  const destinations = pinnedBscTokens(tokens);

  async function swap() {
    if (!address) return;
    const from = balances.find((row) => row.assetId === fromId);
    const to = tokens.find((token) => token.assetId === toId);
    if (!from || !to) {
      setError("Choose a pocket asset and a BSC asset.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      const spend = tranches.length ? tranches[trancheIndex] ?? "" : amount;
      spendRef.current = spend;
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
      await signIntent({ depositAddress: pending.quote.depositAddress, signer: address, signMessageAsync });
      const status = await pollStatus(pending.quote.depositAddress, pending.quote.depositMemo);
      const signature = readUnlockSignature();
      if (signature) {
        await saveActivity(signature, address.toLowerCase(), {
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
      }
      setPending(null);
      requestBalanceRefresh();
      const next = trancheIndex + 1;
      if (tranches.length && next < tranches.length) {
        setTrancheIndex(next);
        setNote(`Tranche ${trancheIndex + 1} of ${tranches.length} signed. Review the next one.`);
      } else {
        setAmount("");
        setFromId("");
        setToId("");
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

  return (
    <Shell>
      <div className="grid gap-4">
        <Card title="Private swap">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`min-h-11 rounded-full px-4 text-sm ${mode === "market" ? "bg-accent text-accent-ink" : "border border-line"}`} onClick={() => setMode("market")}>
            Market Swap
          </button>
          <button type="button" className={`min-h-11 rounded-full px-4 text-sm ${mode === "limit" ? "bg-accent text-accent-ink" : "border border-line"}`} onClick={() => setMode("limit")}>
            Limit Orders
          </button>
        </div>
        {mode === "limit" ? <LimitOrders /> : null}
        {mode === "market" ? (
        <>
        <p className="text-sm text-muted">
          Rebalance assets already in the pocket. Refunds stay in the pocket. One signature, zero BSC gas.
        </p>
        <Field label="From">
          <select className={inputClass} value={fromId} onChange={(event) => setFromId(event.target.value)}>
            <option value="">Choose</option>
            {balances.map((row) => (
              <option key={row.assetId} value={row.assetId}>
                {row.symbol} · {formatDisplay(row.raw, row.decimals)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="To">
          <select className={inputClass} value={toId} onChange={(event) => setToId(event.target.value)}>
            <option value="">Choose</option>
            {destinations.filter((token) => token.assetId !== fromId).map((token) => (
              <option key={token.assetId} value={token.assetId}>
                {token.symbol} · {token.blockchain}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Amount">
          <div className="flex gap-2">
            <input className={`${inputClass} discreet`} value={amount} onChange={(event) => setAmount(event.target.value)} />
            <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => {
              const source = balances.find((row) => row.assetId === fromId);
              if (source) setAmount(formatUnits(source.raw, source.decimals));
            }}>
              Max
            </button>
          </div>
        </Field>
        <button type="button" className={`min-h-11 rounded-full border px-3 text-sm ${splitOn ? "border-accent bg-accent text-accent-ink" : "border-line"}`} onClick={() => setSplitOn((value) => !value)}>
              Split-entry
            </button>
            {splitOn ? (
              <div className="grid gap-2 rounded-xl border border-line p-3">
                <div className="flex flex-wrap gap-2">
                  {[2, 3, 4, 5].map((count) => (
                    <button key={count} type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => setWeights(defaultWeights(count))}>
                      {count}
                    </button>
                  ))}
                </div>
                {weights.map((weight, index) => (
                  <Field key={index} label={`Tranche ${index + 1} %`}>
                    <input className={inputClass} value={String(weight)} onChange={(event) => setWeights((current) => current.map((item, itemIndex) => itemIndex === index ? Number(event.target.value) : item))} />
                  </Field>
                ))}
                <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => {
                  try {
                    const source = balances.find((row) => row.assetId === fromId);
                    if (!source) throw new Error("Choose the pocket asset first.");
                    setTranches(splitAmounts(amount, weights, source.decimals));
                    setTrancheIndex(0);
                  } catch (reason) {
                    setError(messageFrom(reason));
                  }
                }}>
                  Prepare tranches
                </button>
                {tranches.length ? <p className="text-sm text-muted">Next signature is tranche {trancheIndex + 1} of {tranches.length}: {tranches[trancheIndex]}</p> : null}
              </div>
            ) : null}
        <Primary disabled={!address || busy} onClick={swap}>
          {tranches.length ? `Review tranche ${trancheIndex + 1}` : "Review swap"}
        </Primary>
        {note ? <Notice tone="ok">{note}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        </>
        ) : null}
      </Card>
      </div>
      {pending ? (
        <QuotePreview
          fromSymbol={balances.find((row) => row.assetId === fromId)?.symbol ?? ""}
          toSymbol={tokens.find((token) => token.assetId === toId)?.symbol ?? ""}
          quote={pending}
          busy={busy}
          onCancel={() => setPending(null)}
          onConfirm={confirmSwap}
        />
      ) : null}
    </Shell>
  );
}
