"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";

const links = [
  ["/receive", "Receive"],
  ["/swap", "Swap"],
  ["/pay", "Pay out"],
  ["/activity", "Activity"],
] as const;

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-4 pb-16 pt-5 sm:px-6">
      <header className="flex flex-col gap-4 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href="/" className="display text-3xl text-fg">
            Velope
          </Link>
          <p className="mt-1 text-sm text-muted">Private pocket for BNB Smart Chain · Chain ID 56</p>
        </div>
        <WalletButton />
      </header>
      <nav className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {links.map(([href, label]) => {
          const active = pathname === href;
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
      <main className="mt-6 flex-1">{children}</main>
    </div>
  );
}

function WalletButton() {
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  if (!isConnected) {
    return (
      <div className="flex flex-wrap gap-2">
        {connectors.map((connector) => (
          <button
            key={connector.uid}
            type="button"
            disabled={isPending}
            onClick={() => connect({ connector })}
            className="min-h-11 rounded-full border border-line bg-surface px-3 text-sm"
          >
            {connector.name}
          </button>
        ))}
      </div>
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
