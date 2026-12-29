"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FileJson } from "lucide-react";
import { useAccount } from "wagmi";
import { CafeMask } from "@/components/discreet";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { ProofCard } from "@/components/proof-card";
import { apiPost, messageFrom } from "@/lib/client/api";
import { humanActivityAmount } from "@/lib/client/pocket";
import { decodeProofLink } from "@/lib/client/proofLink";
import { MAINNET_SAMPLE_RECEIPT } from "@/lib/client/sampleReceipt";

const SAMPLE_HINT = "No settled mainnet receipt is bundled. Paste one into lib/client/sampleReceipt.ts as MAINNET_SAMPLE_RECEIPT, or drop the JSON below.";

type Report = {
  verified: boolean;
  quoteSignature: string;
  chain: {
    found?: boolean;
    publicSender?: string | null;
    recipient?: string | null;
    explorerUrl?: string;
  };
};

function formatBnb(value: string) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return value;
  return amount.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function resultHeading(report: Report) {
  const absent = report.quoteSignature === "absent" || report.quoteSignature === "not-included";
  if (report.verified && absent) return "Verified on-chain";
  if (report.verified) return "Verified";
  return "Failed";
}

function signatureCopy(value: string) {
  if (value === "verified") return "Verified — assets, amounts, recipient, refund address, and deadline";
  if (value === "invalid" || value === "failed") return "Invalid";
  return "Not in this receipt";
}

function assetLabel(amount: unknown, symbol: unknown) {
  const shown = typeof amount === "string" && amount ? humanActivityAmount(amount) : "";
  const name = typeof symbol === "string" ? symbol : "";
  const asset = [shown, name].filter(Boolean).join(" ");
  return asset ? `${asset} · BSC` : "BSC";
}

export default function VerifyPage() {
  const { address } = useAccount();
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [dragging, setDragging] = useState(false);
  const [asset, setAsset] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [exposureAddress, setExposureAddress] = useState("");
  const [exposure, setExposure] = useState<{ balanceBnb: string; nonce: number; explorerUrl: string } | null>(null);
  const [exposureError, setExposureError] = useState("");
  const [sampleNote, setSampleNote] = useState("");

  useEffect(() => {
    const fragment = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
    if (window.location.hash) window.history.replaceState(null, "", "/verify");
    if (!fragment) return;
    let active = true;
    void decodeProofLink(fragment)
      .then((json) => {
        if (!active) return;
        setText(json);
        return check(json);
      })
      .catch((reason) => {
        if (active) setError(messageFrom(reason));
      });
    return () => {
      active = false;
    };
    // The fragment is read once, then removed from the address bar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function loadFile(file: File) {
    setFilename(file.name);
    return file.text().then((contents) => {
      setText(contents);
      return contents;
    });
  }

  async function check(raw = text) {
    setError("");
    try {
      const receipt = JSON.parse(raw) as { amount?: unknown; symbol?: unknown };
      setAsset(assetLabel(receipt.amount, receipt.symbol));
      setReport((await apiPost("/api/verify-receipt", { receipt })) as Report);
    } catch (reason) {
      setReport(null);
      setError(messageFrom(reason));
    }
  }

  async function checkExposure(target = exposureAddress) {
    setExposureError("");
    try {
      setExposure((await apiPost("/api/exposure", { address: target || address })) as { balanceBnb: string; nonce: number; explorerUrl: string });
    } catch (reason) {
      setExposure(null);
      setExposureError(messageFrom(reason));
    }
  }

  return (
    <Shell>
      <div className="grid items-start gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-12 xl:sticky xl:top-24 xl:col-span-3">
          <section className="rounded-xl border border-line bg-surface p-5">
            <h2 className="text-base font-medium">Zero-wallet verification</h2>
            <ul className="mt-3 grid gap-2 text-sm text-secondary">
              <li><span className="text-fg">Receipt check.</span> Verifies the ERC-191 signature, amounts, and an optional live BSC transaction.</li>
              <li><span className="text-fg">Mainnet proof.</span> Inspects live settlement status.</li>
              <li><span className="text-fg">BscScan check.</span> Shows what public explorers see versus your private pocket.</li>
            </ul>
          </section>
        </aside>
        <div className="grid gap-6 lg:col-span-7 xl:col-span-5">
          <Card title="Check a payment receipt">
            <p className="text-sm text-secondary">No wallet. Paste the JSON or drop the file.</p>
            <div className="grid gap-2 text-sm text-secondary">
              <p><span className="text-fg">1Click quote signature.</span> Checks the assets, amounts, recipient, refund address, and deadline signed by 1Click. <span className="text-muted">1Click's SDK quote signature does not cover the confidentiality header.</span></p>
              <p><span className="text-fg">Live BSC mainnet settlement.</span> Confirms the payout transaction directly on BSC RPC.</p>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-secondary">Receipt JSON</span>
              <button
                type="button"
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[rgba(212,175,106,0.45)] bg-[rgba(212,175,106,0.12)] px-3 text-xs font-medium text-accent hover:border-accent hover:bg-[rgba(212,175,106,0.22)]"
                onClick={() => {
                  setSampleNote("");
                  if (!MAINNET_SAMPLE_RECEIPT || typeof MAINNET_SAMPLE_RECEIPT !== "object") {
                    setReport(null);
                    setSampleNote(SAMPLE_HINT);
                    return;
                  }
                  const sample = JSON.stringify(MAINNET_SAMPLE_RECEIPT, null, 2);
                  setText(sample);
                  setFilename("sample-receipt.json");
                  void check(sample);
                }}
              >
                <FileJson size={14} strokeWidth={1.5} aria-hidden="true" />
                Load sample receipt
              </button>
            </div>
            <textarea
              className={`min-h-40 w-full rounded-lg border bg-surface-2 p-3 text-sm ${dragging ? "border-[rgba(212,175,106,0.45)]" : "border-line"}`}
              placeholder="Paste payment receipt JSON here, or upload / drag a .json file..."
              value={text}
              onChange={(event) => setText(event.target.value)}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                const file = event.dataTransfer.files[0];
                if (!file) return;
                void loadFile(file).then((contents) => check(contents));
              }}
            />
            {filename ? <p className="text-xs text-muted">Loaded: {filename}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Primary disabled={!text.trim()} onClick={() => check()}>Verify</Primary>
              <label className="inline-flex h-11 cursor-pointer items-center rounded-lg border border-white/10 bg-[#1B1E23] px-4 text-sm hover:bg-[#22262C]">
                Upload .JSON
                <input
                  className="sr-only"
                  type="file"
                  accept=".json,application/json"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    void loadFile(file).then((contents) => check(contents));
                  }}
                />
              </label>
            </div>
            {report ? (
              <div className="rounded-lg border border-line bg-surface-2 p-4 text-sm">
                <p className={report.verified ? "text-ok" : "text-danger"}>{resultHeading(report)}</p>
                <dl className="mt-3 grid gap-2">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Amount & asset</dt>
                    <dd className="text-right">{asset || "BSC"}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">1Click quote signature</dt>
                    <dd className="text-right">{signatureCopy(report.quoteSignature)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Live BSC mainnet settlement</dt>
                    <dd className="text-right">{report.chain.found ? "Confirmed" : "Not found"}</dd>
                  </div>
                  {report.chain.publicSender ? (
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">On-chain sender (1Click solver)</dt>
                      <dd className="break-all text-right font-mono text-xs">{report.chain.publicSender}</dd>
                    </div>
                  ) : null}
                  {report.chain.recipient ? (
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Recipient</dt>
                      <dd className="break-all text-right font-mono text-xs">{report.chain.recipient}</dd>
                    </div>
                  ) : null}
                </dl>
                {report.chain.explorerUrl ? (
                  <a className="mt-3 inline-block text-sm text-accent" href={report.chain.explorerUrl} target="_blank" rel="noreferrer">
                    View on BscScan
                  </a>
                ) : null}
              </div>
            ) : null}
            {sampleNote ? <Notice>{sampleNote}</Notice> : null}
            {error ? <Notice tone="danger">{error}</Notice> : null}
          </Card>
        </div>
        <div className="grid items-start gap-6 lg:col-span-5 xl:col-span-4">
          <ProofCard userAddress={address} />
          <Card title="Check what BscScan sees">
            <p className="text-sm text-secondary">See what a public explorer exposes for any BSC address.</p>
            <Field label="BSC address">
              <input className={inputClass} value={exposureAddress} onChange={(event) => setExposureAddress(event.target.value)} placeholder={address ?? "0x…"} />
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <Primary disabled={!exposureAddress.trim() && !address} onClick={() => checkExposure()}>Check</Primary>
              {address ? (
                <button type="button" className="h-10 text-sm text-secondary" onClick={() => checkExposure(address)}>
                  Use connected wallet
                </button>
              ) : null}
            </div>
            {exposure ? (
              <div className="text-sm">
                <p><CafeMask>{formatBnb(exposure.balanceBnb)} BNB</CafeMask> · {exposure.nonce.toLocaleString("en-US")} public transactions</p>
                <a className="text-accent" href={exposure.explorerUrl} target="_blank" rel="noreferrer">View on BscScan</a>
                <p className="mt-2"><Link href="/pay">Pay from Velope instead.</Link></p>
              </div>
            ) : null}
            {exposureError ? <Notice tone="danger">{exposureError}</Notice> : null}
          </Card>
        </div>
      </div>
    </Shell>
  );
}
