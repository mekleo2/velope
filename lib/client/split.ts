import { formatDisplay, formatUnits, parseUnits } from "@/lib/client/pocket";

export function defaultWeights(count: number) {
  const table: Record<number, number[]> = {
    2: [37, 63],
    3: [37, 41, 22],
    4: [17, 23, 28, 32],
    5: [11, 17, 21, 24, 27],
  };
  return table[count] ?? [100];
}

export function tranchePreviews(totalHuman: string, weights: number[], decimals: number) {
  if (!/^\d+(\.\d+)?$/.test(totalHuman.trim())) return weights.map(() => "");
  try {
    const total = BigInt(parseUnits(totalHuman.trim(), decimals));
    const scaled = weights.map((weight) => BigInt(Math.max(0, Math.round(weight * 100))));
    const scaleSum = scaled.reduce((sum, weight) => sum + weight, 0n);
    if (scaleSum === 0n) return weights.map(() => "");
    let used = 0n;
    return scaled.map((weight, index) => {
      const piece = index === scaled.length - 1 ? total - used : (total * weight) / scaleSum;
      const safe = piece > 0n ? piece : 0n;
      used += safe;
      return formatDisplay(safe.toString(), decimals);
    });
  } catch {
    return weights.map(() => "");
  }
}

export function splitAmounts(totalHuman: string, weights: number[], decimals: number) {
  if (weights.length < 2 || weights.length > 5) throw new Error("Use 2 to 5 tranches.");
  const sum = weights.reduce((total, weight) => total + weight, 0);
  if (Math.abs(sum - 100) > 0.05) throw new Error("Tranche weights must add up to 100%.");
  const total = BigInt(parseUnits(totalHuman, decimals));
  let used = 0n;
  return weights.map((weight, index) => {
    const piece = index === weights.length - 1 ? total - used : (total * BigInt(Math.round(weight * 100))) / 10000n;
    if (piece <= 0n) throw new Error("Each tranche needs a positive amount.");
    used += piece;
    return formatUnits(piece.toString(), decimals);
  });
}
