import { timingSafeEqual } from "crypto";
import { quoteDeadline } from "@/lib/server/addresses";
import { decodeTransfer, loadTransaction } from "@/lib/server/bsc";
import { oneClick } from "@/lib/server/oneclick";
import { verifyQuoteSignature } from "@/lib/server/verify-quote";

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: unknown };

const tools = [
  {
    name: "verify_receipt",
    description: "Check a Velope Payment receipt JSON against the 1Click signature and the live BSC transaction. Read only.",
    inputSchema: {
      type: "object",
      properties: { receipt: { type: "object" } },
      required: ["receipt"],
    },
  },
  {
    name: "preview_quote",
    description: "Dry quote preview for a BSC or multi-chain pair. Does not create a deposit and does not ask for a key.",
    inputSchema: {
      type: "object",
      properties: {
        originAsset: { type: "string" },
        destinationAsset: { type: "string" },
        amount: { type: "string" },
        recipient: { type: "string" },
        swapType: { type: "string", enum: ["EXACT_INPUT", "EXACT_OUTPUT"] },
        depositType: { type: "string", enum: ["ORIGIN_CHAIN", "CONFIDENTIAL_INTENTS"] },
        recipientType: { type: "string", enum: ["DESTINATION_CHAIN", "CONFIDENTIAL_INTENTS"] },
      },
      required: ["originAsset", "destinationAsset", "amount", "recipient"],
    },
  },
];

function result(id: Rpc["id"], value: unknown) {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, result: value });
}

function failure(id: Rpc["id"], code: number, message: string) {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

async function verifyReceipt(receipt: Record<string, unknown>) {
  const signed = (receipt.signedStatus ?? receipt.signedQuote) as Record<string, unknown> | undefined;
  const quoteSignature =
    signed && typeof signed.signature === "string" ? (verifyQuoteSignature(signed) ? "verified" : "failed") : "not-included";
  const txHash = typeof receipt.bscTxHash === "string" ? receipt.bscTxHash : "";
  let chain: Record<string, unknown> = { found: false };
  if (/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    const { tx, receipt: chainReceipt, timestamp } = await loadTransaction(txHash);
    const decoded = decodeTransfer(chainReceipt, tx);
    chain = {
      found: Boolean(tx?.from ?? chainReceipt?.from),
      publicSender: (tx?.from ?? chainReceipt?.from)?.toLowerCase() ?? null,
      recipient: decoded.recipient,
      transferredAmount: decoded.transferredAmount,
      timestamp,
      explorerUrl: `https://bscscan.com/tx/${txHash}`,
    };
  }
  return { quoteSignature, chain };
}

async function previewQuote(args: Record<string, unknown>) {
  const originAsset = String(args.originAsset ?? "");
  const destinationAsset = String(args.destinationAsset ?? "");
  const amount = String(args.amount ?? "");
  const recipient = String(args.recipient ?? "");
  if (!originAsset || !destinationAsset || !/^[0-9]+$/.test(amount) || !recipient) {
    throw new Error("originAsset, destinationAsset, amount, and recipient are required.");
  }
  const swapType = args.swapType === "EXACT_OUTPUT" ? "EXACT_OUTPUT" : "EXACT_INPUT";
  const depositType = args.depositType === "CONFIDENTIAL_INTENTS" ? "CONFIDENTIAL_INTENTS" : "ORIGIN_CHAIN";
  const recipientType =
    args.recipientType === "CONFIDENTIAL_INTENTS"
      ? "CONFIDENTIAL_INTENTS"
      : depositType === "CONFIDENTIAL_INTENTS"
        ? "CONFIDENTIAL_INTENTS"
        : "DESTINATION_CHAIN";
  const created = await oneClick("/v0/quote", {
    method: "POST",
    body: JSON.stringify({
      dry: true,
      swapType,
      originAsset,
      destinationAsset,
      amount,
      slippageTolerance: 100,
      deadline: quoteDeadline(60),
      depositType,
      recipient,
      recipientType,
      refundTo: recipient,
      refundType: depositType,
    }),
  });
  const record = created && typeof created === "object" ? (created as Record<string, unknown>) : null;
  const quote = record?.quote && typeof record.quote === "object" ? (record.quote as Record<string, unknown>) : {};
  return {
    signatureValid: record ? verifyQuoteSignature(record) : false,
    amountIn: quote.amountIn ?? null,
    amountInFormatted: quote.amountInFormatted ?? null,
    amountOut: quote.amountOut ?? null,
    amountOutFormatted: quote.amountOutFormatted ?? null,
    minAmountOut: quote.minAmountOut ?? null,
  };
}

function authorize(request: Request) {
  const expected = process.env.MCP_AUTH_TOKEN?.trim() ?? "";
  if (!expected) return Response.json({ error: "MCP endpoint disabled" }, { status: 503 });
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim() ?? "";
  const left = Buffer.from(token);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

export async function POST(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as Rpc | null;
  if (!body || body.jsonrpc !== "2.0" || !body.method) {
    return failure(body?.id, -32600, "Invalid JSON-RPC request.");
  }
  const params = body.params && typeof body.params === "object" ? (body.params as Record<string, unknown>) : {};
  try {
    if (body.method === "initialize") {
      return result(body.id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "velope", version: "3.1.0" },
      });
    }
    if (body.method === "tools/list") return result(body.id, { tools });
    if (body.method === "tools/call") {
      const name = String(params.name ?? "");
      const args = params.arguments && typeof params.arguments === "object" ? (params.arguments as Record<string, unknown>) : {};
      if (name === "verify_receipt") {
        const receipt = args.receipt && typeof args.receipt === "object" ? (args.receipt as Record<string, unknown>) : null;
        if (!receipt) return failure(body.id, -32602, "receipt object is required.");
        const report = await verifyReceipt(receipt);
        return result(body.id, { content: [{ type: "text", text: JSON.stringify(report) }], structuredContent: report });
      }
      if (name === "preview_quote") {
        const report = await previewQuote(args);
        return result(body.id, { content: [{ type: "text", text: JSON.stringify(report) }], structuredContent: report });
      }
      return failure(body.id, -32602, "Unknown tool.");
    }
    return failure(body.id, -32601, "Method not found.");
  } catch (error) {
    return failure(body.id, -32000, error instanceof Error ? error.message : "Tool call failed.");
  }
}
