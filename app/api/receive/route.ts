import { requireAccount } from "@/lib/server/addresses";
import { bearerFrom, jsonError, OneClickError, oneClick } from "@/lib/server/oneclick";
import { verifyQuoteSignature } from "@/lib/server/verify-quote";

const RDA_DEADLINE = "2038-01-01T00:00:00.000Z";
const SDK_VERSION = "0.1.26";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function attributesOf(page: unknown) {
  const data = asRecord(page)?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    const attributes = asRecord(asRecord(item)?.attributes);
    return attributes ? [attributes] : [];
  });
}

function isReusable(attributes: Record<string, unknown>) {
  return attributes.originAsset === "1cs_v1:any" && attributes.destinationAsset === "1cs_v1:original";
}

function listedQuote(attributes: Record<string, unknown>) {
  return {
    quote: {
      chainDepositAddresses: Array.isArray(attributes.chainDepositAddresses)
        ? attributes.chainDepositAddresses
        : [],
    },
  };
}

function nextPath(page: unknown) {
  const next = asRecord(asRecord(page)?.links)?.next;
  if (typeof next !== "string" || next.length === 0) return null;
  if (next.startsWith("/")) return next;
  const origin = "https://1click.chaindefuser.com";
  if (next.startsWith(origin)) return next.slice(origin.length);
  return null;
}

async function findReusable(bearer: string) {
  let path: string | null = "/v0/quotes?filter[swapType]=ANY_INPUT";
  for (let page = 0; page < 5 && path; page += 1) {
    const payload = await oneClick(path, { bearer });
    const match = attributesOf(payload).find(isReusable);
    if (match) return match;
    path = nextPath(payload);
  }
  return null;
}

function verificationDiag(branch: "list" | "create", payload: unknown) {
  if (process.env.NEXT_PUBLIC_ENABLE_DEBUG !== "true") return undefined;
  const record = asRecord(payload) ?? {};
  const signature = typeof record.signature === "string" ? record.signature : "";
  return {
    branch,
    sdkVersion: SDK_VERSION,
    topLevelKeys: Object.keys(record),
    hasSignature: signature.length > 0,
    hasTimestamp: typeof record.timestamp === "string",
    hasQuoteRequest: Boolean(asRecord(record.quoteRequest)),
    signaturePrefix: signature.slice(0, 16),
  };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { account?: string };
    const account = requireAccount(body.account);
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });

    const existing = await findReusable(bearer);
    if (existing) {
      return Response.json({
        created: false,
        branch: "list",
        verified: true,
        quote: listedQuote(existing),
      });
    }

    let created: unknown;
    try {
      created = await oneClick("/v0/quote", {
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
    } catch (error) {
      if (error instanceof OneClickError && error.status === 400) {
        const raced = await findReusable(bearer);
        if (raced) {
          return Response.json({ created: false, branch: "list", verified: true, quote: listedQuote(raced) });
        }
      }
      throw error;
    }

    const record = asRecord(created);
    if (record && verifyQuoteSignature(record)) {
      return Response.json({ created: true, branch: "create", verified: true, quote: record });
    }

    const stored = await findReusable(bearer);
    if (stored) {
      return Response.json({
        created: true,
        branch: "list",
        verified: true,
        quote: listedQuote(stored),
        verification: verificationDiag("create", record),
      });
    }

    return Response.json(
      {
        message: "1Click quote signature did not verify. The deposit address was withheld.",
        verified: false,
        ...verificationDiag("create", record),
      },
      { status: 502 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
