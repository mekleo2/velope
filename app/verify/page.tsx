"use client";

import { useState } from "react";
import { Card, Notice, Primary, Shell } from "@/components/kit";
import { apiPost, messageFrom } from "@/lib/client/api";

type Report = {
  verified: boolean;
  quoteSignature: string;
  chain: { found?: boolean; publicSender?: string | null; recipient?: string | null; explorerUrl?: string };
};

export default function VerifyPage() {
  const [text, setText] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");

  async function check(raw = text) {
    setError("");
    try {
      const receipt = JSON.parse(raw) as unknown;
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
          className="min-h-40 w-full rounded-xl border border-line bg-bg p-3 text-sm"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files[0];
            if (!file) return;
            file.text().then((contents) => {
              setText(contents);
              void check(contents);
            });
          }}
        />
        <Primary onClick={() => check()}>Verify</Primary>
        {report ? (
          <div className="rounded-xl border border-line p-3 text-sm">
            <p className={report.verified ? "text-ok" : "text-danger"}>{report.verified ? "Verified" : "Failed"}</p>
            <p>1Click signature: {report.quoteSignature}</p>
            <p>BSC transaction: {report.chain.found ? "found" : "not found"}</p>
            {report.chain.publicSender ? <p className="break-all">Sender {report.chain.publicSender}</p> : null}
            {report.chain.recipient ? <p className="break-all">Recipient {report.chain.recipient}</p> : null}
            {report.chain.explorerUrl ? (
              <a className="text-accent" href={report.chain.explorerUrl} target="_blank" rel="noreferrer">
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
