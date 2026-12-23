import { lockLocalPocket, peekLocalAddress, signLocalMessage } from "@/lib/client/localPocket";

export type SignerMode = "external" | "local";
export type SignatureScheme = "erc191" | "ml-dsa";

export interface PocketSigner {
  readonly mode: SignerMode;
  readonly address: `0x${string}`;
  readonly scheme: SignatureScheme;
  signMessage(message: string): Promise<`0x${string}`>;
  lock(): void;
}

type WalletSign = (args: { message: string }) => Promise<`0x${string}`>;

export function externalWalletSigner(address: `0x${string}`, signMessageAsync: WalletSign): PocketSigner {
  return {
    mode: "external",
    address,
    scheme: "erc191",
    signMessage(message) {
      return signMessageAsync({ message });
    },
    lock() {},
  };
}

export function localPocketSigner(): PocketSigner {
  const address = peekLocalAddress();
  if (!address) throw new Error("Unlock the private pocket first.");
  return {
    mode: "local",
    address,
    scheme: "erc191",
    signMessage: (message) => signLocalMessage(message),
    lock: lockLocalPocket,
  };
}
