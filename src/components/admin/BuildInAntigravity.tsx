"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/admin/connect/ui";
import { useSignInAgain } from "@/components/admin/LogoutButton";
import { workCall, workErrorText } from "@/components/admin/work/api";
import { ConnectSteps } from "@/components/admin/work/keys/KeyShownOnce";
import { WorkDialog } from "@/components/admin/work/WorkDialog";
import { maskedKey, type ConnectUrls } from "@/lib/work/keys/screenWords";
import { isSessionApp, type WorkKeyPermission } from "@/lib/work/keys/types";
import { WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import {
  EDITOR_APPS,
  EDITOR_DOOR_WORDS as W,
  editorDoorLine,
  editorDoorPath,
  editorKeyName,
  editorLine,
  editorName,
  MORE_EDITORS_WORDS as M,
  SIGN_IN_DOOR_WORDS as S,
  type EditorApp,
} from "@/lib/sites/words";

/**
 * Build in Antigravity (SITES_EDITOR_DOOR_ENABLED, website builder 4 of 11): the sheet on a launch's
 * Page & widget tab that sets up Antigravity. A key made here for Antigravity that opens Sites, and
 * Work only when the person ticks it, recording their chats in Work unless they untick that (shown
 * once); then one terminal block, the same as Work keys shows, that installs the plugin and adds
 * YouGrow's servers with the key, so there's nothing to fill in inside Antigravity; the prompt that
 * names the launch; and what the editor can and can't do. Making a key needs a fresh sign in, as on
 * Work keys; the key's access follows the brand's plan on the server.
 *
 * Build in your editor (SITES_MORE_EDITORS_ENABLED, website builder 8, while door.urls carries the
 * plugin's repo): the same sheet with a row of editors at the top, Antigravity, Claude Code, Grok
 * Build (Cursor) and VS Code. The key is made for the picked editor and named for it, and only step
 * 2 changes with it; Record these chats in Work shows for the two editors Work records.
 *
 * Sign in with YouGrow (MCP_SIGN_IN_ENABLED, website builder 9, while door.signIn is set): How it
 * connects, with Sign in with YouGrow first. Then no key is made: step 1 gives the editor's lines with
 * each server's address alone, step 2 says how that editor signs in. With a key is the steps above,
 * and the only way to record chats in Work.
 */

export interface EditorDoor {
  /** This copy's addresses and where its plugin installs from, for the terminal block. */
  urls: ConnectUrls;
  brandName: string;
  launch: { id: string; name: string };
  /** Where a fresh sign in comes back to: this tab with the sheet open. */
  afterSignIn: string;
  /** The editor the address names, for Build in your editor; Claude Code when it names none. */
  editor?: EditorApp;
  /** Sign in with YouGrow is on for the Sites server (MCP_SIGN_IN_ENABLED), so the sheet offers How it connects. */
  signIn?: boolean;
}

/** Whether Work records the editor's chats as coding sessions, so the sheet offers it. */
export function recordsChats(editor: EditorApp): boolean {
  return isSessionApp(editor);
}

/**
 * What the sheet asks the keys API for: Sites, and Work only when ticked; with Work, it records the
 * person's chats unless they untick that (the server keeps it only for a key that writes back).
 * Pure, so a test can read it.
 */
export function editorKeyRequest(
  launchName: string,
  work = false,
  record = true,
  editor: EditorApp = "antigravity",
) {
  const permissions: Array<"work" | "sites"> = work
    ? ["work", "sites"]
    : ["sites"];
  return {
    name: editorKeyName(launchName, editor),
    app: editor,
    access: "read_write",
    expiresInDays: 90,
    sessions: work && record && recordsChats(editor),
    transcripts: false,
    permissions,
  } as const;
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
      <code
        aria-label={label}
        className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap rounded-md bg-neutral-100 px-3 py-2 font-mono text-xs dark:bg-neutral-900"
      >
        {text}
      </code>
      <Button onClick={() => void copy()}>{copied ? W.copied : W.copy}</Button>
    </div>
  );
}

function Step({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-xs font-semibold text-white dark:bg-white dark:text-neutral-900"
      >
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h4 className="text-sm font-semibold">{title}</h4>
        {children}
      </div>
    </li>
  );
}

export function BuildInAntigravity({
  open,
  onClose,
  door,
  ideaWord,
}: {
  open: boolean;
  onClose: () => void;
  door: EditorDoor;
  ideaWord: string;
}) {
  const say = (t: string) =>
    editorDoorLine(t, {
      one: ideaWord,
      brand: door.brandName,
      name: door.launch.name,
    });
  // Build in your editor (website builder 8): there only while the urls carry the plugin's repo.
  const more = Boolean(door.urls.pluginRepo);
  const [editor, setEditor] = useState<EditorApp>(
    more ? (door.editor ?? "claude_code") : "antigravity",
  );
  const signInAgain = useSignInAgain(
    more ? editorDoorPath(door.launch.id, editor) : door.afterSignIn,
  );
  const [key, setKey] = useState<{
    token: string;
    readOnly: boolean;
    records: boolean;
    opens: WorkKeyPermission[];
  } | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [work, setWork] = useState(false);
  const [record, setRecord] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // How it connects (website builder 9): signing in first, while the switch is on.
  const [how, setHow] = useState<"sign_in" | "key">(
    door.signIn ? "sign_in" : "key",
  );
  const signingIn = Boolean(door.signIn) && how === "sign_in";
  const workLine = more ? editorLine(M.keyWork, editor) : W.keyWork;

  const make = async () => {
    setBusy(true);
    setError(null);
    const body = editorKeyRequest(door.launch.name, work, record, editor);
    const r = await workCall<{
      key: string;
      record: {
        access: string;
        records?: boolean;
        opens?: WorkKeyPermission[];
      };
    }>("/keys", "POST", body);
    setBusy(false);
    // The block adds the hook's line only when the server kept recording on (a key that writes back),
    // and the servers the key opens as the server kept them.
    if (r.ok && typeof r.data.key === "string")
      return setKey({
        token: r.data.key,
        readOnly: r.data.record?.access !== "read_write",
        records: r.data.record?.records === true,
        opens: Array.isArray(r.data.record?.opens)
          ? r.data.record.opens
          : [...body.permissions],
      });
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
            <Button tone="primary" onClick={() => void signInAgain()}>
              {W.signIn}
            </Button>
          </>
        }
      >
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {say(W.intro)}
        </p>
      </WorkDialog>
    );
  }

  return (
    <WorkDialog
      open={open}
      onClose={onClose}
      wide
      title={more ? M.title : W.title}
      about={say(W.intro)}
      footer={
        <Button tone="primary" onClick={onClose}>
          {W.done}
        </Button>
      }
    >
      {more ? (
        <fieldset className="mb-6 space-y-2">
          <legend className="text-sm font-semibold">{M.editorTitle}</legend>
          <div className="grid gap-2 sm:grid-cols-4">
            {EDITOR_APPS.map((app) => (
              <label
                key={app}
                className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 text-sm ${editor === app ? "border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-900" : "border-neutral-200 dark:border-neutral-800"}`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="editor"
                    value={app}
                    checked={editor === app}
                    disabled={key !== null || busy}
                    onChange={() => setEditor(app)}
                  />
                  <span className="font-medium">{editorName(app)}</span>
                </span>
                <span className="pl-5 text-xs text-neutral-500 dark:text-neutral-400">
                  {signingIn && app === "antigravity"
                    ? S.antigravityAbout
                    : M.about[app]}
                </span>
              </label>
            ))}
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {signingIn ? S.editorNote : M.editorNote}
          </p>
        </fieldset>
      ) : null}
      {door.signIn ? (
        <fieldset className="mb-6 space-y-2">
          <legend className="text-sm font-semibold">{S.choiceTitle}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ["sign_in", S.signIn, S.signInAbout],
                ["key", S.withKey, S.withKeyAbout],
              ] as const
            ).map(([value, label, about]) => (
              <label
                key={value}
                className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 text-sm ${how === value ? "border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-900" : "border-neutral-200 dark:border-neutral-800"}`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="how"
                    value={value}
                    checked={how === value}
                    disabled={key !== null || busy}
                    onChange={() => setHow(value)}
                  />
                  <span className="font-medium">{label}</span>
                </span>
                <span className="pl-5 text-xs text-neutral-500 dark:text-neutral-400">
                  {about}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {signingIn ? (
        <ol className="space-y-6">
          <Step n={1} title={editorLine(S.addTitle, editor)}>
            <div className="text-xs text-neutral-600 dark:text-neutral-400">
              <p className="font-medium">{S.opens}</p>
              <ul className="mt-1 space-y-1">
                <li>
                  <strong>Sites</strong>: {W.keySites}
                </li>
                <li>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={work}
                      onChange={(e) => setWork(e.target.checked)}
                    />
                    <span>
                      <strong>{W.workTick}</strong>: {workLine}
                    </span>
                  </label>
                </li>
              </ul>
            </div>
            <div className="text-sm">
              <ConnectSteps
                app={editor}
                urls={door.urls}
                opens={work ? ["work", "sites"] : ["sites"]}
                signIn
              />
            </div>
          </Step>
          <Step n={2} title={S.signInTitle}>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {say(S.steps[editor])}
              {work ? ` ${S.workToo}` : ""}
            </p>
            {editor === "cursor" ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {S.grokPort}
              </p>
            ) : null}
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {S.connected}
            </p>
          </Step>
          <Step n={3} title={W.askTitle}>
            <CopyLine text={say(W.prompt)} label={W.askTitle} />
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {say(W.askText)}
            </p>
          </Step>
          <Step n={4} title={W.liveTitle}>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {say(W.liveText)}
            </p>
          </Step>
        </ol>
      ) : (
        <ol className="space-y-6">
          <Step n={1} title={W.keyTitle}>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {say(W.keyText)}
            </p>
            <div className="text-xs text-neutral-600 dark:text-neutral-400">
              <p className="font-medium">{W.keyOpens}</p>
              <ul className="mt-1 space-y-1">
                <li>
                  <strong>Sites</strong>: {W.keySites}
                </li>
                <li>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={work}
                      disabled={key !== null || busy}
                      onChange={(e) => setWork(e.target.checked)}
                    />
                    <span>
                      <strong>{W.workTick}</strong>: {workLine}
                    </span>
                  </label>
                </li>
                {work && recordsChats(editor) ? (
                  <li className="pl-6">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={record}
                        disabled={key !== null || busy}
                        onChange={(e) => setRecord(e.target.checked)}
                      />
                      <span>
                        <strong>{W.recordTick}</strong>:{" "}
                        {more && editor !== "antigravity"
                          ? editorLine(M.keyRecord, editor)
                          : W.keyRecord}
                      </span>
                    </label>
                  </li>
                ) : null}
              </ul>
            </div>
            {key ? (
              <div className="space-y-2">
                <CopyLine text={key.token} label={maskedKey(key.token)} />
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {W.shownOnce}
                </p>
                {more ? (
                  <p className="text-xs text-neutral-500">
                    {M.named.replace("{key}", () =>
                      editorKeyName(door.launch.name, editor),
                    )}
                  </p>
                ) : null}
                {key.readOnly ? (
                  <p className="text-xs text-neutral-500">{W.readOnly}</p>
                ) : null}
              </div>
            ) : (
              <Button
                tone="primary"
                disabled={busy}
                onClick={() => void make()}
              >
                {busy ? W.making : W.makeKey}
              </Button>
            )}
            {error ? (
              <p
                role="alert"
                className="text-xs text-red-700 dark:text-red-400"
              >
                {error}
              </p>
            ) : null}
          </Step>
          <Step
            n={2}
            title={more ? editorLine(M.setupTitle, editor) : W.setupTitle}
          >
            {key ? (
              <div className="text-sm">
                <ConnectSteps
                  app={editor}
                  urls={door.urls}
                  records={key.records}
                  opens={key.opens}
                />
              </div>
            ) : (
              <p className="text-sm text-neutral-600 dark:text-neutral-400">
                {W.setupWait}
              </p>
            )}
          </Step>
          <Step n={3} title={W.askTitle}>
            <CopyLine text={say(W.prompt)} label={W.askTitle} />
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {say(W.askText)}
            </p>
          </Step>
          <Step n={4} title={W.liveTitle}>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {say(W.liveText)}
            </p>
          </Step>
        </ol>
      )}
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
            {[...W.cant, ...(signingIn ? [S.cantRecord] : [])].map((c) => (
              <li key={c}>✕ {c}</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-4 text-xs">
        <Link
          href={
            more ? "/help/build-in-your-editor" : "/help/build-in-antigravity"
          }
          className="underline"
        >
          {more ? M.help : W.help}
        </Link>
      </p>
    </WorkDialog>
  );
}
