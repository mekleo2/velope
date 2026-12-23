"use client";

import type { ChangeEvent, DragEvent } from "react";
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

export function BackupConfirmButton({ checked, onToggle, label }: { checked: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      className="flex min-h-11 w-full items-center gap-3 text-left text-sm"
    >
      <span
        className={`grid h-5 w-5 shrink-0 place-items-center rounded border border-[#D4AF6A] ${checked ? "bg-[#D4AF6A] text-[#14110B]" : "bg-[#1B1E23]"}`}
        aria-hidden="true"
      >
        {checked ? (
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3">
            <path d="M5 12.5 9.2 17 19 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
      </span>
      {label}
    </button>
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
  async function take(file: File | undefined) {
    if (!file) return;
    try {
      onSelect(await readVaultBackup(file), file.name);
    } catch (reason) {
      onInvalid(reason instanceof Error ? reason.message : VAULT_FILE_ERROR);
    }
  }

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const picked = input.files?.[0];
    try {
      await take(picked);
    } finally {
      input.value = "";
    }
  }

  const drop = {
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      void take(event.dataTransfer.files[0]);
    },
  };

  if (fileName) {
    return (
      <div className="flex min-h-12 items-center gap-2 rounded-full border border-ok/50 bg-surface px-3 py-1" {...drop}>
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
    <div className="grid gap-1" {...drop}>
      <label className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-accent bg-surface px-4 text-sm font-medium text-accent">
        <FileIcon />
        Choose .vpvault file
        <input type="file" className="sr-only" onChange={(event) => void onChange(event)} />
      </label>
      <p className="text-center text-xs text-muted">Select or drop a .vpvault file</p>
    </div>
  );
}
