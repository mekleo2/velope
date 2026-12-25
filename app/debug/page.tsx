"use client";

import { useState } from "react";
import { notFound } from "next/navigation";
import { useAccount } from "wagmi";
import { Card, Notice, Primary, Shell } from "@/components/kit";
import { useActivePocket } from "@/components/pocket-mode";
import { apiGet, apiPost, ApiError, ensureSession, messageFrom } from "@/lib/client/api";
import { signAuthPayload } from "@/lib/client/erc191";
import { rememberUnlockSignature, writeSession } from "@/lib/client/session";

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      (key === "accessToken" || key === "refreshToken") && typeof entry === "string"
        ? `${entry.slice(0, 12)}...[redacted]`
        : redact(entry),
    ]),
  );
}

const enabled = process.env.NEXT_PUBLIC_ENABLE_DEBUG === "true";

export default function DebugPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const pocket = useActivePocket();
  const { address: wallet } = useAccount();
  const address = pocket.address;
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
      setOutput(JSON.stringify(redact(result), null, 2));
    } catch (reason) {
      const diag = reason && typeof reason === "object" && "diag" in reason ? (reason as { diag: unknown }).diag : null;
      const body = reason instanceof ApiError ? reason.body : null;
      setError(messageFrom(reason));
      setOutput(JSON.stringify(redact(diag ?? body ?? { message: messageFrom(reason) }), null, 2));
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
                const signed = await signAuthPayload(address!, (message) => pocket.signMessage(message));
                if (pocket.mode === "external") rememberUnlockSignature(signed.raw);
                const diag = {
                  v_raw: signed.vBefore,
                  v_normalized: signed.vAfter,
                  byteLength: signed.byteLength,
                  recovered: signed.recovered,
                  deadline: signed.deadline,
                  nonceBase64: signed.nonceBase64,
                  nonceHex: signed.nonceHex,
                  signedData: signed.signedData,
                };
                try {
                  const auth = (await apiPost("/api/auth/authenticate", {
                    signedData: signed.signedData,
                  })) as { accessToken: string; refreshToken: string; expiresIn: number; refreshExpiresIn: number };
                  writeSession({
                    accessToken: auth.accessToken,
                    refreshToken: auth.refreshToken,
                    accessExpiresAt: Date.now() + auth.expiresIn * 1000,
                    refreshExpiresAt: Date.now() + auth.refreshExpiresIn * 1000,
                    address: address!.toLowerCase(),
                  });
                  return { httpStatus: 200, mode: pocket.mode, scheme: pocket.scheme, ...diag, auth };
                } catch (reason) {
                  const error = reason instanceof Error ? reason : new Error("Authentication failed");
                  Object.assign(error, {
                    diag: {
                      httpStatus: reason instanceof ApiError ? reason.status : undefined,
                      upstream: reason instanceof ApiError ? reason.body : { message: messageFrom(reason) },
                      ...diag,
                    },
                  });
                  throw error;
                }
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
          <Primary
            disabled={!address}
            onClick={() =>
              run("path-b", async () => {
                const active = address!.toLowerCase();
                const session = await ensureSession(active);
                if (!session) throw new Error("Unlock first.");
                const local = pocket.local.unlocked ? pocket.local.address?.toLowerCase() : undefined;
                const connected = wallet?.toLowerCase();
                const other =
                  local && connected && local !== connected ? (active === local ? connected : local) : "0x2222222222222222222222222222222222222222";
                return apiPost("/api/quote/probe", { refundTo: active, recipient: other }, session);
              })
            }
          >
            Path B internal probe
          </Primary>
        </div>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-all rounded-xl bg-bg p-3 text-xs text-fg">{output}</pre>
      </Card>
    </Shell>
  );
}
