"use client";

import { createContext, useContext, useEffect, useState } from "react";

const DiscreetContext = createContext<{ on: boolean; toggle: () => void }>({ on: false, toggle: () => undefined });

export function useDiscreet() {
  return useContext(DiscreetContext);
}

export function DiscreetProvider({ children }: { children: React.ReactNode }) {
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
