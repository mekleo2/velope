"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAccount, useConfig, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { injected } from "wagmi/connectors";
import type { Connector } from "wagmi";
import { PocketBalances } from "@/components/balances";
import { ScanQrButton } from "@/components/scan-qr-button";
import { useDiscreet } from "@/components/discreet";
import { PocketControls } from "@/components/pocket-mode";

const links = [
  ["/receive", "Receive"],
  ["/swap", "Swap"],
  ["/pay", "Pay out"],
  ["/activity", "Activity"],
] as const;

const BLOCKED = /keplr|subwallet|compass|talisman|pelagus|razor|leap|cosmostation|petra|martian|sui|aptos|polkadot|tronlink|solflare/i;

type Announced = { name: string; rdns: string; icon?: string; provider: unknown };

export function Shell({ children, audience = "app" }: { children: React.ReactNode; audience?: "app" | "public" }) {
  const pathname = usePathname();
  const showBalances = audience === "app" && links.some(([href]) => href === pathname);
  if (audience === "public") {
    return (
      <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-4 pb-16 pt-5 sm:px-6">
        <header className="flex items-center justify-between gap-3 border-b border-line pb-4">
          <Link href="/" className="display text-3xl text-fg">
            Velope
          </Link>
          <div className="flex items-center gap-3">
            <ScanQrButton />
            <Link href="/" className="text-sm text-muted">
              Open the app
            </Link>
            <WalletButton />
          </div>
        </header>
        <main className="mt-6 flex-1">{children}</main>
      </div>
    );
  }
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-4 pb-16 pt-5 sm:px-6">
      <header className="flex flex-col gap-4 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href="/" className="display text-3xl text-fg">
            Velope
          </Link>
          <p className="mt-1 text-sm text-muted">Private pocket for BNB Smart Chain · Chain ID 56</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ScanQrButton />
          <DiscreetToggle />
          <WalletButton />
        </div>
      </header>
      <PocketControls />
      <nav className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {links.map(([href, label]) => {
          const segments = pathname.split("/").filter(Boolean);
          const target = href.split("/").filter(Boolean);
          const active = segments.length === target.length && segments.every((part, index) => part === target[index]);
          return (
            <Link
              key={href}
              href={href}
              className={`min-h-11 rounded-full border px-3 py-2 text-center text-sm ${
                active ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface text-fg"
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {showBalances ? (
        <div className="mt-4">
          <PocketBalances />
        </div>
      ) : null}
      <main className="mt-6 flex-1">{children}</main>
    </div>
  );
}

function DiscreetToggle() {
  const { on, toggle } = useDiscreet();
  return (
    <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={toggle} aria-pressed={on}>
      {on ? "Show amounts" : "Café mode"}
    </button>
  );
}

function WalletButton() {
  const { address, isConnected, chainId } = useAccount();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const openWallet = () => setOpen(true);
    window.addEventListener("velope-open-wallet", openWallet);
    return () => window.removeEventListener("velope-open-wallet", openWallet);
  }, []);
  if (!isConnected) {
    return (
      <>
        <button type="button" className="min-h-11 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink" onClick={() => setOpen(true)}>
          Connect wallet
        </button>
        {open ? <WalletModal onClose={() => setOpen(false)} /> : null}
      </>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="rounded-full border border-line bg-surface px-3 py-2 font-mono">
        {address?.slice(0, 6)}…{address?.slice(-4)}
      </span>
      {chainId !== 56 ? (
        <button type="button" className="min-h-11 rounded-full bg-accent px-3 text-accent-ink" onClick={() => switchChain({ chainId: 56 })}>
          Switch to BSC
        </button>
      ) : (
        <span className="text-ok">BSC Mainnet</span>
      )}
      <button type="button" className="min-h-11 rounded-full border border-line px-3" onClick={() => disconnect()}>
        Disconnect
      </button>
    </div>
  );
}

function WalletModal({ onClose }: { onClose: () => void }) {
  const config = useConfig();
  const { connect, isPending } = useConnect();
  const [wallets, setWallets] = useState<Announced[]>([]);

  useEffect(() => {
    const found = new Map<string, Announced>();
    function add(detail: { info?: { name?: string; rdns?: string; icon?: string }; provider?: unknown }) {
      const name = detail.info?.name ?? "Browser wallet";
      const rdns = detail.info?.rdns ?? name;
      if (BLOCKED.test(`${name} ${rdns}`)) return;
      const key = rdns.toLowerCase() || name.toLowerCase();
      if (found.has(key)) return;
      found.set(key, { name, rdns, icon: detail.info?.icon, provider: detail.provider });
      setWallets([...found.values()]);
    }
    function onAnnounce(event: Event) {
      add((event as CustomEvent).detail);
    }
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
  }, []);

  function choose(wallet: Announced) {
    const setup = (config as unknown as { _internal: { connectors: { setup: (fn: ReturnType<typeof injected>) => Connector } } })._internal
      .connectors.setup;
    const connector = setup(
      injected({
        target: {
          id: wallet.rdns,
          name: wallet.name,
          provider: () => wallet.provider as NonNullable<Window["ethereum"]>,
        },
      }),
    );
    connect({ connector }, { onSuccess: onClose });
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/60 p-4 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-md rounded-card border border-line bg-surface p-4" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="display text-2xl">Connect wallet</h2>
          <button type="button" className="min-h-11 px-3" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="mt-3 grid gap-2">
          {wallets.length === 0 ? <p className="text-sm text-muted">Looking for EVM wallets in this browser…</p> : null}
          {wallets.map((wallet) => (
            <button
              key={wallet.rdns}
              type="button"
              disabled={isPending}
              onClick={() => choose(wallet)}
              className="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-bg px-3 text-left"
            >
              {wallet.icon ? <img src={wallet.icon} alt="" className="h-6 w-6" /> : null}
              {wallet.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface p-4 sm:p-5">
      <h2 className="display text-2xl">{title}</h2>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm text-muted">
      {label}
      <div className="mt-1">{children}</div>
    </label>
  );
}

export const inputClass =
  "min-h-11 w-full rounded-xl border border-line bg-bg px-3 text-fg outline-none";

export function Notice({ tone = "neutral", children }: { tone?: "neutral" | "danger" | "ok"; children: React.ReactNode }) {
  const toneClass = tone === "danger" ? "text-danger" : tone === "ok" ? "text-ok" : "text-muted";
  return <p className={`text-sm ${toneClass}`}>{children}</p>;
}

export function Primary({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className="min-h-11 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
    >
      {children}
    </button>
  );
}
