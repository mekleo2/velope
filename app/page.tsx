"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Shell } from "@/components/kit";
import { PocketOnboarding, useActivePocket } from "@/components/pocket-mode";

export default function HomePage() {
  const router = useRouter();
  const pocket = useActivePocket();
  const [authView, setAuthView] = useState<"unlock" | "create" | "import" | null>(null);
  const onView = useCallback((view: "unlock" | "create" | "import") => setAuthView(view), []);

  useEffect(() => {
    if (pocket.local.ready && pocket.local.unlocked) router.replace("/receive");
  }, [pocket.local.ready, pocket.local.unlocked, router]);

  const view = authView ?? (pocket.local.saved && !pocket.local.unlocked ? "unlock" : "create");

  return (
    <Shell>
      {pocket.local.ready && pocket.local.unlocked ? (
        <p className="px-6 py-16 text-sm text-secondary">Opening your pocket…</p>
      ) : (
        <div className="mx-auto grid min-h-[calc(100vh-56px)] w-full max-w-[1280px] items-center gap-10 px-5 py-10 sm:px-8 lg:grid-cols-2">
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
          <MetalPocketCard preview={view !== "unlock"} />
        </div>
      )}
    </Shell>
  );
}

function MetalPocketCard({ preview }: { preview: boolean }) {
  return (
    <div className="relative mx-auto w-full max-w-[440px]">
      <div className="absolute -inset-10 rounded-full bg-[radial-gradient(circle,rgba(212,175,106,0.16),transparent_68%)]" />
      <div className="relative aspect-[1.62/1] overflow-hidden rounded-[20px] border border-white/10 bg-gradient-to-br from-[#1b1e23] via-[#141619] to-[#090a0b] p-6 shadow-[0_28px_80px_rgba(0,0,0,0.45)]">
        <svg viewBox="0 0 320 200" className="pointer-events-none absolute inset-0 h-full w-full" fill="none" aria-hidden="true">
          <path d="M40 48h240v112H40z" stroke="rgba(212,175,106,0.35)" strokeWidth="1.2" />
          <path d="M40 56 160 118 280 56" stroke="rgba(212,175,106,0.55)" strokeWidth="1.2" />
          <path d="M196 28c36 18 64 18 96 0" stroke="rgba(212,175,106,0.25)" />
          <path d="M208 168c28-16 58-16 92 0" stroke="rgba(212,175,106,0.2)" />
        </svg>
        <div className="relative flex h-full flex-col">
          <div className="flex items-center justify-between gap-2">
            <p className="display text-2xl">Velope</p>
            <span className="flex items-center gap-1.5">
              <span className="tag text-secondary">Sample preview</span>
              <span className="tag text-secondary">0 BSC gas · Off-chain settlement</span>
            </span>
          </div>
          <div className="mt-auto">
            <p className="font-mono text-3xl tracking-tight tabular-nums">{preview ? "2,480.00" : "••••••"}</p>
            <p className="mt-1 text-sm text-secondary">USDT · private balance</p>
          </div>
        </div>
      </div>
    </div>
  );
}