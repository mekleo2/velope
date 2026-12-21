import { formatUnits, parseUnits } from "@/lib/client/pocket";

export function defaultWeights(count: number) {
  const table: Record<number, number[]> = {
    2: [37, 63],
    3: [37, 41, 22],
    4: [17, 23, 28, 32],
    5: [11, 17, 21, 24, 27],
  };
  return table[count] ?? [100];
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
