"use client";

import { useMemo, useState } from "react";
import { inputClass } from "@/components/kit";
import { bscToken, invoiceTokens, networkLabel } from "@/lib/client/invoice";
import type { TokenInfo } from "@/lib/types";

const BSC_PIN = ["BNB", "USDT", "USDC"];
const SOON_CHAINS = [
  { id: "eth", label: "Ethereum", match: ["eth", "ethereum"] },
  { id: "arb", label: "Arbitrum", match: ["arb", "arbitrum"] },
  { id: "base", label: "Base", match: ["base"] },
  { id: "sol", label: "Solana", match: ["sol", "solana"] },
  { id: "btc", label: "Bitcoin", match: ["btc", "bitcoin"] },
  { id: "near", label: "NEAR", match: ["near"] },
  { id: "zec", label: "Zcash", match: ["zec", "zcash"] },
  { id: "op", label: "Optimism", match: ["op", "optimism"] },
  { id: "polygon", label: "Polygon", match: ["polygon", "pol", "matic"] },
] as const;

function liveTokens(tokens: TokenInfo[]) {
  return tokens.filter((token) => token.assetId && token.symbol && !/deprecated/i.test(`${token.assetId} ${token.symbol}`));
}

function isBsc(token: TokenInfo) {
  const chain = token.blockchain.toLowerCase();
  return chain === "bsc" || chain === "bnb";
}

export function TokenCombobox({
  tokens,
  value,
  onChange,
  variant = "invoice",
  exclude = "",
  showPills = true,
  spanCard = false,
}: {
  tokens: TokenInfo[];
  value: string;
  onChange: (assetId: string) => void;
  variant?: "invoice" | "destination";
  exclude?: string;
  showPills?: boolean;
  spanCard?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const sorted = useMemo(() => (variant === "destination" ? liveTokens(tokens) : invoiceTokens(tokens)), [tokens, variant]);
  const selected = tokens.find((token) => token.assetId === value) ?? null;
  const needle = query.trim().toLowerCase();
  const filtered = sorted
    .filter((token) => {
      if (variant === "destination" && token.assetId === exclude) return false;
      if (!needle) return true;
      const chain = token.blockchain.toLowerCase();
      const alias = chain === "ethereum" ? "eth" : chain === "arbitrum" ? "arb" : chain === "solana" ? "sol" : chain === "zcash" ? "zec" : "";
      return `${token.symbol} ${token.blockchain} ${alias} ${networkLabel(token.blockchain)}`.toLowerCase().includes(needle);
    });
  const groups = useMemo(() => {
    if (variant !== "destination") return [];
    const rows = filtered;
    const bsc = rows
      .filter(isBsc)
      .slice()
      .sort((left, right) => {
        const leftRank = BSC_PIN.indexOf(left.symbol.toUpperCase());
        const rightRank = BSC_PIN.indexOf(right.symbol.toUpperCase());
        return (leftRank === -1 ? 99 : leftRank) - (rightRank === -1 ? 99 : rightRank) || left.symbol.localeCompare(right.symbol);
      });
    const claimed = new Set(bsc.map((token) => token.assetId));
    const soon = SOON_CHAINS.map((network) => {
      const matched = rows.filter((token) => !claimed.has(token.assetId) && (network.match as readonly string[]).includes(token.blockchain.toLowerCase()));
      matched.forEach((token) => claimed.add(token.assetId));
      return { id: network.id, label: network.label, rows: matched.sort((left, right) => left.symbol.localeCompare(right.symbol)) };
    }).filter((group) => group.rows.length > 0);
    const extras = new Map<string, TokenInfo[]>();
    for (const token of rows) {
      if (claimed.has(token.assetId)) continue;
      const label = networkLabel(token.blockchain);
      extras.set(label, [...(extras.get(label) ?? []), token]);
    }
    const rest = [...extras.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([label, list]) => ({ id: label, label, rows: list.sort((left, right) => left.symbol.localeCompare(right.symbol)) }));
    return [{ id: "bsc", label: "BNB Smart Chain (BSC)", active: true, rows: bsc }, ...[...soon, ...rest].map((group) => ({ ...group, active: false }))];
  }, [filtered, variant]);
  const pills =
    variant === "destination"
      ? [
          { label: "BNB", id: bscToken(tokens, "BNB")?.assetId, soon: false },
          { label: "USDT", id: bscToken(tokens, "USDT")?.assetId, soon: false },
          { label: "USDC", id: bscToken(tokens, "USDC")?.assetId, soon: false },
          { label: "ETH", id: undefined, soon: true },
          { label: "SOL", id: undefined, soon: true },
          { label: "BTC", id: undefined, soon: true },
        ]
      : [
          { label: "Any", id: "", soon: false },
          { label: "USDC (BSC)", id: bscToken(tokens, "USDC")?.assetId, soon: false },
          { label: "USDT (BSC)", id: bscToken(tokens, "USDT")?.assetId, soon: false },
          { label: "BNB (BSC)", id: bscToken(tokens, "BNB")?.assetId, soon: false },
        ];

  function choose(assetId: string) {
    onChange(assetId);
    setQuery("");
    setOpen(false);
  }

  const selectedLabel = selected
    ? `${selected.symbol} · ${isBsc(selected) ? "BSC" : networkLabel(selected.blockchain)}`
    : variant === "invoice"
      ? "Any"
      : "";

  return (
    <div className={spanCard ? "relative -mx-4 w-[calc(100%+2rem)]" : "relative w-full"}>
      <div className={showPills ? "mb-2 flex flex-wrap gap-1.5" : "hidden"}>
        {pills.map((pill) =>
          pill.soon ? (
            <button
              key={pill.label}
              type="button"
              disabled
              title="Soon"
              className="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-lg border border-white/10 px-2.5 text-xs text-muted opacity-60"
            >
              {pill.label}
              <span className="rounded bg-white/10 px-1 text-[10px] uppercase tracking-wide">Soon</span>
            </button>
          ) : (
            <button
              key={pill.label}
              type="button"
              disabled={pill.id === undefined || pill.id === exclude}
              onClick={() => pill.id !== undefined && choose(pill.id)}
              className={`h-8 rounded-lg border px-2.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 ${
                pill.id !== undefined && value === pill.id ? "border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "border-white/10 text-secondary"
              }`}
            >
              {pill.label}
            </button>
          ),
        )}
      </div>
      <input
        className={spanCard ? `${inputClass} mx-4 !w-[calc(100%-2rem)]` : inputClass}
        value={open ? query : selectedLabel}
        placeholder="Search symbol or chain"
        onFocus={() => {
          setOpen(true);
          setQuery("");
        }}
        onBlur={() => setOpen(false)}
        onChange={(event) => setQuery(event.target.value)}
      />
      {open && variant === "destination" ? (
        <div className="thin-scroll absolute left-0 z-30 mt-1 max-h-80 w-full overflow-auto rounded-xl border border-line bg-[#141619] p-2 shadow-xl">
          <ul className="grid gap-2" role="listbox">
            {groups.map((group) => (
              <li key={group.id}>
                <p className="px-1 text-[11px] uppercase tracking-wide text-muted">
                  {group.active ? "BNB Smart Chain (BSC) — Active" : `${group.label} — Coming soon`}
                </p>
                <ul className="mt-1 grid">
                  {group.rows.map((token) => {
                    const on = token.assetId === value;
                    return (
                      <li key={token.assetId}>
                        <button
                          type="button"
                          disabled={!group.active}
                          className={`flex min-h-10 w-full items-center justify-between rounded-lg px-2 text-left text-sm ${on ? "bg-[#22262C] text-fg" : group.active ? "hover:bg-[#1B1E23]" : "cursor-not-allowed text-muted"}`}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => group.active && choose(token.assetId)}
                        >
                          <span>{token.symbol} · {group.active ? "BSC" : group.label}</span>
                          {group.active ? null : <span className="rounded bg-white/10 px-1 text-[10px] uppercase tracking-wide">Soon</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
            {groups.every((group) => group.rows.length === 0) ? <li className="px-2 py-2 text-sm text-muted">No matching token</li> : null}
          </ul>
        </div>
      ) : null}
      {open && variant !== "destination" ? (
        <ul className="thin-scroll absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-line bg-surface p-1">
          <li>
            <button type="button" className="min-h-11 w-full rounded-lg px-3 text-left text-sm" onMouseDown={() => choose("")}>
              Any
            </button>
          </li>
          {filtered.slice(0, 60).map((token) => (
            <li key={token.assetId}>
              <button type="button" className="min-h-11 w-full rounded-lg px-3 text-left text-sm" onMouseDown={() => choose(token.assetId)}>
                {token.symbol} · {token.blockchain}
              </button>
            </li>
          ))}
          {filtered.length === 0 ? <li className="px-3 py-2 text-sm text-muted">No matching token</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
