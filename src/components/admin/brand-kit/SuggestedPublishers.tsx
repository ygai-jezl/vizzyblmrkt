"use client";

import { useEffect, useState } from "react";
import { api } from "@/components/admin/connect/api";
import { Banner, Button } from "@/components/admin/connect/ui";
import type { PublisherDetail } from "@/lib/publishers/view";
import { NO_SUGGESTIONS, SUGGESTED_HEADING, suggestErrorText, WATCH_AS_PUBLISHER } from "@/lib/publishers/suggestWords";
import type { SuggestionView } from "@/lib/types/pressSignals";

/**
 * Suggested on Brand › Who we watch › Publishers (PUBLISHER_SUGGEST_ENABLED): the independent sites
 * the brand could watch, each with why (the pages AI answers cite, Google's top 10 and AI Overview
 * for its questions, a site it marked Not a competitor), worked out once a week, again soon after its
 * sources change and every day while none are found. Admins press Watch (Watch as a publisher on a
 * site they marked Not a competitor), through the Publishers API with its limits and messages, or
 * Dismiss, which keeps it out for good. Members see the list alone.
 */

const LIST = "/api/admin/brand-kit/publishers";
const SUGGESTIONS = `${LIST}/suggestions`;

export function SuggestedPublishers({
  initial,
  canEdit,
  onWatched,
}: {
  /** The suggestions as the server read them; null to read them here (the page opened on another tab). */
  initial: SuggestionView[] | null;
  canEdit: boolean;
  /** A suggestion is now watched: the list above adds it. */
  onWatched: (publisher: PublisherDetail) => void;
}) {
  const [list, setList] = useState<SuggestionView[] | null>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initial !== null) return;
    let cancelled = false;
    void api<{ suggestions?: SuggestionView[] }>(SUGGESTIONS).then((r) => {
      if (cancelled) return;
      if (r.ok && r.data.suggestions) setList(r.data.suggestions);
      else setError(suggestErrorText(r.data));
    });
    return () => {
      cancelled = true;
    };
  }, [initial]);

  async function watch(s: SuggestionView) {
    setBusy(s.site);
    setError(null);
    const r = await api<{ publisher?: PublisherDetail }>(LIST, { method: "POST", body: JSON.stringify({ address: s.address, name: s.name }) });
    setBusy(null);
    if (!r.ok || !r.data.publisher) return setError(suggestErrorText(r.data));
    const added = r.data.publisher;
    setList((all) => (all ?? []).filter((x) => x.site !== s.site));
    onWatched(added);
  }

  async function dismiss(s: SuggestionView) {
    setBusy(s.site);
    setError(null);
    const r = await api<{ suggestions?: SuggestionView[] }>(SUGGESTIONS, { method: "POST", body: JSON.stringify({ action: "dismiss", site: s.site }) });
    setBusy(null);
    if (!r.ok || !r.data.suggestions) return setError(suggestErrorText(r.data));
    setList(r.data.suggestions);
  }

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold">{SUGGESTED_HEADING}</h2>
      {error ? <Banner tone="err">{error}</Banner> : null}
      {list === null ? (
        error ? null : <p className="text-sm text-neutral-500">Loading suggestions…</p>
      ) : list.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 p-4 text-sm text-neutral-500 dark:border-neutral-700">{NO_SUGGESTIONS}</p>
      ) : (
        <ul className="space-y-2">
          {list.map((s) => (
            <li key={s.site} className="rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{s.name}</p>
                  <p className="break-all text-xs text-neutral-500">{s.site}</p>
                </div>
                {canEdit ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Button tone="primary" disabled={busy !== null} onClick={() => void watch(s)}>
                      {busy === s.site ? "Working…" : s.notCompetitor ? WATCH_AS_PUBLISHER : "Watch"}
                    </Button>
                    <Button disabled={busy !== null} onClick={() => void dismiss(s)}>
                      Dismiss
                    </Button>
                  </span>
                ) : null}
              </div>
              <ul className="mt-2 space-y-0.5 text-sm text-neutral-700 dark:text-neutral-300">
                {s.evidence.map((e, i) => (
                  <li key={i}>{e.text}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
