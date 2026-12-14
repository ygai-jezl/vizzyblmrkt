"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/admin/connect/ui";
import { useSignOut } from "@/components/admin/LogoutButton";
import { workCall, workErrorText } from "@/components/admin/work/api";
import { WorkDialog } from "@/components/admin/work/WorkDialog";
import { maskedKey } from "@/lib/work/keys/screenWords";
import { WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { EDITOR_DOOR_WORDS as W, editorDoorLine, editorKeyName } from "@/lib/sites/words";

/**
 * Build in Antigravity (SITES_EDITOR_DOOR_ENABLED, website builder 4 of 11): the sheet on a launch's
 * Page & widget tab that sets up the YouGrow plugin. The install line, a key made here for
 * Antigravity that opens Sites, and Work only when the person ticks it (shown once), this copy's
 * address without https:// (the plugin always adds it), the prompt that names the launch, and what
 * the editor can and can't do. Making a key needs a fresh sign in, as on Work
 * keys; the key's access follows the brand's plan on the server.
 */

export interface EditorDoor {
  /** `agy plugin install …` for this copy. */
  install: string;
  /** This copy's address without https://, as the plugin asks for it: the plugin always adds https://. */
  address: string;
  brandName: string;
  launch: { id: string; name: string };
  /** Where a fresh sign in comes back to: this tab with the sheet open. */
  afterSignIn: string;
}

/** What the sheet asks the keys API for: Sites, and Work only when ticked. Pure, so a test can read it. */
export function editorKeyRequest(launchName: string, work = false) {
  const permissions: Array<"work" | "sites"> = work ? ["work", "sites"] : ["sites"];
  return { name: editorKeyName(launchName), app: "antigravity", access: "read_write", expiresInDays: 90, sessions: false, transcripts: false, permissions } as const;
}

function CopyLine({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the line stays selectable */
    }
  };
  return (
    <div className="flex items-center gap-2">
      <code aria-label={label} className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap rounded-md bg-neutral-100 px-3 py-2 font-mono text-xs dark:bg-neutral-900">
        {text}
      </code>
      <Button onClick={() => void copy()}>{copied ? W.copied : W.copy}</Button>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-xs font-semibold text-white dark:bg-white dark:text-neutral-900">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h4 className="text-sm font-semibold">{title}</h4>
        {children}
      </div>
    </li>
  );
}

export function BuildInAntigravity({ open, onClose, door, ideaWord }: { open: boolean; onClose: () => void; door: EditorDoor; ideaWord: string }) {
  const say = (t: string) => editorDoorLine(t, { one: ideaWord, brand: door.brandName, name: door.launch.name });
  const signOut = useSignOut(door.afterSignIn);
  const [key, setKey] = useState<{ token: string; readOnly: boolean } | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [work, setWork] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const make = async () => {
    setBusy(true);
    setError(null);
    const r = await workCall<{ key: string; record: { access: string } }>("/keys", "POST", editorKeyRequest(door.launch.name, work));
    setBusy(false);
    if (r.ok && typeof r.data.key === "string") return setKey({ token: r.data.key, readOnly: r.data.record?.access !== "read_write" });
    if (r.data?.error === "sign_in_again") return setSignIn(true);
    setError(workErrorText(r.data));
  };

  if (signIn) {
    return (
      <WorkDialog
        open={open}
        onClose={onClose}
        title={W.signInTitle}
        about={WORK_KEY_MESSAGES.sign_in_again}
        footer={
          <>
            <Button onClick={onClose}>{W.done}</Button>
            <Button tone="primary" onClick={() => void signOut()}>
              {W.signIn}
            </Button>
          </>
        }
      >
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{say(W.intro)}</p>
      </WorkDialog>
    );
  }

  return (
    <WorkDialog
      open={open}
      onClose={onClose}
      wide
      title={W.title}
      about={say(W.intro)}
      footer={
        <Button tone="primary" onClick={onClose}>
          {W.done}
        </Button>
      }
    >
      <ol className="space-y-6">
        <Step n={1} title={W.installTitle}>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.installText}</p>
          <CopyLine text={door.install} label={W.installTitle} />
        </Step>
        <Step n={2} title={W.connectTitle}>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{say(W.connectText)}</p>
          <div className="text-xs text-neutral-600 dark:text-neutral-400">
            <p className="font-medium">{W.keyOpens}</p>
            <ul className="mt-1 space-y-1">
              <li>
                <strong>Sites</strong>: {W.keySites}
              </li>
              <li>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5" checked={work} disabled={key !== null || busy} onChange={(e) => setWork(e.target.checked)} />
                  <span>
                    <strong>{W.workTick}</strong>: {W.keyWork}
                  </span>
                </label>
              </li>
            </ul>
          </div>
          {key ? (
            <div className="space-y-2">
              <CopyLine text={key.token} label={maskedKey(key.token)} />
              <p className="text-xs text-amber-700 dark:text-amber-400">{W.shownOnce}</p>
              {key.readOnly ? <p className="text-xs text-neutral-500">{W.readOnly}</p> : null}
            </div>
          ) : (
            <Button tone="primary" disabled={busy} onClick={() => void make()}>
              {busy ? W.making : W.makeKey}
            </Button>
          )}
          {error ? (
            <p role="alert" className="text-xs text-red-700 dark:text-red-400">
              {error}
            </p>
          ) : null}
          <div className="space-y-1">
            <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{W.address}</p>
            <CopyLine text={door.address} label={W.address} />
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{W.httpsOnly}</p>
          </div>
        </Step>
        <Step n={3} title={W.askTitle}>
          <CopyLine text={say(W.prompt)} label={W.askTitle} />
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{say(W.askText)}</p>
        </Step>
        <Step n={4} title={W.liveTitle}>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{say(W.liveText)}</p>
        </Step>
      </ol>
      <div className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <p className="font-medium">{W.canTitle}</p>
          <ul className="mt-1 space-y-0.5 text-neutral-600 dark:text-neutral-400">
            {W.can.map((c) => (
              <li key={c}>✓ {say(c)}</li>
            ))}
          </ul>
        </div>
        <div>
          <p className="font-medium">{W.cantTitle}</p>
          <ul className="mt-1 space-y-0.5 text-neutral-600 dark:text-neutral-400">
            {W.cant.map((c) => (
              <li key={c}>✕ {c}</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-4 text-xs">
        <Link href="/help/build-in-antigravity" className="underline">
          {W.help}
        </Link>
      </p>
    </WorkDialog>
  );
}
