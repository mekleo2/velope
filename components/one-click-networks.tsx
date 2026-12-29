"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { inputClass } from "@/components/kit";
import type { TokenInfo } from "@/lib/types";

export const SOURCE_NETWORKS = [
  { id: "bsc", label: "BNB Smart Chain (BSC)", match: ["bsc", "bnb"], active: true },
  { id: "eth", label: "Ethereum", match: ["eth", "ethereum"], active: false },
  { id: "sol", label: "Solana", match: ["sol", "solana"], active: false },
  { id: "base", label: "Base", match: ["base"], active: false },
  { id: "arb", label: "Arbitrum", match: ["arb", "arbitrum"], active: false },
  { id: "op", label: "Optimism", match: ["op", "optimism"], active: false },
  { id: "polygon", label: "Polygon", match: ["polygon", "pol", "matic"], active: false },
  { id: "btc", label: "Bitcoin", match: ["btc", "bitcoin"], active: false },
  { id: "near", label: "NEAR", match: ["near"], active: false },
] as const;

const BSC_ORDER = ["USDT", "USDC", "BNB"];

function liveTokens(tokens: TokenInfo[]) {
  return tokens.filter((token) => token.assetId && token.symbol && !/deprecated/i.test(`${token.assetId} ${token.symbol}`));
}

export function orderedBscTokens(tokens: TokenInfo[]) {
  return liveTokens(tokens)
    .filter((token) => token.blockchain.toLowerCase() === "bsc")
    .slice()
    .sort((left, right) => {
      const leftRank = BSC_ORDER.indexOf(left.symbol.toUpperCase());
      const rightRank = BSC_ORDER.indexOf(right.symbol.toUpperCase());
      return (leftRank === -1 ? 9 : leftRank) - (rightRank === -1 ? 9 : rightRank) || left.symbol.localeCompare(right.symbol);
    });
}

export function bscAsset(tokens: TokenInfo[], symbol?: string) {
  const list = orderedBscTokens(tokens);
  if (!symbol) return list.find((token) => token.symbol.toUpperCase() === "USDT") ?? list[0] ?? null;
  return list.find((token) => token.symbol.toUpperCase() === symbol.toUpperCase()) ?? null;
}

function networkFor(token: TokenInfo) {
  const name = token.blockchain.toLowerCase();
  return SOURCE_NETWORKS.find((network) => (network.match as readonly string[]).includes(name)) ?? null;
}

export function SourceNetworkPicker() {
  return (
    <div className="grid gap-2">
      <span className="text-sm text-secondary">Source network</span>
      <div className="flex flex-wrap gap-1.5">
        {SOURCE_NETWORKS.map((network) => (
          <button
            key={network.id}
            type="button"
            disabled={!network.active}
            aria-pressed={network.active}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs ${network.active ? "border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "cursor-not-allowed border-white/10 text-muted"}`}
          >
            {network.id === "bsc" ? "BNB Smart Chain (BSC)" : network.label}
            {network.active ? <span className="text-[10px] uppercase tracking-wide text-ok">Active</span> : <span className="rounded bg-white/10 px-1 text-[10px] uppercase tracking-wide">Soon</span>}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted">BNB Smart Chain active now · Powered by NEAR Intents 1Click multi-chain routing.</p>
    </div>
  );
}

export function RecipientChainSelect({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  return (
    <select
      className={className}
      value={SOURCE_NETWORKS.some((network) => network.id === value) ? value : "bsc"}
      onChange={(event) => {
        if (event.target.value === "bsc") onChange("bsc");
      }}
    >
      <option value="bsc">BNB Smart Chain (BSC)</option>
      {SOURCE_NETWORKS.filter((network) => !network.active).map((network) => (
        <option key={network.id} value={network.id} disabled>
          {network.label} — Coming soon
        </option>
      ))}
    </select>
  );
}

export function PocketAssetPicker({
  tokens,
  value,
  onChange,
}: {
  tokens: TokenInfo[];
  value: string;
  onChange: (assetId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const selected = tokens.find((token) => token.assetId === value) ?? null;
  const needle = query.trim().toLowerCase();

  const groups = useMemo(() => {
    const live = liveTokens(tokens);
    return SOURCE_NETWORKS.map((network) => {
      const matched = live.filter((token) => (network.match as readonly string[]).includes(token.blockchain.toLowerCase()));
      const ordered = network.id === "bsc"
        ? orderedBscTokens(matched)
        : matched.slice().sort((left, right) => left.symbol.localeCompare(right.symbol));
      const chainHit = !needle || network.label.toLowerCase().includes(needle) || network.id.includes(needle);
      const rows = ordered.filter((token) => {
        if (!needle) return true;
        if (chainHit && network.label.toLowerCase().includes(needle)) return true;
        return `${token.symbol} ${token.blockchain} ${network.label}`.toLowerCase().includes(needle);
      });
      return { network, rows, visible: rows.length > 0 || (!needle ? true : chainHit) };
    }).filter((group) => group.visible);
  }, [needle, tokens]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function choose(assetId: string) {
    onChange(assetId);
    setQuery("");
    setOpen(false);
  }

  const selectedChain = selected ? networkFor(selected) : null;
  const selectedLabel = selected
    ? `${selected.symbol} · ${selectedChain?.id === "bsc" ? "BSC" : selectedChain?.label ?? selected.blockchain}`
    : "Select a BSC token";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        className={`${inputClass} flex items-center justify-between text-left`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="truncate">{selectedLabel}</span>
        <span className="text-muted">{open ? "▴" : "▾"}</span>
      </button>
      {open ? (
        <div className="thin-scroll absolute z-30 mt-1 max-h-80 w-full overflow-auto rounded-xl border border-line bg-[#141619] p-2 shadow-xl">
          <input
            ref={searchRef}
            className={`${inputClass} mb-2`}
            value={query}
            autoComplete="off"
            placeholder="Search symbol or chain"
            aria-label="Search pocket asset"
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul className="grid gap-2" role="listbox">
            {groups.map((group) => (
              <li key={group.network.id}>
                <p className="px-1 text-[11px] uppercase tracking-wide text-muted">
                  {group.network.id === "bsc" ? "BNB Smart Chain (BSC) — Active" : `${group.network.label} — Coming soon`}
                </p>
                {group.rows.length ? (
                  <ul className="mt-1 grid">
                    {group.rows.map((token) => {
                      const active = group.network.active;
                      const on = token.assetId === value;
                      return (
                        <li key={token.assetId}>
                          <button
                            type="button"
                            disabled={!active}
                            className={`flex min-h-10 w-full items-center justify-between rounded-lg px-2 text-left text-sm ${on ? "bg-[#22262C] text-fg" : active ? "hover:bg-[#1B1E23]" : "cursor-not-allowed text-muted"}`}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => active && choose(token.assetId)}
                          >
                            <span>{token.symbol} · {group.network.id === "bsc" ? "BSC" : group.network.label}</span>
                            {active ? null : <span className="rounded bg-white/10 px-1 text-[10px] uppercase tracking-wide">Soon</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="px-2 py-1 text-xs text-muted">No tokens in this list yet.</p>
                )}
              </li>
            ))}
            {groups.length === 0 ? <li className="px-2 py-2 text-sm text-muted">No matching token</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
