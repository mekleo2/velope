export type CashPhase = "funding" | "ready" | "claimed" | "failed";

export function cashPhase(status: string | undefined, balanceZero: boolean): CashPhase {
  const name = (status ?? "").toUpperCase();
  if (name === "FAILED" || name === "REFUNDED") return "failed";
  if (name !== "SUCCESS") return "funding";
  return balanceZero ? "claimed" : "ready";
}

export function cashPhaseLabel(phase: CashPhase) {
  if (phase === "failed") return "Failed";
  if (phase === "funding") return "Funding...";
  if (phase === "claimed") return "Claimed";
  return "Ready to claim";
}
