"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { ProofCard } from "@/components/proof-card";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { messageFrom } from "@/lib/client/api";
import { buildReceiptPdf, downloadBlob } from "@/lib/client/pdf";
import { readUnlockSignature } from "@/lib/client/session";
import { exportVault, importVault, listActivity, listCashLinks, listContacts, saveContact } from "@/lib/client/vault";
import type { ActivityRecord, ContactRecord } from "@/lib/types";

export default function ActivityPage() {
  const { address } = useAccount();
  const [rows, setRows] = useState<ActivityRecord[]>([]);
  const [links, setLinks] = useState<ActivityRecord[]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [error, setError] = useState("");
  const [proofHash, setProofHash] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [label, setLabel] = useState("");
  const [contactAddress, setContactAddress] = useState("");
  const [contactChain, setContactChain] = useState("bsc");
  const [contactNote, setContactNote] = useState("");

  useEffect(() => {
    const signature = readUnlockSignature();
    if (!address || !signature) return;
    listActivity(signature, address.toLowerCase()).then(setRows).catch((reason) => setError(messageFrom(reason)));
    listCashLinks(signature, address.toLowerCase()).then(setLinks).catch(() => undefined);
    listContacts(signature, address.toLowerCase()).then(setContacts).catch(() => undefined);
  }, [address]);

  function openProof(record: ActivityRecord) {
    if (record.txHash) setProofHash(record.txHash);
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
                <div className="discreet mt-1">
                  {row.amount} {row.symbol} · {row.status ?? "recorded"}
                </div>
                {row.memo ? <div className="discreet text-muted">{row.memo}</div> : null}
                {row.txHash ? <div className="mt-1 break-all font-mono text-xs">{row.txHash}</div> : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  {row.txHash ? (
                    <button type="button" className="min-h-11 rounded-full border border-line px-3" onClick={() => openProof(row)}>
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
          <Field label="Vault passphrase">
            <input className={inputClass} type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={async () => {
              const signature = readUnlockSignature();
              if (!address || !signature || passphrase.length < 8) {
                setError("Unlock the pocket and use a passphrase of at least 8 characters.");
                return;
              }
              const file = await exportVault(signature, address.toLowerCase(), passphrase);
              downloadBlob(new Blob([JSON.stringify(file)], { type: "application/json" }), "velope.vpvault");
            }}>
              Export .vpvault
            </button>
            <label className="min-h-11 rounded-full border border-line px-3 py-2 text-sm">
              Import .vpvault
              <input type="file" accept=".vpvault,application/json" className="hidden" onChange={async (event) => {
                const signature = readUnlockSignature();
                const file = event.target.files?.[0];
                if (!address || !signature || !file) return;
                try {
                  await importVault(signature, address.toLowerCase(), JSON.parse(await file.text()), passphrase);
                  const next = await listActivity(signature, address.toLowerCase());
                  setRows(next);
                } catch (reason) {
                  setError(messageFrom(reason));
                }
              }} />
            </label>
          </div>
          <Field label="Contact label">
            <input className={inputClass} value={label} onChange={(event) => setLabel(event.target.value)} />
          </Field>
          <Field label="Contact address">
            <input className={inputClass} value={contactAddress} onChange={(event) => setContactAddress(event.target.value)} />
          </Field>
          <Field label="Chain">
            <input className={inputClass} value={contactChain} onChange={(event) => setContactChain(event.target.value)} />
          </Field>
          <Field label="Note">
            <input className={`${inputClass} discreet`} value={contactNote} onChange={(event) => setContactNote(event.target.value)} />
          </Field>
          <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={async () => {
            const signature = readUnlockSignature();
            if (!address || !signature || !label || !contactAddress) return;
            const contact = { id: crypto.randomUUID(), label, address: contactAddress, chain: contactChain, note: contactNote };
            await saveContact(signature, address.toLowerCase(), contact);
            setContacts(await listContacts(signature, address.toLowerCase()));
            setLabel("");
            setContactAddress("");
            setContactNote("");
          }}>
            Save contact
          </button>
          <ul className="grid gap-1 text-sm">
            {contacts.map((contact) => (
              <li key={contact.id}>{contact.label} · {contact.chain}</li>
            ))}
          </ul>
          {links.filter((link) => link.privateKey).map((link) => (
            <button key={link.id} type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => {
              window.location.href = `/claim#${link.privateKey}`;
            }}>
              Reclaim cash link
            </button>
          ))}
        </Card>
        {proofHash ? <ProofCard userAddress={address} initialHash={proofHash} /> : <ProofCard userAddress={address} />}
      </div>
    </Shell>
  );
}
