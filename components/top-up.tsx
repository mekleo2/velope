"use client";

import { useEffect, useState } from "react";
import { useAccount, useDisconnect, useSendTransaction, useSignMessage, useSwitchChain, useWriteContract } from "wagmi";
import { bsc } from "wagmi/chains";
import { Card, Field, Notice, Primary, inputClass } from "@/components/kit";
import { ApiError, apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { normalizeErc191Signature, signAuthPayload } from "@/lib/client/erc191";
import { formatWalletError } from "@/lib/client/wallet-error";
import {
  formatDisplay,
  formatUnits,
  parseBalances,
  parseUnits,
  quoteOf,
  requestBalanceRefresh,
  spendableBalances,
  ACTIVITY_REFRESH,
  BALANCE_REFRESH,
  isNativeToken,
  type PocketBalance,
} from "@/lib/client/pocket";
import { saveActiveRecord } from "@/lib/client/localPocket";
import { bscPublicClient, maxBnbValue, readWalletHoldings, type TopUpAsset, type WalletHolding } from "@/lib/client/topup";
import { ensureWalletSession, readWalletSession, retainWalletSession, writeWalletSession } from "@/lib/client/walletSession";
import type { PocketSession } from "@/lib/client/session";
import type { TokenInfo } from "@/lib/types";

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

function short(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function stepError(step: string, reason: unknown) {
  const status = reason instanceof ApiError ? reason.status : undefined;
  const detail = messageFrom(reason);
  return status ? `[${step} ${status}] ${detail}` : `[${step}] ${detail}`;
}

function depositMissing(reason: unknown) {
  return reason instanceof ApiError && reason.status === 404 && /deposit address/i.test(messageFrom(reason)) && /not found/i.test(messageFrom(reason));
}

export function TopUpCard({
  depositAddress,
  pocketAddress,
  tokens,
  mode,
  bare = false,
}: {
  depositAddress?: `0x${string}`;
  pocketAddress: string;
  tokens: TokenInfo[];
  mode?: "bsc" | "private";
  bare?: boolean;
}) {
  const { address: wallet, isConnected, chainId } = useAccount();
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const { writeContractAsync } = useWriteContract();
  const { signMessageAsync } = useSignMessage();
  const [source, setSource] = useState<"bsc" | "private">(mode ?? "bsc");
  const [symbol, setSymbol] = useState<TopUpAsset>("USDC");
  const [amount, setAmount] = useState("");
  const [holdings, setHoldings] = useState<WalletHolding[]>([]);
  const [privateBalances, setPrivateBalances] = useState<PocketBalance[]>([]);
  const [privateAsset, setPrivateAsset] = useState("");
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [txHash, setTxHash] = useState("");
  const [privateDone, setPrivateDone] = useState(false);
  const [pendingNote, setPendingNote] = useState("");

  useEffect(() => {
    if (mode) setSource(mode);
  }, [mode]);

  useEffect(() => {
    if (!wallet) {
      setHoldings([]);
      return;
    }
    let active = true;
    readWalletHoldings(wallet, tokens)
      .then((rows) => {
        if (active) setHoldings(rows);
      })
      .catch(() => {
        if (active) setHoldings([]);
      });
    if (readWalletSession(wallet)) void loadPrivateBalances();
    return () => {
      active = false;
    };
    // Reloads when the wallet, token, or source tab changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet, tokens, source, symbol]);

  useEffect(() => {
    retainWalletSession(wallet ?? null);
    setSignedIn(Boolean(wallet && readWalletSession(wallet)));
    setPrivateDone(false);
    if (!wallet) setPrivateBalances([]);
  }, [wallet]);

  useEffect(() => {
    function onRefresh() {
      if (!wallet) return;
      void readWalletHoldings(wallet, tokens).then(setHoldings).catch(() => undefined);
      if (readWalletSession(wallet)) void loadPrivateBalances();
    }
    window.addEventListener(BALANCE_REFRESH, onRefresh);
    return () => window.removeEventListener(BALANCE_REFRESH, onRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet, tokens]);

  const holding = holdings.find((row) => row.symbol === symbol);
  const token = holding?.token;
  const privateRow = privateBalances.find((row) => row.assetId === privateAsset) ?? privateBalances[0];
  const sameAccount = Boolean(wallet && pocketAddress && wallet.toLowerCase() === pocketAddress.toLowerCase());

  async function loadPrivateBalances() {
    if (!wallet) return;
    const session = await ensureWalletSession(wallet);
    if (!session) {
      setSignedIn(false);
      setPrivateBalances([]);
      return;
    }
    setSignedIn(true);
    const payload = await apiGet("/api/balances", session);
    const rows = spendableBalances(parseBalances(payload, tokens)).filter(
      (row) => row.blockchain.toLowerCase() === "bsc" || row.assetId.includes(":bnb-"),
    );
    setPrivateBalances(rows);
    setPrivateAsset((current) => (rows.some((row) => row.assetId === current) ? current : rows[0]?.assetId ?? ""));
  }

  async function rawFor(session: PocketSession, assetId: string) {
    const payload = await apiGet("/api/balances", session);
    const row = parseBalances(payload, tokens).find((item) => item.assetId === assetId);
    return row ? BigInt(row.raw) : 0n;
  }

  useEffect(() => {
    if (source !== "private" || !wallet || !readWalletSession(wallet)) return;
    void loadPrivateBalances().catch((reason) => setError(messageFrom(reason)));
    // Reload this wallet's private balances without touching the local pocket session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, wallet, tokens]);

  async function signInWallet() {
    if (!wallet) return;
    setBusy(true);
    setError("");
    try {
      const signed = await signAuthPayload(wallet, (message) => signMessageAsync({ message }));
      const auth = (await apiPost("/api/auth/authenticate", { signedData: signed.signedData })) as {
        accessToken: string;
        refreshToken: string;
        expiresIn: number;
        refreshExpiresIn: number;
      };
      writeWalletSession({
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
        accessExpiresAt: Date.now() + auth.expiresIn * 1000,
        refreshExpiresAt: Date.now() + auth.refreshExpiresIn * 1000,
        address: wallet.toLowerCase(),
      });
      await loadPrivateBalances();
    } catch (reason) {
      setError(formatWalletError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function transferPrivate() {
    if (!wallet || !privateRow) return;
    if (sameAccount) {
      setError("The connected wallet and the private pocket are the same address.");
      return;
    }
    setBusy(true);
    setError("");
    setPrivateDone(false);
    setPendingNote("");
    try {
      const session = await ensureWalletSession(wallet);
      if (!session) throw new Error("Sign in with the main wallet again.");
      let quoted: unknown;
      try {
        quoted = await apiPost(
          "/api/quote",
          {
            kind: "internal",
            refundTo: wallet.toLowerCase(),
            recipient: pocketAddress.toLowerCase(),
            originAsset: privateRow.assetId,
            destinationAsset: privateRow.assetId,
            amount: parseUnits(amount, privateRow.decimals),
            swapType: "EXACT_INPUT",
          },
          session,
        );
      } catch (reason) {
        throw new Error(stepError("quote", reason));
      }
      const envelope = quoteOf(quoted);
      const intentDeposit = envelope?.quote?.depositAddress;
      if (!intentDeposit) throw new Error("[quote] 1Click did not return a deposit address for this private transfer.");
      const signerId = wallet.toLowerCase() as `0x${string}`;
      let generated: { intent?: { standard?: string; payload?: unknown } };
      try {
        generated = (await apiPost("/api/intent/generate", {
          signerId,
          depositAddress: intentDeposit,
        })) as { intent?: { standard?: string; payload?: unknown } };
      } catch (reason) {
        if (!depositMissing(reason)) throw new Error(stepError("generate-intent", reason));
        await new Promise((resolve) => setTimeout(resolve, 600));
        try {
          generated = (await apiPost("/api/intent/generate", {
            signerId,
            depositAddress: intentDeposit,
          })) as { intent?: { standard?: string; payload?: unknown } };
        } catch (retry) {
          throw new Error(stepError("generate-intent", retry));
        }
      }
      if (generated.intent?.standard !== "erc191" || typeof generated.intent.payload !== "string") {
        throw new Error("[generate-intent] 1Click did not return an erc191 string payload. Nothing was rewritten.");
      }
      const payload = generated.intent.payload;
      const signatureHex = await signMessageAsync({ message: payload });
      const normalized = normalizeErc191Signature(signatureHex);
      const pocketSession = await ensureSession(pocketAddress.toLowerCase());
      const pocketBefore = pocketSession ? await rawFor(pocketSession, privateRow.assetId) : 0n;
      const walletBefore = await rawFor(session, privateRow.assetId);
      try {
        await apiPost("/api/intent/submit", {
          signedData: { standard: "erc191", payload, signature: normalized.signature },
        });
      } catch (reason) {
        throw new Error(stepError("submit-intent", reason));
      }
      const memo = envelope?.quote?.depositMemo;
      let settled = false;
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        let name = "";
        try {
          const query = new URLSearchParams({ depositAddress: intentDeposit });
          if (memo) query.set("depositMemo", memo);
          const status = (await apiGet(`/api/status?${query.toString()}`, session)) as {
            status?: string;
            statusPayload?: { status?: string };
          };
          name = status.statusPayload?.status || status.status || "";
        } catch (reason) {
          const missing = reason instanceof ApiError && (reason.status === 404 || /not found/i.test(messageFrom(reason)));
          if (!missing) throw new Error(stepError("status", reason));
        }
        if (name === "SUCCESS") {
          settled = true;
          break;
        }
        if (name === "FAILED" || name === "REFUNDED") throw new Error(`[status] The transfer was ${name.toLowerCase()}.`);
        const walletNow = await rawFor(session, privateRow.assetId).catch(() => walletBefore);
        const pocketNow = pocketSession ? await rawFor(pocketSession, privateRow.assetId).catch(() => pocketBefore) : pocketBefore;
        if (walletNow < walletBefore || pocketNow > pocketBefore) {
          settled = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      await loadPrivateBalances();
      const fresh = await readWalletHoldings(wallet, tokens).catch(() => null);
      if (fresh) setHoldings(fresh);
      requestBalanceRefresh();
      if (settled) {
        setAmount("");
        setPendingNote("");
        setPrivateDone(true);
      } else {
        setPendingNote("Transfer submitted — balances will update automatically in a moment");
      }
    } catch (reason) {
      setError(reason instanceof Error && reason.message.startsWith("[") ? reason.message : formatWalletError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function fillMax() {
    if (!holding) return;
    if (symbol === "BNB") {
      const spendable = await maxBnbValue(holding.raw);
      setAmount(formatUnits(spendable.toString(), holding.token?.decimals ?? 18));
      return;
    }
    setAmount(holding.formatted);
  }

  async function topUp() {
    if (!wallet || !depositAddress) return;
    if (symbol !== "BNB" && !token?.contractAddress) return;
    setBusy(true);
    setError("");
    setTxHash("");
    try {
      if (chainId !== 56) await switchChainAsync({ chainId: 56 });
      const smallest = parseUnits(amount, token?.decimals ?? 18);
      if (BigInt(smallest) <= 0n) throw new Error("Enter an amount greater than zero.");
      const native = symbol === "BNB" || Boolean(token && isNativeToken(token));
      const contract = token?.contractAddress;
      if (!native && (!contract || !token)) throw new Error("That BSC token has no contract address.");
      const hash = native
        ? await sendTransactionAsync({
            account: wallet,
            chainId: bsc.id,
            to: depositAddress,
            value: BigInt(smallest),
          })
        : await writeContractAsync({
            account: wallet,
            chain: bsc,
            chainId: bsc.id,
            abi: erc20Transfer,
            address: contract as `0x${string}`,
            functionName: "transfer",
            args: [depositAddress, BigInt(smallest)],
          });
      await bscPublicClient.waitForTransactionReceipt({ hash });
      setTxHash(hash);
      try {
        await apiPost("/api/deposit", { txHash: hash, depositAddress });
      } catch {
        // The BSC transfer is already confirmed. Status notify is best-effort.
      }
      await saveActiveRecord("local", pocketAddress.toLowerCase(), {
        id: crypto.randomUUID(),
        kind: "topup",
        createdAt: new Date().toISOString(),
        memo: "Top up from connected wallet",
        amount: amount.trim(),
        symbol: token?.symbol ?? "BNB",
        assetId: token?.assetId ?? "native:bnb",
        counterparty: wallet.toLowerCase(),
        depositAddress,
        txHash: hash,
        status: "CONFIRMED",
      });
      requestBalanceRefresh();
      window.dispatchEvent(new Event(ACTIVITY_REFRESH));
      const fresh = await readWalletHoldings(wallet, tokens).catch(() => null);
      if (fresh) setHoldings(fresh);
    } catch (reason) {
      setError(formatWalletError(reason));
    } finally {
      setBusy(false);
    }
  }

  const body = (
    <>
      {mode ? null : isConnected && wallet ? (
        <div className="flex flex-nowrap gap-1 rounded-lg bg-surface-2 p-1">
          <button type="button" className={`seg min-w-0 flex-1 whitespace-nowrap px-2 text-xs sm:px-3 sm:text-sm ${source === "private" ? "seg-on" : ""}`} onClick={() => setSource("private")}>
            Private balance (0 gas)
          </button>
          <button type="button" className={`seg min-w-0 flex-1 whitespace-nowrap px-2 text-xs sm:px-3 sm:text-sm ${source === "bsc" ? "seg-on" : ""}`} onClick={() => setSource("bsc")}>
            BSC wallet
          </button>
        </div>
      ) : null}
      {source === "private" ? (
        !isConnected || !wallet ? (
          <div className="grid gap-3">
            <p className="text-sm text-secondary">Connect the main wallet to move its private balance into this pocket. No BSC gas.</p>
            <Primary type="button" onClick={() => window.dispatchEvent(new Event("velope-open-wallet"))}>
              Connect wallet
            </Primary>
          </div>
        ) : (
        <div className="grid gap-3">
          {sameAccount ? <Notice tone="danger">The connected wallet and the private pocket are the same address.</Notice> : null}
          {!signedIn ? (
            <>
              <p className="text-sm text-muted">One off-chain signature from the connected wallet loads its confidential balance. No BSC gas.</p>
              <Primary type="button" disabled={busy || sameAccount} onClick={() => void signInWallet()}>
                {busy ? "Signing…" : "Sign in with main wallet to load private balance"}
              </Primary>
            </>
          ) : (
            <>
              <p className="text-sm">
                <span className="text-muted">From </span>
                Connected wallet private balance <span className="font-mono">{short(wallet)}</span>
              </p>
              <p className="text-sm">
                <span className="text-muted">To </span>
                Local pocket private balance <span className="font-mono">{short(pocketAddress)}</span>
              </p>
              <p className="text-sm">Token and amount stay the same asset, 1:1.</p>
              <p className="text-sm">Gas: 0 BSC gas</p>
              <p className="text-sm">Visibility: Off-chain — no BscScan transaction</p>
              {privateBalances.length ? (
                <div className="flex flex-wrap gap-2">
                  {privateBalances.map((row) => (
                    <button
                      key={row.assetId}
                      type="button"
                      className={`min-h-11 rounded-full px-3 text-sm ${privateRow?.assetId === row.assetId ? "bg-accent text-accent-ink" : "border border-line"}`}
                      onClick={() => setPrivateAsset(row.assetId)}
                    >
                      {row.symbol} · {formatDisplay(row.raw, row.decimals)}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">No confidential BSC balance on this wallet yet.</p>
              )}
              <Field label="Amount">
                <div className="flex gap-2">
                  <input id="topup-private-amount" name="amount" className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
                  <button
                    type="button"
                    className="min-h-11 rounded-full border border-line px-3 text-sm"
                    onClick={() => {
                      if (privateRow) setAmount(formatUnits(privateRow.raw, privateRow.decimals));
                    }}
                  >
                    Max
                  </button>
                </div>
              </Field>
              <Primary type="button" disabled={busy || sameAccount || !privateRow || !amount.trim()} onClick={() => void transferPrivate()}>
                {busy ? "Transferring…" : "Transfer privately"}
              </Primary>
              {privateDone ? <p className="text-sm text-ok">Transferred privately (0 BSC gas)</p> : null}
              {pendingNote ? <Notice>{pendingNote}</Notice> : null}
              <button type="button" className="h-10 w-fit rounded-lg border border-line px-3 text-sm" onClick={() => disconnect()}>
                Disconnect main wallet
              </button>
            </>
          )}
        </div>
        )
      ) : (
        <>
      <Notice>
        This top-up is a public BSC transfer from your main wallet to your pocket's deposit address. Fund a larger buffer and pay out staggered amounts so deposits and payouts are not linked by timing or size.
      </Notice>
      {!isConnected || !wallet ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted">Connect your main or hardware wallet temporarily to fund this private pocket on BSC, then disconnect it.</p>
          <Primary type="button" onClick={() => window.dispatchEvent(new Event("velope-open-wallet"))}>
            Connect wallet to top up
          </Primary>
        </div>
      ) : (
        <div className="grid gap-3">
          <p className="text-sm">
            <span className="text-muted">From </span>
            <span className="font-mono">{short(wallet)}</span>
          </p>
          <p className="text-sm">
            <span className="text-muted">To </span>
            <span className="break-all font-mono">{depositAddress ?? "Deposit address still loading"}</span>
          </p>
          <p className="text-sm text-muted">This settles into Private pocket {short(pocketAddress)}.</p>
          <div className="flex flex-wrap gap-2">
            {(["USDC", "USDT", "BNB"] as const).map((name) => (
              <button
                key={name}
                type="button"
                className={`min-h-11 rounded-full px-3 text-sm ${symbol === name ? "bg-accent text-accent-ink" : "border border-line"}`}
                onClick={() => setSymbol(name)}
              >
                {name}
                {holdings.find((row) => row.symbol === name) ? ` · ${holdings.find((row) => row.symbol === name)?.formatted}` : ""}
              </button>
            ))}
          </div>
          <Field label="Amount">
            <div className="flex gap-2">
              <input id="topup-amount" name="amount" className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
              <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => void fillMax()}>
                Max
              </button>
            </div>
          </Field>
          {chainId !== 56 ? <Notice>The connected wallet is not on BSC Mainnet. Top up will ask it to switch first.</Notice> : null}
          <Primary type="button" disabled={busy || !depositAddress || !amount.trim() || (symbol !== "BNB" && !token?.contractAddress)} onClick={() => void topUp()}>
            {busy ? "Sending…" : chainId === 56 ? "Top up pocket" : "Switch to BSC and top up"}
          </Primary>
          {txHash ? (
            <div className="grid gap-3">
              <p className="text-sm">
                BSC transaction{" "}
                <a className="break-all font-mono text-accent" href={`https://bscscan.com/tx/${txHash}`} target="_blank" rel="noreferrer">
                  {txHash}
                </a>
              </p>
              <button type="button" className="min-h-11 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink" onClick={() => disconnect()}>
                Disconnect main wallet
              </button>
            </div>
          ) : (
            <button type="button" className="min-h-11 w-fit rounded-full border border-line px-3 text-sm" onClick={() => disconnect()}>
              Disconnect main wallet
            </button>
          )}
        </div>
      )}
        </>
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </>
  );
  if (bare) return <div className="grid gap-4">{body}</div>;
  return <Card title="Top up from wallet">{body}</Card>;
}
