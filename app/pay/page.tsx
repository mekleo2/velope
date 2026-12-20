"use client";

import { useEffect, useState } from "react";
import { isAddress } from "viem";
import { useAccount, useSignMessage } from "wagmi";
import { PocketBalances } from "@/components/balances";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { formatUnits, parseBalances, parseTokens, parseUnits, pinnedBscTokens, pollStatus, quoteOf, signIntent, spendableBalances, type PocketBalance } from "@/lib/client/pocket";
import { readUnlockSignature } from "@/lib/client/session";
import { saveActivity } from "@/lib/client/vault";
import type { TokenInfo } from "@/lib/types";

type Row = { address: string; amount: string; memo: string; state: string };

const empty = (): Row => ({ address: "", amount: "", memo: "", state: "" });

export default function PayPage() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [balances, setBalances] = useState<PocketBalance[]>([]);
  const [fromId, setFromId] = useState("");
  const [destId, setDestId] = useState("");
  const [rows, setRows] = useState<Row[]>([empty()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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

  function update(index: number, patch: Partial<Row>) {
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  async function payAll() {
    if (!address) return;
    const from = balances.find((row) => row.assetId === fromId);
    const dest = tokens.find((token) => token.assetId === destId);
    if (!from || !dest) {
      setError("Choose the pocket asset and the BSC asset the recipient should get.");
      return;
    }
    if (rows.length > 10) {
      setError("The payout queue is capped at 10 signatures.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index]!;
        if (!isAddress(row.address)) throw new Error(`Row ${index + 1} needs a BSC address.`);
        update(index, { state: "Quoting" });
        const quoted = await apiPost("/api/quote", {
          kind: "payout",
          account: address.toLowerCase(),
          originAsset: from.assetId,
          destinationAsset: dest.assetId,
          amount: parseUnits(row.amount, from.decimals),
          payoutTo: row.address,
          slippageTolerance: 100,
        });
        const envelope = quoteOf(quoted);
        const depositAddress = envelope?.quote?.depositAddress;
        if (!depositAddress) throw new Error("Verified quote did not include a deposit address.");
        update(index, { state: "Waiting for signature" });
        await signIntent({ depositAddress, signer: address, signMessageAsync });
        const status = await pollStatus(depositAddress, envelope?.quote?.depositMemo);
        const payload = status?.statusPayload as {
          status?: string;
          swapDetails?: { destinationChainTxHashes?: Array<{ hash?: string }> };
        };
        const txHash = payload?.swapDetails?.destinationChainTxHashes?.find((item) => item.hash?.startsWith("0x"))?.hash;
        const signature = readUnlockSignature();
        if (signature) {
          await saveActivity(signature, address.toLowerCase(), {
            id: crypto.randomUUID(),
            kind: "payout",
            createdAt: new Date().toISOString(),
            memo: row.memo,
            amount: row.amount,
            symbol: from.symbol,
            assetId: from.assetId,
            counterparty: row.address.toLowerCase(),
            depositAddress,
            txHash,
            status: payload?.status ?? "PROCESSING",
            signedQuote: envelope ?? undefined,
            statusPayload: status,
          });
        }
        update(index, { state: payload?.status ?? "Submitted" });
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
      <PocketBalances />
      <Card title="Pay out on BSC">
        <p className="text-sm text-muted">
          Each recipient is a separate signature, up to 10. Recipients do not see each other or the
          remaining pocket. Refunds stay in the pocket, not on BSC. Your main wallet should not appear
          as the sender of the payout.
        </p>
        <Field label="Pocket asset">
          <select className={inputClass} value={fromId} onChange={(event) => setFromId(event.target.value)}>
            <option value="">Choose</option>
            {balances.map((row) => (
              <option key={row.assetId} value={row.assetId}>
                {row.symbol} · {formatUnits(row.raw, row.decimals)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="BSC asset the recipient receives">
          <select className={inputClass} value={destId} onChange={(event) => setDestId(event.target.value)}>
            <option value="">Choose</option>
            {pinnedBscTokens(tokens).map((token) => (
              <option key={token.assetId} value={token.assetId}>
                {token.symbol}
              </option>
            ))}
          </select>
        </Field>
        {rows.map((row, index) => (
          <div key={index} className="grid gap-2 rounded-xl border border-line p-3">
            <Field label={`Recipient ${index + 1}`}>
              <input className={inputClass} value={row.address} onChange={(event) => update(index, { address: event.target.value })} placeholder="0x…" />
            </Field>
            <Field label="Amount">
              <input className={inputClass} value={row.amount} onChange={(event) => update(index, { amount: event.target.value })} />
            </Field>
            <Field label="Memo, stored only on this device">
              <input className={inputClass} value={row.memo} onChange={(event) => update(index, { memo: event.target.value })} />
            </Field>
            {row.state ? <Notice>{row.state}</Notice> : null}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="min-h-11 rounded-full border border-line px-4"
            disabled={rows.length >= 10}
            onClick={() => setRows((current) => [...current, empty()])}
          >
            Add recipient
          </button>
          <Primary disabled={!address || busy} onClick={payAll}>
            Sign payouts
          </Primary>
        </div>
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </Card>
      </div>
    </Shell>
  );
}
