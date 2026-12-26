"use client";

import { useEffect, useState } from "react";
import { copyText } from "@/components/feedback";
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

const UNSAFE_URL = /javascript\s*:|data\s*:|vbscript\s*:/i;

function shareLinks(url: string) {
  return {
    telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}`,
    whatsapp: `https://wa.me/?text=${encodeURIComponent(url)}`,
  };
}

export function CashLinkActions({
  url,
  phase,
  account,
  onResolved,
  variant = "panel",
}: {
  url: string;
  phase: CashPhase;
  account: string;
  onResolved: (result: { status: "CLAIMED" | "CANCELLED"; txHash?: string; note: string }) => void;
  variant?: "panel" | "compact" | "modal";
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const safe = Boolean(shareUrl) && !UNSAFE_URL.test(shareUrl);
  const links = shareLinks(shareUrl);
  const modal = variant === "modal";

  useEffect(() => {
    setShareUrl(url);
  }, [url]);

  async function copyLink() {
    try {
      await copyText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Velope cash link", url });
        return;
      } catch (reason) {
        if (reason instanceof Error && reason.name === "AbortError") return;
      }
    }
    setShareOpen((value) => !value);
  }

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
        if (phase === "funding") {
          setError("Still funding. Nothing to reclaim yet.");
          return;
        }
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
        if (phase === "funding") {
          setError("Still funding. Nothing to reclaim yet.");
          return;
        }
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

  if (phase !== "ready" && phase !== "funding") return null;
  const canShare = phase === "ready";

  const urlBox = shown && canShare && shareUrl ? (
    <p className="break-all rounded-lg border border-white/10 bg-[#1B1E23] px-3 py-2 text-left font-mono text-xs">{shareUrl}</p>
  ) : null;

  const secondary = "inline-flex h-10 items-center justify-center rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]";

  if (modal) {
    return (
      <div className="grid justify-items-center gap-3">
        {urlBox ? <div className="w-full">{urlBox}</div> : null}
        <button type="button" className="inline-flex h-11 min-w-40 items-center justify-center rounded-lg bg-accent px-5 text-sm font-medium text-accent-ink hover:bg-accent-hover" onClick={() => void copyLink()}>
          {copied ? "Copied ✓" : "Copy link"}
        </button>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" className={secondary} onClick={() => setShown((value) => !value)}>
            {shown ? "Hide link" : "Reveal link"}
          </button>
          {safe ? (
            <a className={secondary} href={links.telegram} target="_blank" rel="noreferrer">
              Telegram
            </a>
          ) : null}
          {safe ? (
            <a className={secondary} href={links.whatsapp} target="_blank" rel="noreferrer">
              WhatsApp
            </a>
          ) : null}
        </div>
        <button type="button" className="text-sm text-secondary hover:text-fg disabled:opacity-60" disabled={busy} onClick={() => void reclaim()}>
          {busy ? "Reclaiming..." : "Cancel & reclaim"}
        </button>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    );
  }

  const copyLabel = variant === "compact" ? (copied ? "Copied ✓" : "Copy") : copied ? "Copied ✓" : "Copy link";
  const revealLabel = variant === "compact" ? (shown ? "Hide" : "Reveal") : shown ? "Hide link" : "Reveal link";

  return (
    <div className={variant === "compact" ? "mt-3 grid gap-2" : "mt-2 grid gap-2"}>
      {urlBox}
      <div className="flex flex-wrap items-center gap-2">
        {canShare ? (
          <>
            <button type="button" className={secondary} onClick={() => void copyLink()}>
              {copyLabel}
            </button>
            <button type="button" className={secondary} onClick={() => setShown((value) => !value)}>
              {revealLabel}
            </button>
            {variant === "compact" ? (
              <button type="button" className={secondary} onClick={() => void share()}>
                Share
              </button>
            ) : safe ? (
              <>
                <a className={secondary} href={links.telegram} target="_blank" rel="noreferrer">Telegram</a>
                <a className={secondary} href={links.whatsapp} target="_blank" rel="noreferrer">WhatsApp</a>
              </>
            ) : null}
          </>
        ) : null}
        <button type="button" className={secondary} disabled={busy} onClick={() => void reclaim()}>
          {busy ? "Reclaiming..." : "Cancel & reclaim"}
        </button>
      </div>
      {canShare && shareOpen && safe ? (
        <div className="flex flex-wrap gap-2">
          <a className={secondary} href={links.telegram} target="_blank" rel="noreferrer">Telegram</a>
          <a className={secondary} href={links.whatsapp} target="_blank" rel="noreferrer">WhatsApp</a>
        </div>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
