"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createConfig, fallback, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { bsc } from "wagmi/chains";
import { DiscreetProvider } from "@/components/discreet";
import { PocketModeProvider } from "@/components/pocket-mode";
import { BalanceProvider } from "@/components/balance-store";

const bscRpc = [
  http("https://bsc-dataseed.bnbchain.org"),
  http("https://bsc-dataseed1.defibit.io"),
  http("https://bsc-dataseed1.ninicoin.io"),
  http("https://bsc-rpc.publicnode.com"),
];

const config = createConfig({
  chains: [bsc],
  connectors: [injected()],
  transports: {
    [bsc.id]: fallback(bscRpc),
  },
  ssr: true,
});

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <DiscreetProvider>
          <PocketModeProvider>
            <BalanceProvider>{children}</BalanceProvider>
          </PocketModeProvider>
        </DiscreetProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
