"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { isAddress } from "viem";
import { useAccount } from "wagmi";
import { CashLinkActions } from "@/components/cash-link-actions";
import { CreditBanner, usePocketBalances } from "@/components/balance-store";
import { UnlockPocketCard, useActivePocket } from "@/components/pocket-mode";
import { PassphraseChecklist, PassphraseInput } from "@/components/passphrase-field";
import { useDiscreet, CafeMask } from "@/components/discreet";
import { ProofCard } from "@/components/proof-card";
import { VaultFilePicker, type VaultBackup } from "@/components/vault-file";
import { PocketBalances } from "@/components/balances";
import { copyText } from "@/components/feedback";
import { Field, Notice, Primary, Segmented, Shell, inputClass } from "@/components/kit";
import { apiGet, messageFrom } from "@/lib/client/api";
import { passphraseAccepted } from "@/lib/client/passphrase";
import { exportLocalVault, listLocalActivity, listLocalContacts, listLocalLinks, peekLocalKey, readAutoLockMinutes, renameLocalPocket, saveLocalActivity, saveLocalContact, saveLocalLink, writeAutoLockMinutes, type AutoLockMinutes } from "@/lib/client/localPocket";
import { buildReceiptPdf, downloadBlob, offerVaultFile, receiptDownloadName, vaultDownloadName } from "@/lib/client/pdf";
import { readNativeBalance } from "@/lib/client/cashLink";
import { cashPhase, cashPhaseLabel, cashLinkPending, type CashPhase } from "@/lib/client/history";
import { localBackupCopy } from "@/lib/client/pocketSync";
import { PAYOUT_CHAINS } from "@/lib/client/suite";
import { ACTIVITY_REFRESH, humanActivityAmount, requestBalanceRefresh } from "@/lib/client/pocket";
import { encodeProofLink } from "@/lib/client/proofLink";
import { readUnlockSignature } from "@/lib/client/session";
import { exportVault, importVault, listActivity, listCashLinks, listContacts, saveActivity, saveCashLink, saveContact } from "@/lib/client/vault";
import { isPocketEnvelope } from "@/lib/client/vaultFile";
import type { ActivityRecord, ContactRecord } from "@/lib/types";

const SyncQrModal = dynamic(() => import("@/components/sync-qr-modal").then((mod) => mod.SyncQrModal), { ssr: false });
const QrScannerModal = dynamic(() => import("@/components/qr-scanner-modal").then((mod) => mod.QrScannerModal), { ssr: false });
const HandoffModal = dynamic(() => import("@/components/handoff-modal").then((mod) => mod.HandoffModal), { ssr: false });

const OPEN_STATUS = new Set(["PROCESSING", "PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX"]);
const FINAL_STATUS = new Set(["SUCCESS", "REFUNDED", "FAILED"]);

function statusTone(status?: string) {
  const value = (status ?? "").toUpperCase();
  if (value === "SUCCESS" || value === "CONFIRMED" || value === "SETTLED") return { label: "Settled", className: "tag text-ok" };
  if (value === "CANCELLED" || value === "CANCELED") return { label: "Cancelled", className: "tag text-secondary" };
  if (value === "CLAIMED") return { label: "Claimed", className: "tag text-ok" };
  if (value === "REFUNDED") return { label: "Refunded", className: "tag text-secondary" };
  if (value === "FAILED") return { label: "Failed", className: "tag text-danger" };
  if (!value) return { label: "Recorded", className: "tag text-secondary" };
  return { label: status ?? "Recorded", className: "tag text-secondary" };
}

function HashCopy({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const shown = value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 font-mono text-xs text-muted"
      onClick={() => {
        void copyText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      <CafeMask kind="secret">{shown}</CafeMask>
      <span aria-hidden="true">{copied ? "✓" : "⧉"}</span>
      <span className="sr-only">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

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
  const { watchBnbCredit } = usePocketBalances();
  const address = pocket.mode === "local" ? pocket.address : wallet.address;
  const [tab, setTab] = useState<"transactions" | "cash" | "contacts" | "vault">("transactions");
  const [rows, setRows] = useState<ActivityRecord[]>([]);
  const rowCount = useRef(0);
  rowCount.current = rows.length;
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
  const [phases, setPhases] = useState<Record<string, CashPhase>>({});
  const [reveal, setReveal] = useState(false);
  const [revealed, setRevealed] = useState("");
  const [syncOpen, setSyncOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [lockMinutes, setLockMinutes] = useState<AutoLockMinutes>(15);
  const [proofCopied, setProofCopied] = useState("");
  const [proofRecord, setProofRecord] = useState<ActivityRecord | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [nameDraft, setNameDraft] = useState(pocket.local.name ?? "");
  const [editingName, setEditingName] = useState(false);
  const [creditNote, setCreditNote] = useState<{ amount: string; txHash?: string } | null>(null);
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

  useEffect(() => {
    setNameDraft(pocket.local.name ?? "");
    setEditingName(false);
  }, [pocket.local.name]);

  async function settle(
    activity: ActivityRecord[],
    cash: ActivityRecord[],
    write: (record: ActivityRecord) => Promise<void>,
    writeLink: (record: ActivityRecord) => Promise<void>,
    live: () => boolean,
  ) {
    const next = [...activity];
    const nextLinks = [...cash];
    for (let index = 0; index < next.length; index += 1) {
      const row = next[index];
      const normalized = row.kind === "cash" ? humanActivityAmount(row.amount) : row.amount;
      let current = normalized === row.amount ? row : { ...row, amount: normalized };
      if (current !== row) {
        if (!live()) return;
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
            if (!live()) return;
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
      if (!live()) return;
      const updated = { ...link, amount };
      nextLinks[index] = updated;
      if (updated.privateKey) await writeLink(updated);
    }
    if (!live()) return;
    setRows(next);
    setLinks(nextLinks);
    const holders = nextLinks.filter((link) => link.counterparty && isAddress(link.counterparty));
    if (!holders.length) {
      setPhases({});
      return;
    }
    const flags: Record<string, CashPhase> = {};
    await Promise.all(
      holders.map(async (link) => {
        try {
          const balance = await readNativeBalance(link.counterparty as `0x${string}`);
          flags[link.counterparty!.toLowerCase()] = cashPhase(link.status, balance === 0n);
        } catch {
          flags[link.counterparty!.toLowerCase()] = cashPhase(link.status, false);
        }
      }),
    );
    if (!live()) return;
    setPhases(flags);
  }

  useEffect(() => {
    let active = true;
    const unlockedNow = pocket.mode !== "local" || pocket.local.unlocked;
    if (unlockedNow && rowCount.current === 0) setHydrated(false);
    async function load() {
      try {
      if (pocket.mode === "local") {
        if (!pocket.local.unlocked) {
          if (active) {
            setRows([]);
            setLinks([]);
            setContacts([]);
            setPhases({});
            setRevealed("");
            setReveal(false);
            setError("");
          }
          return;
        }
        const activity = listLocalActivity();
        const cash = listLocalLinks();
        if (!active) return;
        setContacts(listLocalContacts());
        await settle(activity, cash, saveLocalActivity, saveLocalLink, () => active);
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
        () => active,
      );
      } catch (reason) {
        if (active) setError(messageFrom(reason));
      } finally {
        if (active && (pocket.mode !== "local" || pocket.local.unlocked)) setHydrated(true);
      }
    }
    if (!address && pocket.mode === "external") {
      setHydrated(true);
      return;
    }
    void load();
    const onRefresh = () => {
      void load().catch((reason) => {
        if (active) setError(messageFrom(reason));
      });
    };
    window.addEventListener(ACTIVITY_REFRESH, onRefresh);
    return () => {
      active = false;
      window.removeEventListener(ACTIVITY_REFRESH, onRefresh);
    };
  }, [address, pocket.mode, pocket.local.unlocked]);

  useEffect(() => {
    setLockMinutes(readAutoLockMinutes());
  }, []);

  function receiptOf(record: ActivityRecord) {
    return {
      label: "Payment receipt",
      timestamp: record.createdAt,
      amount: shownAmount(record.amount),
      symbol: record.symbol,
      bscTxHash: record.txHash ?? null,
      signedQuote: record.signedQuote ?? null,
      signedStatus: record.statusPayload ?? null,
    };
  }

  function activityProof(record: ActivityRecord, phase?: CashPhase) {
    const value = (record.status ?? "").toUpperCase();
    const failed = value === "FAILED" || value === "REFUNDED" || value === "FAILURE" || phase === "failed";
    const cancelled = value === "CANCELLED" || value === "CANCELED" || phase === "cancelled";
    const limit = /limit order/i.test(record.memo);
    const privateFill = record.kind === "swap" || limit;
    const receiptData = Boolean(record.signedQuote) || record.statusPayload != null;
    const settled = value === "SUCCESS" || value === "CONFIRMED" || value === "SETTLED" || value === "FILLED" || value === "CLAIMED";
    const cashSettled = record.kind === "cash" && (value === "SETTLED" || value === "CLAIMED" || value === "SUCCESS" || value === "CONFIRMED" || phase === "claimed" || cashPhase(record.status, false) === "claimed");
    if (privateFill) {
      return { proof: !failed && !cancelled && settled, copy: false, receipt: false, scan: false, variant: "private" as const };
    }
    if (record.kind === "topup" || record.kind === "shield") {
      const done = !failed && !cancelled && (settled || Boolean(record.txHash));
      return { proof: done, copy: false, receipt: false, scan: Boolean(record.txHash), variant: "deposit" as const };
    }
    if (failed || cancelled) {
      return { proof: false, copy: false, receipt: false, scan: Boolean(record.txHash), variant: "payout" as const };
    }
    if (record.kind === "cash") {
      if (!cashSettled) return { proof: false, copy: false, receipt: false, scan: Boolean(record.txHash), variant: "payout" as const };
      return { proof: true, copy: receiptData, receipt: receiptData, scan: Boolean(record.txHash), variant: "payout" as const };
    }
    if (record.kind === "payout" && settled) {
      return { proof: true, copy: receiptData, receipt: receiptData, scan: Boolean(record.txHash), variant: "payout" as const };
    }
    return { proof: false, copy: false, receipt: false, scan: Boolean(record.txHash), variant: "payout" as const };
  }

  function csvCell(value: string) {
    if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
    return value;
  }

  function exportActivityCsv() {
    const header = ["Date", "Type", "Status", "Asset", "Amount", "Recipient", "Memo", "Tx Hash", "BscScan URL"];
    const lines = rows.map((row) => [
      row.createdAt,
      row.kind,
      row.status ?? "",
      row.symbol,
      shownAmount(row.amount),
      row.counterparty ?? "",
      row.memo,
      row.txHash ?? "",
      row.txHash ? `https://bscscan.com/tx/${row.txHash}` : "",
    ].map((value) => csvCell(value)).join(","));
    const body = [header.join(","), ...lines].join("\n");
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(new Blob([body], { type: "text/csv;charset=utf-8" }), `velope-activity-${stamp}.csv`);
  }

  async function copyProof(record: ActivityRecord) {
    const url = await encodeProofLink(receiptOf(record), window.location.origin);
    await copyText(url);
    setProofCopied(record.id);
    window.setTimeout(() => setProofCopied((current) => (current === record.id ? "" : current)), 1200);
  }

  function exportReceipt(record: ActivityRecord) {
    const body = receiptOf(record);
    const receiptName = receiptDownloadName(pocket.local.name, record.txHash);
    downloadBlob(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }), receiptName);
    downloadBlob(
      buildReceiptPdf([
        "Velope payment receipt",
        `Time: ${body.timestamp}`,
        `Amount: ${body.amount} ${body.symbol}`,
        `BSC tx: ${body.bscTxHash ?? "none"}`,
        "Signed 1Click payload follows in the JSON download.",
        "No other pocket activity is included.",
      ]),
      receiptName.replace(/\.json$/, ".pdf"),
    );
  }

  async function downloadPocketVault() {
    hidePasswords();
    try {
      const file = await exportLocalVault(true);
      await offerVaultFile(file, vaultDownloadName(pocket.address ?? pocket.local.address, pocket.local.name));
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function persistCash(next: ActivityRecord) {
    if (!address) return;
    const account = address.toLowerCase();
    if (pocket.mode === "local") {
      await saveLocalActivity(next);
      if (next.privateKey) await saveLocalLink(next);
      setRows(listLocalActivity());
      setLinks(listLocalLinks());
    } else {
      const signature = readUnlockSignature();
      if (!signature) return;
      await saveActivity(signature, account, next);
      if (next.privateKey) await saveCashLink(signature, account, next);
      setRows(await listActivity(signature, account));
      setLinks(await listCashLinks(signature, account));
    }
    if (next.counterparty) {
      setPhases((current) => ({ ...current, [next.counterparty!.toLowerCase()]: cashPhase(next.status, false) }));
    }
    requestBalanceRefresh();
  }

  function claimUrl(privateKey?: string) {
    if (!privateKey || typeof window === "undefined") return "";
    return `${window.location.origin}/claim#${privateKey}`;
  }

  const pocketAddress = pocket.address ?? pocket.local.address;
  const lockedLocal = pocket.mode === "local" && !pocket.local.unlocked;
  if (
    lockedLocal &&
    (rows.length > 0 || links.length > 0 || contacts.length > 0 || revealed || reveal || proofHash || proofRecord || syncOpen || scanOpen || handoffOpen || error || Object.keys(phases).length > 0)
  ) {
    setRows([]);
    setLinks([]);
    setContacts([]);
    setPhases({});
    setRevealed("");
    setReveal(false);
    setProofHash("");
    setProofRecord(null);
    setSyncOpen(false);
    setScanOpen(false);
    setHandoffOpen(false);
    setError("");
  }
  const backup = localBackupCopy(pocket.local);
  const showBackup = pocket.mode === "local" && pocket.local.unlocked;
  const secondary = "h-8 rounded-lg border border-white/10 bg-[#1B1E23] px-3 text-xs hover:bg-[#22262C]";

  function ProofButtons({ record, phase }: { record: ActivityRecord; phase?: CashPhase }) {
    const actions = activityProof(record, phase);
    if (!actions.proof && !actions.copy && !actions.receipt) return null;
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        {actions.proof ? (
          <button type="button" className={secondary} onClick={() => { setProofRecord(record); setProofHash(record.txHash ?? ""); }}>Proof card</button>
        ) : null}
        {actions.copy ? (
          <button type="button" className={secondary} onClick={() => void copyProof(record).catch((reason) => setError(messageFrom(reason)))}>
            {proofCopied === record.id ? "Copied ✓" : "Copy proof link"}
          </button>
        ) : null}
        {actions.receipt ? (
          <button type="button" className={secondary} onClick={() => exportReceipt(record)}>Receipt</button>
        ) : null}
      </div>
    );
  }

  function linkPhase(record: ActivityRecord): CashPhase {
    const key = record.counterparty?.toLowerCase();
    if (key && phases[key]) return phases[key];
    return cashPhase(record.status, false);
  }

  const cashItems = lockedLocal
    ? []
    : (() => {
        const byId = new Map<string, ActivityRecord>();
        for (const link of links) byId.set(link.id, link);
        for (const row of rows) {
          if (row.kind !== "cash") continue;
          const existing = byId.get(row.id);
          byId.set(row.id, existing ? { ...row, ...existing, privateKey: existing.privateKey || row.privateKey, signedQuote: existing.signedQuote ?? row.signedQuote, statusPayload: existing.statusPayload ?? row.statusPayload, txHash: existing.txHash || row.txHash } : row);
        }
        return [...byId.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      })();
  const activeCash = cashItems.filter((record) => cashLinkPending(linkPhase(record)));
  const historyCash = cashItems.filter((record) => !cashLinkPending(linkPhase(record)));
  const pendingCount = activeCash.length;

  return (
    <Shell>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <aside className="hidden xl:sticky xl:top-24 xl:col-span-3 xl:block">
          <PocketBalances />
        </aside>
        <div className="grid gap-4 lg:col-span-8 xl:col-span-6">
          {lockedLocal ? (
            <UnlockPocketCard title="Pocket is locked" detail="Unlock to view transactions, cash links, and contacts saved on this device." />
          ) : (
          <section className="rounded-xl border border-line bg-surface p-5 sm:p-6">
            <Segmented
              nowrap
              value={tab}
              onChange={(id) => {
                if (id === "contacts" || id === "vault" || id === "cash" || id === "transactions") setTab(id);
              }}
              options={[
                { id: "transactions", label: "Transactions", short: "Txns" },
                { id: "cash", label: pendingCount ? `Cash Links (${pendingCount})` : "Cash Links", short: pendingCount ? `Cash (${pendingCount})` : "Cash" },
                { id: "contacts", label: "Contacts", short: "Contacts" },
                { id: "vault", label: "Vault & Backup", short: "Vault" },
              ]}
            />
            {tab === "transactions" ? (
              <div className="mt-5 grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-secondary">History, memos, and signed 1Click payloads stay in encrypted browser storage.</p>
                  {rows.length > 0 ? (
                    <button type="button" className={secondary} onClick={exportActivityCsv}>Export CSV</button>
                  ) : null}
                </div>
                {!address && pocket.mode === "external" ? <Notice>Connect the wallet that unlocked the pocket.</Notice> : null}
                {!hydrated && rows.length === 0 ? (
                  <p className="text-sm text-secondary">Loading activity...</p>
                ) : hydrated && rows.length === 0 ? (
                  <p className="text-sm text-secondary">No local activity yet.</p>
                ) : null}
                <ul className="thin-scroll grid max-h-[620px] gap-2 overflow-y-auto pr-1">
                  {rows.map((row) => {
                    const tone = statusTone(row.status);
                    const actions = activityProof(row);
                    return (
                      <li key={row.id} className="rounded-xl border border-white/10 bg-[#1B1E23] p-3 text-sm">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="capitalize">{row.kind} · <CafeMask className="font-mono tabular-nums">{shownAmount(row.amount)} {row.symbol}</CafeMask></p>
                            {row.counterparty ? <p className="mt-1 truncate font-mono text-xs text-muted"><CafeMask kind="address">{row.counterparty.length > 12 ? `${row.counterparty.slice(0, 6)}…${row.counterparty.slice(-4)}` : row.counterparty}</CafeMask></p> : null}
                            {row.memo ? <p className="mt-1 text-xs text-muted"><CafeMask kind="secret">{row.memo}</CafeMask></p> : null}
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <span className={tone.className}>{tone.label}</span>
                            <span className="font-mono text-[11px] tabular-nums text-muted">{new Date(row.createdAt).toLocaleString()}</span>
                          </div>
                        </div>
                        {actions.scan && row.txHash ? <div className="mt-2"><HashCopy value={row.txHash} /></div> : null}
                        <ProofButtons record={row} />
                        {actions.scan && row.txHash ? (
                          <a className="mt-2 inline-block text-xs text-accent" href={`https://bscscan.com/tx/${row.txHash}`} target="_blank" rel="noreferrer">
                            View on BscScan
                          </a>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
            {tab === "cash" ? (
              <div className="mt-5 grid gap-5">
                <CreditBanner note={creditNote} onDismiss={() => setCreditNote(null)} />
                <p className="text-sm text-secondary">Unclaimed links stay on this device. The claim URL stays hidden until you reveal it.</p>
                {!hydrated ? <p className="text-sm text-secondary">Loading cash links...</p> : null}
                {hydrated && cashItems.length === 0 ? <p className="text-sm text-secondary">No cash links yet.</p> : null}
                {activeCash.length || historyCash.length ? (
                <div className="thin-scroll grid max-h-[620px] gap-5 overflow-y-auto pr-1">
                {activeCash.length ? (
                  <div className="grid gap-2">
                    <h3 className="text-sm font-medium">Active (unclaimed)</h3>
                    <ul className="grid gap-2">
                      {activeCash.map((record) => {
                        const phase = linkPhase(record);
                        return (
                          <li key={record.id} className="rounded-xl border border-white/10 bg-[#1B1E23] p-3 text-sm">
                            <div className="flex items-start justify-between gap-3">
                              <p className="font-mono tabular-nums"><CafeMask>{shownAmount(record.amount)} {record.symbol}</CafeMask></p>
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                <span className={`tag ${phase === "ready" ? "text-ok" : "text-muted"}`}>{cashPhaseLabel(phase)}</span>
                                <span className="font-mono text-[11px] tabular-nums text-muted">{new Date(record.createdAt).toLocaleString()}</span>
                              </div>
                            </div>
                            {phase === "funding" ? <p className="mt-2 text-sm text-secondary">Funding on BSC... Share stays off until it settles.</p> : null}
                            {record.privateKey ? (
                              <CashLinkActions
                                url={claimUrl(record.privateKey)}
                                phase={phase}
                                account={address ?? ""}
                                onResolved={(result) => {
                                  if (result.status === "CANCELLED" && result.reclaimed) {
                                    setCreditNote({ amount: result.reclaimed, txHash: result.txHash });
                                    watchBnbCredit();
                                  }
                                  void persistCash({ ...record, status: result.status, ...(result.txHash ? { txHash: result.txHash } : {}) });
                                }}
                              />
                            ) : null}
                            {record.txHash ? (
                              <a className="mt-2 inline-block text-xs text-accent" href={`https://bscscan.com/tx/${record.txHash}`} target="_blank" rel="noreferrer">
                                View on BscScan
                              </a>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
                {historyCash.length ? (
                  <div className="grid gap-2">
                    <h3 className="text-sm font-medium">History</h3>
                    <ul className="grid gap-2">
                      {historyCash.map((record) => {
                        const phase = linkPhase(record);
                        const tone = phase === "failed" ? "text-danger" : phase === "cancelled" ? "text-secondary" : "text-ok";
                        return (
                          <li key={record.id} className="rounded-xl border border-white/10 bg-[#1B1E23] p-3 text-sm">
                            <div className="flex items-start justify-between gap-3">
                              <p className="font-mono tabular-nums"><CafeMask>{shownAmount(record.amount)} {record.symbol}</CafeMask></p>
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                <span className={`tag ${tone}`}>{cashPhaseLabel(phase)}</span>
                                <span className="font-mono text-[11px] tabular-nums text-muted">{new Date(record.createdAt).toLocaleString()}</span>
                              </div>
                            </div>
                            <p className="mt-2 text-sm text-secondary">
                              {phase === "failed"
                                ? "Funding failed. Share stays off for this link."
                                : phase === "cancelled"
                                  ? "Cancelled. The BNB was reclaimed to your pocket."
                                  : "This link was already swept."}
                            </p>
                            {phase === "claimed" ? <ProofButtons record={record} phase={phase} /> : null}
                            {activityProof(record, phase).scan && record.txHash ? (
                              <a className="mt-2 inline-block text-xs text-accent" href={`https://bscscan.com/tx/${record.txHash}`} target="_blank" rel="noreferrer">
                                View on BscScan
                              </a>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
                </div>
                ) : null}
              </div>
            ) : null}
            {tab === "contacts" ? (
              <div className="mt-5 grid gap-3">
                <Field label="Label">
                  <input className={inputClass} value={label} onChange={(event) => setLabel(event.target.value)} />
                </Field>
                <Field label="Address">
                  <input className={inputClass} value={contactAddress} onChange={(event) => setContactAddress(event.target.value)} />
                </Field>
                <Field label="Chain">
                  <select className={inputClass} value={contactChain} onChange={(event) => setContactChain(event.target.value)}>
                    {PAYOUT_CHAINS.map((chain) => (
                      <option key={chain.id} value={chain.id}>{chain.label}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Note">
                  <input className={inputClass} value={contactNote} onChange={(event) => setContactNote(event.target.value)} />
                </Field>
                <div className="w-fit">
                <Primary type="button" onClick={async () => {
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
                </Primary>
                </div>
                <ul className="grid gap-2 text-sm">
                  {contacts.map((contact) => (
                    <li key={contact.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#1B1E23] px-3 py-2">
                      <span>{contact.label}</span>
                      <span className="flex min-w-0 items-center justify-end gap-2 text-xs text-muted">
                        <CafeMask kind="address">{contact.address.length > 12 ? `${contact.address.slice(0, 6)}…${contact.address.slice(-4)}` : contact.address}</CafeMask>
                        <span>{PAYOUT_CHAINS.find((chain) => chain.id === contact.chain)?.label ?? contact.chain.toUpperCase()}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {tab === "vault" ? (
              <div className="mt-5 grid gap-4">
                <div className="rounded-xl border border-[rgba(212,175,106,0.4)] bg-[#1B1E23] p-4">
                  <p className="text-sm font-medium">v3 AES-GCM .vpvault</p>
                  <p className="mt-1 text-sm text-secondary">
                    {pocket.mode === "local"
                      ? "A new backup binds the file header as additional data. The passphrase never leaves this browser. The pocket still signs with a standard ERC-191 key."
                      : "A connected-wallet file holds history only. Import it with that wallet. The passphrase never leaves this browser."}
                  </p>
                </div>
                {pocket.mode === "local" && showBackup ? <p className={`text-sm ${backup.tone === "ok" ? "text-ok" : "text-warn"}`}>{backup.text}</p> : null}
                {pocket.mode === "local" ? (
                  <div>
                    <p className="text-sm text-secondary">Auto-lock after inactivity</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {([5, 15, 30] as const).map((minutes) => (
                        <button
                          key={minutes}
                          type="button"
                          className={`h-8 rounded-lg border px-2.5 text-xs ${lockMinutes === minutes ? "border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "border-white/10 text-secondary"}`}
                          onClick={() => {
                            writeAutoLockMinutes(minutes);
                            setLockMinutes(minutes);
                          }}
                        >
                          {minutes}m
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                {pocket.mode === "local" && pocket.local.unlocked ? (
                  <div>
                    <p className="text-sm text-secondary">Pocket name</p>
                    {editingName ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <input id="pocket-name" name="pocketName" maxLength={24} className={inputClass} value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} placeholder="Optional, 24 characters" />
                        <button
                          type="button"
                          className="h-10 shrink-0 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
                          onClick={() => {
                            void renameLocalPocket(nameDraft)
                              .then(() => setEditingName(false))
                              .catch((reason) => setError(messageFrom(reason)));
                          }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="h-10 shrink-0 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
                          onClick={() => {
                            setNameDraft(pocket.local.name ?? "");
                            setEditingName(false);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : pocket.local.name ? (
                      <div className="mt-2 flex items-center gap-2">
                        <span className="text-sm">{pocket.local.name}</span>
                        <button type="button" className="h-8 rounded-lg border border-white/10 px-2 text-xs hover:bg-[#22262C]" onClick={() => { setNameDraft(pocket.local.name ?? ""); setEditingName(true); }}>
                          Edit
                        </button>
                      </div>
                    ) : (
                      <div className="mt-2 flex items-center gap-2">
                        <span className="text-sm text-muted">Unnamed pocket</span>
                        <button type="button" className="h-8 rounded-lg border border-white/10 px-2 text-xs hover:bg-[#22262C]" onClick={() => { setNameDraft(""); setEditingName(true); }}>
                          Add name
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
                {pocket.mode === "local" ? (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover" onClick={() => void downloadPocketVault()}>
                      Export .vpvault
                    </button>
                    <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={() => setReveal(true)}>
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
                      <button type="button" className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-50" disabled={!exportReady} onClick={async () => {
                        hidePasswords();
                        const signature = readUnlockSignature();
                        if (!address || !signature || !exportReady) {
                          setError("Unlock the pocket before exporting.");
                          return;
                        }
                        const file = await exportVault(signature, address.toLowerCase(), exportPass);
                        downloadBlob(new Blob([JSON.stringify(file)], { type: "application/json" }), vaultDownloadName(address, pocket.local.name));
                      }}>
                        Export .vpvault
                      </button>
                      <button
                        type="button"
                        className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C] disabled:opacity-50"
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
                {pocket.mode === "local" ? (
                  <div className="rounded-xl border border-white/10 bg-[#1B1E23] p-4">
                    <p className="text-sm font-medium">Encrypted sync QR</p>
                    <p className="mt-1 text-sm text-secondary">
                      Syncs compact history, memos, contacts, and backup status between unlocked devices — never your key or passphrase. Full raw receipts stay on the originating device or in .vpvault.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C] disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={!pocket.local.unlocked}
                        onClick={() => setSyncOpen(true)}
                      >
                        Show sync QR
                      </button>
                      <button
                        type="button"
                        className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C] disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={!pocket.local.unlocked}
                        onClick={() => setScanOpen(true)}
                      >
                        Scan sync QR
                      </button>
                      <button
                        type="button"
                        className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C] disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={!pocket.local.unlocked}
                        onClick={() => setHandoffOpen(true)}
                      >
                        Open on another device
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-secondary">Device sync is for a private pocket unlocked on both screens, not a connected wallet.</p>
                )}
                {reveal ? (
                  <div className="grid gap-2 rounded-xl border border-white/10 bg-[#1B1E23] p-3">
                    <p className="text-sm">Anyone who copies this key can move the pocket. It is not written into a receipt.</p>
                    {revealed ? <p className="break-all font-mono text-xs">{revealed}</p> : (
                      <button type="button" className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm" onClick={() => setRevealed(peekLocalKey() ?? "")}>Show the key</button>
                    )}
                    <button type="button" className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm" onClick={() => { setReveal(false); setRevealed(""); }}>
                      Hide
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
          )}
          {error && !lockedLocal ? <Notice tone="danger">{error}</Notice> : null}
        </div>
        <aside className="grid gap-6 lg:sticky lg:top-24 lg:col-span-4 xl:col-span-3">
          <div className="xl:hidden">
            <PocketBalances />
          </div>
          <section className="rounded-xl border border-line bg-surface p-5">
            <h2 className="text-base font-medium">Pocket security</h2>
            <dl className="mt-4 grid gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Address</dt>
                <dd className="font-mono text-xs tabular-nums">{pocketAddress ? <CafeMask kind="address">{`${pocketAddress.slice(0, 6)}..${pocketAddress.slice(-4)}`}</CafeMask> : "Locked"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">On this device</dt>
                <dd className="text-right">Encrypted in this browser</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Backup</dt>
                <dd className={`text-right ${!showBackup ? "text-secondary" : backup.tone === "ok" ? "text-ok" : "text-warn"}`}>{showBackup ? backup.text : pocket.mode === "local" ? "Locked" : "Wallet history"}</dd>
              </div>
            </dl>
            {!lockedLocal && tab !== "vault" ? (
              <button type="button" className="mt-4 text-sm text-secondary hover:text-fg" onClick={() => setTab("vault")}>
                Manage in Vault →
              </button>
            ) : null}
            {pocket.mode === "local" && pocket.local.unlocked ? (
              <button
                type="button"
                className="mt-2 block text-sm text-secondary hover:text-fg"
                onClick={() => {
                  setTab("vault");
                  setSyncOpen(true);
                }}
              >
                Sync another device →
              </button>
            ) : null}
          </section>
        </aside>
      </div>
      {proofRecord ? (
        <ProofCard
          userAddress={address}
          initialHash={proofRecord.txHash ?? ""}
          auto={activityProof(proofRecord).variant === "payout" && Boolean(proofRecord.txHash)}
          receipt={activityProof(proofRecord).copy ? receiptOf(proofRecord) : null}
          copyProof={activityProof(proofRecord).copy}
          variant={activityProof(proofRecord).variant}
          record={proofRecord}
          onClose={() => { setProofHash(""); setProofRecord(null); }}
        />
      ) : null}
      {syncOpen ? <SyncQrModal onClose={() => setSyncOpen(false)} /> : null}
      {scanOpen ? <QrScannerModal mode="sync" onClose={() => setScanOpen(false)} /> : null}
      {handoffOpen ? <HandoffModal onClose={() => setHandoffOpen(false)} /> : null}
    </Shell>
  );
}
