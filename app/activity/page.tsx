"use client";

import { useEffect, useState } from "react";
import { createPublicClient, fallback, http, isAddress } from "viem";
import { bsc } from "viem/chains";
import { useAccount } from "wagmi";
import { MaskedLink } from "@/components/masked-link";
import { useActivePocket } from "@/components/pocket-mode";
import { PassphraseChecklist, PassphraseInput } from "@/components/passphrase-field";
import { useDiscreet } from "@/components/discreet";
import { ProofCard } from "@/components/proof-card";
import { VaultFilePicker, type VaultBackup } from "@/components/vault-file";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, messageFrom } from "@/lib/client/api";
import { passphraseAccepted } from "@/lib/client/passphrase";
import { exportLocalVault, listLocalActivity, listLocalContacts, listLocalLinks, peekLocalKey, saveLocalActivity, saveLocalContact, saveLocalLink } from "@/lib/client/localPocket";
import { buildReceiptPdf, downloadBlob } from "@/lib/client/pdf";
import { ACTIVITY_REFRESH, humanActivityAmount } from "@/lib/client/pocket";
import { readUnlockSignature } from "@/lib/client/session";
import { exportVault, importVault, listActivity, listCashLinks, listContacts, saveActivity, saveCashLink, saveContact } from "@/lib/client/vault";
import { isPocketEnvelope } from "@/lib/client/vaultFile";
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
  const wallet = useAccount();
  const pocket = useActivePocket();
  const address = pocket.mode === "local" ? pocket.address : wallet.address;
  const [tab, setTab] = useState<"transactions" | "contacts" | "vault">("transactions");
  const [rows, setRows] = useState<ActivityRecord[]>([]);
  const [links, setLinks] = useState<ActivityRecord[]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [error, setError] = useState("");
  const [proofHash, setProofHash] = useState("");
  const [exportPass, setExportPass] = useState("");
  const [exportAgain, setExportAgain] = useState("");
  const [importPass, setImportPass] = useState("");
  const [importBackup, setImportBackup] = useState<VaultBackup | null>(null);
  const [importName, setImportName] = useState("");
  const [showExport, setShowExport] = useState(false);
  const [showExportAgain, setShowExportAgain] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [label, setLabel] = useState("");
  const [contactAddress, setContactAddress] = useState("");
  const [contactChain, setContactChain] = useState("bsc");
  const [contactNote, setContactNote] = useState("");
  const [claimed, setClaimed] = useState<Record<string, boolean>>({});
  const [reveal, setReveal] = useState(false);
  const [revealed, setRevealed] = useState("");
  const discreet = useDiscreet();
  const exportReady = passphraseAccepted(exportPass) && exportPass === exportAgain;

  function hidePasswords() {
    setShowExport(false);
    setShowExportAgain(false);
    setShowImport(false);
  }

  useEffect(() => {
    if (discreet.on) hidePasswords();
  }, [discreet.on]);

  async function settle(
    activity: ActivityRecord[],
    cash: ActivityRecord[],
    write: (record: ActivityRecord) => Promise<void>,
    writeLink: (record: ActivityRecord) => Promise<void>,
  ) {
    const next = [...activity];
    const nextLinks = [...cash];
    for (let index = 0; index < next.length; index += 1) {
      const row = next[index];
      const normalized = row.kind === "cash" ? humanActivityAmount(row.amount) : row.amount;
      let current = normalized === row.amount ? row : { ...row, amount: normalized };
      if (current !== row) {
        await write(current);
        if (current.privateKey) await writeLink(current);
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
            await write(current);
            if (current.privateKey) await writeLink(current);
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
      if (updated.privateKey) await writeLink(updated);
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
    if (!address && pocket.mode === "external") return;
    async function load() {
      if (pocket.mode === "local") {
        if (!pocket.local.unlocked) return;
        const activity = listLocalActivity();
        const cash = listLocalLinks();
        setContacts(listLocalContacts());
        await settle(activity, cash, saveLocalActivity, saveLocalLink);
        return;
      }
      if (!address) return;
      const account = address.toLowerCase();
      const signature = readUnlockSignature();
      if (!signature) return;
      const [activity, cash, people] = await Promise.all([
        listActivity(signature, account),
        listCashLinks(signature, account),
        listContacts(signature, account),
      ]);
      setContacts(people);
      await settle(
        activity,
        cash,
        (record) => saveActivity(signature, account, record),
        (record) => saveCashLink(signature, account, record),
      );
    }
    void load().catch((reason) => setError(messageFrom(reason)));
    const onRefresh = () => {
      void load().catch((reason) => setError(messageFrom(reason)));
    };
    window.addEventListener(ACTIVITY_REFRESH, onRefresh);
    return () => window.removeEventListener(ACTIVITY_REFRESH, onRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, pocket.mode, pocket.local.unlocked]);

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
            {!address && pocket.mode === "external" ? <Notice>Connect the wallet that unlocked the pocket.</Notice> : null}
            {pocket.mode === "local" && !pocket.local.unlocked ? <Notice>Unlock the private pocket to see activity saved on this device.</Notice> : null}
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
              if (!label || !contactAddress) return;
              const record = { id: crypto.randomUUID(), label, address: contactAddress, chain: contactChain, note: contactNote };
              if (pocket.mode === "local") {
                await saveLocalContact(record);
                setContacts(listLocalContacts());
              } else {
                const signature = readUnlockSignature();
                if (!address || !signature) return;
                await saveContact(signature, address.toLowerCase(), record);
                setContacts(await listContacts(signature, address.toLowerCase()));
              }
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
            <p className="text-sm text-muted">
              {pocket.mode === "local"
                ? "A private-pocket file opens with its passphrase only. AES-256-GCM protects the saved backup. The pocket still signs with a standard ERC-191 key."
                : "A connected-wallet file holds history only. Import it with that wallet. The passphrase never leaves this browser."}
            </p>
            {pocket.mode === "local" && pocket.local.backupDirty ? <p className="text-sm text-muted">Backup outdated</p> : null}
            {pocket.mode === "local" ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={async () => {
                  hidePasswords();
                  try {
                    const file = await exportLocalVault();
                    downloadBlob(new Blob([JSON.stringify(file)], { type: "application/json" }), "velope.vpvault");
                  } catch (reason) {
                    setError(messageFrom(reason));
                  }
                }}>
                  Export .vpvault
                </button>
                <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => setReveal(true)}>
                  Show recovery key
                </button>
              </div>
            ) : (
            <>
            <Field label="Export passphrase">
              <PassphraseInput value={exportPass} onChange={setExportPass} shown={showExport} onToggle={() => setShowExport((value) => !value)} />
              <PassphraseChecklist value={exportPass} />
            </Field>
            <Field label="Repeat passphrase">
              <PassphraseInput value={exportAgain} onChange={setExportAgain} shown={showExportAgain} onToggle={() => setShowExportAgain((value) => !value)} />
              {exportAgain.length > 0 && exportAgain !== exportPass ? <p className="mt-1 text-sm text-danger">Passphrases do not match.</p> : null}
            </Field>
            <Field label="Import passphrase">
              <PassphraseInput value={importPass} onChange={setImportPass} shown={showImport} onToggle={() => setShowImport((value) => !value)} />
            </Field>
            <VaultFilePicker
              fileName={importName}
              onSelect={(backup, name) => {
                setImportBackup(backup);
                setImportName(name);
                setError("");
              }}
              onInvalid={(message) => {
                setImportBackup(null);
                setImportName("");
                setError(message);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm disabled:opacity-50" disabled={!exportReady} onClick={async () => {
                hidePasswords();
                const signature = readUnlockSignature();
                if (!address || !signature || !exportReady) {
                  setError("Unlock the pocket before exporting.");
                  return;
                }
                const file = await exportVault(signature, address.toLowerCase(), exportPass);
                downloadBlob(new Blob([JSON.stringify(file)], { type: "application/json" }), "velope.vpvault");
              }}>
                Export .vpvault
              </button>
              <button
                type="button"
                className="min-h-11 rounded-full border border-line px-3 text-sm disabled:opacity-50"
                disabled={!importBackup || !importPass}
                onClick={async () => {
                  hidePasswords();
                  const signature = readUnlockSignature();
                  if (!address || !signature || !importBackup) return;
                  try {
                    if (isPocketEnvelope(importBackup)) {
                      setError("This file is a private pocket. Unlock it from Private pocket, not the connected-wallet backup.");
                      return;
                    }
                    await importVault(signature, address.toLowerCase(), importBackup, importPass);
                    setRows(await listActivity(signature, address.toLowerCase()));
                    setImportBackup(null);
                    setImportName("");
                    setError("");
                  } catch (reason) {
                    setError(messageFrom(reason));
                  }
                }}
              >
                Import .vpvault
              </button>
            </div>
            </>
            )}
            {reveal ? (
              <div className="grid gap-2 rounded-xl border border-line p-3">
                <p className="text-sm">Anyone who copies this key can move the pocket. It is not written into a receipt.</p>
                {revealed ? <p className="break-all font-mono text-xs">{revealed}</p> : (
                  <Primary onClick={() => setRevealed(peekLocalKey() ?? "")}>Show the key</Primary>
                )}
                <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => { setReveal(false); setRevealed(""); }}>
                  Hide
                </button>
              </div>
            ) : null}
          </Card>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {proofHash ? <ProofCard userAddress={address} initialHash={proofHash} auto onClose={() => setProofHash("")} /> : null}
      </div>
    </Shell>
  );
}
