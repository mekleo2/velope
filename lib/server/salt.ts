const RPCS = ["https://rpc.mainnet.near.org", "https://free.rpc.fastnear.com"];

function saltFromResult(bytes: number[]) {
  const text = new TextDecoder().decode(Uint8Array.from(bytes)).trim();
  const parsed = text.startsWith('"') ? (JSON.parse(text) as unknown) : text;
  const hex = String(parsed).replace(/^0x/i, "").trim();
  if (!/^[0-9a-fA-F]{8}$/.test(hex)) {
    throw new Error(`Unexpected current_salt: ${text}`);
  }
  return hex.toLowerCase();
}

export async function currentSalt() {
  let last = "Could not read intents.near current_salt";
  for (const url of RPCS) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "dontcare",
          method: "query",
          params: {
            request_type: "call_function",
            finality: "final",
            account_id: "intents.near",
            method_name: "current_salt",
            args_base64: "e30=",
          },
        }),
        cache: "no-store",
      });
      const body = (await response.json()) as {
        result?: { result?: number[] };
        error?: { message?: string; data?: unknown };
      };
      if (!body.result?.result) {
        last = body.error?.message || "Salt lookup failed";
        continue;
      }
      return saltFromResult(body.result.result);
    } catch (error) {
      last = error instanceof Error ? error.message : last;
    }
  }
  throw new Error(last);
}
