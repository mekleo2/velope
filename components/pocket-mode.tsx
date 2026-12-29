"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { Card, Field, Notice } from "@/components/ui";
import { inputClass } from "@/components/kit";
import { PassphraseChecklist, PassphraseInput, PassphraseStrength } from "@/components/passphrase-field";
import { VaultFilePicker, BackupConfirmButton, type VaultBackup } from "@/components/vault-file";
import { useDiscreet } from "@/components/discreet";
import { offerVaultFile, vaultDownloadName } from "@/lib/client/pdf";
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
  peekAutoLockNotice,
  signLocalMessage,
  subscribeLocal,
  unlockLocalPocket,
  VaultVersionError,
  type LocalSnapshot,
} from "@/lib/client/localPocket";
import { externalWalletSigner, localPocketSigner, type PocketSigner, type SignerMode } from "@/lib/client/signer";

const MODE_KEY = "velope.signerMode";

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
  const { address: wallet } = useAccount();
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
    if (local.saved || local.unlocked) {
      setMode("local");
      sessionStorage.setItem(MODE_KEY, "local");
    }
  }, [local.ready, local.saved, local.unlocked]);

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

const goldButton =
  "inline-flex h-11 items-center justify-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:brightness-100";

function ReplaceCallout({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.05] px-3.5 py-2.5 text-xs text-zinc-300">
      <input type="checkbox" className="mt-0.5 shrink-0" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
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
              setup.setView(pocket.local.saved ? "create" : "create");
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
          <p className="text-sm text-secondary">
            Create a pocket on this device, or import a .vpvault backup. A hardware wallet is only used later, inside Top up.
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
                  className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover"
                  onClick={() => {
                    setDownloaded(true);
                    void run(async () => {
                      const file = await exportLocalVault();
                      await offerVaultFile(file, vaultDownloadName(pocket.address ?? pocket.local.address, pocket.local.name));
                    });
                  }}
                >
                  Download .vpvault
                </button>
                {downloaded ? <p className="w-full text-xs text-muted">Download started. Confirm once the file is outside this browser.</p> : null}
              </div>
              {!pocket.local.backupConfirmed ? (
                <div className="grid gap-2">
                  <p className="text-sm text-muted">
                    Download the .vpvault file before a receive address is shown. This browser can erase the saved pocket, including after about 7 days of inactivity in iOS Safari. A private window does not keep it after you close the tab. The download is the copy that moves with you. Storage on this device is not guaranteed.
                  </p>
                  <BackupConfirmButton
                    checked={savedFile}
                    label="I already saved the .vpvault file outside this browser."
                    onToggle={() => {
                      if (savedFile) {
                        setSavedFile(false);
                        return;
                      }
                      setSavedFile(true);
                      void run(async () => {
                        try {
                          await confirmLocalBackup();
                        } catch (reason) {
                          setSavedFile(false);
                          throw reason;
                        }
                      });
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {!showInlineUnlock && pocket.local.saved && !pocket.local.unlocked ? <UnlockFields onDone={() => setup.setOpen(false)} /> : null}
          <div className="flex flex-wrap gap-1 rounded-lg bg-surface-2 p-1">
            {(["create", "import"] as const).map((view) => (
              <button
                key={view}
                type="button"
                className={`seg flex-1 ${setup.view === view ? "seg-on" : ""}`}
                onClick={() => setup.setView(view)}
              >
                {view === "create" ? "Create pocket" : "Import .vpvault"}
              </button>
            ))}
          </div>
          {setup.view === "import" ? <ImportPocketForm key="import" onDone={() => setup.setOpen(false)} /> : <CreatePocketForm key="create" onDone={() => setup.setOpen(false)} />}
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
      <button type="submit" className={goldButton} disabled={pocket.local.busy || !passphrase}>
        {pocket.local.busy ? "Unlocking…" : "Unlock pocket"}
      </button>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </form>
  );
}

export function UnlockPocketCard({
  title = "Unlock private pocket",
  detail,
}: {
  title?: string;
  detail?: string;
}) {
  const pocket = useActivePocket();
  const address = pocket.local.savedAddress;
  const lockNote = pocket.local.unlocked ? "" : peekAutoLockNotice();
  return (
    <Card title={title}>
      <p className="text-sm text-muted">
        {detail
          ? detail
          : address
            ? `Private pocket ${shortAddress(address)}. `
            : "Private pocket saved on this device. "}
        {detail ? null : "The key was cleared from memory on lock or reload."}
      </p>
      {lockNote ? <p className="text-sm text-secondary">{lockNote}</p> : null}
      <UnlockFields />
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <button type="button" className="h-10 text-secondary" onClick={() => pocket.openSetup("import")}>
          Import a different .vpvault
        </button>
        <button type="button" className="h-10 text-secondary" onClick={() => pocket.openSetup("create")}>
          Create a new pocket
        </button>
      </div>
    </Card>
  );
}

function CreatePocketForm({ onDone }: { onDone: () => void }) {
  const pocket = useActivePocket();
  const [passphrase, setPassphrase] = useState("");
  const [again, setAgain] = useState("");
  const [pocketName, setPocketName] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState("");
  const fields = useHiddenPassphrase();
  const rulesPass = passphraseAccepted(passphrase);
  const repeatOk = again.length > 0 && again === passphrase;
  const canCreate = rulesPass && repeatOk && !pocket.local.busy && (!pocket.local.saved || ack);

  async function submit() {
    fields.hide();
    setError("");
    try {
      await createLocalPocket(passphrase, pocketName);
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
        if (!canCreate) return;
        void submit();
      }}
    >
      {pocket.local.saved ? (
        <ReplaceCallout checked={ack} onChange={setAck}>
          Replace the private pocket saved in this browser. This does not delete a .vpvault file you already downloaded.
        </ReplaceCallout>
      ) : null}
      <Field label="Pocket name (optional)">
        <input id="pocket-name" name="pocketName" maxLength={24} className={inputClass} value={pocketName} onChange={(event) => setPocketName(event.target.value)} placeholder="Main" />
      </Field>
      <Field label="Passphrase">
        <PassphraseInput value={passphrase} onChange={setPassphrase} shown={fields.shown} onToggle={() => fields.setShown((value) => !value)} placeholder="Create a strong passphrase" />
        <PassphraseStrength value={passphrase} />
      </Field>
      <label className="block text-sm text-secondary">
        <span className="flex items-center justify-between gap-3">
          <span>Repeat passphrase</span>
          {again.length > 0 ? (
            <span className={`text-xs ${repeatOk ? "text-emerald-300" : "text-amber-300/90"}`}>{repeatOk ? "Matches ✓" : "Doesn't match"}</span>
          ) : null}
        </span>
        <span className="mt-1.5 block">
          <PassphraseInput value={again} onChange={setAgain} shown={fields.shownAgain} onToggle={() => fields.setShownAgain((value) => !value)} placeholder="Re-enter passphrase" />
        </span>
      </label>
      <button type="submit" disabled={!canCreate} className={goldButton}>
        {pocket.local.busy ? "Creating…" : "Create pocket"}
      </button>
      <p className="text-center text-xs text-zinc-400">Local AES-GCM vault · Passphrase never leaves your device.</p>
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
  const canImport = Boolean(backup && passphrase) && !pocket.local.busy && (!pocket.local.saved || ack);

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
        if (!canImport) return;
        void submit();
      }}
    >
      {pocket.local.saved ? (
        <ReplaceCallout checked={ack} onChange={setAck}>
          Replace the private pocket saved in this browser with this file.
        </ReplaceCallout>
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
      <button type="submit" className={goldButton} disabled={!canImport}>
        {pocket.local.busy ? "Unlocking…" : "Import .vpvault"}
      </button>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </form>
  );
}

export function PocketOnboarding({ onDone, onView }: { onDone?: () => void; onView?: (view: "unlock" | "create" | "import") => void }) {
  const pocket = useActivePocket();
  const [picked, setPicked] = useState<"unlock" | "create" | "import" | null>(null);
  const panel = picked ?? (pocket.local.saved && !pocket.local.unlocked ? "unlock" : "create");
  const done = onDone ?? (() => undefined);

  useEffect(() => {
    onView?.(panel);
  }, [onView, panel]);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/[0.09] bg-gradient-to-br from-[#17171a] via-[#111114] to-[#0b0b0e] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.38)] sm:p-6">
      <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#e7d3a1]/80 to-transparent" />
      <div className="relative">
      {panel === "unlock" ? (
        <div className="grid gap-3">
          <div>
            <h2 className="text-base font-medium">Unlock pocket</h2>
            <p className="mt-1 text-sm text-secondary">
              {pocket.local.savedAddress ? `Private pocket ${shortAddress(pocket.local.savedAddress)}.` : "A pocket is saved on this device."} One passphrase opens it.
            </p>
          </div>
          <UnlockFields onDone={done} />
          <div className="flex flex-wrap gap-4 text-sm">
            <button type="button" className="h-10 text-secondary" onClick={() => setPicked("import")}>Import a different .vpvault</button>
            <button type="button" className="h-10 text-secondary" onClick={() => setPicked("create")}>Create a new pocket</button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4">
          <div className="flex gap-1 rounded-lg bg-surface-2 p-1">
            <button type="button" className={`seg flex-1 ${panel === "create" ? "border-[rgba(212,175,106,0.4)] bg-white/[0.06] text-fg" : ""}`} onClick={() => setPicked("create")}>Create pocket</button>
            <button type="button" className={`seg flex-1 ${panel === "import" ? "border-[rgba(212,175,106,0.4)] bg-white/[0.06] text-fg" : ""}`} onClick={() => setPicked("import")}>Import .vpvault</button>
          </div>
          {panel === "import" ? <ImportPocketForm key="import" onDone={done} /> : <CreatePocketForm key="create" onDone={done} />}
        </div>
      )}
      {pocket.local.saved && panel !== "unlock" ? (
        <button type="button" className="mt-4 text-sm text-zinc-400 transition-colors hover:text-zinc-200" onClick={() => setPicked("unlock")}>
          ← Back to unlock{pocket.local.savedAddress ? ` ${shortAddress(pocket.local.savedAddress)}` : ""}
        </button>
      ) : null}
      </div>
    </div>
  );
}

export function LocalBackupPanel() {
  const pocket = useActivePocket();
  const [downloaded, setDownloaded] = useState(false);
  const [savedFile, setSavedFile] = useState(false);
  const [error, setError] = useState("");
  if (pocket.mode !== "local" || !pocket.local.unlocked || pocket.local.backupConfirmed) return null;

  async function run(action: () => Promise<void>) {
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm text-secondary">
        Download the .vpvault file before a receive address is shown. This browser can clear the saved pocket. The download is the copy that moves with you.
      </p>
      <button
        type="button"
        className="inline-flex h-10 w-fit items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover"
        onClick={() => {
          setDownloaded(true);
          void run(async () => {
            const file = await exportLocalVault();
            await offerVaultFile(file, vaultDownloadName(pocket.address ?? pocket.local.address, pocket.local.name));
          });
        }}
      >
        Download .vpvault
      </button>
      {downloaded ? <p className="text-xs text-muted">Download started. Confirm once the file is outside this browser.</p> : null}
      <BackupConfirmButton
        checked={savedFile}
        label="I already saved the .vpvault file outside this browser."
        onToggle={() => {
          if (savedFile) {
            setSavedFile(false);
            return;
          }
          setSavedFile(true);
          void run(async () => {
            try {
              await confirmLocalBackup();
            } catch (reason) {
              setSavedFile(false);
              throw reason;
            }
          });
        }}
      />
      {error ? <Notice tone="danger">{error}</Notice> : null}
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
