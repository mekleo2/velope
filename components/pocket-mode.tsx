"use client";

import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { Card, Field, Notice, Primary } from "@/components/kit";
import { PassphraseChecklist, PassphraseInput } from "@/components/passphrase-field";
import { useDiscreet } from "@/components/discreet";
import { downloadBlob } from "@/lib/client/pdf";
import { passphraseAccepted } from "@/lib/client/passphrase";
import {
  confirmLocalBackup,
  createLocalPocket,
  exportLocalVault,
  getLocalSnapshot,
  importLocalVault,
  lockLocalPocket,
  subscribeLocal,
  unlockLocalPocket,
  VaultVersionError,
  type LocalSnapshot,
} from "@/lib/client/localPocket";
import { externalWalletSigner, localPocketSigner, type PocketSigner, type SignerMode } from "@/lib/client/signer";
import { messageFrom } from "@/lib/client/api";

const MODE_KEY = "velope.signerMode";

type PocketMode = {
  mode: SignerMode;
  address?: `0x${string}`;
  scheme: "erc191";
  signer: PocketSigner | null;
  signMessage: (message: string) => Promise<`0x${string}`>;
  signMessageAsync: (args: { message: string }) => Promise<`0x${string}`>;
  local: LocalSnapshot;
  choose: (mode: SignerMode) => void;
  lock: () => void;
};

const PocketModeContext = createContext<PocketMode | null>(null);

export function PocketModeProvider({ children }: { children: React.ReactNode }) {
  const { address: wallet } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const local = useSyncExternalStore(subscribeLocal, getLocalSnapshot, getLocalSnapshot);
  const [mode, setMode] = useState<SignerMode>("external");

  useEffect(() => {
    const saved = sessionStorage.getItem(MODE_KEY);
    if (saved === "local" || saved === "external") setMode(saved);
  }, []);

  function choose(next: SignerMode) {
    setMode(next);
    sessionStorage.setItem(MODE_KEY, next);
  }

  const value = useMemo<PocketMode>(() => {
    const external = wallet ? externalWalletSigner(wallet, signMessageAsync) : null;
    const localSigner = local.unlocked ? localPocketSigner() : null;
    const signer = mode === "local" ? localSigner : external;
    const signMessage = (message: string) => {
      if (!signer) throw new Error(mode === "local" ? "Unlock the private pocket first." : "Connect a wallet first.");
      return signer.signMessage(message);
    };
    return {
      mode,
      address: signer?.address,
      scheme: "erc191",
      signer,
      signMessage,
      signMessageAsync: (args) => signMessage(args.message),
      local,
      choose,
      lock: lockLocalPocket,
    };
  }, [mode, wallet, signMessageAsync, local]);

  return <PocketModeContext.Provider value={value}>{children}</PocketModeContext.Provider>;
}

export function useActivePocket() {
  const value = useContext(PocketModeContext);
  if (!value) throw new Error("Pocket mode is unavailable.");
  return value;
}

export function PocketControls() {
  const pocket = useActivePocket();
  const { address: wallet } = useAccount();
  const [open, setOpen] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [again, setAgain] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [showAgain, setShowAgain] = useState(false);
  const [error, setError] = useState("");
  const [downloaded, setDownloaded] = useState(false);
  const [saved, setSaved] = useState(false);
  const discreet = useDiscreet();
  const createReady = passphraseAccepted(passphrase) && passphrase === again;

  function hidePasswords() {
    setShowPass(false);
    setShowAgain(false);
  }

  useEffect(() => {
    if (discreet.on) hidePasswords();
  }, [discreet.on]);

  useEffect(() => {
    if (!open) hidePasswords();
  }, [open]);

  async function run(action: () => Promise<void>) {
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  const label = pocket.mode === "local" ? "Private pocket" : "Connected wallet";

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => setOpen((value) => !value)}>
          {label}
          {pocket.address ? ` ${pocket.address.slice(0, 6)}…${pocket.address.slice(-4)}` : ""}
        </button>
        {pocket.local.busy ? <span className="text-sm text-muted">Unlocking…</span> : null}
        {pocket.mode === "local" && pocket.local.backupDirty ? (
          <span className="rounded-full border border-line px-3 py-2 text-xs text-muted">Backup outdated</span>
        ) : null}
      </div>
      {open ? (
        <Card title="Choose the account that signs">
          <p className="text-sm text-muted">
            A connected wallet and a private pocket are separate accounts with separate balances. Switching does not move funds.
            A hardware wallet keeps the key off this page. Review each signature request before you approve.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`min-h-11 rounded-full px-3 text-sm ${pocket.mode === "external" ? "bg-accent text-accent-ink" : "border border-line"}`} onClick={() => pocket.choose("external")}>
              Use connected wallet
            </button>
            <button type="button" className={`min-h-11 rounded-full px-3 text-sm ${pocket.mode === "local" ? "bg-accent text-accent-ink" : "border border-line"}`} onClick={() => pocket.choose("local")}>
              Use private pocket
            </button>
          </div>
          <p className="text-sm">
            {pocket.mode === "external"
              ? wallet
                ? "Connect Wallet is the account that will sign."
                : "Connect a wallet to use this account."
              : pocket.local.unlocked
                ? "The private pocket on this device will sign. No wallet extension."
                : "Create, unlock, or import a private pocket. It starts as a new address."}
          </p>
          {pocket.mode === "local" && pocket.local.unlocked ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => { hidePasswords(); pocket.lock(); }}>
                Lock
              </button>
              <button
                type="button"
                className="min-h-11 rounded-full border border-line px-3 text-sm"
                onClick={() =>
                  run(async () => {
                    hidePasswords();
                    const file = await exportLocalVault();
                    downloadBlob(new Blob([JSON.stringify(file)], { type: "application/json" }), "velope.vpvault");
                    setDownloaded(true);
                  })
                }
              >
                Download .vpvault
              </button>
            </div>
          ) : null}
          {pocket.mode === "local" && !pocket.local.unlocked ? (
            <>
              <Field label="Passphrase">
                <PassphraseInput value={passphrase} onChange={setPassphrase} shown={showPass} onToggle={() => setShowPass((value) => !value)} />
                <PassphraseChecklist value={passphrase} />
              </Field>
              <Field label="Repeat passphrase">
                <PassphraseInput value={again} onChange={setAgain} shown={showAgain} onToggle={() => setShowAgain((value) => !value)} />
                {again.length > 0 && again !== passphrase ? <p className="mt-1 text-sm text-danger">Passphrases do not match.</p> : null}
              </Field>
              <div className="flex flex-wrap gap-2">
                <Primary
                  disabled={pocket.local.busy || !createReady}
                  onClick={() =>
                    run(async () => {
                      hidePasswords();
                      await createLocalPocket(passphrase);
                      setPassphrase("");
                      setAgain("");
                      pocket.choose("local");
                      setDownloaded(false);
                      setSaved(false);
                    })
                  }
                >
                  {pocket.local.busy ? "Unlocking…" : "Create private pocket"}
                </Primary>
                <button
                  type="button"
                  className="min-h-11 rounded-full border border-line px-3 text-sm"
                  disabled={pocket.local.busy}
                  onClick={() =>
                    run(async () => {
                      hidePasswords();
                      await unlockLocalPocket(passphrase);
                      setPassphrase("");
                      pocket.choose("local");
                    })
                  }
                >
                  {pocket.local.busy ? "Unlocking…" : "Unlock pocket"}
                </button>
                <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line px-3 text-sm">
                  Import .vpvault
                  <input
                    type="file"
                    accept=".vpvault,application/json"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      void run(async () => {
                        hidePasswords();
                        const parsed = JSON.parse(await file.text()) as { v?: number };
                        try {
                          await importLocalVault(parsed, passphrase);
                          setPassphrase("");
                          pocket.choose("local");
                        } catch (reason) {
                          if (reason instanceof VaultVersionError) {
                            throw new Error("This file has history only. Connect a wallet, then import it from Activity.");
                          }
                          throw reason;
                        }
                      });
                    }}
                  />
                </label>
              </div>
            </>
          ) : null}
          {pocket.mode === "local" && pocket.local.unlocked && !pocket.local.backupConfirmed ? (
            <div className="grid gap-2">
              <p className="text-sm text-muted">
                Download the .vpvault file before a receive address is shown. This browser can erase the saved pocket, including after about 7 days of inactivity in iOS Safari. A private window does not keep it after you close the tab. The download is the copy that moves with you. Storage on this device is not guaranteed.
              </p>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={!downloaded}
                  checked={saved}
                  onChange={(event) => {
                    if (!event.target.checked) {
                      setSaved(false);
                      return;
                    }
                    void run(async () => {
                      await confirmLocalBackup();
                      setSaved(true);
                    });
                  }}
                />
                I saved the .vpvault file outside this browser.
              </label>
            </div>
          ) : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
        </Card>
      ) : null}
    </div>
  );
}

export function LocalBackupNote() {
  const pocket = useActivePocket();
  if (pocket.mode !== "local" || pocket.local.backupConfirmed || !pocket.local.unlocked) return null;
  return (
    <Notice>
      Download the .vpvault file and confirm you saved it before the receive address is shown. Browser storage can be cleared, including in a private window or after inactivity on iOS Safari.
    </Notice>
  );
}
