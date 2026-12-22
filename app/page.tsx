"use client";

import Link from "next/link";
import { useState } from "react";
import { useAccount } from "wagmi";
import { Shell, Card, Field, Notice, Primary, inputClass } from "@/components/kit";
import { ProofCard } from "@/components/proof-card";
import { apiPost, messageFrom } from "@/lib/client/api";
import { downloadBlob } from "@/lib/client/pdf";

const LIVE_PAYOUT = "";

function formatBnb(value: string) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return value;
  return amount.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

const steps = [
  ["Receive", "Clients pay a shared EVM receive address. They do not see your main wallet or pocket balance.", "/receive"],
  ["Swap", "Rebalance inside the pocket with one off-chain signature and no BSC gas.", "/swap"],
  ["Pay out", "Settle to a recipient. Your main wallet does not appear on that payout.", "/pay"],
];

export default function HomePage() {
  const { address } = useAccount();
  const [judge, setJudge] = useState(false);
  const [exposureAddress, setExposureAddress] = useState("");
  const [exposure, setExposure] = useState<{ balanceBnb: string; nonce: number; explorerUrl: string } | null>(null);
  const [error, setError] = useState("");

  async function checkExposure(target = exposureAddress) {
    setError("");
    try {
      setExposure((await apiPost("/api/exposure", { address: target || address })) as { balanceBnb: string; nonce: number; explorerUrl: string });
    } catch (reason) {
      setExposure(null);
      setError(messageFrom(reason));
    }
  }

  function sampleReceipt() {
    const receipt = {
      label: "Payment receipt",
      timestamp: "2026-12-20T23:22:40.062Z",
      amount: "3",
      symbol: "USDC",
      bscTxHash: LIVE_PAYOUT,
    };
    downloadBlob(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" }), "payment-receipt.json");
  }

  return (
    <Shell>
      <div className="grid gap-4">
        <Card title="Get paid. Hold. Pay out.">
          <p>
            Velope is a private pocket on NEAR confidential balances for people who invoice, pay
            contractors, or fund a fresh wallet on BNB Smart Chain. Private by default inside the
            pocket. A payment receipt only when you export one.
          </p>
          <p className="text-sm text-muted">
            Inbound and outbound timing and amounts are decoupled. A self-shield deposit from your
            own wallet remains public on BSC.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <Primary onClick={() => setJudge(true)}>Inspect Live Mainnet Proof (Judge Mode)</Primary>
            <Link href="/verify" className="inline-block text-sm text-accent">Check a payment receipt</Link>
          </div>
        </Card>
        {judge ? (
          <div className="grid gap-3">
            <ProofCard userAddress={address} initialHash={LIVE_PAYOUT} />
            <Card title="Sample receipt">
              <p className="text-sm text-muted">Download the live payout hash and open it on the public checker. A full 1Click signature is included when you export from Activity.</p>
              <Primary onClick={sampleReceipt}>Download sample receipt</Primary>
            </Card>
          </div>
        ) : null}
        <Card title="Check what BscScan sees">
          <Field label="BSC address">
            <input className={inputClass} value={exposureAddress} onChange={(event) => setExposureAddress(event.target.value)} placeholder={address ?? "0x…"} />
          </Field>
          <Primary onClick={() => checkExposure()}>Check</Primary>
          {address ? (
            <button type="button" className="text-sm text-accent" onClick={() => checkExposure(address)}>
              Use connected wallet
            </button>
          ) : null}
          {exposure ? (
            <div className="text-sm">
              <p className="discreet">{formatBnb(exposure.balanceBnb)} BNB · {exposure.nonce.toLocaleString("en-US")} public transactions</p>
              <a className="text-accent" href={exposure.explorerUrl} target="_blank" rel="noreferrer">View on BscScan</a>
              <p><Link href="/pay">Pay from Velope instead.</Link></p>
            </div>
          ) : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
        </Card>
        <div className="grid gap-3 md:grid-cols-3">
          {steps.map(([title, copy, href]) => (
            <Link key={href} href={href} className="rounded-card border border-line bg-surface-2 p-4">
              <h2 className="display text-xl">{title}</h2>
              <p className="mt-2 text-sm text-muted">{copy}</p>
            </Link>
          ))}
        </div>
      </div>
    </Shell>
  );
}
