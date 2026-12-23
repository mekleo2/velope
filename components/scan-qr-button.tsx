"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

const QrScannerModal = dynamic(() => import("@/components/qr-scanner-modal").then((mod) => mod.QrScannerModal), { ssr: false });

function Viewfinder() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" strokeLinecap="round" />
      <path d="M7 12h10" strokeLinecap="round" />
    </svg>
  );
}

export function ScanQrButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [scanKey, setScanKey] = useState(0);
  return (
    <>
      <button
        type="button"
        className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-line px-3 text-sm ${compact ? "min-w-11" : ""}`}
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
      {open ? <QrScannerModal key={scanKey} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
