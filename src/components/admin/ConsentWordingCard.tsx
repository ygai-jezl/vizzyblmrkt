"use client";

import { useCallback, useEffect, useState } from "react";
import { Info } from "lucide-react";
import { versionLine, WORDING_WORDS } from "@/lib/consent/words";
import { WORDING_LIMITS } from "@/lib/consent/wording";
import type { WordingRow, WordingView } from "@/lib/consent/wordingAdmin";

/**
 * Settings › Sending › What people agree to (CONSENT_WORDING_ENABLED, piece F3): each statement with
 * its version, the offers box's switch, and the fixed list for people added by hand. Admins edit one
 * statement at a time, each save a new version in Settings › History; the rest of the team reads.
 * The page renders it only while the switch is on. /help/email-sending#what-people-agree-to explains it.
 */

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const BTN = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
const PRIMARY = "rounded-md bg-neutral-900 px-3 py-1 text-xs font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900";

type Load = { status: "loading" } | { status: "ok"; view: WordingView } | { status: "error" };

/** One save to the route, answered with the view after it (or why not, in words). */
export async function putWording(body: Record<string, unknown>): Promise<{ ok: true; view: WordingView } | { ok: false; message: string }> {
  const res = await fetch("/api/admin/consent-wording", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (res?.ok) return { ok: true, view: (await res.json()) as WordingView };
  if (res?.status === 409) return { ok: false, message: WORDING_WORDS.changed };
  if (res?.status === 403) return { ok: false, message: WORDING_WORDS.adminsOnly };
  if (res?.status === 400) return { ok: false, message: WORDING_WORDS.invalid };
  return { ok: false, message: WORDING_WORDS.failed };
}

export function ConsentWordingCard() {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/admin/consent-wording").catch(() => null);
    setLoad(res?.ok ? { status: "ok", view: (await res.json()) as WordingView } : { status: "error" });
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (load.status === "loading") return null;
  if (load.status === "error") {
    return (
      <section className="max-w-2xl space-y-2" aria-labelledby="what-people-agree-to">
        <h2 id="what-people-agree-to" className="text-sm font-semibold">
          {WORDING_WORDS.title}
        </h2>
        <p className="text-sm text-red-600">{WORDING_WORDS.loadFailed}</p>
      </section>
    );
  }
  const view = load.view;

  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setMessage(null);
    const r = await putWording({ ...body, baseRev: view.rev });
    setBusy(false);
    if (!r.ok) {
      setMessage(r.message);
      if (r.message === WORDING_WORDS.changed) void refresh();
      return;
    }
    setLoad({ status: "ok", view: r.view });
    setEditing(null);
    setMessage(r.view.rev !== view.rev ? WORDING_WORDS.saved : null);
  };

  const row = (r: WordingRow) => (
    <div key={r.key} className="grid gap-2 border-b border-neutral-100 py-3 last:border-0 sm:grid-cols-[9rem_1fr_auto] dark:border-neutral-800">
      <b className="text-sm font-medium">{r.label}</b>
      <div className="min-w-0 space-y-1">
        {editing === r.key ? (
          <>
            <textarea
              aria-label={r.label}
              value={draft}
              maxLength={WORDING_LIMITS.textChars}
              onChange={(e) => setDraft(e.target.value.replace(/[\r\n]+/g, " "))}
              rows={2}
              className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            />
            <p className="text-xs text-neutral-500">{WORDING_WORDS.names}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={PRIMARY} disabled={busy || !draft.trim()} onClick={() => void send({ key: r.key, text: draft.trim() })}>
                {busy ? WORDING_WORDS.saving : WORDING_WORDS.save}
              </button>
              <button type="button" className={BTN} disabled={busy} onClick={() => setEditing(null)}>
                {WORDING_WORDS.cancel}
              </button>
              {r.by !== "default" ? (
                <button type="button" className={BTN} disabled={busy} onClick={() => void send({ key: r.key, reset: true })}>
                  {WORDING_WORDS.useDefault}
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <p className="text-sm text-neutral-700 dark:text-neutral-300">{r.text}</p>
        )}
        <p className="text-xs text-neutral-500">{versionLine(r.version, r.since, day)}</p>
        {r.key === "offers" ? (
          <label className="flex items-start gap-2 pt-1 text-xs text-neutral-600 dark:text-neutral-300">
            <input type="checkbox" className="mt-0.5 h-3.5 w-3.5" checked={r.on === true} disabled={!view.canEdit || busy} onChange={(e) => void send({ key: "offers", on: e.target.checked })} />
            <span>
              {WORDING_WORDS.offersOn}
              <span className="block text-neutral-500">{WORDING_WORDS.offersHint}</span>
            </span>
          </label>
        ) : null}
      </div>
      <div>
        {view.canEdit && editing !== r.key ? (
          <button
            type="button"
            className={BTN}
            disabled={busy}
            onClick={() => {
              setEditing(r.key);
              setDraft(r.text);
              setMessage(null);
            }}
          >
            {WORDING_WORDS.edit}
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <section className="max-w-2xl space-y-2" aria-labelledby="what-people-agree-to">
      <h2 id="what-people-agree-to" className="text-sm font-semibold">
        {WORDING_WORDS.title}
      </h2>
      <div className="space-y-2 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
        <p className="text-sm text-neutral-600 dark:text-neutral-300">{WORDING_WORDS.lead}</p>
        <div>
          {view.rows.map(row)}
          <div className="grid gap-2 py-3 sm:grid-cols-[9rem_1fr_auto]">
            <b className="text-sm font-medium">{WORDING_WORDS.handLabel}</b>
            <div className="space-y-1">
              <p className="text-sm text-neutral-700 dark:text-neutral-300">{view.hand.join(" · ")}</p>
              <p className="text-xs text-neutral-500">{WORDING_WORDS.handFixed}</p>
            </div>
            <span />
          </div>
        </div>
        <p className="flex items-start gap-2 rounded-md bg-neutral-50 p-2 text-xs text-neutral-600 dark:bg-neutral-900 dark:text-neutral-300">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{WORDING_WORDS.versions}</span>
        </p>
        <p className="text-xs text-neutral-500">
          {view.privacyUrl ? (
            <>
              {view.privacyOwn ? WORDING_WORDS.privacyLine : WORDING_WORDS.privacyDefault} <span className="break-all">{view.privacyUrl}</span>
            </>
          ) : (
            WORDING_WORDS.noPrivacy
          )}
        </p>
        {!view.canEdit ? <p className="text-xs text-neutral-500">{WORDING_WORDS.adminsOnly}</p> : null}
        {message ? (
          <p className="text-xs text-neutral-600 dark:text-neutral-300" aria-live="polite">
            {message}
          </p>
        ) : null}
      </div>
    </section>
  );
}
