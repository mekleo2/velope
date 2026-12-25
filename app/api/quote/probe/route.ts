import { quoteDeadline, requireAccount } from "@/lib/server/addresses";
import { bearerFrom, jsonError, oneClickResult } from "@/lib/server/oneclick";

const AMOUNT = "5000000000000000000";
const DUMMY = "0x2222222222222222222222222222222222222222";

type TokenRow = { assetId?: string; symbol?: string; blockchain?: string };

function tokenRows(payload: unknown): TokenRow[] {
  if (Array.isArray(payload)) return payload as TokenRow[];
  if (!payload || typeof payload !== "object") return [];
  const record = payload as { tokens?: unknown; items?: unknown };
  if (Array.isArray(record.tokens)) return record.tokens as TokenRow[];
  if (Array.isArray(record.items)) return record.items as TokenRow[];
  return [];
}

function bscAsset(tokens: TokenRow[], symbol: string) {
  const match = tokens.find((token) => {
    const id = token.assetId ?? "";
    return (
      token.symbol?.toUpperCase() === symbol &&
      token.blockchain?.toLowerCase() === "bsc" &&
      id.length > 0 &&
      !/deprecated/i.test(id) &&
      !/deprecated/i.test(token.symbol ?? "")
    );
  });
  return match?.assetId ?? "";
}

function quoteOf(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const record = body as { quote?: unknown; amountIn?: unknown };
  if (record.quote && typeof record.quote === "object") return record.quote as Record<string, unknown>;
  if (typeof record.amountIn === "string") return record as Record<string, unknown>;
  return null;
}

function summarize(probe: string, status: number, body: unknown) {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const quote = quoteOf(body);
  const amountIn = typeof quote?.amountIn === "string" ? quote.amountIn : null;
  const amountOut = typeof quote?.amountOut === "string" ? quote.amountOut : null;
  let spreadOrDelta: string | null = null;
  if (amountIn && amountOut && /^\d+$/.test(amountIn) && /^\d+$/.test(amountOut)) {
    spreadOrDelta = (BigInt(amountOut) - BigInt(amountIn)).toString();
  }
  const message = typeof record.message === "string" ? record.message : null;
  return {
    probe,
    httpStatus: status,
    amountIn,
    amountOut,
    spreadOrDelta,
    depositAddressPresent: typeof quote?.depositAddress === "string" && quote.depositAddress.length > 0,
    error: status >= 400 ? message : null,
  };
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_ENABLE_DEBUG !== "true") {
    return Response.json({ message: "Not found." }, { status: 404 });
  }
  try {
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });
    const body = (await request.json()) as { refundTo?: string; recipient?: string };
    const refundTo = requireAccount(body.refundTo, "refundTo");
    const recipient = requireAccount(body.recipient || DUMMY, "recipient");
    if (refundTo === recipient) {
      return Response.json({ message: "refundTo and recipient must be different addresses." }, { status: 400 });
    }
    const listed = await oneClickResult("/v0/tokens");
    if (listed.status < 200 || listed.status >= 300) {
      return Response.json({ message: "Token list failed.", upstream: listed.body }, { status: listed.status });
    }
    const tokens = tokenRows(listed.body);
    const usdc = bscAsset(tokens, "USDC");
    const usdt = bscAsset(tokens, "USDT");
    const specs = [
      { probe: "USDC to USDC", origin: usdc, destination: usdc, confidentiality: undefined },
      { probe: "USDC to USDC basic", origin: usdc, destination: usdc, confidentiality: "basic" },
      { probe: "USDT to USDC", origin: usdt, destination: usdc, confidentiality: undefined },
      { probe: "USDT to USDC basic", origin: usdt, destination: usdc, confidentiality: "basic" },
    ];
    const probes = [];
    for (const spec of specs) {
      if (!spec.origin || !spec.destination) {
        probes.push({
          probe: spec.probe,
          httpStatus: 400,
          amountIn: null,
          amountOut: null,
          spreadOrDelta: null,
          depositAddressPresent: false,
          error: "BSC USDC or USDT was not in the active token list.",
        });
        continue;
      }
      const payload: Record<string, unknown> = {
        dry: true,
        swapType: "EXACT_INPUT",
        depositType: "CONFIDENTIAL_INTENTS",
        recipientType: "CONFIDENTIAL_INTENTS",
        refundType: "CONFIDENTIAL_INTENTS",
        slippageTolerance: 100,
        deadline: quoteDeadline(60),
        quoteWaitingTimeMs: 4000,
        amount: AMOUNT,
        originAsset: spec.origin,
        destinationAsset: spec.destination,
        refundTo,
        recipient,
      };
      if (spec.confidentiality) payload.confidentiality = spec.confidentiality;
      const result = await oneClickResult("/v0/quote", {
        method: "POST",
        body: JSON.stringify(payload),
        bearer,
      });
      probes.push(summarize(spec.probe, result.status, result.body));
    }
    return Response.json({ probes });
  } catch (error) {
    return jsonError(error);
  }
}
