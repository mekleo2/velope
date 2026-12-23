"use client";

import type { ChangeEvent } from "react";
import { readVaultBackup, VAULT_FILE_ERROR, type VaultEnvelope } from "@/lib/client/vaultFile";

export { VAULT_FILE_ERROR };
export type VaultBackup = VaultEnvelope;

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" strokeLinejoin="round" />
      <path d="M14 3v5h5M8 13h8M8 17h5" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M5 12.5 9.2 17 19 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function VaultFilePicker({
  fileName,
  onSelect,
  onInvalid,
}: {
  fileName: string;
  onSelect: (backup: VaultBackup, fileName: string) => void;
  onInvalid: (message: string) => void;
}) {
  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const picked = input.files?.[0];
    try {
      if (!picked) return;
      onSelect(await readVaultBackup(picked), picked.name);
    } catch (reason) {
      onInvalid(reason instanceof Error ? reason.message : VAULT_FILE_ERROR);
    } finally {
      input.value = "";
    }
  }

  if (fileName) {
    return (
      <div className="flex min-h-12 items-center gap-2 rounded-full border border-ok/50 bg-surface px-3 py-1">
        <span className="text-ok">
          <CheckIcon />
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-sm">{fileName}</span>
        <label className="inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-full border border-line px-3 text-sm">
          Change
          <input type="file" className="sr-only" onChange={(event) => void onChange(event)} />
        </label>
      </div>
    );
  }

  return (
    <div className="grid gap-1">
      <label className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-accent bg-surface px-4 text-sm font-medium text-accent">
        <FileIcon />
        Choose .vpvault file
        <input type="file" className="sr-only" onChange={(event) => void onChange(event)} />
      </label>
      <p className="text-center text-xs text-muted">Tap to select from Files</p>
    </div>
  );
}
