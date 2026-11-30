"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ChevronUp, MessageSquare } from "lucide-react";
import type { ThemesView } from "@/lib/voiceInsights/themeRecords";
import { THEMES_WORDS } from "@/lib/voiceInsights/words";
import { api } from "./connect/api";
import { ago, day } from "./people/format";

/**
 * What people said on a launch (VOICE_INSIGHTS_THEMES_ENABLED, ADR-0032): the themes AI found
 * across the launch's voice chat summaries, most people first, with a bar and a count each. Anyone
 * on the team sees the labels and counts; an admin opens a theme to its people, newest first, each
 * linking to their page.
 */

type Person = { name: string; at: string; href: string | null };
type Opened = { count: number; people: Person[]; all: boolean };

/** How many people an opened theme shows before Show all. */
const FIRST = 4;

export function VoiceThemesCard({ campaignId, view, canOpen }: { campaignId: string; view: ThemesView; canOpen: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [opened, setOpened] = useState<Record<string, Opened>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const top = Math.max(1, ...view.themes.map((t) => t.count));

  async function load(themeId: string, all: boolean) {
    setBusy(true);
    setError(null);
    const r = await api<{ count?: number; people?: Person[] }>(
      `/api/admin/campaigns/${encodeURIComponent(campaignId)}/voice-themes?theme=${encodeURIComponent(themeId)}&limit=${all ? 500 : FIRST}`,
    );
    setBusy(false);
    if (r.ok && r.data.people) setOpened((o) => ({ ...o, [themeId]: { count: r.data.count ?? 0, people: r.data.people ?? [], all } }));
    else setError(THEMES_WORDS.openFailed);
  }

  function toggle(themeId: string) {
    if (open === themeId) return setOpen(null);
    setOpen(themeId);
    if (!opened[themeId]) void load(themeId, false);
  }

  return (
    <section aria-labelledby="voice-themes-title" className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="voice-themes-title" className="flex items-center gap-2 text-sm font-semibold">
          <MessageSquare aria-hidden className="h-4 w-4 text-neutral-500" />
          {THEMES_WORDS.title}
        </h2>
        {view.at ? (
          <span className="text-xs text-neutral-500">
            {THEMES_WORDS.from(view.chatsRead)} · updated {ago(view.at)}
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-neutral-500">{THEMES_WORDS.note}</p>
      {view.themes.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-300">{view.at ? THEMES_WORDS.none(view.toNext) : THEMES_WORDS.empty(view.toNext)}</p>
      ) : (
        <ul className="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
          {view.themes.map((t) => {
            const isOpen = open === t.id;
            const o = opened[t.id];
            const row = (
              <>
                <span className="min-w-0 flex-1 truncate text-sm">{t.label}</span>
                <span aria-hidden className="hidden h-1.5 w-32 shrink-0 overflow-hidden rounded-full bg-neutral-200 sm:block dark:bg-neutral-800">
                  <span className="block h-full rounded-full bg-blue-600 dark:bg-blue-400" style={{ width: `${Math.round((t.count / top) * 100)}%` }} />
                </span>
                <span className="w-10 shrink-0 text-right text-sm tabular-nums text-neutral-600 dark:text-neutral-300">{t.count}</span>
              </>
            );
            return (
              <li key={t.id} className="py-2">
                {canOpen ? (
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 text-left"
                    aria-expanded={isOpen}
                    aria-controls={`theme-${t.id}`}
                    onClick={() => toggle(t.id)}
                  >
                    {row}
                    {isOpen ? <ChevronUp aria-hidden className="h-4 w-4 shrink-0 text-neutral-500" /> : <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-neutral-500" />}
                  </button>
                ) : (
                  <div className="flex items-center gap-3">{row}</div>
                )}
                {canOpen && isOpen ? (
                  <div id={`theme-${t.id}`} className="mt-2 border-l-2 border-neutral-200 pl-3 text-sm dark:border-neutral-700">
                    {!o && busy ? <span className="text-neutral-500">Loading…</span> : null}
                    {o ? (
                      <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                        {o.people.map((p, i) => (
                          <span key={`${p.href ?? p.name}-${i}`}>
                            {p.href ? (
                              <Link href={p.href} className="underline underline-offset-2">
                                {p.name}
                              </Link>
                            ) : (
                              p.name
                            )}
                            <span className="text-neutral-500"> · {day(p.at)}</span>
                          </span>
                        ))}
                        {!o.all && o.count > o.people.length ? (
                          <button type="button" className="text-blue-700 underline-offset-2 hover:underline disabled:opacity-60 dark:text-blue-300" disabled={busy} onClick={() => void load(t.id, true)}>
                            {THEMES_WORDS.showAll(o.count)}
                          </button>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
