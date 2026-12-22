"use client";

import { useEffect, useState } from "react";
import { createPublicClient, fallback, http, isAddress } from "viem";
import { bsc } from "viem/chains";
import { useAccount } from "wagmi";
import { MaskedLink } from "@/components/masked-link";
import { ProofCard } from "@/components/proof-card";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, messageFrom } from "@/lib/client/api";
import { buildReceiptPdf, downloadBlob } from "@/lib/client/pdf";
import { ACTIVITY_REFRESH, humanActivityAmount } from "@/lib/client/pocket";
import { readUnlockSignature } from "@/lib/client/session";
import { exportVault, importVault, listActivity, listCashLinks, listContacts, saveActivity, saveCashLink, saveContact } from "@/lib/client/vault";
import type { ActivityRecord, ContactRecord } from "@/lib/types";

const OPEN_STATUS = new Set(["PROCESSING", "PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX"]);
const FINAL_STATUS = new Set(["SUCCESS", "REFUNDED", "FAILED"]);
const transport = fallback([
  http("https://bsc-dataseed.bnbchain.org"),
  http("https://bsc-dataseed1.defibit.io"),
  http("https://bsc-dataseed1.ninicoin.io"),
  http("https://bsc-rpc.publicnode.com"),
]);

function shownAmount(amount: string) {
  return humanActivityAmount(amount);
}

function readFinal(body: Record<string, unknown>) {
  const payload = (body.statusPayload && typeof body.statusPayload === "object" ? body.statusPayload : {}) as {
    status?: string;
    swapDetails?: { destinationChainTxHashes?: Array<{ hash?: string }> };
  };
  const status = String(payload.status ?? body.status ?? "");
  const txHash = payload.swapDetails?.destinationChainTxHashes?.find((item) => item.hash?.startsWith("0x"))?.hash;
  return { status, txHash };
}

export default function ActivityPage() {
  const { address } = useAccount();
  const [tab, setTab] = useState<"transactions" | "contacts" | "vault">("transactions");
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
  const [claimed, setClaimed] = useState<Record<string, boolean>>({});

  async function settle(signature: Uint8Array, account: string, activity: ActivityRecord[], cash: ActivityRecord[]) {
    const next = [...activity];
    const nextLinks = [...cash];
    for (let index = 0; index < next.length; index += 1) {
      const row = next[index];
      const normalized = row.kind === "cash" ? humanActivityAmount(row.amount) : row.amount;
      let current = normalized === row.amount ? row : { ...row, amount: normalized };
      if (current !== row) {
        await saveActivity(signature, account, current);
        if (current.privateKey) await saveCashLink(signature, account, current);
      }
      if (current.depositAddress && OPEN_STATUS.has((current.status ?? "").toUpperCase())) {
        try {
          const memo = current.signedQuote?.quote?.depositMemo;
          const query = new URLSearchParams({ depositAddress: current.depositAddress });
          if (memo) query.set("depositMemo", memo);
          const body = (await apiGet(`/api/status?${query.toString()}`)) as Record<string, unknown>;
          const { status, txHash } = readFinal(body);
          if (FINAL_STATUS.has(status.toUpperCase())) {
            current = { ...current, status, txHash: txHash ?? current.txHash, statusPayload: body };
            await saveActivity(signature, account, current);
            if (current.privateKey) await saveCashLink(signature, account, current);
          }
        } catch {
          // Leave the stored status when 1Click is busy.
        }
      }
      next[index] = current;
      const linkIndex = nextLinks.findIndex((link) => link.id === current.id);
      if (linkIndex >= 0) nextLinks[linkIndex] = current;
    }
    for (let index = 0; index < nextLinks.length; index += 1) {
      const link = nextLinks[index];
      const amount = humanActivityAmount(link.amount);
      if (amount === link.amount) continue;
      const updated = { ...link, amount };
      nextLinks[index] = updated;
      if (updated.privateKey) await saveCashLink(signature, account, updated);
    }
    setRows(next);
    setLinks(nextLinks);
    const holders = nextLinks.filter((link) => link.counterparty && isAddress(link.counterparty));
    if (!holders.length) return;
    const client = createPublicClient({ chain: bsc, transport });
    const flags: Record<string, boolean> = {};
    await Promise.all(
      holders.map(async (link) => {
        try {
          const balance = await client.getBalance({ address: link.counterparty as `0x${string}` });
          const age = Date.now() - Date.parse(link.createdAt);
          const funded = (link.status ?? "").toUpperCase() === "SUCCESS" || age > 2 * 60 * 1000;
          flags[link.counterparty!.toLowerCase()] = balance === 0n && funded;
        } catch {
          flags[link.counterparty!.toLowerCase()] = false;
        }
      }),
    );
    setClaimed(flags);
  }

  useEffect(() => {
    if (!address) return;
    const account = address.toLowerCase();
    async function load() {
      const signature = readUnlockSignature();
      if (!signature) return;
      const [activity, cash, people] = await Promise.all([
        listActivity(signature, account),
        listCashLinks(signature, account),
        listContacts(signature, account),
      ]);
      setContacts(people);
      await settle(signature, account, activity, cash);
    }
    void load().catch((reason) => setError(messageFrom(reason)));
    const onRefresh = () => {
      void load().catch((reason) => setError(messageFrom(reason)));
    };
    window.addEventListener(ACTIVITY_REFRESH, onRefresh);
    return () => window.removeEventListener(ACTIVITY_REFRESH, onRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  function exportReceipt(record: ActivityRecord) {
    const body = {
      label: "Payment receipt",
      timestamp: record.createdAt,
      amount: shownAmount(record.amount),
      symbol: record.symbol,
      bscTxHash: record.txHash ?? null,
      signedQuote: record.signedQuote ?? null,
      signedStatus: record.statusPayload ?? null,
    };
    downloadBlob(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }), "payment-receipt.json");
    downloadBlob(
      buildReceiptPdf([
        "Velope payment receipt",
        `Time: ${body.timestamp}`,
        `Amount: ${body.amount} ${body.symbol}`,
        `BSC tx: ${body.bscTxHash ?? "none"}`,
        "Signed 1Click payload follows in the JSON download.",
        "No other pocket activity is included.",
      ]),
      "payment-receipt.pdf",
    );
  }

  return (
    <Shell>
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["transactions", "Transactions"],
              ["contacts", "Contacts"],
              ["vault", "Vault backup"],
            ] as const
          ).map(([id, name]) => (
            <button key={id} type="button" className={`min-h-11 rounded-full px-4 text-sm ${tab === id ? "bg-accent text-accent-ink" : "border border-line"}`} onClick={() => setTab(id)}>
              {name}
            </button>
          ))}
        </div>
        {tab === "transactions" ? (
          <Card title="Activity on this device">
            <p className="text-sm text-muted">History, memos, and signed 1Click payloads stay in encrypted browser storage.</p>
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
                    {shownAmount(row.amount)} {row.symbol} · {row.status ?? "recorded"}
                    {row.kind === "cash" && row.counterparty && claimed[row.counterparty.toLowerCase()] ? (
                      <span className="ml-2 text-muted">Claimed</span>
                    ) : null}
                  </div>
                  {row.memo ? <div className="discreet text-muted">{row.memo}</div> : null}
                  {row.txHash ? <div className="mt-1 break-all font-mono text-xs">{row.txHash}</div> : null}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {row.txHash ? (
                      <button type="button" className="min-h-11 rounded-full border border-line px-3" onClick={() => setProofHash(row.txHash ?? "")}>
                        Open proof card
                      </button>
                    ) : null}
                    {row.kind === "payout" ? <Primary onClick={() => exportReceipt(row)}>Payment receipt</Primary> : null}
                  </div>
                </li>
              ))}
            </ul>
            {links.filter((link) => link.privateKey).map((link) => {
              const swept = Boolean(link.counterparty && claimed[link.counterparty.toLowerCase()]);
              return (
              <div key={link.id} className="rounded-xl border border-line p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm">Cash link · {shownAmount(link.amount)} {link.symbol}</p>
                  {swept ? <span className="rounded-full border border-line px-2 py-1 text-xs text-muted">Claimed</span> : null}
                </div>
                <MaskedLink url={`${typeof window === "undefined" ? "" : window.location.origin}/claim#${link.privateKey}`} />
                {swept ? null : (
                  <button type="button" className="mt-2 min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => { window.location.href = `/claim#${link.privateKey}`; }}>
                    Reclaim
                  </button>
                )}
              </div>
              );
            })}
          </Card>
        ) : null}
        {tab === "contacts" ? (
          <Card title="Encrypted contacts">
            <Field label="Label">
              <input className={inputClass} value={label} onChange={(event) => setLabel(event.target.value)} />
            </Field>
            <Field label="Address">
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
              await saveContact(signature, address.toLowerCase(), { id: crypto.randomUUID(), label, address: contactAddress, chain: contactChain, note: contactNote });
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
          </Card>
        ) : null}
        {tab === "vault" ? (
          <Card title="Encrypted vault backup">
            <p className="text-sm text-muted">Export or import a .vpvault file. The passphrase never leaves this browser.</p>
            <Field label="Passphrase">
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
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line bg-surface-2 px-4 text-sm">
                Import .vpvault
                <input type="file" accept=".vpvault,application/json" className="sr-only" onChange={async (event) => {
                  const signature = readUnlockSignature();
                  const file = event.target.files?.[0];
                  if (!address || !signature || !file) return;
                  try {
                    await importVault(signature, address.toLowerCase(), JSON.parse(await file.text()), passphrase);
                    setRows(await listActivity(signature, address.toLowerCase()));
                  } catch (reason) {
                    setError(messageFrom(reason));
                  }
                }} />
              </label>
            </div>
          </Card>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {proofHash ? <ProofCard userAddress={address} initialHash={proofHash} auto onClose={() => setProofHash("")} /> : null}
      </div>
    </Shell>
  );
}
