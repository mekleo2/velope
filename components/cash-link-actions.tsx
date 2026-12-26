"use client";

import { useState } from "react";
import { MaskedLink } from "@/components/masked-link";
import { messageFrom } from "@/lib/client/api";
import { claimKeyFromUrl, notifyPocketDeposit, pocketBscDeposit, previewNativeSweep, sweepNativeBnb } from "@/lib/client/cashLink";
import type { CashPhase } from "@/lib/client/history";
import { formatDisplay } from "@/lib/client/pocket";
import { formatWalletError } from "@/lib/client/wallet-error";

function sweepError(reason: unknown) {
  const raw = formatWalletError(reason);
  const blob = `${raw} ${reason instanceof Error ? reason.message : ""}`.toLowerCase();
  if (/insufficient|not enough bnb|gas required exceeds|exceeds the balance|exceeds balance/.test(blob)) {
    return "Not enough BNB in this cash link to cover BSC network gas.";
  }
  return raw.replace("in the connected wallet", "in this cash link");
}

export function CashLinkActions({
  url,
  phase,
  account,
  onResolved,
}: {
  url: string;
  phase: CashPhase;
  account: string;
  onResolved: (result: { status: "CLAIMED" | "CANCELLED"; txHash?: string; note: string }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = phase === "ready";

  async function reclaim() {
    const key = claimKeyFromUrl(url);
    if (!key) {
      setError("This cash link has no key stored on this device.");
      return;
    }
    if (!account) {
      setError("Unlock the pocket first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const destination = await pocketBscDeposit(account.toLowerCase());
      const preview = await previewNativeSweep(key, destination);
      if (!preview.ok && preview.reason === "empty") {
        onResolved({ status: "CLAIMED", note: "This cash link was already swept." });
        return;
      }
      if (!preview.ok) {
        setError("Not enough BNB in this cash link to cover BSC network gas.");
        return;
      }
      const approved = window.confirm(
        `Reclaim ~${formatDisplay(preview.value.toString(), 18)} BNB back to your pocket deposit address (minus BSC gas)?`,
      );
      if (!approved) return;
      const sent = await sweepNativeBnb(key, destination);
      if (!sent.ok && sent.reason === "empty") {
        onResolved({ status: "CLAIMED", note: "This cash link was already swept." });
        return;
      }
      if (!sent.ok) {
        setError("Not enough BNB in this cash link to cover BSC network gas.");
        return;
      }
      try {
        await notifyPocketDeposit(sent.hash, destination);
      } catch {
        // The BSC transfer is already confirmed. Pocket credit can catch up from the tx.
      }
      onResolved({
        status: "CANCELLED",
        txHash: sent.hash,
        note: `Cancelled. Reclaimed ~${formatDisplay(sent.value.toString(), 18)} BNB to your pocket.`,
      });
    } catch (reason) {
      setError(sweepError(reason) || messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  if (!active) return null;
  return (
    <div className="mt-2 grid gap-2">
      <MaskedLink url={url} />
      <button
        type="button"
        className="h-10 w-fit rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C] disabled:opacity-60"
        disabled={busy}
        onClick={() => void reclaim()}
      >
        {busy ? "Reclaiming..." : "Cancel & reclaim"}
      </button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
