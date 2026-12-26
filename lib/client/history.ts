export type CashPhase = "funding" | "ready" | "claimed" | "failed" | "cancelled";

export function cashPhase(status: string | undefined, balanceZero: boolean): CashPhase {
  const name = (status ?? "").toUpperCase();
  if (name === "CANCELLED" || name === "CANCELED") return "cancelled";
  if (name === "CLAIMED") return "claimed";
  if (name === "FAILED" || name === "REFUNDED") return "failed";
  if (name !== "SUCCESS") return "funding";
  return balanceZero ? "claimed" : "ready";
}

export function cashPhaseLabel(phase: CashPhase) {
  if (phase === "failed") return "Failed";
  if (phase === "funding") return "Funding...";
  if (phase === "claimed") return "Claimed";
  if (phase === "cancelled") return "Cancelled";
  return "Ready to claim";
}

export function cashLinkPending(phase: CashPhase) {
  return phase === "funding" || phase === "ready";
}
