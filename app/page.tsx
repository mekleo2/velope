"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Shell } from "@/components/kit";
import { PocketOnboarding, useActivePocket } from "@/components/pocket-mode";

export default function HomePage() {
  const router = useRouter();
  const pocket = useActivePocket();
  const onView = useCallback(() => undefined, []);

  useEffect(() => {
    if (pocket.local.ready && pocket.local.unlocked) router.replace("/receive");
  }, [pocket.local.ready, pocket.local.unlocked, router]);

  return (
    <Shell>
      {pocket.local.ready && pocket.local.unlocked ? (
        <p className="px-6 py-16 text-sm text-secondary">Opening your pocket…</p>
      ) : (
        <div className="mx-auto w-full max-w-[1440px] px-5 py-16 sm:px-8 lg:px-10 lg:py-20">
          <div className="grid items-center gap-10 lg:grid-cols-2">
          <div className="max-w-xl">
            <p className="mb-4 text-sm tracking-wide text-[#c4b49a]">Private by default · Provable on demand</p>
            <h1 className="display text-4xl leading-[1.05] text-fg sm:text-5xl lg:text-6xl">
              Your private spending pocket on BNB Smart Chain.
            </h1>
            <p className="mt-4 max-w-md text-base text-secondary">
              Top up only what you plan to spend. Pay by QR, send BNB links, or swap privately with zero gas inside your pocket.
            </p>
            <div className="mt-8 max-w-md">
              {pocket.local.ready ? <PocketOnboarding onDone={() => router.replace("/receive")} onView={onView} /> : <div className="h-40 animate-pulse rounded-xl bg-surface" />}
            </div>
          </div>
          <LandingShowcase />
          </div>
          <section className="mt-16 grid grid-cols-1 gap-4 border-t border-white/[0.06] pt-10 md:grid-cols-3">
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-5">
              <h2 className="text-sm font-medium text-fg">Zero BSC Gas</h2>
              <p className="mt-2 text-sm text-secondary">Off-chain settlement inside your private spending pocket.</p>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-5">
              <h2 className="text-sm font-medium text-fg">Local v3 Vault</h2>
              <p className="mt-2 text-sm text-secondary">AES-GCM encrypted in your browser. Passphrase never leaves your device.</p>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-5">
              <h2 className="text-sm font-medium text-fg">Provable Receipts</h2>
              <p className="mt-2 text-sm text-secondary">Standard ERC-191 proofs anyone can verify on /verify without connecting a wallet.</p>
            </div>
          </section>
        </div>
      )}
    </Shell>
  );
}

function LandingShowcase() {
  const [face, setFace] = useState<"private" | "explorer">("private");
  const [peek, setPeek] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[480px] lg:ml-auto">
      <div className="space-y-3.5">
        <article className="relative flex min-h-[280px] flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-gradient-to-br from-[#17171a] via-[#111114] to-[#0b0b0e] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.38)] sm:p-6">
          <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#e7d3a1]/80 to-transparent" />
          <div className="relative flex items-center justify-between gap-3">
            <p className="display text-2xl leading-none">Velope</p>
            <div className="flex shrink-0 rounded-full border border-white/10 bg-black/30 p-0.5" role="group" aria-label="Preview surface">
              <button type="button" className={faceClass(face === "private")} aria-pressed={face === "private"} onClick={() => setFace("private")}>
                Private
              </button>
              <button type="button" className={faceClass(face === "explorer")} aria-pressed={face === "explorer"} onClick={() => setFace("explorer")}>
                BscScan view
              </button>
            </div>
          </div>
          <div className="relative mt-8 flex min-h-[148px] flex-1 flex-col justify-end">
            <svg viewBox="0 0 148 96" className={`pointer-events-none absolute right-0 top-0 h-16 w-[5.25rem] transition-opacity duration-300 sm:h-24 sm:w-36 ${face === "private" ? "text-[#E4C98A] opacity-[0.32]" : "text-slate-200 opacity-[0.09]"}`} fill="rgba(212,175,55,0.035)" aria-hidden="true">
              <path d="M8 16h132v68H8z" stroke="currentColor" strokeWidth="1.4" />
              <path d="M8 24 74 58 140 24" stroke="currentColor" strokeWidth="1.4" />
            </svg>
            {face === "private" ? (
              <>
                <div className="flex items-center gap-2">
                  <p className={`font-mono text-4xl tabular-nums ${peek ? "tracking-tight" : "tracking-[0.14em]"}`}>{peek ? "2,480.00" : "∗∗∗∗.∗∗"}</p>
                  <button
                    type="button"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/55 transition-colors hover:text-white/80"
                    aria-label="Peek sample balance"
                    aria-pressed={peek}
                    onClick={() => setPeek((value) => !value)}
                  >
                    {peek ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
                  </button>
                </div>
                <p className="mt-1 text-sm text-secondary">USDT · private balance</p>
                <div className="mt-8 flex items-center justify-between gap-3">
                  <div className="flex gap-1.5">
                    {["USDT", "USDC", "BNB"].map((symbol) => (
                      <span key={symbol} className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-secondary">{symbol}</span>
                    ))}
                  </div>
                  <span className="shrink-0 text-[11px] text-white/55">0 BSC gas · Off-chain</span>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 text-secondary">
                  <ShieldCheck size={16} strokeWidth={1.5} className="text-[#c4b49a]" aria-hidden="true" />
                  <p className="text-sm font-medium text-fg">Hidden from public explorers</p>
                </div>
                <p className="mt-4 font-mono text-2xl tracking-[0.28em] text-muted">••••••••</p>
                <dl className="mt-6 grid gap-1.5 text-xs text-secondary">
                  <div className="flex justify-between gap-3"><dt>Public wallet link</dt><dd className="text-fg">None</dd></div>
                  <div className="flex justify-between gap-3"><dt>Settlement</dt><dd className="text-fg">Shielded off-chain</dd></div>
                  <div className="flex justify-between gap-3"><dt>Gas footprint</dt><dd className="tabular-nums text-fg">0 BNB</dd></div>
                </dl>
              </>
            )}
          </div>
        </article>
        <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] px-5 py-4">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center rounded-full border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-1 text-xs font-medium text-emerald-300">ERC-191 Verified ✓</span>
            <span className="text-xs text-white/55">Sample receipt</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 text-xs tabular-nums text-secondary">Real mainnet receipt · 0.000 BNB gas · Zero-wallet proof</p>
            <Link href="/verify" className="shrink-0 whitespace-nowrap text-sm text-[#D4AF6A] transition-colors hover:text-[#f0ddb0]">Try /verify →</Link>
          </div>
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-white/55">Interactive sample preview — real pockets stay encrypted locally.</p>
    </div>
  );
}

function faceClass(active: boolean) {
  return `h-7 whitespace-nowrap rounded-full px-2.5 text-[11px] transition-colors ${active ? "bg-white/[0.1] text-white" : "text-secondary hover:text-white"}`;
}