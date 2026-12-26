"use client";

import { useEffect, useState } from "react";
import { createPublicClient, createWalletClient, fallback, http, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bsc } from "viem/chains";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiPost, messageFrom } from "@/lib/client/api";
import { formatDisplay } from "@/lib/client/pocket";
import { formatWalletError } from "@/lib/client/wallet-error";

const transport = fallback([
  http("https://bsc-dataseed.bnbchain.org"),
  http("https://bsc-dataseed1.defibit.io"),
  http("https://bsc-dataseed1.ninicoin.io"),
  http("https://bsc-rpc.publicnode.com"),
]);

function claimError(reason: unknown) {
  const raw = formatWalletError(reason);
  const blob = `${raw} ${reason instanceof Error ? reason.message : ""}`.toLowerCase();
  if (/insufficient|not enough bnb|gas required exceeds|exceeds the balance|exceeds balance/.test(blob)) {
    return "Not enough BNB in this cash link to cover BSC network gas.";
  }
  return raw.replace("in the connected wallet", "in this cash link");
}

const EMPTY_COPY = "Already claimed, empty, or still settling on BSC — if this link was just created, wait ~20 seconds and tap Check balance.";

export default function ClaimPage() {
  const [key, setKey] = useState("");
  const [balance, setBalance] = useState<string | null>(null);
  const [holder, setHolder] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [txHash, setTxHash] = useState("");
  const [sweptTo, setSweptTo] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return;
    setKey(hash);
    void (async () => {
      setBusy(true);
      setError("");
      try {
        const account = privateKeyToAccount(hash as `0x${string}`);
        setHolder(account.address);
        const result = (await apiPost("/api/exposure", { address: account.address })) as { balanceWei: string };
        setBalance(result.balanceWei);
      } catch (reason) {
        setError(messageFrom(reason));
      } finally {
        setBusy(false);
      }
    })();
  }, []);

  async function check(current = key) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(current)) {
      setError("This claim link has no key in the fragment.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const account = privateKeyToAccount(current as `0x${string}`);
      setHolder(account.address);
      const result = (await apiPost("/api/exposure", { address: account.address })) as { balanceWei: string };
      setBalance(result.balanceWei);
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function sweep() {
    const destination = to.trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
      setError("This claim link has no key in the fragment.");
      return;
    }
    if (!destination) {
      setError("Enter a BSC address to sweep into.");
      return;
    }
    if (!isAddress(destination)) {
      setError("Enter a valid BSC destination address.");
      return;
    }
    setBusy(true);
    setError("");
    setNote("");
    try {
      const account = privateKeyToAccount(key as `0x${string}`);
      const client = createPublicClient({ chain: bsc, transport });
      const balance = await client.getBalance({ address: account.address });
      setBalance(balance.toString());
      if (balance === 0n) {
        setNote(EMPTY_COPY);
        return;
      }
      const rawGasPrice = await client.getGasPrice();
      const bufferedPrice = (rawGasPrice * 120n) / 100n;
      const gasPrice = bufferedPrice > 1_000_000_000n ? bufferedPrice : 1_000_000_000n;
      const code = await client.getCode({ address: destination });
      const gas =
        !code || code === "0x"
          ? 21000n
          : ((await client.estimateGas({ account, to: destination, value: 1n })) * 120n) / 100n;
      const fee = gas * gasPrice;
      const value = balance - fee;
      if (value <= 0n) throw new Error("Not enough BNB in this cash link to cover BSC network gas.");
      const hash = await createWalletClient({ account, chain: bsc, transport }).sendTransaction({
        account,
        chain: bsc,
        to: destination,
        value,
        gas,
        gasPrice,
        type: "legacy",
      });
      await client.waitForTransactionReceipt({ hash });
      const left = await client.getBalance({ address: account.address });
      setBalance(left.toString());
      setTxHash(hash);
      setSweptTo(destination);
      setNote("");
    } catch (reason) {
      setError(claimError(reason));
    } finally {
      setBusy(false);
    }
  }

  const sweptHere = Boolean(sweptTo && txHash);
  const empty = balance === "0" && !sweptHere;
  const shortSwept = sweptTo ? `${sweptTo.slice(0, 6)}…${sweptTo.slice(-4)}` : "";
  return (
    <Shell audience="public">
      <Card title="Native BNB claim link">
        <p className="text-sm text-muted">Native BNB only. The key stays in this page and is not sent to Velope. BEP-20 tokens sent here cannot be swept.</p>
        <Primary disabled={busy || !key || sweptHere} onClick={() => check()}>
          Check balance
        </Primary>
        {holder ? <p className="break-all font-mono text-xs">{holder}</p> : null}
        {sweptHere ? (
          <p className="rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-3 py-2 text-sm text-ok">Claimed — swept to {shortSwept}</p>
        ) : balance !== null ? (
          <p className="discreet text-sm">{empty ? EMPTY_COPY : `${formatDisplay(balance, 18)} BNB`}</p>
        ) : null}
        {!empty || sweptHere ? (
          <>
            <Field label="Your BSC address">
              <input id="claim-destination" name="destination" className={inputClass} value={to} onChange={(event) => setTo(event.target.value)} placeholder="0x…" disabled={sweptHere} />
            </Field>
            <Primary disabled={busy || balance === null || sweptHere} onClick={sweep}>
              Sweep
            </Primary>
          </>
        ) : null}
        {note ? <Notice tone="ok">{note}</Notice> : null}
        {txHash ? (
          <p className="text-sm">
            <span className="break-all font-mono text-xs">{txHash}</span>
            <br />
            <a className="text-accent" href={`https://bscscan.com/tx/${txHash}`} target="_blank" rel="noreferrer">
              View on BscScan
            </a>
          </p>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </Card>
    </Shell>
  );
}
