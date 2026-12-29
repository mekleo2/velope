"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { useAccount, useSendTransaction, useWriteContract } from "wagmi";
import { bsc as bscChain } from "wagmi/chains";
import { ScanQrButton } from "@/components/scan-qr-button";
import { CashLinkActions } from "@/components/cash-link-actions";
import { CopyButton } from "@/components/feedback";
import { QrFrame } from "@/components/qr-frame";
import { PocketBalances } from "@/components/balances";
import { CreditBanner, usePocketBalances } from "@/components/balance-store";
import { UnlockPocketCard, useActivePocket } from "@/components/pocket-mode";
import { useDiscreet, CafeMask, CAFE_AMOUNT } from "@/components/discreet";
import { Field, Notice, PercentInput, Primary, Segmented, Shell, Card, inputClass } from "@/components/kit";
import { bscAsset, RecipientChainSelect } from "@/components/one-click-networks";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { bscToken, networkLabel } from "@/lib/client/invoice";
import { formatWalletError } from "@/lib/client/wallet-error";
import {
  formatDisplay,
  formatPretty,
  formatUnits,
  humanActivityAmount,
  insufficientBalance,
  isNativeToken,
  maxSpendAmount,
  parseTokens,
  pollStatus,
  preferredSpendAsset,
  quoteAmountIn,
  quoteDecimals,
  quoteOf,
  quoteSpend,
  requestBalanceRefresh,
  signIntent,
  spendAtoms,
  amountsShortfall,
  ACTIVITY_REFRESH,
  BALANCE_REFRESH,
} from "@/lib/client/pocket";
import { listLocalActivity, listLocalContacts, listLocalLinks, pauseAutoLock, resumeAutoLock, saveActiveRecord } from "@/lib/client/localPocket";
import { readNativeBalance } from "@/lib/client/cashLink";
import { cashPhase, cashLinkPending, cashPhaseLabel, type CashPhase } from "@/lib/client/history";
import { readUnlockSignature } from "@/lib/client/session";
import { QuotePreview, type ReviewPhase, type SentPayment } from "@/components/quote-preview";
import { defaultWeights, splitAmounts, tranchePreviews } from "@/lib/client/split";
import { batchFeeLine, bnbAmountForUsd, bnbToken, decodeFragment, exactBaseUnits, hygieneCheck, parseCsv, payoutIssues, tokensForChain, type InvoicePayload } from "@/lib/client/suite";
import { listActivity, listCashLinks, listContacts } from "@/lib/client/vault";
import type { ActivityRecord, ContactRecord, QuoteEnvelope, TokenInfo } from "@/lib/types";

type Row = { address: string; amount: string; memo: string; state: string };
type Job = {
  payoutTo: string;
  amount: string;
  origin: string;
  destination: string;
  memo: string;
  swapType: "EXACT_INPUT" | "EXACT_OUTPUT";
  chain: string;
  fromSymbol: string;
  toSymbol: string;
  row: number;
  envelope?: QuoteEnvelope | null;
  privateKey?: string;
};
type EphemeralKey = { address: string; privateKey: string; mode: "fresh-wallet" | "cash-link" };
type RequestSource = "velope" | "eip681" | "address";

let suppressSearchUntil = 0;
let leftoverSent: SentPayment | null = null;

function requestLabel(source: RequestSource) {
  if (source === "eip681") return "EIP-681 payment QR loaded";
  if (source === "address") return "Wallet QR loaded";
  return "Velope payment QR loaded";
}

function shortPay(value: string) {
  const trimmed = value.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) return trimmed || "—";
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

function asSource(value: string | null | undefined): RequestSource {
  if (value === "eip681" || value === "address" || value === "velope") return value;
  return "velope";
}

const empty = (): Row => ({ address: "", amount: "", memo: "", state: "" });
const erc20Transfer = [
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ name: "", type: "bool" }] },
] as const;

export default function PayPage() {
  const [invoice, setInvoice] = useState<InvoicePayload | null>(null);
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");
    if (!hash) return;
    try {
      const parsed = decodeFragment(hash);
      if (parsed.kind === "invoice" && parsed.address) setInvoice(parsed);
    } catch {
      setInvoice(null);
    }
  }, []);
  if (invoice) return <InvoiceScreen invoice={invoice} />;
  return <PayoutScreen />;
}

function InvoiceScreen({ invoice }: { invoice: InvoicePayload }) {
  const { address, chainId } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const { writeContractAsync } = useWriteContract();
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [choice, setChoice] = useState("");
  const [amount, setAmount] = useState(invoice.amount);
  const [qr, setQr] = useState("");
  const [txHash, setTxHash] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet("/api/tokens").then((payload) => setTokens(parseTokens(payload))).catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    import("qrcode")
      .then((QR) => QR.toString(invoice.address, { type: "svg", margin: 1, width: 220 }))
      .then((svg) => {
        if (active) setQr(svg);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [invoice.address]);

  const named = tokens.find((token) => token.assetId === invoice.token);
  const namedOnBsc = named?.blockchain.toLowerCase() === "bsc";
  const needsChoice = !namedOnBsc;
  const payToken = namedOnBsc ? named : bscToken(tokens, choice);
  const network = invoice.network || (named ? networkLabel(named.blockchain) : networkLabel(invoice.chains[0] ?? "bsc"));
  const symbol = named?.symbol || (invoice.symbol && !invoice.symbol.startsWith("nep141:") ? invoice.symbol : "Any token");

  async function pay() {
    if (!address || chainId !== 56 || !isAddress(invoice.address)) {
      if (!address) window.dispatchEvent(new Event("velope-open-wallet"));
      setError("Connect a wallet on BSC Mainnet to pay this invoice.");
      return;
    }
    if (!payToken) {
      setError("Choose BNB, USDC, or USDT.");
      return;
    }
    if (!isNativeToken(payToken) && !payToken.contractAddress) {
      setError("That token has no BSC contract on the live token list.");
      return;
    }
    if (!amount.trim()) {
      setError("Enter the amount to send.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const value = exactBaseUnits(amount.trim(), payToken.decimals);
      const hash = isNativeToken(payToken)
        ? await sendTransactionAsync({ chainId: bscChain.id, to: invoice.address as `0x${string}`, value: BigInt(value) })
        : await writeContractAsync({
            chain: bscChain,
            chainId: bscChain.id,
            abi: erc20Transfer,
            address: payToken.contractAddress as `0x${string}`,
            functionName: "transfer",
            args: [invoice.address as `0x${string}`, BigInt(value)],
          });
      setTxHash(hash);
    } catch (reason) {
      setError(formatWalletError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell audience="public">
      <Card title="Private invoice">
        {qr ? (
          <QrFrame svg={qr}>
            <p className="text-2xl"><CafeMask>{amount || "Open amount"} {symbol}</CafeMask></p>
            <p className="text-sm text-muted">{symbol} · {network}</p>
            {invoice.memo ? <p className="max-w-md text-sm text-muted"><CafeMask kind="secret">{invoice.memo}</CafeMask></p> : null}
            <p className="max-w-md font-mono text-sm"><CafeMask kind="address">{invoice.address}</CafeMask></p>
            <CopyButton value={invoice.address} />
          </QrFrame>
        ) : null}
        <p className="text-center text-sm text-muted">Paying this address does not show the recipient's main wallet or pocket balance.</p>
        {needsChoice ? (
          <div className="flex flex-wrap justify-center gap-2">
            {["BNB", "USDC", "USDT"].map((symbolName) => (
              <button
                key={symbolName}
                type="button"
                className={`min-h-11 rounded-full border px-3 text-sm ${choice === symbolName ? "border-accent bg-accent text-accent-ink" : "border-line"}`}
                onClick={() => setChoice(symbolName)}
              >
                {symbolName}
              </button>
            ))}
          </div>
        ) : null}
        {!invoice.amount ? (
          <Field label="Amount">
            <input id="invoice-amount" name="amount" autoComplete="off" className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
          </Field>
        ) : null}
        <div className="flex justify-center">
          <Primary disabled={busy} onClick={pay}>Pay from connected wallet</Primary>
        </div>
        {txHash ? (
          <p className="text-center text-sm">
            <span className="break-all font-mono text-xs">{txHash}</span>
            <br />
            <a className="text-accent" href={`https://bscscan.com/tx/${txHash}`} target="_blank" rel="noreferrer">
              View on BscScan
            </a>
          </p>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </Card>
    </Shell>
  );
}

function PayoutScreen() {
  const router = useRouter();
  const pocket = useActivePocket();
  const { address, signMessageAsync, mode } = pocket;
  const { spendable: balances, ready: balancesReady, watchBnbCredit } = usePocketBalances();
  const hideBalances = useDiscreet().on;
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [fromId, setFromId] = useState("");
  const [destId, setDestId] = useState("");
  const [chain, setChain] = useState("bsc");
  const [exact, setExact] = useState(false);
  const [gasUsd, setGasUsd] = useState<0 | 2 | 3 | 5>(0);
  const [rows, setRows] = useState<Row[]>([empty()]);
  const [csv, setCsv] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [activeLinks, setActiveLinks] = useState<Array<{ row: ActivityRecord; phase: CashPhase }>>([]);
  const [splitOn, setSplitOn] = useState(false);
  const [weights, setWeights] = useState(defaultWeights(3));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [hygiene, setHygiene] = useState<{ level: "ok" | "warn"; text: string } | null>(null);
  const [reviewPhase, setReviewPhase] = useState<ReviewPhase>(leftoverSent ? "sent" : "review");
  const [sentPayment, setSentPayment] = useState<SentPayment | null>(leftoverSent);
  const [requestLoaded, setRequestLoaded] = useState(false);
  const [requestSource, setRequestSource] = useState<RequestSource>("velope");
  const [requestWarning, setRequestWarning] = useState("");
  const [payTab, setPayTab] = useState<"send" | "batch" | "cash">("send");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [creditNote, setCreditNote] = useState<{ amount: string; txHash?: string } | null>(null);
  const [freshCredentials, setFreshCredentials] = useState<EphemeralKey | null>(null);
  const [freshPreview, setFreshPreview] = useState<EphemeralKey | null>(null);
  const [freshKeyShown, setFreshKeyShown] = useState(false);
  const [reviewKind, setReviewKind] = useState<"send" | "batch" | "cash">("send");
  const [shortfall, setShortfall] = useState("");
  const [csvFault, setCsvFault] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [progress, setProgress] = useState("");
  const appliedRequest = useRef("");
  const pendingSearch = useRef<string | null>(null);
  const ephemeral = useRef<EphemeralKey | null>(null);
  const cashTouched = useRef(false);
  const fromTouched = useRef(false);
  const destTouched = useRef(false);

  function clearEphemeral() {
    ephemeral.current = null;
    setFreshPreview(null);
    setFreshKeyShown(false);
  }

  function heldKey(address: string, mode: EphemeralKey["mode"]) {
    const held = ephemeral.current;
    if (!held || held.mode !== mode) return undefined;
    if (held.address.toLowerCase() !== address.trim().toLowerCase()) return undefined;
    return held.privateKey;
  }

  function clearQuoteError() {
    setError("");
    setShortfall("");
  }

  useEffect(() => {
    let active = true;
    apiGet("/api/tokens")
      .then((payload) => {
        if (active) setTokens(parseTokens(payload));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!address) return;
    let active = true;
    const signature = mode === "external" ? readUnlockSignature() : null;
    void (async () => {
      try {
        if (mode === "local") {
          if (!pocket.local.unlocked) {
            if (active) setContacts([]);
            return;
          }
          if (active) setContacts(listLocalContacts());
          return;
        }
        if (!signature) return;
        const people = await listContacts(signature, address.toLowerCase());
        if (active) setContacts(people);
      } catch (reason) {
        if (active) setError(messageFrom(reason));
      }
    })();
    return () => {
      active = false;
    };
  }, [address, mode, pocket.local.unlocked]);

  useEffect(() => {
    if (!balances.length) return;
    if (payTab === "cash") {
      if (cashTouched.current) return;
      const bnb = balances.find((row) => row.symbol.toUpperCase() === "BNB");
      if (bnb) setFromId(bnb.assetId);
      return;
    }
    setFromId((current) => {
      if (fromTouched.current && balances.some((row) => row.assetId === current)) return current;
      return preferredSpendAsset(balances) || current;
    });
  }, [balances, payTab]);

  useEffect(() => {
    let alive = true;
    async function loadLinks() {
      if (payTab !== "cash" || !address || (mode === "local" && !pocket.local.unlocked)) {
        if (alive) setActiveLinks([]);
        return;
      }
      try {
        const account = address.toLowerCase();
        const records = mode === "local"
          ? listLocalLinks()
          : await (async () => {
              const signature = readUnlockSignature();
              return signature ? listCashLinks(signature, account) : [];
            })();
        const resolved = await Promise.all(
          records.filter((row) => row.privateKey).map(async (row) => {
            let phase = cashPhase(row.status, false);
            if (row.counterparty && isAddress(row.counterparty) && (phase === "ready" || (row.status ?? "").toUpperCase() === "SUCCESS")) {
              try {
                const balance = await readNativeBalance(row.counterparty as `0x${string}`);
                phase = cashPhase(row.status, balance === 0n);
              } catch {
                phase = cashPhase(row.status, false);
              }
            }
            return { row, phase };
          }),
        );
        if (!alive) return;
        setActiveLinks(
          resolved
            .filter((item) => cashLinkPending(item.phase))
            .sort((a, b) => Date.parse(b.row.createdAt) - Date.parse(a.row.createdAt)),
        );
      } catch {
        if (alive) setActiveLinks([]);
      }
    }
    void loadLinks();
    const refresh = () => {
      void loadLinks();
    };
    window.addEventListener(ACTIVITY_REFRESH, refresh);
    window.addEventListener(BALANCE_REFRESH, refresh);
    return () => {
      alive = false;
      window.removeEventListener(ACTIVITY_REFRESH, refresh);
      window.removeEventListener(BALANCE_REFRESH, refresh);
    };
  }, [payTab, address, mode, pocket.local.unlocked]);

  useEffect(() => {
    function apply(explicit?: string, force = false) {
      const stored = pendingSearch.current;
      const source = explicit ?? stored ?? window.location.search;
      const usingLocation = !force && !explicit && !stored;
      if (usingLocation && Date.now() < suppressSearchUntil) return;
      if (force) suppressSearchUntil = 0;
      const query = source.includes("?") ? source.slice(source.indexOf("?") + 1) : source.replace(/^\?/, "");
      const params = new URLSearchParams(query);
      const to = params.get("to")?.trim() ?? "";
      if (!/^0x[a-fA-F0-9]{40}$/.test(to)) return;
      const tokenName = params.get("token")?.trim() ?? "";
      const amount = params.get("amount")?.trim() ?? "";
      const warn = params.get("warn")?.trim() ?? "";
      const note = params.get("note")?.trim().slice(0, 120) ?? "";
      if (amount && (!/^\d+(\.\d+)?$/.test(amount.replace(/^\./, "0.")) || !(Number(amount) > 0))) return;
      if (tokenName && !tokens.length) {
        pendingSearch.current = explicit ?? `?${query}`;
        return;
      }
      const match = tokenName
        ? tokens.find((token) => token.symbol.toUpperCase() === tokenName.toUpperCase() && token.blockchain.toLowerCase() === "bsc" && !/deprecated/i.test(token.assetId))
        : null;
      if (tokenName && !match) return;
      const signature = `${to}|${match?.symbol ?? ""}|${amount}|${warn}|${note}`;
      if (!force && appliedRequest.current === signature) return;
      appliedRequest.current = signature;
      pendingSearch.current = null;
      clearEphemeral();
      setRows((current) => {
        const first = current[0] ?? empty();
        return [{ ...first, address: to, amount: amount || first.amount, memo: note || first.memo }, ...current.slice(1)];
      });
      if (match) {
        destTouched.current = true;
        setDestId(match.assetId);
        setChain("bsc");
      }
      if (amount) setExact(true);
      setRequestWarning(warn);
      setRequestSource(asSource(params.get("src")));
      setRequestLoaded(true);
    }
    apply();
    const onRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ href?: string; scan?: number }>).detail;
      if (detail?.href) apply(detail.href, Boolean(detail.scan));
    };
    window.addEventListener("velope-payment-request", onRequest);
    return () => window.removeEventListener("velope-payment-request", onRequest);
  }, [tokens]);

  const advancedActive = chain !== "bsc" || gasUsd !== 0 || exact || splitOn || Boolean(rows[0]?.memo);
  useEffect(() => {
    if (advancedActive) setAdvancedOpen(true);
  }, [advancedActive]);

  const destinations = tokensForChain(tokens, chain);
  const from = balances.find((row) => row.assetId === fromId);
  const dest = tokens.find((token) => token.assetId === destId);
  const fromReady = Boolean(fromId && balances.some((row) => row.assetId === fromId));

  function defaultBatchDestination() {
    const held = balances.find((row) => row.assetId === fromId);
    const matched = held && held.blockchain.toLowerCase() === "bsc" ? bscAsset(tokens, held.symbol) : null;
    return matched ?? bscAsset(tokens, "USDT") ?? bscAsset(tokens);
  }

  useEffect(() => {
    if (payTab !== "batch" || !tokens.length) return;
    setDestId((current) => {
      const chosen = tokens.find((token) => token.assetId === current);
      if (destTouched.current && chosen && chosen.blockchain.toLowerCase() === "bsc") return current;
      return defaultBatchDestination()?.assetId ?? current;
    });
    // defaultBatchDestination reads the latest from/token lists via this effect's deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payTab, tokens, fromId, balances]);

  function update(index: number, patch: Partial<Row>) {
    if (typeof patch.address === "string" || typeof patch.amount === "string") clearQuoteError();
    if (typeof patch.address === "string") {
      const held = ephemeral.current;
      if (!held || held.address.toLowerCase() !== patch.address.trim().toLowerCase()) clearEphemeral();
    }
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  function removeRecipient(index: number) {
    clearQuoteError();
    setJobs(null);
    setQuoting(false);
    setHygiene(null);
    setReviewPhase("review");
    setRows((current) => (current.length < 2 ? current : current.filter((_, rowIndex) => rowIndex !== index)));
  }

  function fundFresh() {
    const privateKey = generatePrivateKey();
    const next = privateKeyToAccount(privateKey).address;
    const credentials = { address: next, privateKey, mode: "fresh-wallet" as const };
    ephemeral.current = credentials;
    setFreshCredentials(null);
    setFreshPreview(credentials);
    setFreshKeyShown(false);
    setRows([{ address: next, amount: "", memo: "Fresh operating wallet", state: "" }]);
    setGasUsd(3);
    setChain("bsc");
  }

  async function quoteJob(job: Job, account: string) {
    const quoted = await apiPost("/api/quote", {
      kind: "payout",
      account,
      originAsset: job.origin,
      destinationAsset: job.destination,
      amount: job.amount,
      payoutTo: job.payoutTo,
      slippageTolerance: 100,
      swapType: job.swapType,
      chain: job.chain,
    });
    return quoteOf(quoted);
  }

  function quotedShortfall(quoted: Job[]) {
    const totals = new Map<string, bigint>();
    for (const job of quoted) {
      const spend = quoteSpend(job.envelope ?? null, job.swapType === "EXACT_OUTPUT");
      if (!spend) throw new Error("Verified quote did not include an input amount.");
      const held = balances.find((row) => row.assetId === job.origin);
      const token = tokens.find((item) => item.assetId === job.origin);
      const decimals = held?.decimals ?? token?.decimals ?? spend.decimals ?? 18;
      totals.set(job.origin, (totals.get(job.origin) ?? 0n) + spendAtoms(spend, decimals));
    }
    const lines: string[] = [];
    for (const [assetId, required] of totals) {
      const held = balances.find((row) => row.assetId === assetId);
      const token = tokens.find((item) => item.assetId === assetId);
      const raw = held && /^\d+$/.test(held.raw) ? BigInt(held.raw) : 0n;
      const decimals = held?.decimals ?? token?.decimals ?? 18;
      const gap = amountsShortfall(held?.symbol || token?.symbol || "asset", required, raw, decimals);
      if (gap) lines.push(gap);
    }
    return lines.join("\n");
  }

  async function prepare(nextJobs: Job[]) {
    if (!address) return;
    if (nextJobs.length > 10) throw new Error("The payout queue is capped at 10 signatures.");
    const account = address.toLowerCase();
    const session = await ensureSession(account);
    if (!session) throw new Error("Unlock the pocket first.");
    const signature = mode === "external" ? readUnlockSignature() : null;
    const history = mode === "local" ? listLocalActivity() : signature ? await listActivity(signature, account) : [];
    const quoted: Job[] = [];
    for (const job of nextJobs) quoted.push({ ...job, envelope: await quoteJob(job, account) });
    if (quoted.some((job) => !job.envelope?.quote?.depositAddress)) throw new Error("Verified quote did not include a deposit address.");
    const gap = quotedShortfall(quoted);
    setShortfall(gap);
    const sample = nextJobs[0];
    setHygiene(sample ? hygieneCheck(history, rows[0]?.amount || cashAmount, sample.fromSymbol) : null);
    setReviewPhase("review");
    setSentPayment(null);
    leftoverSent = null;
    setJobs(quoted);
  }

  async function review() {
    if (!address || !from || !dest) {
      setError("Choose the pocket asset and what the recipient should get.");
      return;
    }
    setBusy(true);
    setError("");
    setShortfall("");
    if (payTab === "batch") setQuoting(true);
    try {
      if (payTab === "batch" || payTab === "send") {
        const issues = payoutIssues(rows, chain);
        if (issues.length) throw new Error(issues.join("\n"));
      }
      const built: Job[] = rows.map((row, index) => ({
        payoutTo: row.address,
        amount: exactBaseUnits(row.amount, exact ? dest.decimals : from.decimals),
        origin: from.assetId,
        destination: dest.assetId,
        memo: row.memo,
        swapType: exact ? "EXACT_OUTPUT" : "EXACT_INPUT",
        chain,
        fromSymbol: from.symbol,
        toSymbol: dest.symbol,
        row: index,
        privateKey: payTab === "send" ? heldKey(row.address, "fresh-wallet") : undefined,
      }));
      if (gasUsd) {
        if (chain !== "bsc") throw new Error("The BNB gas drop is available on BSC payouts.");
        const native = bnbToken(tokens);
        if (!native) throw new Error("BNB is not in the active token list.");
        const gasAmount = bnbAmountForUsd(native, gasUsd);
        for (const row of rows) {
          built.push({
            payoutTo: row.address,
            amount: gasAmount,
            origin: from.assetId,
            destination: native.assetId,
            memo: "Gas drop",
            swapType: "EXACT_OUTPUT",
            chain: "bsc",
            fromSymbol: from.symbol,
            toSymbol: "BNB",
            row: -1,
          });
        }
      }
      if (!exact && from) {
        const typed = built.reduce((sum, job) => (job.swapType === "EXACT_INPUT" && job.origin === from.assetId ? sum + BigInt(job.amount) : sum), 0n);
        if (typed > BigInt(from.raw)) {
          const gap = insufficientBalance(from.symbol, typed, BigInt(from.raw), from.decimals);
          if (gap) throw new Error(gap);
        }
      }
      setReviewKind(payTab === "batch" ? "batch" : "send");
      await prepare(built);
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setQuoting(false);
      setBusy(false);
    }
  }

  async function reviewCash() {
    if (!address || !from) return;
    const native = bnbToken(tokens);
    if (!native) {
      setError("BNB is not in the active token list.");
      return;
    }
    setBusy(true);
    setError("");
    setShortfall("");
    try {
      const privateKey = generatePrivateKey();
      const payoutTo = privateKeyToAccount(privateKey).address;
      ephemeral.current = { address: payoutTo, privateKey, mode: "cash-link" };
      setFreshCredentials(null);
      setFreshPreview(null);
      setFreshKeyShown(false);
      setReviewKind("cash");
      await prepare([
        {
          payoutTo,
          amount: exactBaseUnits(cashAmount, native.decimals),
          origin: from.assetId,
          destination: native.assetId,
          memo: "Private cash link",
          swapType: "EXACT_OUTPUT",
          chain: "bsc",
          fromSymbol: from.symbol,
          toSymbol: "BNB",
          row: 0,
          privateKey,
        },
      ]);
    } catch (reason) {
      clearEphemeral();
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  function closeSent() {
    leftoverSent = null;
    setSentPayment(null);
    setJobs(null);
    setReviewPhase("review");
    clearEphemeral();
  }

  function clearRequest() {
    suppressSearchUntil = Date.now() + 1500;
    appliedRequest.current = "";
    pendingSearch.current = null;
    setRequestLoaded(false);
    setRequestWarning("");
    setRequestSource("velope");
    setExact(false);
    destTouched.current = false;
    setDestId("");
    setRows((current) => current.map((row, index) => (index === 0 ? { ...row, address: "", amount: "" } : row)));
    clearEphemeral();
    router.replace("/pay", { scroll: false });
  }

  function resetPayoutForm() {
    suppressSearchUntil = Date.now() + 1500;
    appliedRequest.current = "";
    pendingSearch.current = null;
    setRequestLoaded(false);
    setRequestWarning("");
    setRequestSource("velope");
    setRows([empty()]);
    destTouched.current = false;
    setDestId("");
    setChain("bsc");
    setExact(false);
    setGasUsd(0);
    setSplitOn(false);
    setWeights(defaultWeights(3));
    setCsv("");
    setCsvFault("");
    setCashAmount("");
    clearEphemeral();
    router.replace("/pay", { scroll: false });
  }

  async function confirm() {
    if (!address || !jobs) return;
    if (shortfall) {
      setError(shortfall);
      return;
    }
    const visible = jobs.filter((job) => job.row >= 0);
    const primary = visible[0] ?? jobs[0];
    const typed = primary?.memo === "Private cash link"
      ? cashAmount.trim().replace(/^\./, "0.")
      : (primary && primary.row >= 0 ? rows[primary.row]?.amount.trim().replace(/^\./, "0.") : "") || "";
    const token = primary ? (primary.swapType === "EXACT_OUTPUT" ? primary.toSymbol : primary.fromSymbol) : "";
    const summary: SentPayment = { amount: typed, token, recipient: visible.length > 1 ? `${visible.length} recipients` : primary?.payoutTo ?? "" };
    setReviewPhase("signing");
    setProgress("Signing locally...");
    setBusy(true);
    setError("");
    if (mode === "local") pauseAutoLock();
    try {
      const account = address.toLowerCase();
      const session = await ensureSession(account);
      if (!session) throw new Error("Unlock the pocket first.");
      let fundedLink = "";
      let cashRecordId = "";
      let revealed: EphemeralKey | null = null;
      let sentPhase: SentPayment["phase"] = "sent";
      let detail = "";
      for (const job of jobs) {
        const depositAddress = job.envelope?.quote?.depositAddress;
        if (!depositAddress) throw new Error("Verified quote did not include a deposit address.");
        if (job.row >= 0) update(job.row, { state: "Waiting for signature" });
        const cash = Boolean(job.privateKey) && heldKey(job.payoutTo, "cash-link") === job.privateKey;
        const fresh = Boolean(job.privateKey) && heldKey(job.payoutTo, "fresh-wallet") === job.privateKey;
        const recordId = crypto.randomUUID();
        if (cash && job.privateKey) {
          await saveActiveRecord(mode, account, {
            id: recordId,
            kind: "cash",
            createdAt: new Date().toISOString(),
            memo: job.memo,
            amount: job.amount,
            symbol: job.toSymbol,
            assetId: job.destination,
            counterparty: job.payoutTo.toLowerCase(),
            depositAddress,
            status: "FUNDING",
            signedQuote: job.envelope ?? undefined,
            privateKey: job.privateKey,
          });
          cashRecordId = recordId;
          if (typeof window !== "undefined") window.dispatchEvent(new Event(ACTIVITY_REFRESH));
        }
        setProgress("Signing locally...");
        await signIntent({
          depositAddress,
          signer: address,
          signMessageAsync,
          session,
          depositMemo: job.envelope?.quote?.depositMemo,
        });
        setProgress(reviewKind === "cash" ? "Funding claim link on BSC (~15–30s)..." : "Submitting the payout...");
        const status = await pollStatus(depositAddress, job.envelope?.quote?.depositMemo);
        const payload = status?.statusPayload as { status?: string; swapDetails?: { destinationChainTxHashes?: Array<{ hash?: string }> } };
        const txHash = payload?.swapDetails?.destinationChainTxHashes?.find((item) => item.hash?.startsWith("0x"))?.hash;
        const name = (payload?.status ?? "").toUpperCase();
        const record = {
          id: cash ? cashRecordId || recordId : recordId,
          kind: cash ? ("cash" as const) : ("payout" as const),
          createdAt: new Date().toISOString(),
          memo: job.memo,
          amount: job.amount,
          symbol: job.toSymbol,
          assetId: job.destination,
          counterparty: job.payoutTo.toLowerCase(),
          depositAddress,
          txHash,
          status: payload?.status ?? "PROCESSING",
          signedQuote: job.envelope ?? undefined,
          statusPayload: status,
          privateKey: cash ? job.privateKey : undefined,
        };
        await saveActiveRecord(mode, account, record);
        if (cash) {
          if (name === "SUCCESS" && job.privateKey) {
            fundedLink = `${window.location.origin}/claim#${job.privateKey}`;
            cashRecordId = recordId;
            sentPhase = "ready";
            detail = "Settled on BSC. The claim link is ready.";
          } else if (name === "FAILED" || name === "REFUNDED") {
            sentPhase = "failed";
            detail = "The funding payout did not settle. No claim link was published.";
          } else {
            sentPhase = "funding";
            detail = "Funding on BSC... The claim link stays hidden until this settles.";
          }
        }
        if (fresh && ephemeral.current) revealed = { ...ephemeral.current };
        if (job.row >= 0) update(job.row, { state: name === "FAILED" || name === "REFUNDED" ? "Failed" : name === "SUCCESS" ? "Submitted" : "Funding on BSC..." });
      }
      if (fundedLink) {
        summary.claimUrl = fundedLink;
        summary.recordId = cashRecordId;
      }
      if (revealed) setFreshCredentials(revealed);
      summary.phase = sentPhase;
      summary.detail = detail;
      leftoverSent = summary;
      setSentPayment(summary);
      resetPayoutForm();
      setReviewPhase("sent");
      requestBalanceRefresh();
      if (typeof window !== "undefined") window.dispatchEvent(new Event(ACTIVITY_REFRESH));
    } catch (reason) {
      setReviewPhase("review");
      setError(messageFrom(reason));
    } finally {
      if (mode === "local") resumeAutoLock();
      setBusy(false);
    }
  }

  const locked = mode === "local" && pocket.local.ready && !pocket.local.unlocked;
  const modeName = payTab === "batch" ? "Batch" : payTab === "cash" ? "BNB Cash Link" : "Send";
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  const choice = (active: boolean) => `h-8 rounded-lg border px-2.5 text-xs ${active ? "border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "border-white/10 text-secondary"}`;
  const batchIssues = payTab === "batch" && !csvFault ? payoutIssues(rows, chain) : [];
  const batchDirty = rows.some((row) => row.address.trim() || row.amount.trim() || row.memo.trim());
  const summaryAmount = (() => {
    if (payTab === "cash") return cashAmount ? `${cashAmount.trim().replace(/^\./, "0.")} BNB` : "";
    const decimals = exact ? dest?.decimals : from?.decimals;
    const symbol = (exact ? dest?.symbol : from?.symbol) ?? "";
    if (payTab !== "batch") {
      const typed = rows[0]?.amount.trim().replace(/^\./, "0.") ?? "";
      return typed ? `${typed} ${symbol}`.trim() : "";
    }
    if (decimals == null || batchIssues.length) return "";
    try {
      let total = 0n;
      for (const row of rows) total += BigInt(exactBaseUnits(row.amount, decimals));
      return `${formatPretty(formatUnits(total.toString(), decimals))} ${symbol} across ${rows.length} recipient${rows.length === 1 ? "" : "s"}`;
    } catch {
      return "";
    }
  })();
  useEffect(() => {
    if (!summaryAmount) setHygiene(null);
  }, [summaryAmount]);
  const batchView = reviewKind === "batch" && jobs
    ? (() => {
        const visible = jobs.filter((job) => job.row >= 0);
        const origin = visible[0] ?? jobs[0];
        const tokenFrom = tokens.find((token) => token.assetId === origin?.origin)?.decimals ?? from?.decimals;
        const tokenTo = tokens.find((token) => token.assetId === origin?.destination)?.decimals ?? dest?.decimals;
        const fromDecimals = quoteDecimals(origin?.envelope ?? null, "in", tokenFrom);
        const toDecimals = quoteDecimals(origin?.envelope ?? null, "out", tokenTo);
        let spend = 0n;
        let receive = 0n;
        for (const job of visible) {
          const need = quoteAmountIn(job.envelope ?? null, job.swapType === "EXACT_OUTPUT");
          if (need != null) spend += need;
          const out = job.envelope?.quote?.amountOut;
          if (out && /^\d+$/.test(out)) receive += BigInt(out);
        }
        const spendText = fromDecimals == null ? origin?.fromSymbol ?? "" : `${formatPretty(formatUnits(spend.toString(), fromDecimals))} ${origin?.fromSymbol ?? ""}`.trim();
        const receiveText = toDecimals == null ? origin?.toSymbol ?? "" : `~${formatPretty(formatUnits(receive.toString(), toDecimals))} ${origin?.toSymbol ?? ""}`.trim();
        return {
          count: visible.length,
          spend: spendText,
          receive: receiveText,
          lines: visible.map((job) => {
            const entered = rows[job.row]?.amount?.trim().replace(/^\./, "0.");
            const rowDecimals = job.swapType === "EXACT_OUTPUT" ? (toDecimals ?? 18) : (fromDecimals ?? 18);
            const shown = formatPretty(entered || formatUnits(job.amount, rowDecimals));
            const token = job.swapType === "EXACT_OUTPUT" ? job.toSymbol : job.fromSymbol;
            return `#${job.row + 1} ${shortPay(job.payoutTo)} -> ${shown} ${token}`;
          }),
          fees: batchFeeLine(
            visible.map((job) => job.envelope),
            { fromSymbol: origin?.fromSymbol, toSymbol: origin?.toSymbol, fromDecimals, toDecimals },
          ),
        };
      })()
    : null;

  function clearCsv() {
    setCsv("");
    setCsvFault("");
    setRows([empty()]);
    setError("");
  }

  function ingestCsv(text: string) {
    setCsv(text);
    try {
      const next = parseCsv(text, chain);
      clearEphemeral();
      setRows(next);
      setCsvFault("");
      setError("");
    } catch (reason) {
      const message = messageFrom(reason);
      setError("");
      setCsvFault(message);
      setRows([empty()]);
      clearEphemeral();
    }
  }

  return (
    <Shell>
      <div className="grid items-start gap-6 lg:grid-cols-12">
        <aside className="hidden xl:sticky xl:top-24 xl:col-span-3 xl:block">
          <PocketBalances />
        </aside>
        <div className="grid gap-4 lg:col-span-7 xl:col-span-5">
          {locked ? (
            <UnlockPocketCard
              title="Unlock pocket to pay"
              detail={requestLoaded ? `Payment details stay filled in. ${summaryAmount ? `${summaryAmount} ${dest?.symbol ?? ""}`.trim() : "Unlock"} to ${shortPay(rows[0]?.address ?? "")}.` : "The payment details stay filled in. Unlock to review and sign."}
            />
          ) : null}
          <section className="rounded-xl border border-line bg-surface p-5 sm:p-6">
            <Segmented
              nowrap
              value={payTab}
              onChange={(id) => {
                clearEphemeral();
                setFreshCredentials(null);
                clearQuoteError();
                const next = id === "batch" ? "batch" : id === "cash" ? "cash" : "send";
                if (next === "cash") cashTouched.current = false;
                setPayTab(next);
              }}
              options={[
                { id: "send", label: "Send" },
                { id: "batch", label: "Batch / CSV" },
                { id: "cash", label: "BNB Cash Link", short: "Cash" },
              ]}
            />
            {balancesReady && balances.length === 0 ? (
              <p className="mt-4 text-sm text-secondary">
                No confidential balance yet — <Link href="/receive?tab=topup" className="text-accent">Top up first</Link>
              </p>
            ) : null}
            {payTab === "send" ? (
              <div className="mt-5 grid gap-4">
                <Field label="Pay from">
                  <select id="pay-from" name="from" className={inputClass} value={fromId} onChange={(event) => { fromTouched.current = true; clearQuoteError(); setFromId(event.target.value); }}>
                    {fromReady ? null : <option value="">Choose</option>}
                    {balances.map((row) => (
                      <option key={row.assetId} value={row.assetId}>
                        {row.symbol} · {hideBalances ? CAFE_AMOUNT : formatDisplay(row.raw, row.decimals)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Recipient">
                  {requestLoaded ? (
                    <p className="mb-2 inline-flex h-8 w-fit max-w-full items-center gap-1 rounded-lg border border-white/10 bg-[#1B1E23] pl-2.5 pr-1 text-xs text-secondary">
                      <span className="truncate">{requestLabel(requestSource)}</span>
                      <button type="button" className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-sm" aria-label="Clear payment request" onClick={clearRequest}>×</button>
                    </p>
                  ) : null}
                  <div className="flex gap-2">
                    <input id="pay-recipient" name="recipient" autoComplete="off" className={inputClass} value={rows[0]?.address ?? ""} onChange={(event) => update(0, { address: event.target.value })} placeholder="0x…" />
                    <ScanQrButton compact />
                  </div>
                  {contacts.length > 0 ? (
                    <select className={`${inputClass} mt-2`} value="" onChange={(event) => update(0, { address: event.target.value })}>
                      <option value="">Contacts</option>
                      {contacts.map((contact) => (
                        <option key={contact.id} value={contact.address}>{contact.label} · {contact.chain}</option>
                      ))}
                    </select>
                  ) : null}
                </Field>
                {requestWarning ? <Notice>{requestWarning}</Notice> : null}
                <Field label="Amount">
                  <div className="flex gap-2">
                    <input id="pay-amount" name="amount" autoComplete="off" className={inputClass} value={rows[0]?.amount ?? ""} onChange={(event) => update(0, { amount: event.target.value })} placeholder="0.00" />
                    {from ? (
                      <button type="button" className="h-10 shrink-0 rounded-lg border border-white/10 px-3 text-sm" onClick={() => from && update(0, { amount: maxSpendAmount(from.raw, from.decimals, from.symbol) })}>
                        Max
                      </button>
                    ) : null}
                  </div>
                </Field>
                <div className="rounded-xl border border-white/10">
                  <button type="button" className="flex h-11 w-full items-center justify-between px-3 text-sm" onClick={() => setAdvancedOpen((value) => !value)} aria-expanded={advancedOpen}>
                    <span>Advanced options</span>
                    <span className="text-secondary">{advancedOpen ? "▴" : "▾"}</span>
                  </button>
                  {advancedOpen ? (
                    <div className="grid gap-3 border-t border-white/10 p-3">
                      <Field label="Recipient chain">
                        <RecipientChainSelect className={inputClass} value={chain} onChange={(id) => { clearQuoteError(); setChain(id); }} />
                      </Field>
                      <Field label="They receive">
                        <select className={inputClass} value={destId} onChange={(event) => { destTouched.current = true; clearQuoteError(); setDestId(event.target.value); }}>
                          {destId ? null : <option value="">Choose</option>}
                          {destinations.map((token) => (
                            <option key={token.assetId} value={token.assetId}>{token.symbol}</option>
                          ))}
                        </select>
                      </Field>
                      <div className="grid gap-1">
                        <span className="text-xs text-secondary">Mode</span>
                        <div className="flex gap-1 rounded-lg bg-[#1B1E23] p-1">
                          <button type="button" className={`h-8 flex-1 rounded-lg text-xs ${!exact ? "border border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "text-secondary"}`} onClick={() => setExact(false)}>Spend this amount</button>
                          <button type="button" className={`h-8 flex-1 rounded-lg text-xs ${exact ? "border border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "text-secondary"}`} onClick={() => setExact(true)}>Exact recipient amount</button>
                        </div>
                      </div>
                      <div className="grid gap-1">
                        <span className="text-xs text-secondary">Gas drop</span>
                        <div className="flex flex-wrap gap-1.5">
                          {[0, 2, 3, 5].map((usd) => (
                            <button key={usd} type="button" className={choice(gasUsd === usd)} onClick={() => setGasUsd(usd as 0 | 2 | 3 | 5)}>
                              {usd === 0 ? "Off" : `$${usd} BNB`}
                            </button>
                          ))}
                        </div>
                      </div>
                      <button type="button" className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm" onClick={fundFresh}>
                        Fund fresh operating wallet
                      </button>
                      {freshPreview ? (
                        <div className="rounded-xl border border-white/10 bg-[#141619] p-3">
                          <h3 className="text-sm font-medium">Fresh wallet generated in memory</h3>
                          <p className="mt-2 break-all font-mono text-xs">{freshPreview.address}</p>
                          <p className="mt-2 break-all font-mono text-xs">{freshKeyShown ? freshPreview.privateKey : `${freshPreview.privateKey.slice(0, 6)}••••${freshPreview.privateKey.slice(-4)}`}</p>
                          <p className="mt-2 text-sm text-secondary">Save this private key now to import into MetaMask or Rabby — it stays only in browser memory and is lost if you reload.</p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm" onClick={() => setFreshKeyShown((value) => !value)}>{freshKeyShown ? "Hide" : "Show"}</button>
                            <CopyButton value={freshPreview.privateKey}>Copy private key</CopyButton>
                          </div>
                        </div>
                      ) : null}
                      <div className="rounded-lg border border-white/10">
                        <button type="button" className="flex h-10 w-full items-center justify-between px-3 text-sm" onClick={() => setSplitOn((value) => !value)} aria-expanded={splitOn}>
                          <span>Privacy split (Split-entry)</span>
                          <span className="text-secondary">{splitOn ? "On" : "Off"}</span>
                        </button>
                        {splitOn ? (
                          <div className="grid gap-3 border-t border-white/10 p-3">
                            <div className="flex flex-wrap items-center gap-2">
                              {[2, 3, 4, 5].map((count) => (
                                <button key={count} type="button" className={choice(weights.length === count)} onClick={() => setWeights(defaultWeights(count))}>{count}</button>
                              ))}
                              <span className={`tag ${Math.abs(weightTotal - 100) <= 0.05 ? "text-ok" : "text-warn"}`}>{weightTotal}%</span>
                            </div>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
                              {weights.map((weight, index) => {
                                const decimals = exact ? dest?.decimals : from?.decimals;
                                const preview = decimals !== undefined && rows[0]?.amount ? tranchePreviews(rows[0].amount, weights, decimals)[index] : "";
                                return (
                                  <label key={index} className="text-xs text-muted">
                                    {index + 1}
                                    <PercentInput value={String(weight)} onChange={(next) => setWeights((current) => current.map((item, itemIndex) => (itemIndex === index ? Number(next) : item)))} />
                                    <span className="mt-1 block"><CafeMask>{preview ? `≈ ${preview} ${exact ? dest?.symbol ?? "" : from?.symbol ?? ""}` : "—"}</CafeMask></span>
                                  </label>
                                );
                              })}
                            </div>
                            <button type="button" className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm" onClick={() => {
                              try {
                                const decimals = exact ? dest?.decimals : from?.decimals;
                                if (!from || decimals === undefined || !rows[0]?.amount || !rows[0]?.address) throw new Error("Enter one recipient and an amount first.");
                                const parts = splitAmounts(rows[0].amount, weights, decimals);
                                setRows(parts.map((part) => ({ address: rows[0].address, amount: part, memo: rows[0].memo, state: "" })));
                              } catch (reason) {
                                setError(messageFrom(reason));
                              }
                            }}>
                              Apply split
                            </button>
                          </div>
                        ) : null}
                      </div>
                      <Field label="Private memo">
                        <input id="pay-memo" name="memo" className={inputClass} value={rows[0]?.memo ?? ""} onChange={(event) => update(0, { memo: event.target.value })} placeholder="Stored only on this device" />
                      </Field>
                    </div>
                  ) : null}
                </div>
                {rows.length > 1 ? <p className="text-xs text-secondary">This review includes {rows.length} signatures.</p> : null}
                {rows[0]?.state ? <Notice>{rows[0].state}</Notice> : null}
                <Primary disabled={!address || busy} onClick={review}>Review payment</Primary>
                {freshCredentials ? (
                  <div className="rounded-xl border border-[rgba(212,175,106,0.45)] bg-[#1B1E23] p-4">
                    <h3 className="text-sm font-medium">Fresh wallet credentials</h3>
                    <p className="mt-1 text-sm text-secondary">Save this key now — not stored by Velope. This is not a BNB claim link.</p>
                    <p className="mt-3 break-all font-mono text-xs">{freshCredentials.address}</p>
                    <p className="mt-2 break-all font-mono text-xs">{freshCredentials.privateKey}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <CopyButton value={`${freshCredentials.address}\n${freshCredentials.privateKey}`}>Copy key</CopyButton>
                      <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm" onClick={() => setFreshCredentials(null)}>Dismiss</button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            {payTab === "batch" ? (
              <div className="mt-5 grid gap-4">
                <p className="text-sm text-secondary">Up to 10 recipients. Each one is a separate signature. Refunds stay in the pocket.</p>
                <Field label="Pay from">
                  <select id="pay-from" name="from" className={inputClass} value={fromId} onChange={(event) => { fromTouched.current = true; clearQuoteError(); setFromId(event.target.value); }}>
                    {fromReady ? null : <option value="">Choose</option>}
                    {balances.map((row) => (
                      <option key={row.assetId} value={row.assetId}>
                        {row.symbol} · {hideBalances ? CAFE_AMOUNT : formatDisplay(row.raw, row.decimals)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Recipient chain">
                  <RecipientChainSelect className={inputClass} value={chain} onChange={(id) => { clearQuoteError(); setJobs(null); setChain(id); }} />
                </Field>
                <Field label="They receive">
                  <select className={inputClass} value={destId} onChange={(event) => { destTouched.current = true; clearQuoteError(); setJobs(null); setDestId(event.target.value); }}>
                    {destId ? null : <option value="">Choose</option>}
                    {destinations.map((token) => (
                      <option key={token.assetId} value={token.assetId}>{token.symbol}</option>
                    ))}
                  </select>
                </Field>
                {rows.map((row, index) => (
                  <div key={`${index}-${rows.length}`} className="relative grid gap-2 rounded-xl border border-white/10 bg-[#1B1E23] p-3">
                    {rows.length >= 2 ? (
                      <button type="button" className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-md text-base leading-none text-secondary hover:bg-white/10 hover:text-fg" aria-label="Remove recipient" onClick={() => removeRecipient(index)}>
                        ×
                      </button>
                    ) : null}
                    <Field label={`Recipient ${index + 1}`}>
                      <div className="flex gap-2">
                        <input id={`batch-recipient-${index}`} name={`recipient-${index}`} autoComplete="off" className={inputClass} value={row.address} onChange={(event) => update(index, { address: event.target.value })} placeholder="0x…" />
                        {index === 0 ? <ScanQrButton compact /> : null}
                      </div>
                    </Field>
                    <Field label="Amount">
                      <input id={`batch-amount-${index}`} name={`amount-${index}`} autoComplete="off" className={inputClass} value={row.amount} onChange={(event) => update(index, { amount: event.target.value })} placeholder="0.00" />
                    </Field>
                    <Field label="Memo">
                      <input id={`batch-memo-${index}`} name={`memo-${index}`} autoComplete="off" className={inputClass} value={row.memo} onChange={(event) => update(index, { memo: event.target.value })} />
                    </Field>
                    {row.state ? <Notice>{row.state}</Notice> : null}
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm disabled:opacity-50" disabled={rows.length >= 10} onClick={() => setRows((current) => [...current, empty()])}>
                    Add recipient
                  </button>
                </div>
                <Field label="Paste or upload CSV (max 10)">
                  <textarea id="pay-csv" name="csv" className="min-h-24 w-full rounded-lg border border-line bg-[#1B1E23] p-3 text-sm" placeholder="address,amount,memo" value={csv} onChange={(event) => setCsv(event.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <label className="inline-flex h-10 cursor-pointer items-center rounded-lg border border-white/10 bg-[#1B1E23] px-3 text-sm hover:bg-[#22262C]">
                    Upload CSV
                    <input id="pay-csv-file" name="csvFile" className="sr-only" type="file" accept=".csv,text/csv" onChange={(event) => {
                      const input = event.currentTarget;
                      const file = input.files?.[0];
                      if (!file) return;
                      void file.text().then((text) => ingestCsv(text)).finally(() => {
                        input.value = "";
                      });
                    }} />
                  </label>
                  <button type="button" className="h-10 rounded-lg border border-white/10 px-3 text-sm disabled:cursor-not-allowed disabled:border-white/10 disabled:text-muted" disabled={!csv.trim()} onClick={() => ingestCsv(csv)}>
                    Use CSV
                  </button>
                </div>
                {csvFault ? (
                  <div className="grid gap-2">
                    {csvFault.split("\n").filter(Boolean).map((issue) => <Notice key={issue} tone="danger">{issue}</Notice>)}
                    <p className="text-sm text-secondary">This CSV has errors. Fix it and choose Use CSV, or clear it before reviewing.</p>
                    <button type="button" className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]" onClick={clearCsv}>
                      Clear CSV
                    </button>
                  </div>
                ) : batchDirty && batchIssues.length ? (
                  <div className="grid gap-1">
                    {batchIssues.map((issue) => <Notice key={issue} tone="danger">{issue}</Notice>)}
                  </div>
                ) : null}
                <Primary disabled={!address || busy || Boolean(csvFault) || batchIssues.length > 0} onClick={review}>Review batch payout</Primary>
              </div>
            ) : null}
            {payTab === "cash" ? (
              <div className="mt-5 grid gap-4">
                <p className="text-sm text-secondary">BNB Cash Link (native BNB only). The key stays in the link fragment and is not stored by Velope. Do not send BEP-20 tokens to a claim link — this page can only sweep native BNB.</p>
                <Field label="Pay from">
                  <select
                    id="pay-from"
                    name="from"
                    className={inputClass}
                    value={fromId}
                    onChange={(event) => {
                      cashTouched.current = true;
                      clearQuoteError();
                      setFromId(event.target.value);
                    }}
                  >
                    {fromReady ? null : <option value="">Choose</option>}
                    {balances.map((row) => (
                      <option key={row.assetId} value={row.assetId}>
                        {row.symbol} · {hideBalances ? CAFE_AMOUNT : formatDisplay(row.raw, row.decimals)}
                      </option>
                    ))}
                  </select>
                  <p className="mt-2 text-sm text-secondary">Fund from any pocket token — recipient always sweeps native BNB.</p>
                </Field>
                <Field label="BNB they can claim">
                  <input id="cash-amount" name="amount" autoComplete="off" className={inputClass} value={cashAmount} onChange={(event) => { clearQuoteError(); setCashAmount(event.target.value); }} placeholder="0.00" />
                </Field>
                <Primary disabled={!address || busy} onClick={reviewCash}>Review cash link</Primary>
              </div>
            ) : null}
            {error ? <div className="mt-4 grid gap-1">{error.split("\n").map((line) => <Notice key={line} tone="danger">{line}</Notice>)}</div> : null}
          </section>
        </div>
        <aside className="grid gap-4 lg:sticky lg:top-24 lg:col-span-5 xl:col-span-4">
          <div className="xl:hidden">
            <PocketBalances />
          </div>
          <section className="rounded-xl border border-line bg-surface p-5">
            <h2 className="text-base font-medium">Payout summary</h2>
            <dl className="mt-4 grid gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Asset</dt>
                <dd className="font-mono tabular-nums">{from?.symbol ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Mode</dt>
                <dd>{modeName}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Amount</dt>
                <dd className="font-mono tabular-nums"><CafeMask>{summaryAmount || "—"}</CafeMask></dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Recipient</dt>
                <dd className="text-right font-mono text-xs">{payTab === "cash" ? "Claim link" : payTab === "batch" ? `${rows.length} recipient${rows.length === 1 ? "" : "s"}` : <CafeMask kind="address">{shortPay(rows[0]?.address ?? "")}</CafeMask>}</dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="tag text-ok">0 BSC gas inside pocket</span>
              <span className="tag">Refunds stay in pocket</span>
            </div>
            <p className={`mt-3 text-sm ${summaryAmount && hygiene?.level === "warn" ? "text-warn" : "text-secondary"}`}>
              {summaryAmount && hygiene ? hygiene.text : "Off-chain settlement. A public payout on BSC does not reveal the pocket balance."}
            </p>
          </section>
          {payTab === "cash" ? (
            <CreditBanner note={creditNote} onDismiss={() => setCreditNote(null)} />
          ) : null}
          {payTab === "cash" && activeLinks.length ? (
            <section className="rounded-xl border border-line bg-surface p-5">
              <h2 className="text-base font-medium">Active cash links</h2>
              <ul className="mt-3 grid gap-2">
                {activeLinks.map(({ row, phase }) => (
                  <li key={row.id} className="rounded-xl border border-white/10 bg-[#1B1E23] p-3 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-mono tabular-nums"><CafeMask>{humanActivityAmount(row.amount)} {row.symbol}</CafeMask></p>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={`tag ${phase === "ready" ? "text-ok" : "text-muted"}`}>{cashPhaseLabel(phase)}</span>
                        <span className="font-mono text-[11px] tabular-nums text-muted">{new Date(row.createdAt).toLocaleString()}</span>
                      </div>
                    </div>
                    {phase === "funding" ? <p className="mt-2 text-xs text-secondary">Funding on BSC... Share stays off until it settles.</p> : null}
                    {row.privateKey ? (
                      <CashLinkActions
                        variant="compact"
                        url={typeof window === "undefined" ? "" : `${window.location.origin}/claim#${row.privateKey}`}
                        phase={phase}
                        account={address ?? ""}
                        onResolved={(result) => {
                          if (!address) return;
                          const account = address.toLowerCase();
                          void saveActiveRecord(mode, account, {
                            ...row,
                            status: result.status,
                            ...(result.txHash ? { txHash: result.txHash } : {}),
                          }).then(() => {
                            if (result.status === "CANCELLED" && result.reclaimed) {
                              setCreditNote({ amount: result.reclaimed, txHash: result.txHash });
                              watchBnbCredit();
                            }
                            requestBalanceRefresh();
                            window.dispatchEvent(new Event(ACTIVITY_REFRESH));
                          });
                        }}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
      {quoting || jobs || sentPayment ? (
        <QuotePreview
          fromSymbol={jobs?.[0]?.fromSymbol ?? ""}
          toSymbol={jobs?.[0]?.toSymbol ?? ""}
          fromDecimals={quoteDecimals(jobs?.[0]?.envelope ?? null, "in", tokens.find((token) => token.assetId === jobs?.[0]?.origin)?.decimals ?? from?.decimals)}
          toDecimals={quoteDecimals(jobs?.[0]?.envelope ?? null, "out", tokens.find((token) => token.assetId === jobs?.[0]?.destination)?.decimals ?? dest?.decimals)}
          exactOutput={jobs?.[0]?.swapType === "EXACT_OUTPUT"}
          quote={jobs?.[0]?.envelope ?? null}
          hygiene={hygiene ?? undefined}
          busy={busy || reviewPhase === "signing"}
          phase={sentPayment ? "sent" : quoting && !jobs ? "quoting" : reviewPhase}
          sent={sentPayment}
          error={reviewPhase === "review" ? shortfall || error : ""}
          batch={batchView}
          signDisabled={Boolean(shortfall)}
          quoting={quoting && !jobs}
          progress={progress}
          account={address ?? ""}
          onCashResolved={(result) => {
            setSentPayment((current) => {
              if (!current) return current;
              const next = {
                ...current,
                phase: result.status === "CANCELLED" ? ("cancelled" as const) : ("claimed" as const),
                detail: result.note,
                txHash: result.txHash ?? current.txHash,
              };
              leftoverSent = next;
              return next;
            });
            const id = sentPayment?.recordId;
            const key = sentPayment?.claimUrl?.split("#")[1];
            if (!address) return;
            const account = address.toLowerCase();
            void (async () => {
              const signature = mode === "external" ? readUnlockSignature() : null;
              const existing = mode === "local"
                ? listLocalActivity()
                : signature
                  ? await listActivity(signature, account)
                  : [];
              const current = existing.find((row) => row.id === id) ?? existing.find((row) => key && row.privateKey === key);
              if (!current) return;
              await saveActiveRecord(mode, account, { ...current, status: result.status, ...(result.txHash ? { txHash: result.txHash } : {}) });
              if (result.status === "CANCELLED" && result.reclaimed) {
                setCreditNote({ amount: result.reclaimed, txHash: result.txHash });
                watchBnbCredit();
              }
              requestBalanceRefresh();
              if (typeof window !== "undefined") window.dispatchEvent(new Event(ACTIVITY_REFRESH));
            })();
          }}
          onCancel={() => {
            clearEphemeral();
            setJobs(null);
            clearQuoteError();
            setReviewPhase("review");
          }}
          onConfirm={confirm}
          onDone={closeSent}
        />
      ) : null}
    </Shell>
  );
}
