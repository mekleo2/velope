"use client";

import { useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { Card, Notice, Primary, Shell } from "@/components/kit";
import { apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { buildAuthPayload, normalizeErc191Signature } from "@/lib/client/erc191";
import { rememberUnlockSignature, writeSession } from "@/lib/client/session";

const enabled = process.env.NEXT_PUBLIC_ENABLE_DEBUG === "true";

export default function DebugPage() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [output, setOutput] = useState("Run a gate check.");
  const [error, setError] = useState("");

  if (!enabled) {
    return (
      <Shell>
        <Card title="Debug gate">
          <Notice>Set NEXT_PUBLIC_ENABLE_DEBUG=true and restart the app to open this panel.</Notice>
        </Card>
      </Shell>
    );
  }

  async function run(label: string, action: () => Promise<unknown>) {
    setError("");
    setOutput(`${label}…`);
    try {
      const result = await action();
      setOutput(JSON.stringify(result, null, 2));
    } catch (reason) {
      setError(messageFrom(reason));
      setOutput("");
    }
  }

  return (
    <Shell>
      <Card title="Week 1 gate">
        <div className="flex flex-wrap gap-2">
          <Primary onClick={() =>
              run("tokens", async () => {
                const payload = (await apiGet("/api/tokens")) as { tokens?: Array<{ blockchain?: string }> };
                const tokens = (payload.tokens ?? []).filter((token) => token.blockchain?.toLowerCase() === "bsc");
                return { count: tokens.length, tokens };
              })
            }>BSC tokens</Primary>
          <Primary
            disabled={!address}
            onClick={() =>
              run("auth", async () => {
                const payload = buildAuthPayload(address!);
                const signatureHex = await signMessageAsync({ message: payload });
                const normalized = normalizeErc191Signature(signatureHex);
                rememberUnlockSignature(normalized.raw);
                const auth = (await apiPost("/api/auth/authenticate", {
                  signedData: { standard: "erc191", payload, signature: normalized.signature },
                })) as { accessToken: string; refreshToken: string; expiresIn: number; refreshExpiresIn: number };
                writeSession({
                  accessToken: auth.accessToken,
                  refreshToken: auth.refreshToken,
                  accessExpiresAt: Date.now() + auth.expiresIn * 1000,
                  refreshExpiresAt: Date.now() + auth.refreshExpiresIn * 1000,
                  address: address!.toLowerCase(),
                });
                return { vBefore: normalized.vBefore, vAfter: normalized.vAfter, auth };
              })
            }
          >
            ERC-191 v check
          </Primary>
          <Primary
            disabled={!address}
            onClick={() =>
              run("balances", async () => {
                const session = await ensureSession(address!.toLowerCase());
                if (!session) throw new Error("Unlock first.");
                return apiGet("/api/balances", session);
              })
            }
          >
            Balances
          </Primary>
          <Primary
            disabled={!address}
            onClick={() =>
              run("receive", async () => {
                const session = await ensureSession(address!.toLowerCase());
                if (!session) throw new Error("Unlock first.");
                return apiPost("/api/receive", { account: address!.toLowerCase() }, session);
              })
            }
          >
            Receive addresses
          </Primary>
        </div>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <pre className="max-h-[32rem] overflow-auto rounded-xl bg-bg p-3 text-xs text-fg">{output}</pre>
      </Card>
    </Shell>
  );
}
