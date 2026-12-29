"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const QrScannerModal = dynamic(() => import("@/components/qr-scanner-modal").then((mod) => mod.QrScannerModal), { ssr: false });
const SyncQrModal = dynamic(() => import("@/components/sync-qr-modal").then((mod) => mod.SyncQrModal), { ssr: false });

function Viewfinder() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" strokeLinecap="round" />
      <path d="M7 12h10" strokeLinecap="round" />
    </svg>
  );
}

export function ScanQrButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [scanKey, setScanKey] = useState(0);

  useEffect(() => {
    const openSync = () => setSyncOpen(true);
    window.addEventListener("velope-open-sync-qr", openSync);
    return () => window.removeEventListener("velope-open-sync-qr", openSync);
  }, []);
  return (
    <>
      <button
        type="button"
        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-secondary transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-50 ${compact ? "" : "w-auto gap-2 px-3 text-sm"}`}
        aria-label="Scan QR"
        title="Scan QR"
        onClick={() => {
          setScanKey((value) => value + 1);
          setOpen(true);
        }}
      >
        <Viewfinder />
        {compact ? null : "Scan QR"}
      </button>
      {open ? <QrScannerModal key={scanKey} mode="payment" onClose={() => setOpen(false)} /> : null}
      {syncOpen ? <SyncQrModal onClose={() => setSyncOpen(false)} /> : null}
    </>
  );
}
