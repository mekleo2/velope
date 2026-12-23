"use client";

import { useMemo, useState } from "react";
import { inputClass } from "@/components/kit";
import { bscToken, findSwapToken, invoiceTokens, swapTokens } from "@/lib/client/invoice";
import type { TokenInfo } from "@/lib/types";

export function TokenCombobox({
  tokens,
  value,
  onChange,
  variant = "invoice",
  exclude = "",
  showPills = true,
}: {
  tokens: TokenInfo[];
  value: string;
  onChange: (assetId: string) => void;
  variant?: "invoice" | "destination";
  exclude?: string;
  showPills?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const sorted = useMemo(
    () => (variant === "destination" ? swapTokens(tokens, exclude) : invoiceTokens(tokens)),
    [exclude, tokens, variant],
  );
  const selected = sorted.find((token) => token.assetId === value) ?? null;
  const needle = query.trim().toLowerCase();
  const filtered = sorted
    .filter((token) => {
      if (!needle) return true;
      const chain = token.blockchain.toLowerCase();
      const alias = chain === "ethereum" ? "eth" : chain === "arbitrum" ? "arb" : chain === "solana" ? "sol" : chain === "zcash" ? "zec" : "";
      return `${token.symbol} ${token.blockchain} ${alias}`.toLowerCase().includes(needle);
    })
    .slice(0, 60);
  const pills =
    variant === "destination"
      ? [
          { label: "BNB (BSC)", id: findSwapToken(tokens, "BNB", ["bsc"])?.assetId },
          { label: "USDT (BSC)", id: findSwapToken(tokens, "USDT", ["bsc"])?.assetId },
          { label: "USDC (BSC)", id: findSwapToken(tokens, "USDC", ["bsc"])?.assetId },
          { label: "ETH", id: findSwapToken(tokens, "ETH", ["eth", "ethereum"])?.assetId },
          { label: "SOL", id: findSwapToken(tokens, "SOL", ["sol", "solana"])?.assetId },
          { label: "BTC", id: findSwapToken(tokens, "BTC", ["btc", "bitcoin"])?.assetId },
        ]
      : [
          { label: "Any", id: "" },
          { label: "USDC (BSC)", id: bscToken(tokens, "USDC")?.assetId },
          { label: "USDT (BSC)", id: bscToken(tokens, "USDT")?.assetId },
          { label: "BNB (BSC)", id: bscToken(tokens, "BNB")?.assetId },
        ];

  function choose(assetId: string) {
    onChange(assetId);
    setQuery("");
    setOpen(false);
  }

  return (
    <div>
      <div className={showPills ? "mb-2 flex flex-wrap gap-1.5" : "hidden"}>
        {pills.map((pill) => (
          <button
            key={pill.label}
            type="button"
            disabled={pill.id === undefined || pill.id === exclude}
            onClick={() => pill.id !== undefined && choose(pill.id)}
            className={`h-8 rounded-lg border px-2.5 text-xs disabled:opacity-40 ${
              pill.id !== undefined && value === pill.id ? "border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "border-white/10 text-secondary"
            }`}
          >
            {pill.label}
          </button>
        ))}
      </div>
      <div className="relative">
        <input
          className={inputClass}
          value={open ? query : selected ? `${selected.symbol} · ${selected.blockchain}` : variant === "invoice" ? "Any" : ""}
          placeholder="Search symbol or chain"
          onFocus={() => {
            setOpen(true);
            setQuery("");
          }}
          onBlur={() => setOpen(false)}
          onChange={(event) => setQuery(event.target.value)}
        />
        {open ? (
          <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-line bg-surface p-1">
            {variant === "invoice" ? (
            <li>
              <button type="button" className="min-h-11 w-full rounded-lg px-3 text-left text-sm" onMouseDown={() => choose("")}>
                Any
              </button>
            </li>
          ) : null}
            {filtered.map((token) => (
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
    </div>
  );
}
