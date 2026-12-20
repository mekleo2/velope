"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createConfig, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { bsc } from "wagmi/chains";

const bscMainnet = {
  ...bsc,
  rpcUrls: {
    default: { http: ["https://bsc-dataseed.bnbchain.org"] },
  },
};

function rabbyConnector() {
  return injected({
    target: {
      id: "rabby",
      name: "Rabby",
      provider(window) {
        const scoped = window as Window & { rabby?: NonNullable<Window["ethereum"]> };
        return scoped.rabby;
      },
    },
  });
}

const config = createConfig({
  chains: [bscMainnet],
  connectors: [
    injected({ target: "metaMask" }),
    rabbyConnector(),
    injected({ target: "trustWallet" }),
  ],
  transports: {
    [bscMainnet.id]: http("https://bsc-dataseed.bnbchain.org"),
  },
  ssr: true,
});

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
