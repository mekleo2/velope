"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, Field, Notice, Primary, Shell } from "@/components/kit";
import { PassphraseInput } from "@/components/passphrase-field";
import { useActivePocket } from "@/components/pocket-mode";
import { messageFrom } from "@/lib/client/api";
import { openHandoff } from "@/lib/client/handoff";
import { installHandoffPocket, unlockLocalPocket } from "@/lib/client/localPocket";

type Opened = { privateKeyHex: `0x${string}`; name: string; address: `0x${string}` };

export default function HandoffPage() {
  const router = useRouter();
  const pocket = useActivePocket();
  const [payload, setPayload] = useState("");
  const [ready, setReady] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Opened | null>(null);

  useEffect(() => {
    const fragment = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
    if (window.location.hash || window.location.search) window.history.replaceState(null, "", "/h");
    setPayload(fragment);
    setReady(true);
  }, []);

  async function finish(opened: Opened, phrase: string) {
    const existing = pocket.local.savedAddress;
    if (existing && existing.toLowerCase() === opened.address.toLowerCase()) {
      await unlockLocalPocket(phrase);
    } else {
      await installHandoffPocket({ privateKeyHex: opened.privateKeyHex, name: opened.name, passphrase: phrase });
    }
    pocket.choose("local");
    setPassphrase("");
    setPending(null);
    router.replace("/receive");
  }

  async function open() {
    setBusy(true);
    setError("");
    try {
      if (!pocket.local.ready) throw new Error("Still checking this device for a saved pocket.");
      const opened = await openHandoff(payload, passphrase);
      const existing = pocket.local.savedAddress;
      if (existing && existing.toLowerCase() !== opened.address.toLowerCase()) {
        setPending(opened);
        return;
      }
      await finish(opened, passphrase);
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <div className="mx-auto grid max-w-lg gap-4">
        <Card title="Open this pocket">
          {!ready ? <p className="text-sm text-secondary">Reading the handoff…</p> : null}
          {ready && !payload ? <Notice tone="danger">This handoff link is missing its fragment. Scan the QR again from the other device.</Notice> : null}
          {payload && !pending ? (
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy) void open();
              }}
            >
              <p className="text-sm text-secondary">Enter the vault passphrase from the other device. The link fragment was removed from the address bar.</p>
              <Field label="Vault passphrase">
                <PassphraseInput value={passphrase} onChange={setPassphrase} shown={shown} onToggle={() => setShown((value) => !value)} />
              </Field>
              <Primary disabled={busy || !passphrase} type="submit">{busy ? "Opening…" : "Decrypt and unlock"}</Primary>
            </form>
          ) : null}
          {pending ? (
            <div className="grid gap-3">
              <Notice>This device already holds a local pocket. Replacing it will remove the existing local vault—make sure you exported a .vpvault backup first.</Notice>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="h-10 rounded-lg border border-white/10 px-3 text-sm hover:bg-[#22262C]"
                  onClick={() => setPending(null)}
                >
                  Cancel
                </button>
                <Primary
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    setError("");
                    void finish(pending, passphrase)
                      .catch((reason) => setError(messageFrom(reason)))
                      .finally(() => setBusy(false));
                  }}
                >
                  {busy ? "Replacing…" : "Replace & unlock"}
                </Primary>
              </div>
            </div>
          ) : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
        </Card>
      </div>
    </Shell>
  );
}
