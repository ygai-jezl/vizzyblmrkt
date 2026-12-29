"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { MailchimpAudience } from "@/lib/mailchimp/client";
import type { MailchimpConnectionView } from "@/lib/mailchimp/connection";
import { MAILCHIMP_WORDS as W, mailchimpConnectError, mailchimpLines, type MailchimpTone } from "@/lib/mailchimp/connectWords";

const STATUS_URL = "/api/admin/settings/mailchimp/connection";
const SAVE_URL = "/api/admin/settings/mailchimp";

const TONE: Record<MailchimpTone, string> = {
  ok: "text-green-600 dark:text-green-400",
  plain: "text-neutral-500",
  warn: "text-amber-700 dark:text-amber-400",
};

const PRIMARY = "rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-neutral-900";
const PLAIN = "rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-neutral-700";
const DANGER = "rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-400";
const FIELD = "w-full rounded-md border border-neutral-300 bg-transparent px-3 py-1.5 text-sm dark:border-neutral-700";

/** What the row says about the connection: no hooks, so tests and the row draw the same lines. */
export function MailchimpStatus({ view }: { view: MailchimpConnectionView }) {
  return (
    <div className="space-y-1 text-xs" role="status">
      {mailchimpLines(view).map((l) => (
        <p key={l.text} className={TONE[l.tone]}>
          {l.text}
        </p>
      ))}
    </div>
  );
}

/**
 * The brand's own Mailchimp account on Settings › Connections (MAILCHIMP_CONNECT_ENABLED). Asks
 * Mailchimp each time the page opens, so it never says Connected about a key that has expired. The
 * pasted key goes to the server and is never shown, kept in the page or sent back.
 */
export function MailchimpRow({ canEdit, mark }: { canEdit: boolean; mark: React.ReactNode }) {
  const [view, setView] = useState<MailchimpConnectionView | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"disconnect" | "hear" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(STATUS_URL).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as MailchimpConnectionView | null) : null;
    // Never the old lines after a change the page couldn't read back.
    setView(body);
    setFailed(!body);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function change(kind: "disconnect" | "hear", url: string, init: RequestInit) {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(url, init).catch(() => null);
      if (!res?.ok) setError(mailchimpConnectError(await codeOf(res)));
      await load();
    } finally {
      setBusy(null);
    }
  }

  function disconnect() {
    if (!view || !window.confirm(W.confirmDisconnect(view.shared))) return;
    setOpen(false);
    change("disconnect", STATUS_URL, { method: "DELETE" });
  }

  return (
    <div id="mailchimp" className="space-y-3 rounded-md border border-neutral-300 p-3 dark:border-neutral-700">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium">
            {mark}
            {W.name}
          </div>
          {view ? (
            <MailchimpStatus view={view} />
          ) : (
            <p className={`text-xs ${failed ? TONE.warn : "text-neutral-400"}`}>{failed ? W.loadFailed : W.loading}</p>
          )}
          {/* Saving again asks Mailchimp once more, and changes nothing else. */}
          {canEdit && view?.unsubscribes === "off" ? (
            <button type="button" className="text-xs underline" disabled={busy !== null} onClick={() => change("hear", SAVE_URL, put({}))}>
              {W.tryAgain}
            </button>
          ) : null}
        </div>
        {canEdit && view && !open ? (
          <div className="flex shrink-0 gap-2">
            {view.configured ? (
              <button type="button" className={view.connected ? PLAIN : PRIMARY} disabled={busy !== null} onClick={() => setOpen(true)}>
                {view.connected ? W.change : W.connect}
              </button>
            ) : null}
            {view.connected ? (
              <button type="button" className={DANGER} disabled={busy !== null} onClick={disconnect}>
                {busy === "disconnect" ? W.disconnecting : W.disconnect}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
      {canEdit && view?.configured && open ? (
        <MailchimpForm
          keepsKey={view.connected && view.check !== "key_locked" && view.check !== "key_refused"}
          current={view.audienceId}
          onCancel={() => setOpen(false)}
          onSaved={async () => {
            setError(null);
            await load();
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

const put = (body: Record<string, string>): RequestInit => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function codeOf(res: Response | null): Promise<string | null> {
  if (!res) return "no_reply";
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? null;
}

/**
 * Paste a key, find its audiences, pick one. `keepsKey`: a key that works is saved, so it may stay
 * empty. `current`: the audience in use, already picked when the key can see it. Otherwise nothing is
 * picked for them, unless there is only one: the newsletter goes to whoever is in it.
 */
export function MailchimpForm({ keepsKey, current, onCancel, onSaved }: { keepsKey: boolean; current: string | null; onCancel: () => void; onSaved: () => Promise<void> }) {
  const ids = useId();
  const [apiKey, setApiKey] = useState("");
  const [found, setFound] = useState<{ audiences: MailchimpAudience[]; serverPrefix: string } | null>(null);
  const [audienceId, setAudienceId] = useState("");
  const [busy, setBusy] = useState<"find" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = apiKey.trim();
  const keyBox = useRef<HTMLInputElement>(null);

  // The button that opened the form is gone, so the keyboard carries on from here.
  useEffect(() => keyBox.current?.focus(), []);

  async function find() {
    setBusy("find");
    setError(null);
    setFound(null);
    try {
      const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(key ? { apiKey: key } : {}) };
      const res = await fetch(STATUS_URL, init).catch(() => null);
      const body = res?.ok ? ((await res.json().catch(() => null)) as { audiences: MailchimpAudience[]; serverPrefix: string } | null) : null;
      if (!body) {
        setError(mailchimpConnectError(res?.ok ? null : await codeOf(res)));
        return;
      }
      setFound(body);
      const known = body.audiences.find((a) => a.id === current) ?? (!current && body.audiences.length === 1 ? body.audiences[0] : null);
      setAudienceId(known?.id ?? "");
      if (!body.audiences.length) setError(W.noAudiences);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!found) return;
    setBusy("save");
    setError(null);
    try {
      // The key's own data centre goes with it, or the last key's would still be used.
      const res = await fetch(SAVE_URL, put({ audienceId, serverPrefix: found.serverPrefix, ...(key ? { apiKey: key } : {}) })).catch(() => null);
      if (!res?.ok) {
        setError(mailchimpConnectError(await codeOf(res)));
        return;
      }
      await onSaved();
    } finally {
      setBusy(null);
    }
  }

  const picking = Boolean(found?.audiences.length);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (picking && audienceId) save();
    else if (picking) return;
    else if (key || keepsKey) find();
  }

  return (
    <form className="space-y-3 border-t border-neutral-200 pt-3 dark:border-neutral-800" onSubmit={submit} autoComplete="off">
      <ol className="list-decimal space-y-0.5 pl-5 text-xs text-neutral-500">
        {W.keySteps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div className="space-y-1">
        <label className="text-sm font-medium" htmlFor={`${ids}key`}>
          {W.keyLabel}
        </label>
        <input
          id={`${ids}key`}
          ref={keyBox}
          type="password"
          autoComplete="off"
          data-1p-ignore=""
          data-lpignore="true"
          spellCheck={false}
          maxLength={200}
          className={FIELD}
          value={apiKey}
          disabled={busy !== null}
          aria-describedby={`${ids}safe`}
          onChange={(e) => {
            setApiKey(e.target.value);
            setFound(null);
          }}
        />
        <p id={`${ids}safe`} className="text-xs text-neutral-500">
          {W.keySafe} {keepsKey ? W.keyKept : null}
        </p>
      </div>
      {picking && found ? (
        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor={`${ids}audience`}>
            {W.pickLabel}
          </label>
          <select id={`${ids}audience`} className={FIELD} value={audienceId} disabled={busy !== null} onChange={(e) => setAudienceId(e.target.value)}>
            {audienceId ? null : <option value="">{W.pick}</option>}
            {found.audiences.map((a) => (
              <option key={a.id} value={a.id}>
                {W.option(a)}
              </option>
            ))}
          </select>
          {current && !found.audiences.some((a) => a.id === current) ? <p className="text-xs text-amber-700 dark:text-amber-400">{W.notSeen}</p> : null}
          <p className="text-xs text-neutral-500">
            {W.pickHelp} {W.whoJoins} {current && audienceId && audienceId !== current ? W.leaves : null}
          </p>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button type="submit" className={PRIMARY} disabled={busy !== null || (picking ? !audienceId : !key && !keepsKey)}>
          {picking ? (busy === "save" ? W.saving : W.save) : busy === "find" ? W.finding : W.find}
        </button>
        <button type="button" className={PLAIN} disabled={busy !== null} onClick={onCancel}>
          {W.cancel}
        </button>
      </div>
    </form>
  );
}
