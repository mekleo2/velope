import type { TokenInfo } from "@/lib/types";

export type PaymentSource = "velope" | "address" | "eip681";

export type PaymentQr = {
  recipient: string;
  tokenSymbol?: string;
  amount?: string;
  chainId?: number;
  chainWarning?: string;
  source: PaymentSource;
};

const EVM = /^0x[a-fA-F0-9]{40}$/;
const DECIMAL = /^\d+(\.\d+)?$/;
const UNSUPPORTED = "Not a supported EVM or Velope payment QR.";

function bscMatch(tokens: TokenInfo[], symbol: string) {
  return tokens.find((token) => token.blockchain.toLowerCase() === "bsc" && token.symbol.toUpperCase() === symbol.toUpperCase() && !/deprecated/i.test(token.assetId));
}

function positiveDecimal(value: string) {
  if (!DECIMAL.test(value)) return false;
  const number = Number(value);
  return Number.isFinite(number) && number > 0;
}

function chainWarning(chainId: number | undefined) {
  if (chainId === undefined || chainId === 56) return undefined;
  return `This QR specifies chain ID ${chainId}, not BSC (56). Verify the recipient accepts BSC before paying.`;
}

function unitsFromText(raw: string) {
  const text = raw.trim();
  if (/^\d+$/.test(text)) return BigInt(text);
  const match = text.match(/^(\d+)(?:\.(\d+))?[eE](\d+)$/);
  if (!match) return null;
  const whole = match[1];
  const fraction = match[2] ?? "";
  const exponent = Number(match[3]);
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 90) return null;
  if (fraction.length > exponent) {
    if (/[1-9]/.test(fraction.slice(exponent))) return null;
    const digits = `${whole}${fraction.slice(0, exponent)}`.replace(/^0+/, "");
    return BigInt(digits || "0");
  }
  const digits = `${whole}${fraction}${"0".repeat(exponent - fraction.length)}`.replace(/^0+/, "");
  return BigInt(digits || "0");
}

function formatUnits(units: bigint, decimals: number) {
  if (units <= 0n) return null;
  const scale = 10n ** BigInt(decimals);
  const whole = units / scale;
  const fraction = (units % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole.toString()}.${fraction}` : whole.toString();
}

function readChain(value: string | undefined) {
  if (!value) return undefined;
  if (!/^\d+$/.test(value)) return null;
  return Number(value);
}

function payUrl(raw: string) {
  const trimmed = raw.trim();
  if (trimmed.startsWith("/pay")) {
    try {
      return new URL(trimmed, "https://velope.local");
    } catch {
      return null;
    }
  }
  try {
    const url = new URL(trimmed);
    return url.pathname === "/pay" || url.pathname === "/pay/" ? url : null;
  } catch {
    return null;
  }
}

function parseVelope(raw: string, tokens: TokenInfo[]): PaymentQr | string | null {
  const url = payUrl(raw);
  if (!url) return null;
  const recipient = url.searchParams.get("to")?.trim() ?? "";
  if (!EVM.test(recipient)) return UNSUPPORTED;
  const tokenName = url.searchParams.get("token")?.trim() ?? "";
  const amount = url.searchParams.get("amount")?.trim() ?? "";
  let tokenSymbol: string | undefined;
  if (tokenName) {
    const token = bscMatch(tokens, tokenName);
    if (!token) return UNSUPPORTED;
    tokenSymbol = token.symbol;
  }
  if (amount && !positiveDecimal(amount)) return UNSUPPORTED;
  return {
    recipient,
    tokenSymbol,
    amount: amount || undefined,
    chainId: 56,
    source: "velope",
  };
}

function parseEip681(raw: string, tokens: TokenInfo[]): PaymentQr | string | null {
  const text = raw.trim();
  if (!/^ethereum:/i.test(text)) return null;
  const body = text.slice(text.indexOf(":") + 1);
  const transfer = body.match(/^(0x[a-fA-F0-9]{40})(?:@(\d+))?\/transfer\?(.*)$/i);
  if (transfer) {
    const chainId = readChain(transfer[2]);
    if (chainId === null) return UNSUPPORTED;
    const contract = transfer[1];
    const params = new URLSearchParams(transfer[3]);
    const recipient = params.get("address")?.trim() ?? "";
    if (!EVM.test(recipient)) return UNSUPPORTED;
    const token = tokens.find((item) => item.blockchain.toLowerCase() === "bsc" && item.contractAddress?.toLowerCase() === contract.toLowerCase() && !/deprecated/i.test(item.assetId));
    if (!token) return UNSUPPORTED;
    const unitsText = params.get("uint256")?.trim() ?? "";
    let amount: string | undefined;
    if (unitsText) {
      const units = unitsFromText(unitsText);
      if (units === null) return UNSUPPORTED;
      amount = formatUnits(units, token.decimals) ?? undefined;
    }
    return {
      recipient,
      tokenSymbol: token.symbol,
      amount,
      chainId,
      chainWarning: chainWarning(chainId),
      source: "eip681",
    };
  }
  const native = body.match(/^(0x[a-fA-F0-9]{40})(?:@(\d+))?(?:\?(.*))?$/i);
  if (!native || /\/transfer/i.test(body)) return UNSUPPORTED;
  const chainId = readChain(native[2]);
  if (chainId === null) return UNSUPPORTED;
  const params = new URLSearchParams(native[3] ?? "");
  const value = params.get("value")?.trim() ?? "";
  let amount: string | undefined;
  if (value) {
    const units = unitsFromText(value);
    if (units === null) return UNSUPPORTED;
    amount = formatUnits(units, 18) ?? undefined;
  }
  return {
    recipient: native[1],
    tokenSymbol: "BNB",
    amount,
    chainId,
    chainWarning: chainWarning(chainId),
    source: "eip681",
  };
}

export function parsePaymentQr(raw: string, supportedTokens: TokenInfo[]): PaymentQr | { error: string } {
  const text = raw.trim();
  if (EVM.test(text)) return { recipient: text, source: "address" };
  const velope = parseVelope(text, supportedTokens);
  if (typeof velope === "string") return { error: velope };
  if (velope) return velope;
  const eip = parseEip681(text, supportedTokens);
  if (typeof eip === "string") return { error: eip };
  if (eip) return eip;
  return { error: UNSUPPORTED };
}

export function isPaymentQr(value: PaymentQr | { error: string }): value is PaymentQr {
  return !("error" in value);
}
