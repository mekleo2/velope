import { formatUnits, isAddress } from "viem";
import { readAccount } from "@/lib/server/bsc";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { address?: string };
    const address = body.address?.trim() ?? "";
    if (!isAddress(address)) return Response.json({ message: "Paste a BSC address." }, { status: 400 });
    const account = await readAccount(address);
    return Response.json({
      address: address.toLowerCase(),
      balanceWei: account.balanceWei,
      balanceBnb: formatUnits(BigInt(account.balanceWei), 18),
      nonce: account.nonce,
      explorerUrl: `https://bscscan.com/address/${address}`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Exposure lookup failed";
    const status = message.startsWith("Set BSC_PROOF_RPC_URL") || message.includes("must not be") ? 400 : 502;
    return Response.json({ message }, { status });
  }
}
