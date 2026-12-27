"use client";

import { useEffect, useState } from "react";
import { Card, Field, Notice, Primary, Segmented, inputClass } from "@/components/kit";
import { copyText } from "@/components/feedback";
import { apiPost, messageFrom } from "@/lib/client/api";
import { encodeProofLink } from "@/lib/client/proofLink";
import { formatPretty, formatUnits } from "@/lib/client/pocket";

import { knownToken } from "@/lib/knownTokens";

function groupHuman(value: string) {
  const [whole, fraction] = value.split(".");
  const grouped = BigInt(whole || "0").toLocaleString("en-US");
  return fraction ? `${grouped}.${fraction}` : grouped;
}

function amountLabel(proof: ChainProof) {
  if (proof.native) {
    if (!/^\d+$/.test(proof.transferredAmount)) return proof.transferredAmount;
    return `${groupHuman(formatPretty(formatUnits(proof.transferredAmount, 18)))} BNB`;
  }
  const known = knownToken(proof.tokenContract);
  const decimals = proof.decimals ?? known?.decimals;
  const symbol = known?.symbol ?? "token";
  if (decimals == null || !/^\d+$/.test(proof.transferredAmount)) {
    return `${proof.transferredAmount} (raw units)`;
  }
  return `${groupHuman(formatPretty(formatUnits(proof.transferredAmount, decimals)))} ${symbol}`;
}

function blockLabel(value: string | null) {
  if (!value) return "Block pending";
  try {
    const numeric = value.startsWith("0x") || value.startsWith("0X") ? BigInt(value) : BigInt(value);
    return `Block ${numeric.toLocaleString("en-US")}`;
  } catch {
    return `Block ${value}`;
  }
}

export type ChainProof = {
  txHash: string;
  publicSender: string;
  matchesConnectedWallet: boolean | null;
  recipient: string | null;
  settlementContract: string | null;
  transferredAmount: string;
  tokenContract: string | null;
  native: boolean;
  decimals?: number;
  blockNumber: string | null;
  timestamp: number | null;
  explorerUrl: string;
  note: string;
};

function ProofColumn({ proof, title }: { proof: ChainProof; title: string }) {
  const match = proof.matchesConnectedWallet;
  return (
    <div className="rounded-xl border border-line bg-bg p-3 text-sm">
      <h3 className="text-muted">{title}</h3>
      <p className="mt-2 break-all font-mono text-xs">{proof.txHash}</p>
      <p className="mt-2 min-w-0 break-all font-mono text-xs">Public sender {proof.publicSender}</p>
      {match === null ? (
        <p className="text-muted">Connected wallet: Not connected (Judge Mode)</p>
      ) : (
        <p className={match ? "text-danger" : "text-ok"}>Matches connected wallet: {match ? "Yes" : "No"}</p>
      )}
      <p className="min-w-0 break-all">Recipient {proof.recipient ?? "not decoded"}</p>
      {proof.settlementContract ? <p className="min-w-0 break-all">Settlement contract {proof.settlementContract}</p> : null}
      <p className="discreet">{amountLabel(proof)}</p>
      <p>{blockLabel(proof.blockNumber)}</p>
      <p>{proof.timestamp ? new Date(proof.timestamp).toLocaleString() : "Timestamp unavailable"}</p>
      <a className="mt-2 inline-block text-accent" href={proof.explorerUrl} target="_blank" rel="noreferrer">
        View on BscScan
      </a>
    </div>
  );
}

export function ProofCard({
  userAddress,
  initialHash = "",
  auto = false,
  receipt,
  copyProof = true,
  onClose,
}: {
  userAddress?: string;
  initialHash?: string;
  auto?: boolean;
  receipt?: object | null;
  copyProof?: boolean;
  onClose?: () => void;
}) {
  const [mode, setMode] = useState<"single" | "compare">("single");
  const [pocketHash, setPocketHash] = useState(initialHash);
  const [directHash, setDirectHash] = useState("");
  const [pocket, setPocket] = useState<ChainProof | null>(null);
  const [direct, setDirect] = useState<ChainProof | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  async function load(txHash: string) {
    return (await apiPost("/api/proof", { txHash, userAddress })) as ChainProof;
  }

  async function run(hash = pocketHash, compareHash = directHash) {
    setLoading(true);
    setError("");
    try {
      const next = await load(hash.trim());
      setPocket(next);
      setDirect(mode === "compare" && compareHash.trim() ? await load(compareHash.trim()) : null);
    } catch (reason) {
      setPocket(null);
      setError(messageFrom(reason));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!auto || !initialHash) return;
    setPocketHash(initialHash);
    void run(initialHash, "");
    // The lookup is keyed to the hash the user just opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, initialHash]);

  const body = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <Segmented
            value={mode}
            onChange={(id) => setMode(id === "compare" ? "compare" : "single")}
            options={[
              { id: "single", label: "Pocket payout" },
              { id: "compare", label: "Direct vs. Pocket" },
            ]}
          />
        </div>
        {onClose ? (
          <button type="button" className="h-10 shrink-0 rounded-lg border border-white/10 px-3 text-sm" onClick={onClose}>
            Close
          </button>
        ) : null}
      </div>
      <Field label="Velope payout tx">
        <input className={inputClass} value={pocketHash} onChange={(event) => setPocketHash(event.target.value)} placeholder="0x…" />
      </Field>
      {mode === "compare" ? (
        <Field label="Direct BSC tx">
          <input className={inputClass} value={directHash} onChange={(event) => setDirectHash(event.target.value)} placeholder="0x…" />
        </Field>
      ) : null}
      <Primary disabled={loading || !pocketHash.trim() || (mode === "compare" && !directHash.trim())} onClick={() => run()}>
        {loading ? "Checking BSC RPC..." : "Look up"}
      </Primary>
      {copyProof && receipt ? (
        <button
          type="button"
          className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
          onClick={() => {
            void encodeProofLink(receipt, window.location.origin)
              .then((url) => copyText(url))
              .then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1200);
              })
              .catch((reason) => setError(messageFrom(reason)));
          }}
        >
          {copied ? "Copied ✓" : "Copy proof link"}
        </button>
      ) : null}
      {loading ? <Notice>Checking BSC RPC...</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {pocket ? (
        <div className="grid min-w-0 gap-3">
          <ProofColumn proof={pocket} title="Pocket payout" />
          {direct ? <ProofColumn proof={direct} title="Direct transfer" /> : null}
        </div>
      ) : null}
      {pocket ? <p className="text-sm text-muted">{pocket.note}</p> : null}
    </>
  );

  if (onClose) {
    return (
      <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 p-4 sm:items-center" onClick={onClose}>
        <div className="max-h-[90vh] w-full max-w-3xl overflow-auto" onClick={(event) => event.stopPropagation()}>
          <Card title="What BscScan sees">{body}</Card>
        </div>
      </div>
    );
  }

  return <Card title="Inspect live mainnet proof">{body}</Card>;
}
