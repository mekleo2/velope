const BUSY =
  "Your wallet's BSC RPC endpoint is temporarily busy. Wait 10 seconds and retry, switch your wallet's BSC RPC in wallet settings, or copy the address above to send directly.";

function textOf(error: unknown, depth = 0): string {
  if (depth > 3 || !error || typeof error !== "object") return "";
  const record = error as { shortMessage?: unknown; message?: unknown; details?: unknown; cause?: unknown };
  return [record.shortMessage, record.details, record.message, textOf(record.cause, depth + 1)]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
}

export function formatWalletError(error: unknown) {
  const blob = textOf(error);
  const lower = blob.toLowerCase();
  if (/user rejected|user denied|rejected the request|denied transaction|action_rejected|\b4001\b/.test(lower)) {
    return "Transaction canceled in your wallet.";
  }
  if (/insufficient funds|insufficient balance|gas required exceeds|exceeds the balance|exceeds balance/.test(lower)) {
    return "Insufficient BNB for gas or token balance in the connected wallet.";
  }
  if (/too many errors|requested resource not available|rate limit|http 429|\b429\b|missing response/.test(lower)) {
    return BUSY;
  }
  const short =
    error && typeof error === "object" && typeof (error as { shortMessage?: unknown }).shortMessage === "string"
      ? (error as { shortMessage: string }).shortMessage
      : blob;
  const cleaned = short
    .replace(/0x[0-9a-fA-F]+/g, "")
    .replace(/request arguments:[\s\S]*/i, "")
    .replace(/contract call:[\s\S]*/i, "")
    .replace(/\bdocs:[\s\S]*/i, "")
    .replace(/\bsender:[\s\S]*/i, "")
    .replace(/\bdata:[\s\S]*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "The wallet request failed.";
}
