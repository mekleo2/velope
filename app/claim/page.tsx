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

export default function ClaimPage() {
  const [key, setKey] = useState("");
  const [balance, setBalance] = useState<string | null>(null);
  const [holder, setHolder] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");
    if (/^0x[0-9a-fA-F]{64}$/.test(hash)) setKey(hash);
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
    if (!isAddress(to) || !key) {
      setError("Enter the BSC address that should receive the BNB.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const account = privateKeyToAccount(key as `0x${string}`);
      const client = createPublicClient({ chain: bsc, transport });
      const funds = await client.getBalance({ address: account.address });
      if (funds === 0n) {
        setBalance("0");
        setNote("Already claimed.");
        return;
      }
      const gasPrice = await client.getGasPrice();
      const fee = 21000n * gasPrice;
      if (funds <= fee) throw new Error("The balance does not cover the network fee.");
      const hash = await createWalletClient({ account, chain: bsc, transport }).sendTransaction({
        to: to as `0x${string}`,
        value: funds - fee,
      });
      setNote(`Sent. BSC tx ${hash}`);
      setBalance("0");
    } catch (reason) {
      setError(formatWalletError(reason));
    } finally {
      setBusy(false);
    }
  }

  const empty = balance === "0";
  return (
    <Shell audience="public">
      <Card title="Claim BNB">
        <p className="text-sm text-muted">The key stays in this page. It is not sent to Velope.</p>
        <Primary disabled={busy || !key} onClick={() => check()}>
          Check balance
        </Primary>
        {holder ? <p className="break-all font-mono text-xs">{holder}</p> : null}
        {balance !== null ? (
          <p className="discreet text-sm">{empty ? "Already claimed." : `${formatDisplay(balance, 18)} BNB`}</p>
        ) : null}
        {!empty ? (
          <>
            <Field label="Your BSC address">
              <input className={inputClass} value={to} onChange={(event) => setTo(event.target.value)} placeholder="0x…" />
            </Field>
            <Primary disabled={busy || balance === null} onClick={sweep}>
              Sweep
            </Primary>
          </>
        ) : null}
        {note ? <Notice tone="ok">{note}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </Card>
    </Shell>
  );
}
