import { requireAccount } from "@/lib/server/addresses";
import { bearerFrom, jsonError, oneClick } from "@/lib/server/oneclick";
import { stripDepositSecrets, verifyQuoteSignature } from "@/lib/server/verify-quote";

const RDA_DEADLINE = "2038-01-01T00:00:00.000Z";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function collectQuotes(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.flatMap((item) => (asRecord(item) ? [asRecord(item)!] : []));
  const record = asRecord(payload);
  if (!record) return [];
  for (const key of ["items", "quotes", "data", "results"]) {
    if (Array.isArray(record[key])) {
      return (record[key] as unknown[]).flatMap((item) => (asRecord(item) ? [asRecord(item)!] : []));
    }
  }
  return [record];
}

function matchesRda(entry: Record<string, unknown>, account: string) {
  const request = asRecord(entry.quoteRequest) ?? entry;
  return (
    request.swapType === "ANY_INPUT" &&
    request.originAsset === "1cs_v1:any" &&
    request.destinationAsset === "1cs_v1:original" &&
    String(request.recipient ?? "").toLowerCase() === account &&
    request.recipientType === "CONFIDENTIAL_INTENTS"
  );
}

function verifiedOrHidden(entry: Record<string, unknown>) {
  if (verifyQuoteSignature(entry)) return { verified: true, quote: entry };
  return { verified: false, quote: stripDepositSecrets(entry) };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { account?: string };
    const account = requireAccount(body.account);
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });
    const existing = await oneClick("/v0/quotes?filter[swapType]=ANY_INPUT", { bearer });
    const match = collectQuotes(existing).find((entry) => matchesRda(entry, account));
    if (match) {
      const result = verifiedOrHidden(match);
      return Response.json({ created: false, ...result });
    }

    const created = await oneClick("/v0/quote", {
      method: "POST",
      bearer,
      body: JSON.stringify({
        dry: false,
        swapType: "ANY_INPUT",
        originAsset: "1cs_v1:any",
        depositType: "INTENTS",
        destinationAsset: "1cs_v1:original",
        amount: "0",
        slippageTolerance: 50,
        recipient: account,
        recipientType: "CONFIDENTIAL_INTENTS",
        refundTo: account,
        refundType: "INTENTS",
        confidentiality: "basic",
        deadline: RDA_DEADLINE,
      }),
    });
    const record = asRecord(created);
    if (!record || !verifyQuoteSignature(record)) {
      return Response.json(
        {
          message: "1Click quote signature did not verify. The deposit address was withheld.",
          quote: record ? stripDepositSecrets(record) : null,
        },
        { status: 502 },
      );
    }
    return Response.json({ created: true, verified: true, quote: record });
  } catch (error) {
    if (error instanceof Error && error.message.includes("400")) {
      return jsonError(error);
    }
    return jsonError(error);
  }
}
