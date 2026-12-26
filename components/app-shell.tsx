"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, BadgeCheck, Coffee, Lock, LockOpen, ScrollText, Smartphone } from "lucide-react";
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

const TITLES: Record<string, [string, string]> = {
  "/receive": ["Receive", "Deposit address and top up"],
  "/pay": ["Pay", "Send from the pocket"],
  "/swap": ["Swap", "Rebalance with no BSC gas"],
  "/activity": ["Activity", "Receipts, contacts, and backup"],
  "/verify": ["Proof & Verify", "Receipts and live BSC checks"],
  "/debug": ["Debug", "Session diagnostics"],
};

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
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
      <header className="flex h-14 items-center justify-between gap-3 border-b border-line px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <VelopeMark size={28} />
          <VelopeWordmark />
        </Link>
        <div className="flex items-center gap-2">
          <ScanQrButton />
          <Link href="/verify" className="hidden h-10 items-center rounded-lg px-3 text-sm text-secondary hover:bg-hover hover:text-fg sm:inline-flex">
            Proof & Verify
          </Link>
          <Link href="/verify" className="inline-flex h-10 items-center rounded-lg px-2 text-sm text-secondary sm:hidden" aria-label="Proof and verify">
            <BadgeCheck size={18} strokeWidth={1.5} />
          </Link>
        </div>
      </header>
      <main className={wide ? "flex-1" : "mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6"}>{children}</main>
    </div>
  );
}

function AppFrame({ pathname, children }: { pathname: string; children: React.ReactNode }) {
  const router = useRouter();
  const pocket = useActivePocket();
  const [menu, setMenu] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const title = TITLES[pathname] ?? ["Velope", "Private pocket"];
  const unlocked = pocket.local.unlocked && Boolean(pocket.local.address);
  const backupNote = unlocked && localBackupCopy(pocket.local).tone === "warn" ? localBackupCopy(pocket.local).text : "";

  useEffect(() => {
    if (!pocket.local.ready || pocket.local.unlocked) return;
    if (pathname === "/receive" || pathname === "/swap" || pathname === "/activity") router.replace("/");
  }, [pathname, pocket.local.ready, pocket.local.unlocked, router]);

  function lock() {
    pocket.lock();
    router.push("/");
  }

  return (
    <div className="min-h-screen lg:pl-[248px]">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[248px] flex-col border-r border-line bg-rail lg:flex">
        <Link href="/" className="flex h-14 items-center gap-2.5 px-4">
          <VelopeMark size={28} />
          <VelopeWordmark />
        </Link>
        <nav className="grid gap-1 px-3">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = activePath(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative flex h-10 items-center gap-2.5 rounded-lg px-3 text-sm ${active ? "bg-surface-2 text-fg" : "text-secondary hover:bg-hover hover:text-fg"}`}
              >
                {active ? <span className="absolute bottom-2 left-0 top-2 w-0.5 rounded-full bg-accent" /> : null}
                <Icon size={18} strokeWidth={1.5} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto border-t border-line p-3">
          <Link href="/verify" className={`mb-2 flex h-10 items-center gap-2.5 rounded-lg px-3 text-sm ${pathname === "/verify" ? "bg-surface-2 text-fg" : "text-secondary hover:bg-hover hover:text-fg"}`}>
            <BadgeCheck size={18} strokeWidth={1.5} />
            Proof & Verify
          </Link>
          <PocketStatus unlocked={unlocked} name={pocket.local.name} backupNote={backupNote} busy={pocket.local.busy} failed={pocket.sessionStatus === "failed"} onLock={lock} onRetry={pocket.retrySession} address={pocket.local.address} />
        </div>
      </aside>
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-line bg-bg/90 px-4 backdrop-blur sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5 lg:hidden">
          <Link href="/" className="flex items-center gap-2">
            <VelopeMark size={24} />
            <VelopeWordmark className="display text-lg leading-none text-fg" />
          </Link>
        </div>
        <div className="hidden min-w-0 lg:block">
          <p className="truncate text-sm font-medium text-fg">{title[0]}</p>
          <p className="truncate text-xs text-muted">{title[1]}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ScanQrButton compact />
          {unlocked ? <HandoffButton onOpen={() => setHandoffOpen(true)} /> : null}
          <CafeToggle />
          <span className="tag hidden text-muted md:inline-flex">BSC · 56</span>
          <button type="button" className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line lg:hidden" aria-label="Pocket" onClick={() => setMenu((value) => !value)}>
            <span className={`h-2 w-2 rounded-full ${unlocked ? "bg-ok" : "bg-warn"}`} />
          </button>
        </div>
      </header>
      {menu ? (
        <div className="border-b border-line bg-rail px-4 py-3 lg:hidden">
          <PocketStatus unlocked={unlocked} name={pocket.local.name} backupNote={backupNote} busy={pocket.local.busy} failed={pocket.sessionStatus === "failed"} onLock={lock} onRetry={pocket.retrySession} address={pocket.local.address} />
          <div className="mt-2 flex items-center justify-between">
            <CafeToggle />
            <Link href="/verify" className="text-sm text-secondary" onClick={() => setMenu(false)}>Proof & Verify</Link>
          </div>
        </div>
      ) : null}
      <main className="mx-auto w-full max-w-[1280px] px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:pb-8">
        {children}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex h-16 items-stretch border-t border-line bg-rail/90 backdrop-blur lg:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = activePath(pathname, item.href);
          return (
            <Link key={item.href} href={item.href} className={`flex flex-1 flex-col items-center justify-center gap-1 text-[11px] ${active ? "text-fg" : "text-muted"}`}>
              <Icon size={18} strokeWidth={1.5} />
              {item.label}
            </Link>
          );
        })}
      </nav>
      {handoffOpen ? <HandoffModal onClose={() => setHandoffOpen(false)} /> : null}
    </div>
  );
}

function HandoffButton({ onOpen }: { onOpen: () => void }) {
  return (
    <span className="group relative">
      <button
        type="button"
        className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line text-secondary hover:bg-hover hover:text-fg"
        aria-label="Open on another device"
        title="Open on phone / another device"
        onClick={onOpen}
      >
        <Smartphone size={18} strokeWidth={1.5} />
      </button>
      <span role="tooltip" className="pointer-events-none absolute right-0 top-full z-30 mt-2 hidden w-max max-w-[14rem] rounded-lg border border-white/10 bg-[#141619] px-2 py-1 text-left text-xs text-secondary group-focus-within:block group-hover:block">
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
        className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm ${on ? "seg-on" : "border-line text-secondary"}`}
        onClick={toggle}
        aria-pressed={on}
        aria-describedby="cafe-mode-tip"
      >
        <Coffee size={16} strokeWidth={1.5} />
        <span className="hidden lg:inline">{on ? "Café on" : "Café mode"}</span>
      </button>
      <span id="cafe-mode-tip" role="tooltip" className="pointer-events-none absolute right-0 top-full z-30 mt-2 hidden w-56 rounded-lg border border-white/10 bg-[#141619] p-2 text-left text-xs text-secondary group-focus-within:block group-hover:block">
        Hides balances, amounts, and addresses on this screen.
      </span>
    </span>
  );
}

function PocketStatus({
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
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${unlocked ? "bg-ok" : "bg-muted"}`} />
        <p className="min-w-0 flex-1 truncate text-sm">
          {unlocked && address ? (
            name ? (
              <>
                <span>{name}</span>
                <span className="text-muted"> · </span>
                <span className="font-mono">{short}</span>
              </>
            ) : (
              <span className="font-mono">{short}</span>
            )
          ) : busy ? (
            "Unlocking…"
          ) : (
            "Locked"
          )}
        </p>
        {unlocked ? (
          <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-fg" aria-label="Lock pocket" onClick={onLock}>
            <Lock size={16} strokeWidth={1.5} />
          </button>
        ) : (
          <Link href="/" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-fg" aria-label="Unlock pocket">
            <LockOpen size={16} strokeWidth={1.5} />
          </Link>
        )}
      </div>
      {backupNote ? (
        <Link href="/activity" className="mt-2 block text-xs text-warn">
          {backupNote}
        </Link>
      ) : null}
      {failed ? (
        <button type="button" className="mt-2 text-xs text-danger" onClick={onRetry}>
          Retry pocket session
        </button>
      ) : null}
    </div>
  );
}
