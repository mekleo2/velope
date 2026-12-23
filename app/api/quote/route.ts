import { quoteDeadline, requireAccount, requireAmount, requireAssetId, requirePayoutRecipient } from "@/lib/server/addresses";
import { bearerFrom, jsonError, oneClick, OneClickError } from "@/lib/server/oneclick";
import { stripDepositSecrets, verifyQuoteSignature } from "@/lib/server/verify-quote";

type Kind = "shield" | "swap" | "payout" | "internal";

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
      refundTo?: string;
      recipient?: string;
      swapType?: string;
      chain?: string;
    };
    const kind = body.kind;
    if (kind !== "shield" && kind !== "swap" && kind !== "payout" && kind !== "internal") {
      return Response.json({ message: "kind must be shield, swap, payout, or internal." }, { status: 400 });
    }
    if (body.swapType && body.swapType !== "EXACT_INPUT" && body.swapType !== "EXACT_OUTPUT") {
      return Response.json({ message: "swapType must be EXACT_INPUT or EXACT_OUTPUT." }, { status: 400 });
    }
    const account = kind === "internal" ? requireAccount(body.refundTo, "refundTo") : requireAccount(body.account);
    const originAsset = requireAssetId(body.originAsset, "originAsset");
    const destinationAsset = requireAssetId(body.destinationAsset, "destinationAsset");
    const amount = requireAmount(body.amount);
    const slippage = kind === "internal" ? 100 : Number.isFinite(body.slippageTolerance) ? Number(body.slippageTolerance) : 100;
    const swapType = kind === "internal" ? "EXACT_INPUT" : body.swapType === "EXACT_OUTPUT" ? "EXACT_OUTPUT" : "EXACT_INPUT";
    if (kind === "internal" && originAsset !== destinationAsset) {
      return Response.json({ message: "A private top-up must use the same asset on both sides." }, { status: 400 });
    }
    const recipient = kind === "internal" ? requireAccount(body.recipient, "recipient") : "";
    if (kind === "internal" && recipient === account) {
      return Response.json({ message: "The connected wallet and the private pocket are the same address." }, { status: 400 });
    }
    const bearer = kind === "internal" ? bearerFrom(request) : null;
    if (kind === "internal" && !bearer) {
      return Response.json({ message: "Sign in with the main wallet before a private top-up." }, { status: 401 });
    }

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
          : kind === "internal"
            ? {
                ...shared,
                depositType: "CONFIDENTIAL_INTENTS",
                recipientType: "CONFIDENTIAL_INTENTS",
                refundType: "CONFIDENTIAL_INTENTS",
                refundTo: account,
                recipient,
                confidentiality: "basic",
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
      bearer,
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
