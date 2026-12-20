"use client";

import { useEffect, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { QuotePreview } from "@/components/quote-preview";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { formatDisplay, formatUnits, parseBalances, parseTokens, parseUnits, pinnedBscTokens, pollStatus, quoteOf, requestBalanceRefresh, signIntent, spendableBalances, BALANCE_REFRESH, type PocketBalance } from "@/lib/client/pocket";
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
      const quoted = await apiPost("/api/quote", {
        kind: "swap",
        account: address.toLowerCase(),
        originAsset: from.assetId,
        destinationAsset: to.assetId,
        amount: parseUnits(amount, from.decimals),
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
          memo: "Private rebalance",
          amount,
          symbol: `${source.symbol} to ${target.symbol}`,
          assetId: source.assetId,
          depositAddress: pending.quote.depositAddress,
          status: String((status?.statusPayload as { status?: string } | undefined)?.status ?? "PROCESSING"),
          signedQuote: pending,
          statusPayload: status,
        });
      }
      setPending(null);
      setAmount("");
      setFromId("");
      setToId("");
      requestBalanceRefresh();
      setNote("Swap submitted inside the pocket. No BSC transaction was broadcast.");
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
        <Primary disabled={!address || busy} onClick={swap}>
          Review swap
        </Primary>
        {note ? <Notice tone="ok">{note}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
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
