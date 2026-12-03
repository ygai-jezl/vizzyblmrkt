"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/components/admin/connect/api";
import { Badge, Banner, Button, inputClass } from "@/components/admin/connect/ui";
import { BRAND_KIT_PUBLISHERS_ROUTE } from "@/lib/content/brandKit";
import { PUBLISHER_LIMITS } from "@/lib/types/publisher";
import type { WatchSource } from "@/lib/plans/limits";
import type { PublisherDetail, PublisherSummary } from "@/lib/publishers/view";
import type { SuggestionView } from "@/lib/types/pressSignals";
import { monthLine, namesLine, publisherErrorText, readsMonthText, unsortableText, watchedCountText, watchFullText } from "@/lib/publishers/words";
import { SuggestedPublishers } from "./SuggestedPublishers";

export { monthLine };

/**
 * Brand › Who we watch › Publishers (PUBLISHERS_ENABLED): Watch a big independent site in your
 * field by its address (a site, a section or a feed), and the publishers already watched, each
 * with this month's posts and how many are on your subjects. Kept apart from competitors: nothing
 * here goes on the brand map. Members read; admins watch, try again and open one to change it.
 * With publisher reads (PUBLISHER_ARTICLES_ENABLED): the brand's reads this month against its plan's,
 * and each publisher's articles read, how often they name you and the competitors they name most.
 * With PUBLISHER_SUGGEST_ENABLED (`suggest`), the Suggested section below the list (SuggestedPublishers).
 */

const LIST = "/api/admin/brand-kit/publishers";
/** Looks taken while a publisher finds its feed: every 15 seconds for about four minutes. */
const LIGHT_POLLS = 16;

export function shortDay(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function statusTone(p: Pick<PublisherSummary, "status">): "neutral" | "green" | "amber" | "red" {
  if (p.status === "watching") return "green";
  if (p.status === "needs_you") return "red";
  return p.status === "paused" ? "neutral" : "amber";
}

export function PublishersPage({
  initial,
  canEdit,
  watchLimit = { limit: PUBLISHER_LIMITS.MAX_PER_BRAND, from: "default" },
  signalLine = null,
  reads: initialReads = null,
  suggest = false,
  initialSuggestions = null,
}: {
  /** The list as the server read it; null to read it here (the page opened on another tab). */
  initial: PublisherSummary[] | null;
  canEdit: boolean;
  watchLimit?: { limit: number; from: WatchSource };
  /** With watch limits, on a plan that watches fewer than the press signals need: the one line that says so. */
  signalLine?: string | null;
  /** With publisher reads on: the brand's reads this month against its plan's. */
  reads?: { used: number; limit: number } | null;
  /** Suggested publishers are on (isPublisherSuggestEnabled(), from the server). */
  suggest?: boolean;
  /** The suggestions as the server read them; null to read them here. */
  initialSuggestions?: SuggestionView[] | null;
}) {
  const [loaded, setLoaded] = useState<PublisherSummary[] | null>(initial);
  const [reads, setReads] = useState(initialReads);
  const list = loaded ?? [];
  const setList = (next: (all: PublisherSummary[]) => PublisherSummary[]) => setLoaded((all) => next(all ?? []));
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const polls = useRef(0);

  // Opened on another tab: read the list now (this month's counters, no posts).
  useEffect(() => {
    if (initial !== null) return;
    let cancelled = false;
    void api<{ publishers?: PublisherSummary[]; reads?: { used: number; limit: number } }>(LIST).then((r) => {
      if (cancelled) return;
      if (r.ok && r.data.publishers) {
        setLoaded(r.data.publishers);
        setReads(r.data.reads ?? null);
      } else setError(publisherErrorText(r.data));
    });
    return () => {
      cancelled = true;
    };
  }, [initial]);

  // While a publisher is still finding its feed (the scheduled job carries it on), look at where it
  // stands now and then: statuses only, no days read, and for a few minutes at most.
  const finding = list.some((p) => p.status === "finding");
  useEffect(() => {
    if (!finding || polls.current >= LIGHT_POLLS) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      polls.current += 1;
      const r = await api<{ publishers?: PublisherSummary[] }>(`${LIST}?light=1`);
      if (cancelled || !r.ok || !r.data.publishers) return;
      const now = new Map(r.data.publishers.map((p) => [p.id, p]));
      // One found its feed (or needs you) meanwhile: read the whole list once, so its numbers show.
      if ((loaded ?? []).some((p) => now.has(p.id) && now.get(p.id)!.status !== p.status)) {
        const full = await api<{ publishers?: PublisherSummary[] }>(LIST);
        if (!cancelled && full.ok && full.data.publishers) setLoaded(full.data.publishers);
        return;
      }
      // Keep this month's numbers as they were read; take the rest as it stands.
      setLoaded((all) =>
        (all ?? []).map((p) =>
          now.has(p.id) ? { ...now.get(p.id)!, postsThisMonth: p.postsThisMonth, onSubjectsThisMonth: p.onSubjectsThisMonth, pendingThisMonth: p.pendingThisMonth, articles: p.articles } : p,
        ),
      );
    }, 15_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [finding, loaded]);

  const full = list.length >= Math.min(watchLimit.limit, PUBLISHER_LIMITS.MAX_PER_BRAND);
  const counted = watchedCountText(list.length, watchLimit.limit, watchLimit.from);

  async function watch() {
    setBusy("watch");
    setError(null);
    const r = await api<{ publisher?: PublisherDetail }>(LIST, { method: "POST", body: JSON.stringify({ address, ...(name.trim() ? { name: name.trim() } : {}) }) });
    setBusy(null);
    if (!r.ok || !r.data.publisher) return setError(publisherErrorText(r.data));
    const added = r.data.publisher;
    setList((all) => [...all, added]);
    // A new one may be finding its feed: look again for the full few minutes.
    polls.current = 0;
    setAddress("");
    setName("");
  }

  async function retry(id: string) {
    setBusy(id);
    setError(null);
    const r = await api<{ publisher?: PublisherDetail }>(`${LIST}/${id}`, { method: "POST", body: JSON.stringify({ action: "retry" }) });
    setBusy(null);
    if (!r.ok || !r.data.publisher) return setError(publisherErrorText(r.data));
    const next = r.data.publisher;
    setList((all) => all.map((p) => (p.id === id ? next : p)));
  }

  return (
    <div className="space-y-5">
      {canEdit ? (
        <form
          className="space-y-3 rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950"
          onSubmit={(e) => {
            e.preventDefault();
            void watch();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[2fr_1.4fr_auto] sm:items-end">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">Its address</span>
              <input
                className={inputClass}
                value={address}
                placeholder="health-desk.example/running"
                inputMode="url"
                autoComplete="off"
                maxLength={PUBLISHER_LIMITS.MAX_ADDRESS}
                disabled={busy !== null || full}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">Name (optional)</span>
              <input className={inputClass} value={name} maxLength={PUBLISHER_LIMITS.MAX_NAME} disabled={busy !== null || full} onChange={(e) => setName(e.target.value)} />
            </label>
            <Button tone="primary" type="submit" disabled={busy !== null || full || !address.trim()}>
              {busy === "watch" ? "Starting…" : "Watch"}
            </Button>
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {full
              ? watchFullText(list.length, watchLimit.limit, watchLimit.from)
              : "Give the address of a site in your field, one of its sections, or its feed. We find its feed, read it every day and count the posts on your subjects. Publishers stay apart from your competitors and never go on your brand map."}
          </p>
        </form>
      ) : null}
      {error ? <Banner tone="err">{error}</Banner> : null}

      {counted || signalLine || reads ? (
        <div className="space-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
          {counted ? <p>{counted}</p> : null}
          {reads ? <p>{readsMonthText(reads.used, reads.limit)}</p> : null}
          {signalLine ? <p>{signalLine}</p> : null}
        </div>
      ) : null}

      {loaded === null && !error ? (
        <p className="text-sm text-neutral-500">Loading publishers…</p>
      ) : list.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500 dark:border-neutral-700">
          No publishers yet. {canEdit ? "Type a publisher's address above and press Watch." : "An admin can add one."}
        </p>
      ) : (
        <ul className="space-y-3">
          {list.map((p) => (
            <li key={p.id} className="rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{p.name}</p>
                  <p className="break-all text-xs text-neutral-500">{p.address}</p>
                </div>
                <span className="flex items-center gap-1.5">
                  {p.learning ? <Badge tone="amber">{p.learning}</Badge> : null}
                  <Badge tone={statusTone(p)}>{p.statusText}</Badge>
                </span>
              </div>
              {p.status === "watching" || p.postsThisMonth ? <p className="mt-2 text-sm">{monthLine({ ...p, readThisMonth: p.articles?.read })}</p> : null}
              {p.articles?.read ? <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">{namesLine(p.articles.namesYou, p.articles.competitors)}</p> : null}
              {unsortableText(p.unsortable) ? <p className="mt-1 text-xs text-neutral-500">{unsortableText(p.unsortable)}</p> : null}
              {p.problem === "check_failed" && p.problemText ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{p.problemText}</p> : null}
              {p.status === "needs_you" && p.problemText ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-400">
                  <span>{p.problemText}</span>
                  {canEdit ? (
                    <Button disabled={busy !== null} onClick={() => void retry(p.id)}>
                      {busy === p.id ? "Trying…" : "Try again"}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                <span>
                  {p.readThroughGoogle ? `${p.readThroughGoogle} · ` : ""}
                  {p.lastCheckAt ? `Last checked ${shortDay(p.lastCheckAt)}` : p.status === "finding" ? "Finding its feed" : "Not checked yet"}
                </span>
                <Link
                  href={`${BRAND_KIT_PUBLISHERS_ROUTE}/${p.id}`}
                  className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-900"
                >
                  Open
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      {suggest ? (
        <SuggestedPublishers
          initial={initialSuggestions}
          canEdit={canEdit}
          onWatched={(added) => {
            setList((all) => [...all, added]);
            // A new one may be finding its feed: look again for the full few minutes.
            polls.current = 0;
          }}
        />
      ) : null}
    </div>
  );
}
