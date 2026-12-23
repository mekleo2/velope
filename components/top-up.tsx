"use client";

import { useEffect, useState } from "react";
import { useAccount, useDisconnect, useSendTransaction, useSwitchChain, useWriteContract } from "wagmi";
import { bsc } from "wagmi/chains";
import { Card, Field, Notice, Primary, inputClass } from "@/components/kit";
import { apiPost } from "@/lib/client/api";
import { formatWalletError } from "@/lib/client/wallet-error";
import { formatUnits, parseUnits, requestBalanceRefresh, ACTIVITY_REFRESH, isNativeToken } from "@/lib/client/pocket";
import { saveActiveRecord } from "@/lib/client/localPocket";
import { bscPublicClient, maxBnbValue, readWalletHoldings, type TopUpAsset, type WalletHolding } from "@/lib/client/topup";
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

export function TopUpCard({
  depositAddress,
  pocketAddress,
  tokens,
}: {
  depositAddress: `0x${string}`;
  pocketAddress: string;
  tokens: TokenInfo[];
}) {
  const { address: wallet, isConnected, chainId } = useAccount();
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const { writeContractAsync } = useWriteContract();
  const [symbol, setSymbol] = useState<TopUpAsset>("USDC");
  const [amount, setAmount] = useState("");
  const [holdings, setHoldings] = useState<WalletHolding[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [txHash, setTxHash] = useState("");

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
    return () => {
      active = false;
    };
  }, [wallet, tokens]);

  const holding = holdings.find((row) => row.symbol === symbol);
  const token = holding?.token;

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
    if (!wallet) return;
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
    } catch (reason) {
      setError(formatWalletError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Top up from wallet">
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
            <span className="break-all font-mono">{depositAddress}</span>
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
              <input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
              <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => void fillMax()}>
                Max
              </button>
            </div>
          </Field>
          {chainId !== 56 ? <Notice>The connected wallet is not on BSC Mainnet. Top up will ask it to switch first.</Notice> : null}
          <Primary type="button" disabled={busy || !amount.trim() || (symbol !== "BNB" && !token?.contractAddress)} onClick={() => void topUp()}>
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
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </Card>
  );
}
