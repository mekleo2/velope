"use client";

import { useEffect, useState } from "react";
import { useAccount, useSendTransaction, useSignMessage, useWriteContract } from "wagmi";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { buildAuthPayload, normalizeErc191Signature } from "@/lib/client/erc191";
import { chainBadges, hasBscBadge, isNativeToken, parseTokens, parseUnits, quoteOf } from "@/lib/client/pocket";
import { readUnlockSignature, rememberUnlockSignature, writeSession } from "@/lib/client/session";
import { saveActivity } from "@/lib/client/vault";
import type { QuoteEnvelope, TokenInfo } from "@/lib/types";

const erc20Transfer = [
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export default function ReceivePage() {
  const { address, chainId } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { sendTransactionAsync } = useSendTransaction();
  const { writeContractAsync } = useWriteContract();
  const [unlocked, setUnlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [quote, setQuote] = useState<QuoteEnvelope | null>(null);
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [assetId, setAssetId] = useState("");
  const [destId, setDestId] = useState("");
  const [amount, setAmount] = useState("");

  const account = address?.toLowerCase();
  const bsc = tokens.filter((token) => token.blockchain.toLowerCase() === "bsc");
  const destinations = tokens.filter((token) => token.assetId !== assetId);
  const bscListed = hasBscBadge(quote);

  useEffect(() => {
    apiGet("/api/tokens")
      .then((payload) => setTokens(parseTokens(payload)))
      .catch((reason) => setError(messageFrom(reason)));
  }, []);

  async function unlock() {
    if (!address) return;
    setBusy(true);
    setError("");
    try {
      const payload = buildAuthPayload(address);
      const signatureHex = await signMessageAsync({ message: payload });
      const normalized = normalizeErc191Signature(signatureHex);
      rememberUnlockSignature(normalized.raw);
      const auth = (await apiPost("/api/auth/authenticate", {
        signedData: { standard: "erc191", payload, signature: normalized.signature },
      })) as { accessToken: string; refreshToken: string; expiresIn: number; refreshExpiresIn: number };
      writeSession({
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
        accessExpiresAt: Date.now() + auth.expiresIn * 1000,
        refreshExpiresAt: Date.now() + auth.refreshExpiresIn * 1000,
        address: address.toLowerCase(),
      });
      setUnlocked(true);
      setNote("Pocket unlocked. The signature stays in this browser session.");
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function loadReceive() {
    if (!account) return;
    setBusy(true);
    setError("");
    try {
      const session = await ensureSession(account);
      if (!session) throw new Error("Unlock the pocket first.");
      const result = (await apiPost("/api/receive", { account }, session)) as {
        verified?: boolean;
        quote?: QuoteEnvelope;
        message?: string;
      };
      if (!result.verified || !result.quote) {
        setQuote(null);
        setError(result.message || "The receive quote was not verified, so no address is shown.");
        return;
      }
      setQuote(result.quote);
      setNote(
        bscListed || hasBscBadge(result.quote)
          ? "This is one shared EVM address. BSC is included only because 1Click returned it."
          : "No BSC badge was returned. Use a one-time self-shield below for BSC. Do not invent a BSC address.",
      );
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function shield() {
    if (!address || !account) return;
    if (chainId !== 56) {
      setError("Switch the wallet to BSC Mainnet before a self-shield deposit.");
      return;
    }
    const token = tokens.find((entry) => entry.assetId === assetId);
    const destination = tokens.find((entry) => entry.assetId === destId);
    if (!token || !destination) {
      setError("Choose a BSC token and the pocket asset to receive.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const session = await ensureSession(account);
      if (!session) throw new Error("Unlock the pocket before shielding.");
      const smallest = parseUnits(amount, token.decimals);
      const quoted = await apiPost("/api/quote", {
        kind: "shield",
        account,
        originAsset: token.assetId,
        destinationAsset: destination.assetId,
        amount: smallest,
        slippageTolerance: 100,
      });
      const envelope = quoteOf(quoted);
      const depositAddress = envelope?.quote?.depositAddress;
      if (!depositAddress) throw new Error("Verified quote did not include a deposit address.");
      const txHash = isNativeToken(token)
        ? await sendTransactionAsync({
            to: depositAddress as `0x${string}`,
            value: BigInt(smallest),
            chainId: 56,
          })
        : await writeContractAsync({
            abi: erc20Transfer,
            address: token.contractAddress as `0x${string}`,
            functionName: "transfer",
            args: [depositAddress as `0x${string}`, BigInt(smallest)],
            chainId: 56,
          });
      await apiPost("/api/deposit", { txHash, depositAddress });
      const signature = readUnlockSignature();
      if (signature) {
        await saveActivity(signature, account, {
          id: crypto.randomUUID(),
          kind: "shield",
          createdAt: new Date().toISOString(),
          memo: "Self-shield from the connected wallet",
          amount,
          symbol: token.symbol,
          assetId: token.assetId,
          depositAddress,
          txHash,
          status: "PENDING_DEPOSIT",
          signedQuote: envelope ?? undefined,
        });
      }
      setNote(`Deposit submitted. BSC tx ${txHash}. This self-shield remains visible on BSC.`);
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  const badges = chainBadges(quote);

  return (
    <Shell>
      <div className="grid gap-4">
        <Card title="Unlock the pocket">
          <p className="text-sm text-muted">
            One off-chain signature proves this wallet owns the pocket. No BSC gas, and no NEAR wallet.
          </p>
          <Primary disabled={!address || busy} onClick={unlock}>
            {unlocked ? "Unlocked" : "Sign to unlock"}
          </Primary>
        </Card>
        <Card title="Shared EVM Receive Address">
          <p className="text-sm text-muted">
            For clients, exchanges, and invoices. Ethereum, Arbitrum, Base, and any other chain in the
            response share this address. It is not labeled as your BSC address.
          </p>
          <Primary disabled={!account || busy} onClick={loadReceive}>
            Load receive address
          </Primary>
          {badges.length > 0 ? (
            <ul className="grid gap-2">
              {badges.map((badge) => (
                <li key={`${badge.blockchain}-${badge.address}`} className="rounded-xl border border-line bg-bg p-3">
                  <div className="text-xs uppercase tracking-wide text-muted">{badge.blockchain}</div>
                  <div className="mt-1 break-all font-mono text-sm">{badge.address}</div>
                  {badge.memo ? <div className="mt-1 text-sm text-muted">Memo {badge.memo}</div> : null}
                </li>
              ))}
            </ul>
          ) : (
            <Notice>No chain badges yet. If BSC is absent after loading, use the self-shield card.</Notice>
          )}
          {!bscListed && quote ? (
            <Notice>
              BSC was not in chainDepositAddresses. Inbound BSC funding uses a one-time quote, not a
              made-up badge.
            </Notice>
          ) : null}
        </Card>
        <Card title="Self-shield from this wallet">
          <p className="text-sm text-muted">
            A fresh one-time quote keeps repeated top-ups off the shared receive address. Refunds go
            back to this wallet if the deposit fails. The BSC transfer stays public.
          </p>
          <Field label="BSC token">
            <select className={inputClass} value={assetId} onChange={(event) => setAssetId(event.target.value)}>
              <option value="">Choose</option>
              {bsc.map((token) => (
                <option key={token.assetId} value={token.assetId}>
                  {token.symbol}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Pocket asset to receive">
            <select className={inputClass} value={destId} onChange={(event) => setDestId(event.target.value)}>
              <option value="">Choose</option>
              {destinations.map((token) => (
                <option key={token.assetId} value={token.assetId}>
                  {token.symbol} · {token.blockchain}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Amount">
            <input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
          </Field>
          <Primary disabled={!address || busy} onClick={shield}>
            Shield into the pocket
          </Primary>
          <Notice>If the bridge minimum is higher, the error is shown here instead of a failed silent send.</Notice>
        </Card>
        {note ? <Notice tone="ok">{note}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>
    </Shell>
  );
}
