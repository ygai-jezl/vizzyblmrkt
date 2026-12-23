"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { NewsletterView } from "@/lib/newsletter/adminApi";
import { reachOf, sectionChips } from "@/lib/newsletter/form";
import { CARD_WORDS, SETTINGS_WORDS, newsletterError } from "@/lib/newsletter/words";

/**
 * The brand's newsletter on Content (NEWSLETTER_ONE_PER_BRAND_ENABLED; Work task 57). With one:
 * who it reaches, its sections, and the ways into it and its Settings. With none: make it, or pick
 * the programme that already holds newsletter issues (asked once, a person confirms).
 */
export function NewsletterCard({ canEdit, phase3 }: { canEdit: boolean; phase3: boolean }) {
  const router = useRouter();
  const [view, setView] = useState<NewsletterView | null>(null);
  const [failed, setFailed] = useState(false);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/newsletter", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const v = (await res.json()) as NewsletterView;
        if (!live) return;
        setView(v);
        setName(v.defaultName);
        setPicked(v.pick?.suggested ?? v.pick?.programmes[0]?.id ?? "");
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  async function writeIssue() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/newsletter/issue", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { error?: string; href?: string };
      if (!res.ok || !d.href) {
        setError(newsletterError(d.error));
        setBusy(false);
        return;
      }
      router.push(d.href);
    } catch {
      setError(newsletterError(undefined));
      setBusy(false);
    }
  }

  async function make(body: { kind: "new"; name: string } | { kind: "pick"; workspaceId: string }) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string; newsletter?: NewsletterView["newsletter"] };
      if (!res.ok || !d.newsletter) {
        setError(newsletterError(d.error));
        return;
      }
      setView((v) => (v ? { ...v, newsletter: d.newsletter!, pick: null } : v));
      router.refresh();
    } catch {
      setError(newsletterError(undefined));
    } finally {
      setBusy(false);
    }
  }

  if (failed) {
    return <p className="text-sm text-neutral-500">{SETTINGS_WORDS.loadFailed}</p>;
  }

  const box = "space-y-3 rounded-md border border-neutral-300 p-4 dark:border-neutral-700";

  if (!view) {
    return (
      <section aria-label={CARD_WORDS.badge} aria-busy="true" className={box}>
        <div className="h-4 w-40 animate-pulse rounded bg-neutral-100 dark:bg-neutral-800" />
        <div className="h-3 w-64 animate-pulse rounded bg-neutral-100 dark:bg-neutral-800" />
      </section>
    );
  }

  const nl = view.newsletter;
  if (nl) {
    const reach = reachOf(nl.settings.lists, view.launches);
    const chips = sectionChips(nl.settings, view.products);
    const home = phase3 ? `/admin/workspace/${nl.id}` : `/admin/workspace/${nl.id}/curate`;
    return (
      <section aria-label={CARD_WORDS.badge} className={box}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{nl.name}</h2>
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                {CARD_WORDS.badge}
              </span>
            </div>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {CARD_WORDS.reach(reach.listCount, view.counts.ok ? reach.people : null)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={writeIssue}
              disabled={busy}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
            >
              {busy ? CARD_WORDS.writing : CARD_WORDS.write}
            </button>
            <Link
              href={home}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
            >
              {CARD_WORDS.open}
            </Link>
            <Link
              href={`/admin/workspace/${nl.id}/settings`}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
            >
              {CARD_WORDS.settings}
            </Link>
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        ) : null}
        {chips.length ? (
          <ul className="flex flex-wrap gap-2 text-xs">
            {chips.map((c) => (
              <li key={c} className="rounded-md bg-neutral-100 px-2 py-1 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
                {c}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  }

  const pick = view.pick;
  const chosen = pick?.programmes.find((p) => p.id === picked) ?? pick?.programmes[0];
  return (
    <section aria-label={CARD_WORDS.badge} className={box}>
      {pick && chosen ? (
        <>
          <div className="space-y-1">
            <h2 className="text-base font-semibold">{CARD_WORDS.pickTitle}</h2>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">{CARD_WORDS.pickLine(chosen.name)}</p>
          </div>
          {pick.programmes.length > 1 ? (
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{CARD_WORDS.pickChoose}</span>
              <select
                value={chosen.id}
                onChange={(e) => setPicked(e.target.value)}
                disabled={!canEdit || busy}
                className="block w-full max-w-sm rounded-md border border-neutral-300 bg-white px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900"
              >
                {pick.programmes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({CARD_WORDS.pickIssues(p.newsletterHubs)})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canEdit || busy}
              onClick={() => make({ kind: "pick", workspaceId: chosen.id })}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
            >
              {CARD_WORDS.pickButton}
            </button>
            <button
              type="button"
              disabled={!canEdit || busy}
              onClick={() => make({ kind: "new", name: view.defaultName })}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
            >
              {CARD_WORDS.pickNew}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1">
            <h2 className="text-base font-semibold">{CARD_WORDS.makeTitle}</h2>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">{CARD_WORDS.makeLine}</p>
          </div>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void make({ kind: "new", name: name.trim() || view.defaultName });
            }}
          >
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{CARD_WORDS.makeName}</span>
              <input
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                disabled={!canEdit || busy}
                className="w-64 rounded-md border border-neutral-300 bg-white px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900"
              />
            </label>
            <button
              type="submit"
              disabled={!canEdit || busy}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
            >
              {CARD_WORDS.makeButton}
            </button>
          </form>
        </>
      )}
      {!canEdit ? <p className="text-xs text-neutral-500">{CARD_WORDS.memberOnly}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
