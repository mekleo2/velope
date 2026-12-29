"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const DiscreetContext = createContext<{ on: boolean; toggle: () => void }>({ on: false, toggle: () => undefined });

export function useDiscreet() {
  return useContext(DiscreetContext);
}

export const CAFE_AMOUNT = "••••••";
export const CAFE_ADDRESS = "0x••••…••••";
export const CAFE_SECRET = "••••••••";

export function cafeText(on: boolean, value: string, kind: "amount" | "address" | "secret" = "amount") {
  if (!on) return value;
  if (kind === "address") return CAFE_ADDRESS;
  if (kind === "secret") return CAFE_SECRET;
  return CAFE_AMOUNT;
}

export function CafeMask({
  kind = "amount",
  children,
  className = "",
}: {
  kind?: "amount" | "address" | "secret";
  children: ReactNode;
  className?: string;
}) {
  const { on } = useDiscreet();
  const mask = kind === "address" ? CAFE_ADDRESS : kind === "secret" ? CAFE_SECRET : CAFE_AMOUNT;
  return (
    <span className={`inline-grid max-w-full align-bottom ${className}`}>
      <span className={`col-start-1 row-start-1 min-w-0 ${on ? "invisible select-none" : ""}`} aria-hidden={on}>{children}</span>
      <span className={`col-start-1 row-start-1 font-mono tabular-nums ${on ? "" : "invisible"}`} aria-hidden={!on}>{mask}</span>
    </span>
  );
}

export function DiscreetProvider({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    document.body.dataset.discreet = on ? "on" : "off";
  }, [on]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "h" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      setOn((value) => !value);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return <DiscreetContext.Provider value={{ on, toggle: () => setOn((value) => !value) }}>{children}</DiscreetContext.Provider>;
}