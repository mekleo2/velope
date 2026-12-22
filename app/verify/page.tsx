"use client";

import { useState } from "react";
import { Card, Notice, Primary, Shell } from "@/components/kit";
import { apiPost, messageFrom } from "@/lib/client/api";
import { humanActivityAmount } from "@/lib/client/pocket";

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

function resultHeading(report: Report) {
  const absent = report.quoteSignature === "absent" || report.quoteSignature === "not-included";
  if (report.verified && absent) return "Verified on-chain";
  if (report.verified) return "Verified";
  return "Failed";
}

function signatureCopy(value: string) {
  if (value === "verified") return "Verified";
  if (value === "invalid" || value === "failed") return "Invalid";
  return "Not provided by route (verified via live BSC RPC)";
}

function assetLabel(amount: unknown, symbol: unknown) {
  const shown = typeof amount === "string" && amount ? humanActivityAmount(amount) : "";
  const name = typeof symbol === "string" ? symbol : "";
  const asset = [shown, name].filter(Boolean).join(" ");
  return asset ? `${asset} · BSC` : "BSC";
}

export default function VerifyPage() {
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [dragging, setDragging] = useState(false);
  const [asset, setAsset] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");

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

  return (
    <Shell audience="public">
      <Card title="Check a payment receipt">
        <p className="text-sm text-muted">No wallet. Paste the JSON or drop the file. The check uses the 1Click signature and the live BSC transaction.</p>
        <textarea
          className={`min-h-40 w-full rounded-xl border bg-bg p-3 text-sm ${dragging ? "border-accent" : "border-line"}`}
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
        <div className="flex flex-wrap gap-2">
          <Primary onClick={() => check()}>Verify</Primary>
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line bg-surface-2 px-4 text-sm">
            Upload JSON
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
          <div className="rounded-xl border border-line bg-bg p-4 text-sm">
            <p className={report.verified ? "text-ok" : "text-danger"}>{resultHeading(report)}</p>
            <dl className="mt-3 grid gap-2">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Amount & asset</dt>
                <dd className="text-right">{asset || "BSC"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">1Click signature</dt>
                <dd className="text-right">{signatureCopy(report.quoteSignature)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">BSC transaction</dt>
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
              <a className="mt-3 inline-block text-accent" href={report.chain.explorerUrl} target="_blank" rel="noreferrer">
                View on BscScan
              </a>
            ) : null}
          </div>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </Card>
    </Shell>
  );
}