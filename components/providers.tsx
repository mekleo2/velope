"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createConfig, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { bsc } from "wagmi/chains";
import { DiscreetProvider } from "@/components/discreet";

const bscMainnet = {
  ...bsc,
  rpcUrls: {
    default: { http: ["https://bsc-dataseed.bnbchain.org"] },
  },
};

const config = createConfig({
  chains: [bscMainnet],
  connectors: [injected()],
  transports: {
    [bscMainnet.id]: http("https://bsc-dataseed.bnbchain.org"),
  },
  ssr: true,
});

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <DiscreetProvider>{children}</DiscreetProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
