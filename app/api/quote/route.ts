import { quoteDeadline, requireAccount, requireAmount, requireAssetId, requirePayoutRecipient } from "@/lib/server/addresses";
import { jsonError, oneClick, OneClickError } from "@/lib/server/oneclick";
import { stripDepositSecrets, verifyQuoteSignature } from "@/lib/server/verify-quote";

type Kind = "shield" | "swap" | "payout";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      kind?: Kind;
      account?: string;
      originAsset?: string;
      destinationAsset?: string;
      amount?: string;
      slippageTolerance?: number;
      payoutTo?: string;
      swapType?: string;
      chain?: string;
    };
    const kind = body.kind;
    if (kind !== "shield" && kind !== "swap" && kind !== "payout") {
      return Response.json({ message: "kind must be shield, swap, or payout." }, { status: 400 });
    }
    if (body.swapType && body.swapType !== "EXACT_INPUT" && body.swapType !== "EXACT_OUTPUT") {
      return Response.json({ message: "swapType must be EXACT_INPUT or EXACT_OUTPUT." }, { status: 400 });
    }
    const account = requireAccount(body.account);
    const originAsset = requireAssetId(body.originAsset, "originAsset");
    const destinationAsset = requireAssetId(body.destinationAsset, "destinationAsset");
    const amount = requireAmount(body.amount);
    const slippage = Number.isFinite(body.slippageTolerance) ? Number(body.slippageTolerance) : 100;
    const swapType = body.swapType === "EXACT_OUTPUT" ? "EXACT_OUTPUT" : "EXACT_INPUT";

    const shared = {
      dry: false,
      swapType,
      originAsset,
      destinationAsset,
      amount,
      slippageTolerance: slippage,
      deadline: quoteDeadline(60),
      quoteWaitingTimeMs: 4000,
    };

    const payload =
      kind === "shield"
        ? {
            ...shared,
            depositType: "ORIGIN_CHAIN",
            recipient: account,
            recipientType: "CONFIDENTIAL_INTENTS",
            refundTo: account,
            refundType: "ORIGIN_CHAIN",
          }
        : kind === "swap"
          ? {
              ...shared,
              depositType: "CONFIDENTIAL_INTENTS",
              recipient: account,
              recipientType: "CONFIDENTIAL_INTENTS",
              refundTo: account,
              refundType: "CONFIDENTIAL_INTENTS",
            }
          : {
              ...shared,
              depositType: "CONFIDENTIAL_INTENTS",
              recipient: requirePayoutRecipient(body.payoutTo, body.chain ?? "bsc"),
              recipientType: "DESTINATION_CHAIN",
              refundTo: account,
              refundType: "CONFIDENTIAL_INTENTS",
            };

    const created = await oneClick("/v0/quote", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const record = created && typeof created === "object" ? (created as Record<string, unknown>) : null;
    if (!record || !verifyQuoteSignature(record)) {
      return Response.json(
        {
          message: "1Click quote signature did not verify. The deposit address was withheld.",
          quote: record ? stripDepositSecrets(record) : null,
        },
        { status: 502 },
      );
    }
    return Response.json({ verified: true, quote: record });
  } catch (error) {
    if (error instanceof OneClickError) return jsonError(error);
    return jsonError(error);
  }
}
