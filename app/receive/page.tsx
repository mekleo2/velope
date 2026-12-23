"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount, useSendTransaction, useWriteContract } from "wagmi";
import { bsc as bscChain } from "wagmi/chains";
import { CopyButton, RefreshButton } from "@/components/feedback";
import { LocalBackupNote, useActivePocket } from "@/components/pocket-mode";
import { RequestAmount } from "@/components/request-amount";
import { QrFrame } from "@/components/qr-frame";
import { TokenCombobox } from "@/components/token-combobox";
import { TopUpCard } from "@/components/top-up";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { signAuthPayload } from "@/lib/client/erc191";
import { downloadInvoicePng, networkLabel } from "@/lib/client/invoice";
import { formatWalletError } from "@/lib/client/wallet-error";
import { chainBadges, hasBscBadge, isNativeToken, parseTokens, parseUnits, quoteOf } from "@/lib/client/pocket";
import { encodeFragment, type InvoicePayload } from "@/lib/client/suite";
import { readSession, readUnlockSignature, rememberUnlockSignature, writeSession } from "@/lib/client/session";
import { saveActiveRecord } from "@/lib/client/localPocket";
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
  const wallet = useAccount();
  const pocket = useActivePocket();
  const address = pocket.address;
  const chainId = wallet.chainId;
  const { signMessageAsync } = pocket;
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
  const [tab, setTab] = useState<"receive" | "shield" | "topup">("receive");
  const [qr, setQr] = useState("");
  const [requestEncode, setRequestEncode] = useState<string | null>(null);
  const [invoiceToken, setInvoiceToken] = useState("");
  const [invoiceAmount, setInvoiceAmount] = useState("");
  const [invoiceMemo, setInvoiceMemo] = useState("");
  const [invoiceLink, setInvoiceLink] = useState("");
  const [invoiceQr, setInvoiceQr] = useState("");
  const autoLoaded = useRef(false);

  const account = address?.toLowerCase();
  const bsc = tokens.filter((token) => token.blockchain.toLowerCase() === "bsc");
  const destinations = tokens.filter((token) => token.assetId !== assetId);
  const bscListed = hasBscBadge(quote);

  useEffect(() => {
    apiGet("/api/tokens")
      .then((payload) => setTokens(parseTokens(payload)))
      .catch((reason) => setError(messageFrom(reason)));
  }, []);

  useEffect(() => {
    if (!address) {
      setUnlocked(false);
      return;
    }
    if (pocket.mode === "local" && pocket.sessionStatus === "ready") {
      setUnlocked(true);
      return;
    }
    const session = readSession(address);
    if (session?.address === address.toLowerCase() && session.accessExpiresAt > Date.now() && (pocket.mode === "local" || readUnlockSignature())) {
      setUnlocked(true);
    }
  }, [address, pocket.mode, pocket.sessionStatus]);

  useEffect(() => {
    if (!unlocked || !account || autoLoaded.current) return;
    if (pocket.mode === "local" && !pocket.local.backupConfirmed) return;
    autoLoaded.current = true;
    void loadReceive().catch(() => undefined);
    // Load once when a stored session is already unlocked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlocked, account, pocket.mode, pocket.local.backupConfirmed]);

  async function unlock() {
    if (!address) return;
    setBusy(true);
    setError("");
    try {
      const signed = await signAuthPayload(address, (message) => signMessageAsync({ message }));
      if (pocket.mode === "external") rememberUnlockSignature(signed.raw);
      const auth = (await apiPost("/api/auth/authenticate", {
        signedData: signed.signedData,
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
      autoLoaded.current = false;
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function loadReceive() {
    if (!account) throw new Error("Unlock the pocket first.");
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
        const message = result.message || "The receive quote was not verified, so no address is shown.";
        setError(message);
        throw new Error(message);
      }
      setQuote(result.quote);
      setNote(
        bscListed || hasBscBadge(result.quote)
          ? "This is one shared EVM address. BSC is included only because 1Click returned it."
          : "No BSC badge was returned. Use a one-time self-shield below for BSC. Do not invent a BSC address.",
      );
    } catch (reason) {
      const message = messageFrom(reason);
      setError(message);
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }

  async function shield() {
    if (!address || !account) return;
    if (!wallet.address) {
      setError("Connect a wallet to send the self-shield. That deposit stays public on BSC. The pocket only receives it.");
      return;
    }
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
            chainId: bscChain.id,
            to: depositAddress as `0x${string}`,
            value: BigInt(smallest),
          })
        : await writeContractAsync({
            chain: bscChain,
            chainId: bscChain.id,
            abi: erc20Transfer,
            address: token.contractAddress as `0x${string}`,
            functionName: "transfer",
            args: [depositAddress as `0x${string}`, BigInt(smallest)],
          });
      await apiPost("/api/deposit", { txHash, depositAddress });
      await saveActiveRecord(pocket.mode, account, {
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
      setNote(`Deposit submitted. BSC tx ${txHash}. This self-shield remains visible on BSC.`);
    } catch (reason) {
      setError(formatWalletError(reason));
    } finally {
      setBusy(false);
    }
  }

  const badges = chainBadges(quote);
  const bscReceive = badges.find((badge) => {
    const name = badge.blockchain.toLowerCase();
    return name === "bsc" || name === "bnb";
  });
  const canTopUp = pocket.mode === "local" && pocket.local.unlocked && Boolean(bscReceive?.address);

  useEffect(() => {
    if (tab === "topup" && !canTopUp) setTab("receive");
  }, [tab, canTopUp]);
  const evmNames = new Set(["eth", "ethereum", "base", "arb", "arbitrum", "bsc", "op", "optimism", "polygon", "pol", "avax", "scroll", "linea"]);
  const evmBadges = badges.filter((badge) => evmNames.has(badge.blockchain.toLowerCase()));
  const shared = evmBadges[0] ?? badges[0];
  const chainRank = (name: string) => {
    const normalized = name.toLowerCase();
    if (normalized === "bsc" || normalized === "bnb") return 0;
    if (normalized === "eth" || normalized === "ethereum") return 1;
    if (normalized === "base") return 2;
    if (normalized === "arb" || normalized === "arbitrum") return 3;
    return 9;
  };
  const sharedChains = (shared
    ? badges.filter((badge) => badge.address.toLowerCase() === shared.address.toLowerCase())
    : []
  ).slice().sort((left, right) => chainRank(left.blockchain) - chainRank(right.blockchain) || left.blockchain.localeCompare(right.blockchain));

  useEffect(() => {
    const value = requestEncode || shared?.address;
    if (!value) return;
    let active = true;
    import("qrcode")
      .then((QR) => QR.toString(value, { type: "svg", margin: 1, width: 180 }))
      .then((svg) => {
        if (active) setQr(svg);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [shared?.address, requestEncode]);

  async function createInvoice() {
    if (!shared) {
      setError("Load the shared receive address first.");
      return;
    }
    const token = tokens.find((entry) => entry.assetId === invoiceToken);
    const payload: InvoicePayload = {
      kind: "invoice",
      token: token?.assetId ?? "",
      symbol: token?.symbol ?? "Any token",
      amount: invoiceAmount.trim(),
      memo: invoiceMemo.trim(),
      address: shared.address,
      chains: sharedChains.map((badge) => badge.blockchain),
      network: token ? networkLabel(token.blockchain) : "Shared EVM",
      blockchain: token?.blockchain ?? "",
    };
    const link = `${window.location.origin}/pay#${encodeFragment(payload)}`;
    setInvoiceLink(link);
    const QR = await import("qrcode");
    setInvoiceQr(await QR.toString(link, { type: "svg", margin: 1, width: 220 }));
  }

  async function downloadInvoiceCard() {
    if (!invoiceLink || !shared) return;
    const token = tokens.find((entry) => entry.assetId === invoiceToken);
    await downloadInvoicePng({
      link: invoiceLink,
      amount: invoiceAmount.trim(),
      symbol: token?.symbol ?? "Any token",
      network: token ? networkLabel(token.blockchain) : "Shared EVM",
      memo: invoiceMemo.trim(),
      address: shared.address,
    });
  }

  return (
    <Shell>
      <div className="grid gap-4">
        {pocket.mode === "local" && pocket.sessionStatus === "failed" ? (
          <Card title="Pocket session">
            <p className="text-sm text-muted">The private pocket is open on this device, but the session did not start.</p>
            {error ? <Notice tone="danger">{error}</Notice> : null}
            <Primary onClick={() => pocket.retrySession()}>Retry session</Primary>
          </Card>
        ) : pocket.mode === "local" && pocket.sessionStatus === "opening" ? (
          <p className="text-sm text-muted">Opening the pocket session…</p>
        ) : unlocked ? (
          <p className="w-fit rounded-full border border-ok/40 bg-surface px-3 py-2 text-sm text-ok">Pocket unlocked</p>
        ) : pocket.mode === "local" || (pocket.local.saved && !pocket.local.unlocked) ? null : (
        <Card title="Unlock the pocket">
          <p className="text-sm text-muted">
            One off-chain signature proves this wallet owns the pocket. No BSC gas, and no NEAR wallet.
          </p>
          <Primary disabled={!address || busy} onClick={unlock}>
            Sign to unlock
          </Primary>
        </Card>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`min-h-11 rounded-full px-4 text-sm ${tab === "receive" ? "bg-accent text-accent-ink" : "border border-line"}`} onClick={() => setTab("receive")}>
            Receive from others
          </button>
          <button type="button" className={`min-h-11 rounded-full px-4 text-sm ${tab === "shield" ? "bg-accent text-accent-ink" : "border border-line"}`} onClick={() => setTab("shield")}>
            Self-shield
          </button>
          {canTopUp ? (
            <button type="button" className={`min-h-11 rounded-full px-4 text-sm ${tab === "topup" ? "bg-accent text-accent-ink" : "border border-line"}`} onClick={() => setTab("topup")}>
              Top up from wallet
            </button>
          ) : null}
        </div>
        {tab === "topup" && canTopUp && bscReceive ? (
          <TopUpCard depositAddress={bscReceive.address as `0x${string}`} pocketAddress={address ?? pocket.local.address ?? ""} tokens={tokens} />
        ) : tab === "receive" ? (
        <>
        <Card title="Shared EVM Receive Address">
          {pocket.mode === "local" && !pocket.local.backupConfirmed ? <LocalBackupNote /> : (
          <>
          <p className="text-sm text-muted">
            BSC · ETH · Base · Arbitrum · and every other EVM chain 1Click returns on this address.
            It is not labeled as only your BSC address.
          </p>
          {shared ? (
            <QrFrame svg={qr}>
              <p className="max-w-md break-all font-mono text-sm">{shared.address}</p>
              <p className="text-sm text-muted">{sharedChains.map((badge) => badge.blockchain.toUpperCase()).join(" · ") || "Shared EVM"}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <CopyButton value={shared.address} />
                <RefreshButton onRefresh={loadReceive} />
              </div>
            </QrFrame>
          ) : (
            <>
              <Primary disabled={!account || busy} onClick={() => void loadReceive().catch(() => undefined)}>
                Load receive address
              </Primary>
              <Notice>No chain badges yet. If BSC is absent after loading, use Self-shield.</Notice>
            </>
          )}
          {bscReceive?.address ? (
            <RequestAmount
              address={bscReceive.address}
              onEncode={(payload) => setRequestEncode(payload)}
            />
          ) : null}
          {badges.length > 0 ? (
            <details className="rounded-xl border border-line p-3">
              <summary className="cursor-pointer text-sm">All supported networks ({badges.length})</summary>
              <ul className="mt-3 grid gap-2">
                {badges.map((badge) => (
                  <li key={`${badge.blockchain}-${badge.address}`} className="text-sm">
                    <span className="uppercase text-muted">{badge.blockchain}</span>
                    <div className="break-all font-mono text-xs">{badge.address}</div>
                    {badge.memo ? <div className="text-muted">Memo {badge.memo}</div> : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {!bscListed && quote ? (
            <Notice>BSC was not in chainDepositAddresses. Inbound BSC funding uses a one-time quote, not a made-up badge.</Notice>
          ) : null}
          </>
          )}
        </Card>
        <Card title="Create Private Invoice Link">
          <Field label="Invoice token">
            <TokenCombobox tokens={tokens} value={invoiceToken} onChange={setInvoiceToken} />
          </Field>
          <Field label="Exact amount, optional">
            <input className={inputClass} value={invoiceAmount} onChange={(event) => setInvoiceAmount(event.target.value)} />
          </Field>
          <Field label="Memo, stays in the link fragment">
            <input className={`${inputClass} discreet`} value={invoiceMemo} onChange={(event) => setInvoiceMemo(event.target.value)} />
          </Field>
          <Primary type="button" onClick={createInvoice}>
            Create Private Invoice Link
          </Primary>
          {invoiceLink ? (
            <QrFrame svg={invoiceQr}>
              <p className="max-w-md break-all text-xs">{invoiceLink}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <CopyButton value={invoiceLink}>Copy link</CopyButton>
                <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={downloadInvoiceCard}>
                  Download QR card
                </button>
              </div>
            </QrFrame>
          ) : null}
        </Card>
        </>
        ) : (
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
        )}
        {note ? <Notice tone="ok">{note}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>
    </Shell>
  );
}
