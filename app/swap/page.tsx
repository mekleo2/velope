"use client";

import { useEffect, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { PocketBalances } from "@/components/balances";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { formatUnits, parseBalances, parseTokens, parseUnits, pinnedBscTokens, pollStatus, quoteOf, signIntent, spendableBalances, type PocketBalance } from "@/lib/client/pocket";
import { readUnlockSignature } from "@/lib/client/session";
import { saveActivity } from "@/lib/client/vault";
import type { TokenInfo } from "@/lib/types";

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
      await signIntent({
        depositAddress,
        signer: address,
        signMessageAsync,
      });
      const status = await pollStatus(depositAddress, envelope?.quote?.depositMemo);
      const signature = readUnlockSignature();
      if (signature) {
        await saveActivity(signature, address.toLowerCase(), {
          id: crypto.randomUUID(),
          kind: "swap",
          createdAt: new Date().toISOString(),
          memo: "Private rebalance",
          amount,
          symbol: `${from.symbol} to ${to.symbol}`,
          assetId: from.assetId,
          depositAddress,
          status: String((status?.statusPayload as { status?: string } | undefined)?.status ?? "PROCESSING"),
          signedQuote: envelope ?? undefined,
          statusPayload: status,
        });
      }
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
        <PocketBalances />
        <Card title="Private swap">
        <p className="text-sm text-muted">
          Rebalance assets already in the pocket. Refunds stay in the pocket. One signature, zero BSC gas.
        </p>
        <Field label="From">
          <select className={inputClass} value={fromId} onChange={(event) => setFromId(event.target.value)}>
            <option value="">Choose</option>
            {balances.map((row) => (
              <option key={row.assetId} value={row.assetId}>
                {row.symbol} · {formatUnits(row.raw, row.decimals)}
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
          <input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Primary disabled={!address || busy} onClick={swap}>
          Sign swap
        </Primary>
        {note ? <Notice tone="ok">{note}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </Card>
      </div>
    </Shell>
  );
}
