"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { isAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { useAccount, useSendTransaction, useWriteContract } from "wagmi";
import { bsc as bscChain } from "wagmi/chains";
import { ScanQrButton } from "@/components/scan-qr-button";
import { MaskedLink } from "@/components/masked-link";
import { CopyButton } from "@/components/feedback";
import { QrFrame } from "@/components/qr-frame";
import { Card, Field, Notice, Primary, Shell, inputClass } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { bscToken, networkLabel } from "@/lib/client/invoice";
import { formatWalletError } from "@/lib/client/wallet-error";
import {
  formatDisplay,
  formatUnits,
  isNativeToken,
  parseBalances,
  parseTokens,
  pollStatus,
  quoteOf,
  requestBalanceRefresh,
  signIntent,
  spendableBalances,
  BALANCE_REFRESH,
  type PocketBalance,
} from "@/lib/client/pocket";
import { listLocalActivity, listLocalContacts, pauseAutoLock, resumeAutoLock, saveActiveRecord } from "@/lib/client/localPocket";
import { readUnlockSignature } from "@/lib/client/session";
import { QuotePreview, type ReviewPhase, type SentPayment } from "@/components/quote-preview";
import { useActivePocket } from "@/components/pocket-mode";
import { defaultWeights, splitAmounts, tranchePreviews } from "@/lib/client/split";
import { bnbAmountForUsd, bnbToken, decodeFragment, exactBaseUnits, hygieneCheck, parseCsv, PAYOUT_CHAINS, tokensForChain, type InvoicePayload } from "@/lib/client/suite";
import { listActivity, listContacts } from "@/lib/client/vault";
import type { ContactRecord, QuoteEnvelope, TokenInfo } from "@/lib/types";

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
type RequestSource = "velope" | "eip681" | "address";

let suppressSearchUntil = 0;
let leftoverSent: SentPayment | null = null;

function requestLabel(source: RequestSource) {
  if (source === "eip681") return "EIP-681 payment QR loaded";
  if (source === "address") return "Wallet QR loaded";
  return "Velope payment QR loaded";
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
            <p className="discreet text-2xl">{amount || "Open amount"} {symbol}</p>
            <p className="text-sm text-muted">{symbol} · {network}</p>
            {invoice.memo ? <p className="discreet max-w-md text-sm text-muted">{invoice.memo}</p> : null}
            <p className="max-w-md break-all font-mono text-sm">{invoice.address}</p>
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
            <input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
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
  const { address, signMessageAsync, mode } = useActivePocket();
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [balances, setBalances] = useState<PocketBalance[]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [fromId, setFromId] = useState("");
  const [destId, setDestId] = useState("");
  const [chain, setChain] = useState("bsc");
  const [exact, setExact] = useState(false);
  const [gasUsd, setGasUsd] = useState<0 | 2 | 3 | 5>(0);
  const [rows, setRows] = useState<Row[]>([empty()]);
  const [csv, setCsv] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [claimUrl, setClaimUrl] = useState("");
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
  const appliedRequest = useRef("");
  const pendingSearch = useRef<string | null>(null);

  const syncBalances = useCallback((next: PocketBalance[]) => {
    setBalances(next);
    setFromId((current) => {
      if (!current || next.some((row) => row.assetId === current)) return current;
      return next.length === 1 ? next[0].assetId : "";
    });
  }, []);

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
    ensureSession(address.toLowerCase())
      .then(async (session) => {
        if (!session) throw new Error("Unlock the pocket first.");
        const [tokenPayload, balancePayload] = await Promise.all([apiGet("/api/tokens"), apiGet("/api/balances", session)]);
        if (!active) return;
        const nextTokens = parseTokens(tokenPayload);
        setTokens(nextTokens);
        syncBalances(spendableBalances(parseBalances(balancePayload, nextTokens)));
        if (mode === "local") setContacts(listLocalContacts());
        else if (signature) setContacts(await listContacts(signature, address.toLowerCase()));
      })
      .catch((reason) => {
        if (active) setError(messageFrom(reason));
      });
    return () => {
      active = false;
    };
  }, [address, mode, syncBalances]);

  useEffect(() => {
    if (!address) return;
    const account = address;
    let active = true;
    function onRefresh() {
      ensureSession(account.toLowerCase())
        .then(async (session) => {
          if (!session || !active) return;
          const [tokenPayload, balancePayload] = await Promise.all([apiGet("/api/tokens"), apiGet("/api/balances", session)]);
          if (!active) return;
          const nextTokens = parseTokens(tokenPayload);
          setTokens(nextTokens);
          syncBalances(spendableBalances(parseBalances(balancePayload, nextTokens)));
        })
        .catch(() => undefined);
    }
    window.addEventListener(BALANCE_REFRESH, onRefresh);
    return () => {
      active = false;
      window.removeEventListener(BALANCE_REFRESH, onRefresh);
    };
  }, [address, syncBalances]);

  useEffect(() => {
    if (reviewPhase !== "sent") return;
    const timer = window.setTimeout(() => {
      leftoverSent = null;
      setSentPayment(null);
      setJobs(null);
      setReviewPhase("review");
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [reviewPhase]);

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
      if (amount && (!/^\d+(\.\d+)?$/.test(amount) || !(Number(amount) > 0))) return;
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
      setRows((current) => {
        const first = current[0] ?? empty();
        return [{ ...first, address: to, amount: amount || first.amount, memo: note || first.memo }, ...current.slice(1)];
      });
      if (match) {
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

  const destinations = tokensForChain(tokens, chain);
  const from = balances.find((row) => row.assetId === fromId);
  const dest = tokens.find((token) => token.assetId === destId);

  function update(index: number, patch: Partial<Row>) {
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  function fundFresh() {
    const key = generatePrivateKey();
    const fresh = privateKeyToAccount(key).address;
    setRows([{ address: fresh, amount: "", memo: "Fresh operating wallet", state: "", }]);
    setGasUsd(3);
    setChain("bsc");
    sessionStorage.setItem("velope.freshKey", key);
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
    try {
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
        privateKey: sessionStorage.getItem("velope.freshKey") ?? undefined,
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
      await prepare(built);
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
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
    try {
      const privateKey = generatePrivateKey();
      const payoutTo = privateKeyToAccount(privateKey).address;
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
  }

  function clearRequest() {
    suppressSearchUntil = Date.now() + 1500;
    appliedRequest.current = "";
    pendingSearch.current = null;
    setRequestLoaded(false);
    setRequestWarning("");
    setRequestSource("velope");
    setExact(false);
    setDestId("");
    setRows((current) => current.map((row, index) => (index === 0 ? { ...row, address: "", amount: "" } : row)));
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
    setDestId("");
    setChain("bsc");
    setExact(false);
    setGasUsd(0);
    setSplitOn(false);
    setWeights(defaultWeights(3));
    setCsv("");
    setCashAmount("");
    router.replace("/pay", { scroll: false });
  }

  async function confirm() {
    if (!address || !jobs) return;
    const visible = jobs.filter((job) => job.row >= 0);
    const primary = visible[0] ?? jobs[0];
    const typed = primary?.memo === "Private cash link"
      ? cashAmount.trim()
      : (primary && primary.row >= 0 ? rows[primary.row]?.amount.trim() : "") || "";
    const token = primary ? (primary.swapType === "EXACT_OUTPUT" ? primary.toSymbol : primary.fromSymbol) : "";
    const summary: SentPayment = { amount: typed, token, recipient: primary?.payoutTo ?? "" };
    setReviewPhase("signing");
    setBusy(true);
    setError("");
    if (mode === "local") pauseAutoLock();
    try {
      const account = address.toLowerCase();
      let fundedLink = "";
      for (const job of jobs) {
        const depositAddress = job.envelope?.quote?.depositAddress;
        if (!depositAddress) throw new Error("Verified quote did not include a deposit address.");
        if (job.row >= 0) update(job.row, { state: "Waiting for signature" });
        await signIntent({ depositAddress, signer: address, signMessageAsync });
        const status = await pollStatus(depositAddress, job.envelope?.quote?.depositMemo);
        const payload = status?.statusPayload as { status?: string; swapDetails?: { destinationChainTxHashes?: Array<{ hash?: string }> } };
        const txHash = payload?.swapDetails?.destinationChainTxHashes?.find((item) => item.hash?.startsWith("0x"))?.hash;
        const record = {
          id: crypto.randomUUID(),
          kind: job.privateKey ? ("cash" as const) : ("payout" as const),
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
          privateKey: job.privateKey,
        };
        await saveActiveRecord(mode, account, record);
        if (job.privateKey) fundedLink = `${window.location.origin}/claim#${job.privateKey}`;
      }
      if (fundedLink) setClaimUrl(fundedLink);
      sessionStorage.removeItem("velope.freshKey");
      leftoverSent = summary;
      setSentPayment(summary);
      resetPayoutForm();
      setReviewPhase("sent");
      requestBalanceRefresh();
    } catch (reason) {
      setReviewPhase("review");
      setError(messageFrom(reason));
    } finally {
      if (mode === "local") resumeAutoLock();
      setBusy(false);
    }
  }

  return (
    <Shell>
      <Card title="Pay out">
        <p className="text-sm text-muted">Each recipient is a separate signature, up to 10. Refunds stay in the pocket.</p>
        <Field label="From">
          <select className={inputClass} value={fromId} onChange={(event) => setFromId(event.target.value)}>
            <option value="">Choose</option>
            {balances.map((row) => (
              <option key={row.assetId} value={row.assetId}>
                {row.symbol} · {formatDisplay(row.raw, row.decimals)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Recipient chain">
          <select className={inputClass} value={chain} onChange={(event) => setChain(event.target.value)}>
            {PAYOUT_CHAINS.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.label}</option>
            ))}
          </select>
        </Field>
        <Field label="They receive">
          <select className={inputClass} value={destId} onChange={(event) => setDestId(event.target.value)}>
            <option value="">Choose</option>
            {destinations.map((token) => (
              <option key={token.assetId} value={token.assetId}>{token.symbol}</option>
            ))}
          </select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`min-h-11 rounded-full border px-4 text-sm ${!exact ? "border-accent bg-accent text-accent-ink" : "border-line"}`} onClick={() => setExact(false)}>
            Spend this amount
          </button>
          <button type="button" className={`min-h-11 rounded-full border px-4 text-sm ${exact ? "border-accent bg-accent text-accent-ink" : "border-line"}`} onClick={() => setExact(true)}>
            Exact recipient amount
          </button>
        </div>
        <div className="grid gap-2">
          <span className="text-sm text-muted">Include gas drop</span>
          <div className="flex flex-wrap gap-2 text-sm">
          {[0, 2, 3, 5].map((usd) => (
            <button key={usd} type="button" className={`min-h-11 rounded-full border px-3 ${gasUsd === usd ? "border-accent bg-accent text-accent-ink" : "border-line"}`} onClick={() => setGasUsd(usd as 0 | 2 | 3 | 5)}>
              {usd === 0 ? "Off" : `$${usd} BNB`}
            </button>
          ))}
          </div>
        </div>
        <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={fundFresh}>
          Fund fresh operating wallet
        </button>
        {contacts.length > 0 ? (
          <Field label="Contact">
            <select className={inputClass} value="" onChange={(event) => update(0, { address: event.target.value })}>
              <option value="">Choose a saved contact</option>
              {contacts.map((contact) => (
                <option key={contact.id} value={contact.address}>{contact.label} · {contact.chain}</option>
              ))}
            </select>
          </Field>
        ) : null}
        {requestLoaded ? (
          <p className="inline-flex min-h-11 w-fit items-center gap-1 rounded-full border border-ok/40 py-1 pl-3 pr-1 text-sm text-ok">
            {requestLabel(requestSource)}
            <button type="button" className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-full text-base leading-none" aria-label="Clear payment request" onClick={clearRequest}>
              ×
            </button>
          </p>
        ) : null}
        {requestWarning ? <Notice>{requestWarning}</Notice> : null}
        {rows.map((row, index) => (
          <div key={index} className="grid gap-2 rounded-xl border border-line p-3">
            <Field label={`Recipient ${index + 1}`}>
              <div className="flex gap-2">
                <input className={inputClass} value={row.address} onChange={(event) => update(index, { address: event.target.value })} placeholder="0x…" />
                {index === 0 ? <ScanQrButton compact /> : null}
              </div>
            </Field>
            <Field label="Amount">
              <div className="flex gap-2">
                <input className={`${inputClass} discreet`} value={row.amount} onChange={(event) => update(index, { amount: event.target.value })} />
                {index === 0 && from ? (
                  <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => update(0, { amount: formatUnits(from.raw, from.decimals) })}>
                    Max
                  </button>
                ) : null}
              </div>
            </Field>
            <Field label="Memo, stored only on this device">
              <input className={`${inputClass} discreet`} value={row.memo} onChange={(event) => update(index, { memo: event.target.value })} />
            </Field>
            {row.state ? <Notice>{row.state}</Notice> : null}
          </div>
        ))}
        <button type="button" className={`min-h-11 rounded-full border px-3 text-sm ${splitOn ? "border-accent bg-accent text-accent-ink" : "border-line"}`} onClick={() => setSplitOn((value) => !value)}>
          Split-entry
        </button>
        {splitOn ? (
          <div className="grid gap-3 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              {[2, 3, 4, 5].map((count) => (
                <button key={count} type="button" className={`min-h-11 rounded-full border px-3 text-sm ${weights.length === count ? "border-accent bg-accent text-accent-ink" : "border-line"}`} onClick={() => setWeights(defaultWeights(count))}>{count}</button>
              ))}
              <span className={`rounded-full px-3 py-2 text-sm ${Math.abs(weights.reduce((sum, weight) => sum + weight, 0) - 100) <= 0.05 ? "border border-ok text-ok" : "bg-accent text-accent-ink"}`}>
                Total: {weights.reduce((sum, weight) => sum + weight, 0)}%
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
            {weights.map((weight, index) => {
              const decimals = exact ? dest?.decimals : from?.decimals;
              const preview = decimals !== undefined && rows[0]?.amount ? tranchePreviews(rows[0].amount, weights, decimals)[index] : "";
              return (
              <label key={index} className="text-xs text-muted">
                {index + 1}
                <input className={`${inputClass} mt-1`} value={String(weight)} onChange={(event) => setWeights((current) => current.map((item, itemIndex) => (itemIndex === index ? Number(event.target.value) : item)))} />
                <span className="mt-1 block discreet">{preview ? `≈ ${preview} ${exact ? dest?.symbol ?? "" : from?.symbol ?? ""}` : "—"}</span>
              </label>
              );
            })}
            </div>
            <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => {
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
        <div className="flex flex-wrap gap-2">
          <button type="button" className="min-h-11 rounded-full border border-line px-4" disabled={rows.length >= 10} onClick={() => setRows((current) => [...current, empty()])}>
            Add recipient
          </button>
          <Primary disabled={!address || busy} onClick={review}>Review payouts</Primary>
        </div>
        <Field label="Paste or upload CSV (max 10)">
          <textarea className="min-h-24 w-full rounded-xl border border-line bg-bg p-3 text-sm" placeholder="address,amount,memo" value={csv} onChange={(event) => setCsv(event.target.value)} />
        </Field>
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line bg-surface-2 px-4 text-sm">
          Upload CSV
          <input className="sr-only" type="file" accept=".csv,text/csv" onChange={(event) => event.target.files?.[0]?.text().then(setCsv)} />
        </label>
        <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => {
          try { setRows(parseCsv(csv)); } catch (reason) { setError(messageFrom(reason)); }
        }}>
          Use CSV
        </button>
        <Card title="Private Cash Link">
          <p className="text-sm text-muted">Send BNB with a link. The key is only in the #fragment and in this browser.</p>
          <Field label="BNB they can claim">
            <input className={`${inputClass} discreet`} value={cashAmount} onChange={(event) => setCashAmount(event.target.value)} />
          </Field>
          <Primary disabled={!address || busy} onClick={reviewCash}>Review cash link</Primary>
          {claimUrl ? <MaskedLink url={claimUrl} /> : <Notice>The claim link appears after the funding payout is submitted.</Notice>}
        </Card>
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </Card>
      {jobs || sentPayment ? (
        <QuotePreview
          fromSymbol={jobs?.[0]?.fromSymbol ?? ""}
          toSymbol={jobs?.[0]?.toSymbol ?? ""}
          fromDecimals={tokens.find((token) => token.assetId === jobs?.[0]?.origin)?.decimals ?? from?.decimals}
          toDecimals={tokens.find((token) => token.assetId === jobs?.[0]?.destination)?.decimals ?? dest?.decimals}
          exactOutput={jobs?.[0]?.swapType === "EXACT_OUTPUT"}
          quote={jobs?.[0]?.envelope ?? null}
          hygiene={hygiene ?? undefined}
          busy={busy || reviewPhase === "signing"}
          phase={sentPayment ? "sent" : reviewPhase}
          sent={sentPayment}
          error={reviewPhase === "review" ? error : ""}
          onCancel={() => {
            setJobs(null);
            setReviewPhase("review");
          }}
          onConfirm={confirm}
          onDone={closeSent}
        />
      ) : null}
    </Shell>
  );
}
