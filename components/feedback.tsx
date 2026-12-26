"use client";

import { useEffect, useState } from "react";

export async function copyText(value: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Fall through to the selection fallback when clipboard access is blocked.
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error("Copy failed");
}

export function CopyButton({ value, children = "Copy" }: { value: string; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={`inline-flex h-10 items-center rounded-lg border px-3 text-sm ${copied ? "border-ok text-ok" : "border-line"}`}
      onClick={() => {
        void copyText(value)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
          })
          .catch(() => setCopied(false));
      }}
    >
      {copied ? "✓ Copied" : children}
    </button>
  );
}

export function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={`h-4 w-4 ${spinning ? "animate-spin" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.2-5.9" strokeLinecap="round" />
      <path d="M21 4v5h-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function RefreshButton({ onRefresh, updatedAt = 0, compact = false, busy = false }: { onRefresh: () => Promise<void>; updatedAt?: number; compact?: boolean; busy?: boolean }) {
  const [phase, setPhase] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState("");
  const [stamp, setStamp] = useState("");

  useEffect(() => {
    if (updatedAt > 0) setStamp(new Date(updatedAt).toLocaleTimeString());
  }, [updatedAt]);

  async function run() {
    if (phase === "busy") return;
    setPhase("busy");
    setError("");
    const started = Date.now();
    try {
      await onRefresh();
      await new Promise((resolve) => window.setTimeout(resolve, Math.max(0, 400 - (Date.now() - started))));
      setStamp(new Date().toLocaleTimeString());
      setPhase("done");
      window.setTimeout(() => setPhase("idle"), 1500);
    } catch (reason) {
      await new Promise((resolve) => window.setTimeout(resolve, Math.max(0, 400 - (Date.now() - started))));
      setPhase("idle");
      setError(reason instanceof Error ? reason.message : "Refresh failed");
    }
  }

  return (
    <span className={`inline-flex items-center gap-2 ${compact ? "" : "flex-col"}`}>
      <button type="button" disabled={phase === "busy"} className={`inline-flex items-center justify-center gap-2 rounded-lg border border-line text-sm disabled:opacity-60 ${compact ? "h-8 w-8" : "h-10 px-3"}`} onClick={() => void run()} aria-label="Refresh">
        <RefreshIcon spinning={phase === "busy" || busy} />
        {compact ? null : phase === "busy" ? "Refreshing…" : phase === "done" ? "Updated" : "Refresh"}
      </button>
      {stamp ? <span className="text-xs text-muted">Updated {stamp}</span> : null}
      {error ? <span className="text-xs text-danger">{error}</span> : null}
    </span>
  );
}
