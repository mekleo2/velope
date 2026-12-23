"use client";

import { useEffect, useState } from "react";
import { useConfig, useConnect } from "wagmi";
import { injected } from "wagmi/connectors";
import type { Connector } from "wagmi";

const BLOCKED = /keplr|subwallet|compass|talisman|pelagus|razor|leap|cosmostation|petra|martian|sui|aptos|polkadot|tronlink|solflare/i;

type Announced = { name: string; rdns: string; icon?: string; provider: unknown };

export function WalletHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const openWallet = () => setOpen(true);
    window.addEventListener("velope-open-wallet", openWallet);
    return () => window.removeEventListener("velope-open-wallet", openWallet);
  }, []);
  if (!open) return null;
  return <WalletModal onClose={() => setOpen(false)} />;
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
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 p-4 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium">Connect wallet</h2>
          <button type="button" className="h-10 rounded-lg px-3 text-sm text-secondary" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="mt-2 text-sm text-secondary">Used only to fund a top-up. It does not replace the private pocket.</p>
        <div className="mt-4 grid gap-2">
          {wallets.length === 0 ? <p className="text-sm text-muted">Looking for EVM wallets in this browser…</p> : null}
          {wallets.map((wallet) => (
            <button
              key={wallet.rdns}
              type="button"
              disabled={isPending}
              onClick={() => choose(wallet)}
              className="flex h-10 items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 text-left text-sm"
            >
              {wallet.icon ? <img src={wallet.icon} alt="" className="h-5 w-5" /> : null}
              {wallet.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
