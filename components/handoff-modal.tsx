"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { QrFrame } from "@/components/qr-frame";
import { Card, Field, Notice, Primary } from "@/components/kit";
import { PassphraseInput } from "@/components/passphrase-field";
import { copyText } from "@/components/feedback";
import { messageFrom } from "@/lib/client/api";
import { handoffUrl } from "@/lib/client/handoff";
import { createHandoffPayload } from "@/lib/client/localPocket";

export function HandoffModal({ onClose }: { onClose: () => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [svg, setSvg] = useState("");
  const [copied, setCopied] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!url) return;
    let active = true;
    import("qrcode")
      .then((QR) => QR.toString(url, { type: "svg", margin: 1, width: 280, errorCorrectionLevel: "M" }))
      .then((next) => {
        if (active) setSvg(next);
      })
      .catch(() => {
        if (active) setError("This browser could not draw the handoff QR.");
      });
    return () => {
      active = false;
    };
  }, [url]);

  async function create() {
    setBusy(true);
    setError("");
    try {
      const payload = await createHandoffPayload(passphrase);
      setPassphrase("");
      setUrl(handoffUrl(window.location.origin, payload));
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="my-auto max-h-[90vh] w-full max-w-md overflow-y-auto" onClick={(event) => event.stopPropagation()}>
        <Card title="Open on another device">
          <p className="text-sm text-secondary">
            The QR holds only a passphrase-encrypted key. The pocket name stays inside the ciphertext. Nothing is sent to a server — the payload lives in the link fragment.
          </p>
          {url && svg ? (
            <>
              <QrFrame svg={svg} />
              <p className="text-center text-xs text-muted">Scan with the phone camera. It opens /h and asks for this passphrase.</p>
              <button
                type="button"
                className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
                onClick={() => {
                  void copyText(url).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1200);
                  });
                }}
              >
                {copied ? "Copied ✓" : "Copy handoff link"}
              </button>
            </>
          ) : (
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy && passphrase) void create();
              }}
            >
              <Field label="Vault passphrase">
                <PassphraseInput value={passphrase} onChange={setPassphrase} shown={shown} onToggle={() => setShown((value) => !value)} />
              </Field>
              <Primary disabled={busy || passphrase.length < 12} type="submit">{busy ? "Encrypting…" : "Create handoff QR"}</Primary>
            </form>
          )}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <button type="button" className="h-10 text-sm text-secondary hover:text-fg" onClick={onClose}>Close</button>
        </Card>
      </div>
    </div>,
    document.body,
  );
}
