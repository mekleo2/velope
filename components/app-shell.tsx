"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Coffee, Lock, LockOpen, ScrollText, ShieldCheck, Smartphone } from "lucide-react";
import { VelopeMark, VelopeWordmark } from "@/components/brand";
import { useDiscreet } from "@/components/discreet";
import { HandoffModal } from "@/components/handoff-modal";
import { useActivePocket } from "@/components/pocket-mode";
import { ScanQrButton } from "@/components/scan-qr-button";
import { WalletHost } from "@/components/wallet-host";
import { localBackupCopy } from "@/lib/client/pocketSync";

const NAV = [
  { href: "/receive", label: "Receive", icon: ArrowDownLeft },
  { href: "/pay", label: "Pay", icon: ArrowUpRight },
  { href: "/swap", label: "Swap", icon: ArrowLeftRight },
  { href: "/activity", label: "Activity", icon: ScrollText },
] as const;

const EDGE = "w-full px-5 sm:px-8 lg:px-10";
const WORKSPACE = "mx-auto w-full max-w-[1560px] px-5 sm:px-8 lg:px-10";
const ICON_BUTTON =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-secondary transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-50";

function shortAddress(address: string) {
  return `${address.slice(0, 6)}..${address.slice(-4)}`;
}

function activePath(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Shell({ children, audience = "app" }: { children: React.ReactNode; audience?: "app" | "public" }) {
  const pathname = usePathname();
  const bare = audience === "public" || pathname === "/";
  return (
    <div className="min-h-screen bg-bg text-fg">
      <WalletHost />
      {bare ? <LandingFrame wide={pathname === "/"}>{children}</LandingFrame> : <AppFrame pathname={pathname}>{children}</AppFrame>}
    </div>
  );
}

function LandingFrame({ children, wide }: { children: React.ReactNode; wide: boolean }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-white/[0.06]">
        <div className={`${EDGE} flex h-14 items-center justify-between gap-3`}>
        <Link href="/" className="flex items-center gap-2.5">
          <VelopeMark size={28} />
          <VelopeWordmark />
        </Link>
        <div className="flex items-center gap-2">
          <ScanQrButton />
          <Link href="/verify" className="hidden h-9 items-center rounded-lg px-3 text-sm text-secondary transition-colors hover:bg-white/[0.06] hover:text-white sm:inline-flex">
            Verify
          </Link>
          <Link href="/verify" className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-secondary sm:hidden" aria-label="Verify">
            <ShieldCheck size={18} strokeWidth={1.5} />
          </Link>
        </div>
        </div>
      </header>
      <main className={wide ? "flex-1" : "mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6"}>{children}</main>
    </div>
  );
}

function AppFrame({ pathname, children }: { pathname: string; children: React.ReactNode }) {
  const router = useRouter();
  const pocket = useActivePocket();
  const [handoffOpen, setHandoffOpen] = useState(false);
  const unlocked = pocket.local.unlocked && Boolean(pocket.local.address);
  const backupNote = unlocked && localBackupCopy(pocket.local).tone === "warn" ? localBackupCopy(pocket.local).text : "";
  const verifyActive = activePath(pathname, "/verify");

  useEffect(() => {
    if (!pocket.local.ready || pocket.local.unlocked) return;
    if (pathname === "/receive" || pathname === "/swap" || pathname === "/activity") router.replace("/");
  }, [pathname, pocket.local.ready, pocket.local.unlocked, router]);

  function lock() {
    pocket.lock();
    router.push("/");
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 h-16 border-b border-white/[0.06] bg-[#090A0B]/80 backdrop-blur-md">
        <div className={`${EDGE} flex h-16 items-center gap-3`}>
          <Link href="/" className="flex shrink-0 items-center gap-2.5">
            <VelopeMark size={28} />
            <VelopeWordmark />
          </Link>
          <nav className="hidden min-w-0 flex-1 justify-center md:flex" aria-label="Wallet">
            <div className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-white/[0.06] bg-white/[0.03] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {NAV.map((item) => {
                const Icon = item.icon;
                const active = activePath(pathname, item.href);
                return (
                  <Link key={item.href} href={item.href} className={navTab(active)} aria-current={active ? "page" : undefined}>
                    <Icon size={15} strokeWidth={1.5} />
                    {item.label}
                  </Link>
                );
              })}
              <span className="mx-1 h-4 w-px shrink-0 bg-white/10" aria-hidden="true" />
              <Link href="/verify" className={navTab(verifyActive)} aria-current={verifyActive ? "page" : undefined}>
                <ShieldCheck size={15} strokeWidth={1.5} />
                Verify
              </Link>
            </div>
          </nav>
          <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-1.5">
            <ScanQrButton compact />
            {unlocked ? <HandoffButton onOpen={() => setHandoffOpen(true)} /> : null}
            <CafeToggle />
            <PocketPill
              unlocked={unlocked}
              name={pocket.local.name}
              address={pocket.local.address}
              backupNote={backupNote}
              busy={pocket.local.busy}
              failed={pocket.sessionStatus === "failed"}
              onLock={lock}
              onRetry={pocket.retrySession}
            />
          </div>
        </div>
      </header>
      <main className={`${WORKSPACE} flex-1 py-6 pb-20 md:pb-8`}>{children}</main>
      <footer className="mt-auto hidden border-t border-white/[0.06] md:block">
        <div className={`${EDGE} flex h-10 items-center justify-between text-xs text-muted`}>
          <span>BSC · 56</span>
          <span>Private by default · Provable on demand</span>
        </div>
      </footer>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex h-16 items-stretch border-t border-white/[0.06] bg-[#090A0B]/90 backdrop-blur-md md:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="Wallet">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = activePath(pathname, item.href);
          return (
            <Link key={item.href} href={item.href} className={`flex flex-1 flex-col items-center justify-center gap-1 text-[11px] transition-colors ${active ? "text-white" : "text-muted"}`}>
              <Icon size={18} strokeWidth={1.5} />
              {item.label}
            </Link>
          );
        })}
        <Link href="/verify" className={`flex flex-1 flex-col items-center justify-center gap-1 text-[11px] transition-colors ${verifyActive ? "text-white" : "text-muted"}`}>
          <ShieldCheck size={18} strokeWidth={1.5} />
          Verify
        </Link>
      </nav>
      {handoffOpen ? <HandoffModal onClose={() => setHandoffOpen(false)} /> : null}
    </div>
  );
}

function navTab(active: boolean) {
  return `inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm transition-colors ${
    active ? "border border-white/[0.08] bg-white/[0.08] text-white" : "border border-transparent text-secondary hover:bg-white/[0.04] hover:text-white"
  }`;
}

function HandoffButton({ onOpen }: { onOpen: () => void }) {
  return (
    <span className="group relative">
      <button type="button" className={ICON_BUTTON} aria-label="Open on another device" title="Open on phone / another device" onClick={onOpen}>
        <Smartphone size={16} strokeWidth={1.5} />
      </button>
      <span role="tooltip" className="pointer-events-none absolute right-0 top-full z-40 mt-2 hidden w-max max-w-[14rem] rounded-lg border border-white/10 bg-[#141619] px-2 py-1 text-left text-xs text-secondary group-focus-within:block group-hover:block">
        Open on phone / another device
      </span>
    </span>
  );
}

function CafeToggle() {
  const { on, toggle } = useDiscreet();
  return (
    <span className="group relative">
      <button
        type="button"
        className={`${ICON_BUTTON} ${on ? "border-amber-400/40 bg-amber-400/15 text-amber-300" : ""}`}
        onClick={toggle}
        aria-pressed={on}
        aria-label={on ? "Café mode on" : "Café mode"}
        title={on ? "Café mode on" : "Café mode"}
      >
        <Coffee size={16} strokeWidth={1.5} />
      </button>
      <span role="tooltip" className="pointer-events-none absolute right-0 top-full z-40 mt-2 hidden w-56 rounded-lg border border-white/10 bg-[#141619] p-2 text-left text-xs text-secondary group-hover:block group-focus-visible:block">
        Hides balances, amounts, and addresses on this screen.
      </span>
    </span>
  );
}

function PocketPill({
  unlocked,
  address,
  name,
  backupNote,
  busy,
  failed,
  onLock,
  onRetry,
}: {
  unlocked: boolean;
  address?: string | null;
  name?: string | null;
  backupNote: string;
  busy: boolean;
  failed: boolean;
  onLock: () => void;
  onRetry: () => void;
}) {
  const short = unlocked && address ? shortAddress(address) : "";
  const discreet = useDiscreet().on;
  const nameLabel = unlocked && address ? `• ${name || "Pocket"}` : busy ? "Unlocking…" : "Locked";
  return (
    <div className={`flex h-9 shrink-0 items-center gap-1 rounded-full border py-1 pl-2 pr-1 ${backupNote ? "border-[rgba(245,158,11,0.45)]" : "border-white/10"} bg-white/[0.03]`} title={backupNote || undefined}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${unlocked ? "bg-ok" : busy ? "bg-warn" : "bg-muted"}`} />
      <span className="hidden max-w-[11rem] truncate font-mono text-xs tabular-nums text-secondary md:inline">
        {backupNote ? (
          <Link href="/activity" className="text-warn" title={backupNote}>
            {nameLabel}{short ? <> <span className={discreet ? "discreet" : ""}>{short}</span></> : null}
          </Link>
        ) : (
          <>
            {nameLabel}{short ? <> <span className="discreet">{short}</span></> : null}
          </>
        )}
      </span>
      {failed ? (
        <button type="button" className="px-1 text-[11px] text-danger" onClick={onRetry}>
          Retry
        </button>
      ) : null}
      {unlocked ? (
        <button type="button" className="inline-flex h-7 w-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-white/[0.06] hover:text-white" aria-label="Lock pocket" onClick={onLock}>
          <Lock size={15} strokeWidth={1.5} />
        </button>
      ) : (
        <Link href="/" className="inline-flex h-7 w-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-white/[0.06] hover:text-white" aria-label="Unlock pocket">
          <LockOpen size={15} strokeWidth={1.5} />
        </Link>
      )}
    </div>
  );
}
