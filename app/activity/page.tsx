"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { Card, Notice, Primary, Shell } from "@/components/kit";
import { apiPost, messageFrom } from "@/lib/client/api";
import { buildReceiptPdf, downloadBlob } from "@/lib/client/pdf";
import { readUnlockSignature } from "@/lib/client/session";
import { listActivity } from "@/lib/client/vault";
import type { ActivityRecord } from "@/lib/types";

type Proof = {
  txHash: string;
  from: string;
  to: string | null;
  value: string;
  timestamp: number | null;
  explorerUrl: string;
  mainWalletIsSender: boolean;
  note: string;
};

export default function ActivityPage() {
  const { address } = useAccount();
  const [rows, setRows] = useState<ActivityRecord[]>([]);
  const [error, setError] = useState("");
  const [proof, setProof] = useState<Proof | null>(null);
  const [selected, setSelected] = useState<ActivityRecord | null>(null);

  useEffect(() => {
    const signature = readUnlockSignature();
    if (!address || !signature) return;
    listActivity(signature, address.toLowerCase())
      .then(setRows)
      .catch((reason) => setError(messageFrom(reason)));
  }, [address]);

  async function lookup(record: ActivityRecord) {
    if (!address || !record.txHash) return;
    setSelected(record);
    setError("");
    try {
      const result = (await apiPost("/api/proof", {
        txHash: record.txHash,
        userAddress: address,
      })) as Proof;
      setProof(result);
    } catch (reason) {
      setProof(null);
      setError(messageFrom(reason));
    }
  }

  function exportReceipt(record: ActivityRecord) {
    const body = {
      label: "Payment receipt",
      timestamp: record.createdAt,
      amount: record.amount,
      symbol: record.symbol,
      bscTxHash: record.txHash ?? null,
      signedStatus: record.statusPayload ?? record.signedQuote ?? null,
    };
    downloadBlob(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }), "payment-receipt.json");
    const lines = [
      "Velope payment receipt",
      `Time: ${body.timestamp}`,
      `Amount: ${body.amount} ${body.symbol}`,
      `BSC tx: ${body.bscTxHash ?? "none"}`,
      "Signed 1Click payload follows in the JSON download.",
      "No other pocket activity is included.",
    ];
    downloadBlob(buildReceiptPdf(lines), "payment-receipt.pdf");
  }

  return (
    <Shell>
      <div className="grid gap-4">
        <Card title="Activity on this device">
          <p className="text-sm text-muted">
            History, memos, and signed 1Click payloads stay in encrypted browser storage. This app does
            not call the invite-only account history endpoint.
          </p>
          {!address ? <Notice>Connect the wallet that unlocked the pocket.</Notice> : null}
          {rows.length === 0 ? <Notice>No local activity yet.</Notice> : null}
          <ul className="grid gap-2">
            {rows.map((row) => (
              <li key={row.id} className="rounded-xl border border-line bg-bg p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="capitalize">{row.kind}</strong>
                  <span className="text-muted">{new Date(row.createdAt).toLocaleString()}</span>
                </div>
                <div className="mt-1">
                  {row.amount} {row.symbol} · {row.status ?? "recorded"}
                </div>
                {row.memo ? <div className="text-muted">{row.memo}</div> : null}
                {row.txHash ? <div className="mt-1 break-all font-mono text-xs">{row.txHash}</div> : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  {row.txHash ? (
                    <button type="button" className="min-h-11 rounded-full border border-line px-3" onClick={() => lookup(row)}>
                      Open proof card
                    </button>
                  ) : null}
                  {row.kind === "payout" ? (
                    <Primary onClick={() => exportReceipt(row)}>Payment receipt</Primary>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {error ? <Notice tone="danger">{error}</Notice> : null}
        </Card>
        {proof && selected ? (
          <Card title="What BscScan sees">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-line bg-bg p-3">
                <h3 className="text-sm text-muted">Public BSC transaction</h3>
                <p className="mt-2 break-all font-mono text-xs">{proof.txHash}</p>
                <p className="mt-2 text-sm">Sender {proof.from}</p>
                <p className="text-sm">Recipient {proof.to ?? "contract"}</p>
                <a className="mt-2 inline-block text-sm text-accent" href={proof.explorerUrl} target="_blank" rel="noreferrer">
                  View on BscScan
                </a>
              </div>
              <div className="rounded-xl border border-line bg-bg p-3">
                <h3 className="text-sm text-muted">Local record</h3>
                <p className="mt-2 text-sm">
                  {selected.amount} {selected.symbol} at {new Date(selected.createdAt).toLocaleString()}
                </p>
                <p className="mt-2 text-sm">
                  {proof.mainWalletIsSender
                    ? "The connected wallet is the sender of this transaction."
                    : "The connected wallet does not appear as the sender of this transaction."}
                </p>
                <p className="mt-2 text-sm text-muted">{proof.note}</p>
              </div>
            </div>
          </Card>
        ) : null}
      </div>
    </Shell>
  );
}
