import { jsonError, oneClick } from "@/lib/server/oneclick";
import type { TokenInfo } from "@/lib/types";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function readPrice(value: unknown) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function readTokens(payload: unknown): TokenInfo[] {
  const record = asRecord(payload);
  const list = Array.isArray(payload)
    ? payload
    : record && Array.isArray(record.tokens)
      ? record.tokens
      : record && Array.isArray(record.items)
        ? record.items
        : [];
  return list.flatMap((item) => {
    const token = asRecord(item);
    if (!token) return [];
    const assetId = String(token.assetId ?? token.asset_id ?? "");
    const symbol = String(token.symbol ?? "");
    const blob = `${assetId} ${symbol}`;
    if (!assetId || /\(DEPRECATED\)/i.test(blob) || /deprecated/i.test(symbol)) return [];
    const contract = token.contractAddress ?? token.contract_address;
    return [
      {
        assetId,
        symbol: symbol || assetId,
        decimals: Number(token.decimals ?? 18),
        blockchain: String(token.blockchain ?? token.chain ?? ""),
        contractAddress: typeof contract === "string" ? contract : undefined,
        price: readPrice(token.price),
      },
    ];
  });
}

export async function GET() {
  try {
    const payload = await oneClick("/v0/tokens");
    const tokens = readTokens(payload);
    return Response.json({ tokens });
  } catch (error) {
    return jsonError(error);
  }
}
