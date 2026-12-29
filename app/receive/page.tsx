"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount, useSendTransaction, useWriteContract } from "wagmi";
import { bsc as bscChain } from "wagmi/chains";
import { CopyButton, RefreshButton, copyText } from "@/components/feedback";
import { LocalBackupPanel, useActivePocket } from "@/components/pocket-mode";
import { CafeMask } from "@/components/discreet";
import { PocketBalances } from "@/components/balances";
import { usePocketBalances } from "@/components/balance-store";
import { RequestAmount } from "@/components/request-amount";
import { PocketAssetPicker, SourceNetworkPicker, orderedBscTokens } from "@/components/one-click-networks";
import { QrFrame } from "@/components/qr-frame";
import { TopUpCard } from "@/components/top-up";
import { Card, Field, Notice, Primary, Segmented, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { signAuthPayload } from "@/lib/client/erc191";
import { formatWalletError } from "@/lib/client/wallet-error";
import { chainBadges, hasBscBadge, isNativeToken, parseTokens, parseUnits, quoteOf } from "@/lib/client/pocket";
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

function NetworkCopy({ blockchain, address, memo }: { blockchain: string; address: string; memo?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="w-full rounded-lg border border-white/10 bg-surface px-2 py-1.5 text-left"
      onClick={() => {
        void copyText(address).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      <span className="block text-[11px] uppercase tracking-wide text-muted">{blockchain}</span>
      <span className="block truncate font-mono text-xs">{copied ? "Copied" : address}</span>
      {memo ? <span className="block truncate text-[11px] text-muted">Memo {memo}</span> : null}
    </button>
  );
}

export default function ReceivePage() {
  const wallet = useAccount();
  const pocket = useActivePocket();
  const address = pocket.address;
  const chainId = wallet.chainId;
  const { signMessageAsync } = pocket;
  const { sendTransactionAsync } = useSendTransaction();
  const { writeContractAsync } = useWriteContract();
  const { deposit, rememberDeposit } = usePocketBalances();
  const cachedDeposit = deposit && address && deposit.account === address.toLowerCase() ? deposit : null;
  const [unlocked, setUnlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [quote, setQuote] = useState<QuoteEnvelope | null>(cachedDeposit?.quote ?? null);
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [assetId, setAssetId] = useState("");
  const [destId, setDestId] = useState("");
  const [amount, setAmount] = useState("");
  const [tab, setTab] = useState<"receive" | "shield" | "topup">("receive");
  const [rail, setRail] = useState<"private" | "bsc" | "shield">("private");
  const [qr, setQr] = useState(cachedDeposit?.qr ?? "");
  const [requestEncode, setRequestEncode] = useState<string | null>(null);
  const autoLoaded = useRef(false);
  const assetTouched = useRef(false);
  const destTouched = useRef(false);

  const account = address?.toLowerCase();
  const bsc = orderedBscTokens(tokens);
  const bscListed = hasBscBadge(quote);

  useEffect(() => {
    apiGet("/api/tokens")
      .then((payload) => setTokens(parseTokens(payload)))
      .catch((reason) => setError(messageFrom(reason)));
  }, []);

  useEffect(() => {
    if (!address) {
      setQuote(null);
      setQr("");
      autoLoaded.current = false;
      return;
    }
    const id = address.toLowerCase();
    if (deposit?.account === id) {
      setQuote((current) => current ?? deposit.quote);
      if (deposit.qr) setQr((current) => current || deposit.qr);
      return;
    }
    setQuote(null);
    setQr("");
  }, [address, deposit]);

  useEffect(() => {
    const list = orderedBscTokens(tokens);
    if (!list.length || assetTouched.current) return;
    const usdt = list.find((token) => token.symbol.toUpperCase() === "USDT") ?? list[0];
    setAssetId((current) => (current && list.some((token) => token.assetId === current) ? current : usdt.assetId));
  }, [tokens]);

  useEffect(() => {
    if (!assetId || !tokens.length) return;
    const list = orderedBscTokens(tokens);
    const source = tokens.find((token) => token.assetId === assetId);
    const matched = source ? list.find((token) => token.symbol.toUpperCase() === source.symbol.toUpperCase()) : null;
    const fallback = list.find((token) => token.symbol.toUpperCase() === "USDT") ?? list[0];
    const next = matched ?? fallback;
    if (!next) return;
    setDestId((current) => {
      if (destTouched.current) {
        const chosen = list.find((token) => token.assetId === current);
        if (chosen) return current;
      }
      return next.assetId;
    });
  }, [assetId, tokens]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "topup") setTab("topup");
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
    if (pocket.mode === "local" && pocket.sessionStatus !== "ready") return;
    if (pocket.mode === "local" && !pocket.local.backupConfirmed) return;
    autoLoaded.current = true;
    void loadReceive().catch(() => undefined);
    // Load once the pocket session is actually ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlocked, account, pocket.mode, pocket.sessionStatus, pocket.local.backupConfirmed]);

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
    if (!account) return;
    if (pocket.mode === "local" && pocket.sessionStatus !== "ready") {
      autoLoaded.current = false;
      return;
    }
    setBusy(true);
    setError("");
    try {
      const session = await ensureSession(account);
      if (!session) {
        autoLoaded.current = false;
        if (pocket.sessionStatus === "failed") setError("Unlock the pocket first.");
        return;
      }
      const result = (await apiPost("/api/receive", { account }, session)) as {
        verified?: boolean;
        quote?: QuoteEnvelope;
        message?: string;
      };
      if (!result.verified || !result.quote) {
        const message = result.message || "The receive quote was not verified, so no address is shown.";
        setError(message);
        throw new Error(message);
      }
      setQuote(result.quote);
      rememberDeposit(account, result.quote);
      setNote(
        bscListed || hasBscBadge(result.quote)
          ? ""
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
  const evmNames = new Set(["eth", "ethereum", "base", "arb", "arbitrum", "bsc", "op", "optimism", "polygon", "pol", "avax", "scroll", "linea"]);
  const evmBadges = badges.filter((badge) => evmNames.has(badge.blockchain.toLowerCase()));
  const shared = evmBadges[0] ?? badges[0];

  useEffect(() => {
    const value = requestEncode || shared?.address;
    if (!value) return;
    let active = true;
    import("qrcode")
      .then((QR) => QR.toString(value, { type: "svg", margin: 1, width: 180 }))
      .then((svg) => {
        if (!active) return;
        setQr(svg);
        if (!requestEncode && account && quote) rememberDeposit(account, quote, svg);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [shared?.address, requestEncode, account, quote, rememberDeposit]);

  const requestLabel = (() => {
    if (!requestEncode) return "";
    try {
      const params = new URL(requestEncode).searchParams;
      const amount = params.get("amount");
      const token = params.get("token");
      return amount && token ? `${amount} ${token}` : "";
    } catch {
      return "";
    }
  })();
  const qrValue = requestEncode || shared?.address || "";

  async function shareRequest() {
    if (!qrValue) return;
    const text = requestLabel ? `Pay ${requestLabel} on BSC` : "Velope payment address";
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Velope payment request", text, url: qrValue });
        return;
      } catch (reason) {
        if (reason instanceof Error && reason.name === "AbortError") return;
      }
    }
    await copyText(qrValue);
  }

  const needsBackup = pocket.mode === "local" && pocket.local.unlocked && !pocket.local.backupConfirmed;
  const sessionPending = pocket.mode === "local" && pocket.sessionStatus !== "ready" && pocket.sessionStatus !== "failed";
  const loadingAddress = !needsBackup && !sessionPending && unlocked && !shared && !error;

  function retryReceive() {
    autoLoaded.current = false;
    setError("");
    setQr("");
    void loadReceive().catch(() => undefined);
  }

  function shortPocket(value: string) {
    return `${value.slice(0, 6)}…${value.slice(-4)}`;
  }

  return (
    <Shell>
      <div className="grid items-start gap-6 lg:grid-cols-12">
        <aside className="hidden xl:sticky xl:top-24 xl:col-span-3 xl:block">
          <PocketBalances />
        </aside>
        <div className="grid gap-4 lg:col-span-7 xl:col-span-5">
          {pocket.mode === "local" && pocket.sessionStatus === "failed" ? (
            <Card title="Pocket session">
              <p className="text-sm text-secondary">The private pocket is open on this device, but the session did not start.</p>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              <Primary onClick={() => pocket.retrySession()}>Retry session</Primary>
            </Card>
          ) : null}
          <section className="rounded-xl border border-line bg-surface p-5 sm:p-6">
            <Segmented
              value={tab === "topup" ? "topup" : "receive"}
              onChange={(id) => setTab(id === "topup" ? "topup" : "receive")}
              options={[
                { id: "receive", label: "Receive" },
                { id: "topup", label: "Top up" },
              ]}
            />
            {tab === "topup" ? (
              <div className="mt-5 grid gap-4">
                <Segmented
                  nowrap
                  value={rail}
                  onChange={(id) => setRail(id as "private" | "bsc" | "shield")}
                  options={[
                    { id: "private", label: "Private balance (0 gas)", short: "Private (0 gas)" },
                    { id: "bsc", label: "BSC wallet" },
                    { id: "shield", label: "Self-shield" },
                  ]}
                />
                {rail === "shield" ? (
                  <div className="grid gap-3">
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#1B1E23] px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-fg">External wallet</p>
                        {wallet.address ? (
                          <p className="mt-1 flex items-center gap-1.5 font-mono text-xs text-secondary">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" />
                            {shortPocket(wallet.address)}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-xs text-secondary">Not connected — used for direct send & refunds</p>
                        )}
                      </div>
                      {wallet.address ? null : (
                        <button
                          type="button"
                          className="h-9 shrink-0 rounded-lg border border-amber-400/50 bg-amber-400/15 px-3 text-sm font-medium text-amber-200 hover:bg-amber-400/25"
                          onClick={() => window.dispatchEvent(new Event("velope-open-wallet"))}
                        >
                          Connect wallet
                        </button>
                      )}
                    </div>
                    <p className="text-sm text-secondary">
                      A fresh one-time quote keeps repeated top-ups off the shared receive address. Refunds go back to this wallet if the deposit fails. The BSC transfer stays public.
                    </p>
                    <SourceNetworkPicker />
                    <Field label="BSC token">
                      <select id="shield-asset" name="asset" className={inputClass} value={assetId} onChange={(event) => { assetTouched.current = true; setAssetId(event.target.value); }}>
                        {assetId ? null : <option value="">Choose</option>}
                        {bsc.map((token) => (
                          <option key={token.assetId} value={token.assetId}>{token.symbol}</option>
                        ))}
                      </select>
                    </Field>
                    <div className="grid gap-1.5">
                      <span className="text-sm text-secondary">Pocket asset to receive</span>
                      <PocketAssetPicker
                        tokens={tokens}
                        value={destId}
                        onChange={(id) => {
                          destTouched.current = true;
                          setDestId(id);
                        }}
                      />
                    </div>
                    <Field label="Amount">
                      <input id="receive-amount" name="amount" autoComplete="off" className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
                    </Field>
                    <Primary disabled={!address || busy} onClick={shield}>Shield into the pocket</Primary>
                    <Notice>If the bridge minimum is higher, the error is shown here instead of a failed silent send.</Notice>
                  </div>
                ) : address ? (
                  <div className="grid gap-3">
                    {rail === "bsc" && !bscReceive?.address ? (
                      <>
                        <Notice tone={error ? "danger" : "neutral"}>
                          {needsBackup
                            ? "Confirm the .vpvault backup on Receive before the shared deposit address is available."
                            : error
                              ? error
                              : "Loading deposit address..."}
                        </Notice>
                        {!needsBackup && error ? (
                          <button type="button" className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={retryReceive}>
                            Retry
                          </button>
                        ) : null}
                      </>
                    ) : null}
                    <TopUpCard
                      mode={rail === "private" ? "private" : "bsc"}
                      bare
                      depositAddress={bscReceive?.address as `0x${string}` | undefined}
                      pocketAddress={address ?? pocket.local.address ?? ""}
                      tokens={tokens}
                    />
                  </div>
                ) : (
                  <Notice>Unlock the pocket before topping up.</Notice>
                )}
              </div>
            ) : needsBackup ? (
              <div className="mt-5"><LocalBackupPanel /></div>
            ) : (
              <div className="mt-5 grid gap-4">
                {!shared && (sessionPending || loadingAddress || busy) ? (
                  <div className="grid gap-2">
                    <p className="text-sm text-secondary">Loading deposit address...</p>
                    <div className="grid gap-2" aria-hidden="true">
                      <div className="h-3 w-24 animate-pulse rounded bg-hover" />
                      <div className="h-10 w-full animate-pulse rounded-lg bg-hover" />
                    </div>
                  </div>
                ) : shared ? (
                  <div className="grid gap-2">
                    <p className="text-xs text-muted">Shared BSC deposit address · routes into {address ? <CafeMask kind="address">{shortPocket(address)}</CafeMask> : "this pocket"}</p>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="min-w-0 font-mono text-sm"><CafeMask kind="address"><span className="break-all">{shared.address}</span></CafeMask></p>
                      <div className="flex items-center gap-2">
                        <CopyButton value={shared.address} />
                        <RefreshButton compact onRefresh={loadReceive} />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-2">
                    <Notice tone="danger">{error || "The deposit address did not load."}</Notice>
                    <button type="button" className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={retryReceive}>
                      Retry
                    </button>
                  </div>
                )}
                {bscReceive?.address ? <RequestAmount address={bscReceive.address} tokens={tokens} onEncode={(payload) => setRequestEncode(payload)} /> : null}
                {badges.length > 0 ? (
                  <details className="rounded-lg border border-line bg-surface-2 px-3 py-2">
                    <summary className="cursor-pointer text-sm">Supported networks ({badges.length})</summary>
                    <p className="mt-2 text-sm text-secondary">One shared EVM address. BSC is listed only when 1Click returns it.</p>
                    <ul className="thin-scroll mt-3 grid max-h-56 grid-cols-2 gap-2 overflow-y-auto">
                      {badges.map((badge) => (
                        <li key={`${badge.blockchain}-${badge.address}`}>
                          <NetworkCopy blockchain={badge.blockchain} address={badge.address} memo={badge.memo} />
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {!bscListed && quote ? (
                  <Notice>BSC was not in chainDepositAddresses. Inbound BSC funding uses a one-time quote, not a made-up badge.</Notice>
                ) : null}
              </div>
            )}
          </section>
          {note ? <Notice tone="ok">{note}</Notice> : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
        </div>
        <aside className="grid gap-4 lg:sticky lg:top-24 lg:col-span-5 xl:col-span-4">
          <div className="xl:hidden">
            <PocketBalances />
          </div>
          {tab === "topup" ? (
            <section className="rounded-xl border border-line bg-surface p-5">
              <h2 className="text-base font-medium">How funds enter</h2>
              <p className="mt-3 text-sm text-secondary">
                {rail === "private"
                  ? "A private balance moves 1:1 inside the pocket. There is no BSC transaction and no gas."
                  : rail === "bsc"
                    ? "A BSC wallet transfer is public. Fund a buffer, then pay out later so timing and size do not line up."
                    : "Self-shield uses a one-time deposit address. The BSC send stays public. The pocket only receives the result."}
              </p>
            </section>
          ) : (
            <section className="rounded-xl border border-line bg-surface p-5">
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <span className="tag">Velope payment QR</span>
                {requestLabel ? <p className="text-sm text-secondary">Requesting <CafeMask>{requestLabel}</CafeMask> · BSC</p> : null}
              </div>
              {needsBackup ? (
                <p className="text-sm text-secondary">Confirm your .vpvault backup above to reveal your receive QR.</p>
              ) : error && !shared && !qr ? (
                <div className="grid gap-3">
                  <Notice tone="danger">{error}</Notice>
                  <button type="button" className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={retryReceive}>
                    Retry
                  </button>
                </div>
              ) : qr ? (
                <QrFrame svg={qr} />
              ) : shared ? (
                <div className="grid justify-items-center">
                  <div className="h-[220px] w-[220px] animate-pulse rounded-xl bg-hover" />
                </div>
              ) : (
                <div className="grid justify-items-center gap-3">
                  <div className="h-[220px] w-[220px] animate-pulse rounded-xl bg-hover" />
                  <p className="text-sm text-secondary">Loading deposit address...</p>
                </div>
              )}
              {qr && qrValue ? (
                <div className="mt-4 flex justify-center gap-2">
                  <CopyButton value={qrValue}>{requestEncode ? "Copy link" : "Copy"}</CopyButton>
                  <button type="button" className="h-10 rounded-lg border border-line px-3 text-sm" onClick={() => void shareRequest()}>Share</button>
                </div>
              ) : null}
            </section>
          )}
        </aside>
      </div>
    </Shell>
  );
}
