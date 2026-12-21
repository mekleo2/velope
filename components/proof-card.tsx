"use client";

import { useEffect, useState } from "react";
import { Card, Field, Notice, Primary, inputClass } from "@/components/kit";
import { apiPost, messageFrom } from "@/lib/client/api";

export type ChainProof = {
  txHash: string;
  publicSender: string;
  matchesConnectedWallet: boolean | null;
  recipient: string | null;
  settlementContract: string | null;
  transferredAmount: string;
  tokenContract: string | null;
  native: boolean;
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
      <p className="mt-2">Public sender {proof.publicSender}</p>
      <p className={match === false ? "text-ok" : match === true ? "text-danger" : "text-muted"}>
        Matches connected wallet: {match === null ? "not checked" : match ? "Yes" : "No"}
      </p>
      <p>Recipient {proof.recipient ?? "not decoded"}</p>
      {proof.settlementContract ? <p className="text-xs text-muted">Settlement contract {proof.settlementContract}</p> : null}
      <p className="discreet">
        Amount {proof.transferredAmount} {proof.native ? "wei" : "base units"}
      </p>
      <p>Block {proof.blockNumber ?? "pending"}</p>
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
  onClose,
}: {
  userAddress?: string;
  initialHash?: string;
  auto?: boolean;
  onClose?: () => void;
}) {
  const [mode, setMode] = useState<"single" | "compare">("single");
  const [pocketHash, setPocketHash] = useState(initialHash);
  const [directHash, setDirectHash] = useState("");
  const [pocket, setPocket] = useState<ChainProof | null>(null);
  const [direct, setDirect] = useState<ChainProof | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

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
        <div className="flex flex-wrap gap-2">
          <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => setMode("single")}>
            Pocket payout
          </button>
          <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => setMode("compare")}>
            Direct vs. Pocket
          </button>
        </div>
        {onClose ? (
          <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={onClose}>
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
      <Primary disabled={loading} onClick={() => run()}>
        {loading ? "Checking BSC RPC..." : "Look up"}
      </Primary>
      {loading ? <Notice>Checking BSC RPC...</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {pocket ? (
        <div className={`grid gap-3 ${direct ? "md:grid-cols-2" : ""}`}>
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

  return <Card title="What BscScan sees">{body}</Card>;
}
