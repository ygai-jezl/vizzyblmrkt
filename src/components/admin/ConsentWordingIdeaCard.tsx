"use client";

import { useCallback, useEffect, useState } from "react";
import { versionLine, WORDING_WORDS } from "@/lib/consent/words";
import { WORDING_LIMITS } from "@/lib/consent/wording";
import type { WordingView } from "@/lib/consent/wordingAdmin";
import { putWording } from "./ConsentWordingCard";

/**
 * An idea's settings › What people agree to (CONSENT_WORDING_ENABLED, piece F3): the words its forms
 * and its Confirm page show, filled in, and whose they are. Admins give it words of its own, or take
 * the brand's again; each save is a new version in Settings › History. Rendered only while the switch
 * is on.
 */

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const BTN = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
const PRIMARY = "rounded-md bg-neutral-900 px-3 py-1 text-xs font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900";

export function ConsentWordingIdeaCard({ campaignId }: { campaignId: string }) {
  const [view, setView] = useState<WordingView | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/admin/consent-wording?idea=${encodeURIComponent(campaignId)}`).catch(() => null);
    if (res?.ok) setView((await res.json()) as WordingView);
    else setFailed(true);
  }, [campaignId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (failed) return <p className="text-sm text-red-600">{WORDING_WORDS.loadFailed}</p>;
  const idea = view?.idea;
  if (!view || !idea) return null;

  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setMessage(null);
    const r = await putWording({ key: idea.key, baseRev: view.rev, ...body });
    setBusy(false);
    if (!r.ok) {
      setMessage(r.message);
      if (r.message === WORDING_WORDS.changed) void refresh();
      return;
    }
    setView(r.view);
    setEditing(false);
    setMessage(r.view.rev !== view.rev ? WORDING_WORDS.saved : null);
  };

  const whose = idea.by === "idea" ? WORDING_WORDS.byIdea : idea.by === "brand" ? WORDING_WORDS.byBrand : WORDING_WORDS.byDefault;
  return (
    <section className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800" aria-labelledby="idea-agree-to">
      <h3 id="idea-agree-to" className="text-sm font-semibold">
        {WORDING_WORDS.title}
      </h3>
      <p className="text-xs text-neutral-500">{WORDING_WORDS.ideaLead}</p>
      {editing ? (
        <div className="space-y-2">
          <textarea
            aria-label={WORDING_WORDS.title}
            value={draft}
            maxLength={WORDING_LIMITS.textChars}
            onChange={(e) => setDraft(e.target.value.replace(/[\r\n]+/g, " "))}
            rows={2}
            className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          />
          <p className="text-xs text-neutral-500">{WORDING_WORDS.names}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} disabled={busy || !draft.trim()} onClick={() => void send({ text: draft.trim() })}>
              {busy ? WORDING_WORDS.saving : WORDING_WORDS.save}
            </button>
            <button type="button" className={BTN} disabled={busy} onClick={() => setEditing(false)}>
              {WORDING_WORDS.cancel}
            </button>
          </div>
        </div>
      ) : (
        <blockquote className="rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900">{idea.words}</blockquote>
      )}
      <p className="text-xs text-neutral-500">{whose}</p>
      <p className="text-xs text-neutral-500">{versionLine(idea.version, idea.since, day)}</p>
      {view.canEdit && !editing ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={BTN}
            disabled={busy}
            onClick={() => {
              setDraft(idea.text);
              setEditing(true);
              setMessage(null);
            }}
          >
            {idea.by === "idea" ? WORDING_WORDS.edit : WORDING_WORDS.ownWords}
          </button>
          {idea.by === "idea" ? (
            <button type="button" className={BTN} disabled={busy} onClick={() => void send({ reset: true })}>
              {WORDING_WORDS.useBrand}
            </button>
          ) : null}
        </div>
      ) : null}
      {!view.canEdit ? <p className="text-xs text-neutral-500">{WORDING_WORDS.adminsOnly}</p> : null}
      {message ? (
        <p className="text-xs text-neutral-600 dark:text-neutral-300" aria-live="polite">
          {message}
        </p>
      ) : null}
    </section>
  );
}
