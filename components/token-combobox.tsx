"use client";

import { useMemo, useState } from "react";
import { inputClass } from "@/components/kit";
import { bscToken, invoiceTokens } from "@/lib/client/invoice";
import type { TokenInfo } from "@/lib/types";

export function TokenCombobox({
  tokens,
  value,
  onChange,
}: {
  tokens: TokenInfo[];
  value: string;
  onChange: (assetId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const sorted = useMemo(() => invoiceTokens(tokens), [tokens]);
  const selected = sorted.find((token) => token.assetId === value) ?? null;
  const needle = query.trim().toLowerCase();
  const filtered = sorted.filter((token) => !needle || `${token.symbol} ${token.blockchain}`.toLowerCase().includes(needle)).slice(0, 40);
  const pills = [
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
      <div className="mb-2 flex flex-wrap gap-2">
        {pills.map((pill) => (
          <button
            key={pill.label}
            type="button"
            disabled={pill.id === undefined}
            onClick={() => pill.id !== undefined && choose(pill.id)}
            className={`min-h-11 rounded-full border px-3 text-sm disabled:opacity-40 ${
              pill.id !== undefined && value === pill.id ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface-2"
            }`}
          >
            {pill.label}
          </button>
        ))}
      </div>
      <div className="relative">
        <input
          className={inputClass}
          value={open ? query : selected ? `${selected.symbol} · ${selected.blockchain}` : "Any"}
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
            <li>
              <button type="button" className="min-h-11 w-full rounded-lg px-3 text-left text-sm" onMouseDown={() => choose("")}>
                Any
              </button>
            </li>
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
