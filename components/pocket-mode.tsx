"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { Card, Field, Notice, Primary } from "@/components/kit";
import { PassphraseChecklist, PassphraseInput } from "@/components/passphrase-field";
import { VaultFilePicker, type VaultBackup } from "@/components/vault-file";
import { useDiscreet } from "@/components/discreet";
import { downloadBlob } from "@/lib/client/pdf";
import { passphraseAccepted } from "@/lib/client/passphrase";
import { apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { signAuthPayload } from "@/lib/client/erc191";
import { BALANCE_REFRESH } from "@/lib/client/pocket";
import { writeSession } from "@/lib/client/session";
import {
  confirmLocalBackup,
  createLocalPocket,
  exportLocalVault,
  getLocalServerSnapshot,
  getLocalSnapshot,
  hydrateLocalMeta,
  importLocalVault,
  lockLocalPocket,
  signLocalMessage,
  subscribeLocal,
  unlockLocalPocket,
  VaultVersionError,
  type LocalSnapshot,
} from "@/lib/client/localPocket";
import { externalWalletSigner, localPocketSigner, type PocketSigner, type SignerMode } from "@/lib/client/signer";

const MODE_KEY = "velope.signerMode";
const OPEN_WALLET = "velope-open-wallet";

export type SessionStatus = "idle" | "opening" | "ready" | "failed";
type SetupView = "create" | "import" | "wallet";

type PocketMode = {
  mode: SignerMode;
  address?: `0x${string}`;
  scheme: "erc191";
  signer: PocketSigner | null;
  signMessage: (message: string) => Promise<`0x${string}`>;
  signMessageAsync: (args: { message: string }) => Promise<`0x${string}`>;
  local: LocalSnapshot;
  sessionStatus: SessionStatus;
  sessionError: string;
  choose: (mode: SignerMode) => void;
  lock: () => void;
  retrySession: () => void;
  openSetup: (view: SetupView) => void;
};

const PocketModeContext = createContext<PocketMode | null>(null);
const SetupContext = createContext<{
  open: boolean;
  view: SetupView;
  setOpen: (open: boolean) => void;
  setView: (view: SetupView) => void;
} | null>(null);

export function PocketModeProvider({ children }: { children: React.ReactNode }) {
  const { address: wallet, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const local = useSyncExternalStore(subscribeLocal, getLocalSnapshot, getLocalServerSnapshot);
  const [mode, setMode] = useState<SignerMode>("external");
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>("idle");
  const [sessionError, setSessionError] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupView, setSetupView] = useState<SetupView>("create");
  const flight = useRef("");

  useEffect(() => {
    void hydrateLocalMeta();
  }, []);

  useEffect(() => {
    if (!local.ready) return;
    const saved = sessionStorage.getItem(MODE_KEY);
    if (saved === "local" || saved === "external") {
      setMode(saved);
      return;
    }
    if (local.saved && !isConnected) setMode("local");
  }, [local.ready, local.saved, isConnected]);

  function choose(next: SignerMode) {
    setMode(next);
    sessionStorage.setItem(MODE_KEY, next);
  }

  const openSetup = useCallback((view: SetupView) => {
    setSetupView(view);
    setSetupOpen(true);
  }, []);

  const startSession = useCallback(async (address: string) => {
    setSessionStatus("opening");
    setSessionError("");
    try {
      const existing = await ensureSession(address);
      if (!existing) {
        const signed = await signAuthPayload(address, signLocalMessage);
        const auth = (await apiPost("/api/auth/authenticate", { signedData: signed.signedData })) as {
          accessToken: string;
          refreshToken: string;
          expiresIn: number;
          refreshExpiresIn: number;
        };
        writeSession({
          accessToken: auth.accessToken,
          refreshToken: auth.refreshToken,
          accessExpiresAt: Date.now() + auth.expiresIn * 1000,
          refreshExpiresAt: Date.now() + auth.refreshExpiresIn * 1000,
          address,
        });
      }
      setSessionStatus("ready");
      window.dispatchEvent(new Event(BALANCE_REFRESH));
    } catch (reason) {
      setSessionStatus("failed");
      setSessionError(messageFrom(reason));
    }
  }, []);

  useEffect(() => {
    if (!local.unlocked) {
      flight.current = "";
      setSessionStatus("idle");
      setSessionError("");
      return;
    }
    if (!local.ready || mode !== "local" || !local.address) return;
    const address = local.address.toLowerCase();
    if (flight.current === address) return;
    flight.current = address;
    void startSession(address);
  }, [local.ready, local.unlocked, local.address, mode, startSession]);

  const retrySession = useCallback(() => {
    const address = local.address?.toLowerCase();
    if (!address) return;
    flight.current = address;
    void startSession(address);
  }, [local.address, startSession]);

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
      sessionStatus,
      sessionError,
      choose,
      lock: lockLocalPocket,
      retrySession,
      openSetup,
    };
  }, [mode, wallet, signMessageAsync, local, sessionStatus, sessionError, retrySession, openSetup]);

  return (
    <PocketModeContext.Provider value={value}>
      <SetupContext.Provider value={{ open: setupOpen, view: setupView, setOpen: setSetupOpen, setView: setSetupView }}>
        {children}
      </SetupContext.Provider>
    </PocketModeContext.Provider>
  );
}

export function useActivePocket() {
  const value = useContext(PocketModeContext);
  if (!value) throw new Error("Pocket mode is unavailable.");
  return value;
}

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function pocketLabel(local: LocalSnapshot) {
  if (local.unlocked && local.address) return `Private pocket ${shortAddress(local.address)}`;
  if (local.saved) return "Private pocket · Locked";
  return "Private pocket";
}

function useHiddenPassphrase() {
  const discreet = useDiscreet();
  const [shown, setShown] = useState(false);
  const [shownAgain, setShownAgain] = useState(false);
  function hide() {
    setShown(false);
    setShownAgain(false);
  }
  useEffect(() => {
    if (discreet.on) hide();
  }, [discreet.on]);
  return { shown, setShown, shownAgain, setShownAgain, hide };
}

export function PocketControls() {
  const pocket = useActivePocket();
  const { isConnected } = useAccount();
  const setup = useContext(SetupContext);
  const [downloaded, setDownloaded] = useState(false);
  const [savedFile, setSavedFile] = useState(false);
  const [error, setError] = useState("");
  if (!setup) return null;
  const showInlineUnlock = pocket.local.ready && pocket.local.saved && !pocket.local.unlocked && !isConnected;

  async function run(action: () => Promise<void>) {
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  return (
    <div className="mt-4 grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="min-h-11 rounded-full border border-line px-3 text-sm"
          onClick={() => {
            if (setup.open) setup.setOpen(false);
            else {
              setup.setView(pocket.local.saved ? "wallet" : "create");
              setup.setOpen(true);
            }
          }}
        >
          {pocketLabel(pocket.local)}
        </button>
        {pocket.local.busy ? <span className="text-sm text-muted">Unlocking…</span> : null}
        {pocket.mode === "local" && pocket.local.backupDirty ? (
          <span className="rounded-full border border-line px-3 py-2 text-xs text-muted">Backup outdated</span>
        ) : null}
      </div>
      {showInlineUnlock ? <UnlockPocketCard /> : null}
      {pocket.sessionStatus === "opening" ? <p className="text-sm text-muted">Opening the pocket session…</p> : null}
      {pocket.sessionStatus === "failed" ? (
        <div className="grid gap-2">
          <Notice tone="danger">{pocket.sessionError || "The pocket session did not start."}</Notice>
          <button type="button" className="min-h-11 w-fit rounded-full border border-line px-3 text-sm" onClick={pocket.retrySession}>
            Retry session
          </button>
        </div>
      ) : null}
      {setup.open ? (
        <Card title="Account setup">
          <p className="text-sm text-muted">
            A connected wallet and a private pocket are separate accounts with separate balances. Switching does not move funds.
            A hardware wallet keeps the key off this page. Review each signature request before you approve.
          </p>
          {pocket.mode === "local" && pocket.local.unlocked ? (
            <div className="grid gap-3">
              {pocket.local.backupConfirmed && pocket.local.backupDirty ? (
                <p className="text-sm text-muted">
                  Your pocket key is backed up, but new local receipts or links were added since your last <span className="font-mono">.vpvault</span> download.
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="min-h-11 rounded-full border border-line px-3 text-sm" onClick={() => pocket.lock()}>
                  Lock
                </button>
                <button
                  type="button"
                  className="min-h-11 rounded-full border border-line px-3 text-sm"
                  onClick={() =>
                    run(async () => {
                      const file = await exportLocalVault();
                      downloadBlob(new Blob([JSON.stringify(file)], { type: "application/json" }), "velope.vpvault");
                      setDownloaded(true);
                    })
                  }
                >
                  Download .vpvault
                </button>
              </div>
              {!pocket.local.backupConfirmed ? (
                <div className="grid gap-2">
                  <p className="text-sm text-muted">
                    Download the .vpvault file before a receive address is shown. This browser can erase the saved pocket, including after about 7 days of inactivity in iOS Safari. A private window does not keep it after you close the tab. The download is the copy that moves with you. Storage on this device is not guaranteed.
                  </p>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      disabled={!downloaded}
                      checked={savedFile}
                      onChange={(event) => {
                        if (!event.target.checked) {
                          setSavedFile(false);
                          return;
                        }
                        void run(async () => {
                          await confirmLocalBackup();
                          setSavedFile(true);
                        });
                      }}
                    />
                    I saved the .vpvault file outside this browser.
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}
          {!showInlineUnlock && pocket.local.saved && !pocket.local.unlocked ? <UnlockFields onDone={() => setup.setOpen(false)} /> : null}
          <div className="flex flex-wrap gap-2">
            {(["create", "import", "wallet"] as const).map((view) => (
              <button
                key={view}
                type="button"
                className={`min-h-11 rounded-full px-3 text-sm ${setup.view === view ? "bg-accent text-accent-ink" : "border border-line"}`}
                onClick={() => setup.setView(view)}
              >
                {view === "create" ? "Create pocket" : view === "import" ? "Import .vpvault" : "Connect wallet"}
              </button>
            ))}
          </div>
          {setup.view === "create" ? <CreatePocketForm onDone={() => setup.setOpen(false)} /> : null}
          {setup.view === "import" ? <ImportPocketForm onDone={() => setup.setOpen(false)} /> : null}
          {setup.view === "wallet" ? <WalletSetup onDone={() => setup.setOpen(false)} /> : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
        </Card>
      ) : null}
    </div>
  );
}

function UnlockFields({ onDone }: { onDone?: () => void }) {
  const pocket = useActivePocket();
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  const { shown, setShown, hide } = useHiddenPassphrase();

  async function submit() {
    hide();
    setError("");
    try {
      await unlockLocalPocket(passphrase);
      setPassphrase("");
      pocket.choose("local");
      onDone?.();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pocket.local.busy && passphrase) void submit();
      }}
    >
      <Field label="Passphrase">
        <PassphraseInput value={passphrase} onChange={setPassphrase} shown={shown} onToggle={() => setShown((value) => !value)} />
      </Field>
      <Primary disabled={pocket.local.busy || !passphrase} type="submit">
        {pocket.local.busy ? "Unlocking…" : "Unlock pocket"}
      </Primary>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </form>
  );
}

export function UnlockPocketCard() {
  const pocket = useActivePocket();
  const address = pocket.local.savedAddress;
  return (
    <Card title="Unlock private pocket">
      <p className="text-sm text-muted">
        {address ? `Private pocket ${shortAddress(address)}. ` : "Private pocket saved on this device. "}
        The key was cleared from memory on lock or reload.
      </p>
      <UnlockFields />
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <button type="button" className="min-h-11 text-muted underline" onClick={() => pocket.openSetup("import")}>
          Import a different .vpvault
        </button>
        <button type="button" className="min-h-11 text-muted underline" onClick={() => pocket.openSetup("create")}>
          Create a new pocket
        </button>
        <button type="button" className="min-h-11 text-muted underline" onClick={() => pocket.openSetup("wallet")}>
          Use connected wallet
        </button>
      </div>
    </Card>
  );
}

function CreatePocketForm({ onDone }: { onDone: () => void }) {
  const pocket = useActivePocket();
  const [passphrase, setPassphrase] = useState("");
  const [again, setAgain] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState("");
  const fields = useHiddenPassphrase();
  const ready = passphraseAccepted(passphrase) && passphrase === again && (!pocket.local.saved || ack);

  async function submit() {
    fields.hide();
    setError("");
    try {
      await createLocalPocket(passphrase);
      setPassphrase("");
      setAgain("");
      pocket.choose("local");
      onDone();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !pocket.local.busy) void submit();
      }}
    >
      {pocket.local.saved ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={ack} onChange={(event) => setAck(event.target.checked)} />
          Replace the private pocket saved in this browser. This does not delete a .vpvault file you already downloaded.
        </label>
      ) : null}
      <Field label="Passphrase">
        <PassphraseInput value={passphrase} onChange={setPassphrase} shown={fields.shown} onToggle={() => fields.setShown((value) => !value)} />
        <PassphraseChecklist value={passphrase} />
      </Field>
      <Field label="Repeat passphrase">
        <PassphraseInput value={again} onChange={setAgain} shown={fields.shownAgain} onToggle={() => fields.setShownAgain((value) => !value)} />
        {again.length > 0 && again !== passphrase ? <p className="mt-1 text-sm text-danger">Passphrases do not match.</p> : null}
      </Field>
      <Primary disabled={pocket.local.busy || !ready} type="submit">
        {pocket.local.busy ? "Unlocking…" : "Create private pocket"}
      </Primary>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </form>
  );
}

function ImportPocketForm({ onDone }: { onDone: () => void }) {
  const pocket = useActivePocket();
  const [passphrase, setPassphrase] = useState("");
  const [backup, setBackup] = useState<VaultBackup | null>(null);
  const [fileName, setFileName] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState("");
  const fields = useHiddenPassphrase();
  const ready = Boolean(backup && passphrase && (!pocket.local.saved || ack));

  async function submit() {
    if (!backup) return;
    fields.hide();
    setError("");
    try {
      try {
        await importLocalVault(backup, passphrase);
      } catch (reason) {
        if (reason instanceof VaultVersionError) {
          throw new Error("This file has history only. Connect a wallet, then import it from Activity.");
        }
        throw reason;
      }
      setPassphrase("");
      pocket.choose("local");
      onDone();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !pocket.local.busy) void submit();
      }}
    >
      {pocket.local.saved ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={ack} onChange={(event) => setAck(event.target.checked)} />
          Replace the private pocket saved in this browser with this file.
        </label>
      ) : null}
      <Field label=".vpvault file">
        <VaultFilePicker
          fileName={fileName}
          onSelect={(next, name) => {
            setBackup(next);
            setFileName(name);
            setError("");
          }}
          onInvalid={(message) => {
            setBackup(null);
            setFileName("");
            setError(message);
          }}
        />
      </Field>
      <Field label="Passphrase">
        <PassphraseInput value={passphrase} onChange={setPassphrase} shown={fields.shown} onToggle={() => fields.setShown((value) => !value)} />
      </Field>
      <Primary disabled={pocket.local.busy || !ready} type="submit">
        {pocket.local.busy ? "Unlocking…" : "Import .vpvault"}
      </Primary>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </form>
  );
}

function WalletSetup({ onDone }: { onDone: () => void }) {
  const pocket = useActivePocket();
  const { isConnected } = useAccount();
  const [ack, setAck] = useState(false);

  function useWallet() {
    if (pocket.local.saved && !ack) return;
    pocket.choose("external");
    if (!isConnected) window.dispatchEvent(new Event(OPEN_WALLET));
    onDone();
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">
        Connect Wallet stays a separate account. It does not unlock the private pocket and it does not move that balance.
      </p>
      {pocket.local.saved ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={ack} onChange={(event) => setAck(event.target.checked)} />
          Continue with the connected wallet. The saved private pocket stays in this browser.
        </label>
      ) : (
        <p className="text-sm text-muted">Use the wallet button in the header. Signing stays in the wallet.</p>
      )}
      <button type="button" className="min-h-11 w-fit rounded-full border border-line px-3 text-sm" disabled={pocket.local.saved && !ack} onClick={useWallet}>
        Use connected wallet
      </button>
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
