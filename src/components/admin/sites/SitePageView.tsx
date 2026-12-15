"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { SitePageView as View } from "@/lib/sites/pages/admin";
import type { PageCheck } from "@/lib/types/sitePage";
import { SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { Badge, Banner, Button, Section } from "../connect/ui";
import { sitePageError } from "./SitePageCard";

type Dialog = { kind: "publish" } | { kind: "restore"; version: number } | null;

/** A finding's row: what it says, and whether it stops Publish. */
function CheckRow({ check }: { check: PageCheck }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <Badge tone={check.stops ? "red" : "amber"}>{check.stops ? SITE_PAGE_WORDS.stops : SITE_PAGE_WORDS.advice}</Badge>
      <span>{check.message}</span>
    </li>
  );
}

/** A version's day, as the list shows it. */
export function versionDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

/**
 * An idea's page (SITES_EDITOR_ENABLED): the draft drawn in its look (by the server, passed in as
 * `drawn`), the checks, Publish with what it changes, Preview, and Versions with Restore. Admins
 * publish and restore; members look. A 409 says someone published since, and nothing is overwritten.
 */
export function SitePageView({
  initial,
  drawn,
  one,
  canEdit,
  address,
  previewUrl,
}: {
  initial: View;
  drawn: ReactNode;
  one: string;
  canEdit: boolean;
  address: string;
  previewUrl: string;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const api = `/api/admin/campaigns/${encodeURIComponent(view.campaignId)}/site-page`;
  const stops = view.checks.some((c) => c.stops);
  const locked = busy || view.takenDown;
  const next = (view.liveVersion ?? 0) + 1;

  async function send(path: string, body: unknown, done: (n: number) => string) {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    const res = await fetch(`${api}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; page?: View; version?: number; checks?: PageCheck[] } | null;
    setBusy(false);
    setDialog(null);
    if (res?.ok && out?.page && out.version) {
      setView(out.page);
      setNotice(done(out.version));
      router.refresh();
      return;
    }
    if (out?.error === "checks_failed" && out.checks) setView((v) => ({ ...v, checks: out.checks! }));
    setProblem(sitePageError(out?.error, one));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">{SITE_PAGE_WORDS.viewTitle}</h2>
          <p className="text-sm text-neutral-500">{sitePageLine(SITE_PAGE_WORDS.viewIntro, { one })}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Badge tone={view.liveVersion ? "green" : "neutral"}>{view.liveVersion ? sitePageLine(SITE_PAGE_WORDS.live, { n: view.liveVersion }) : SITE_PAGE_WORDS.notLive}</Badge>
            {view.liveVersion && view.draftChanged ? <Badge tone="amber">{SITE_PAGE_WORDS.draftChanged}</Badge> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={previewUrl} target="_blank" rel="noopener" className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900">
            {SITE_PAGE_WORDS.preview}
          </a>
          {canEdit ? (
            <Button tone="primary" disabled={locked || stops} onClick={() => setDialog({ kind: "publish" })}>
              {SITE_PAGE_WORDS.publish}
            </Button>
          ) : null}
        </div>
      </div>

      {!canEdit ? <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.memberNote}</p> : null}
      {view.takenDown ? <Banner tone="err">{SITE_PAGE_WORDS.takenDown}</Banner> : null}
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      {problem ? <Banner tone="err">{problem}</Banner> : null}

      {dialog?.kind === "publish" ? (
        <div role="dialog" aria-labelledby="publish-title" className="space-y-2 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
          <h3 id="publish-title" className="text-sm font-semibold">
            {sitePageLine(SITE_PAGE_WORDS.publishTitle, { n: next })}
          </h3>
          <p className="text-sm">{sitePageLine(SITE_PAGE_WORDS.publishLine, { address })}</p>
          {!view.liveVersion ? <p className="text-sm">{SITE_PAGE_WORDS.publishFirst}</p> : null}
          {view.exploring ? <p className="text-sm">{sitePageLine(SITE_PAGE_WORDS.publishTesting, { one })}</p> : null}
          <div className="flex gap-2 pt-1">
            <Button tone="primary" disabled={busy} onClick={() => send("publish", { expectVersion: view.liveVersion ?? 0 }, (n) => sitePageLine(SITE_PAGE_WORDS.published, { n }))}>
              {busy ? SITE_PAGE_WORDS.publishing : SITE_PAGE_WORDS.publish}
            </Button>
            <Button onClick={() => setDialog(null)}>{SITE_PAGE_WORDS.cancel}</Button>
          </div>
        </div>
      ) : null}

      <Section title={SITE_PAGE_WORDS.checks}>
        {view.checks.length === 0 ? (
          <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.checksNone}</p>
        ) : (
          <ul className="space-y-2">
            {view.checks.map((c, i) => (
              <CheckRow key={`${c.code}-${i}`} check={c} />
            ))}
          </ul>
        )}
      </Section>

      <div {...({ inert: "" } as Record<string, string>)} aria-hidden="true" className="max-h-[720px] overflow-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
        {drawn}
      </div>

      <Section title={SITE_PAGE_WORDS.versions}>
        {view.versions.length === 0 ? (
          <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.versionsNone}</p>
        ) : (
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {view.versions.map((v) => (
              <li key={v.number} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {sitePageLine(SITE_PAGE_WORDS.versionLine, { n: v.number })} · {versionDay(v.publishedAt)}
                  {v.restoredFrom ? ` · ${sitePageLine(SITE_PAGE_WORDS.restoredFrom, { n: v.restoredFrom })}` : ""}
                </span>
                {v.number === view.liveVersion ? (
                  <Badge tone="green">{SITE_PAGE_WORDS.liveBadge}</Badge>
                ) : canEdit ? (
                  <Button disabled={locked} onClick={() => setDialog({ kind: "restore", version: v.number })}>
                    {SITE_PAGE_WORDS.restore}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {dialog?.kind === "restore" ? (
          <div role="dialog" aria-labelledby="restore-title" className="mt-3 space-y-2 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
            <h3 id="restore-title" className="text-sm font-semibold">
              {sitePageLine(SITE_PAGE_WORDS.restoreTitle, { n: dialog.version })}
            </h3>
            <p className="text-sm">{SITE_PAGE_WORDS.restoreLine}</p>
            <div className="flex gap-2 pt-1">
              <Button tone="primary" disabled={busy} onClick={() => send("restore", { version: dialog.version, expectVersion: view.liveVersion ?? 0 }, (n) => sitePageLine(SITE_PAGE_WORDS.restored, { n }))}>
                {SITE_PAGE_WORDS.restore}
              </Button>
              <Button onClick={() => setDialog(null)}>{SITE_PAGE_WORDS.cancel}</Button>
            </div>
          </div>
        ) : null}
      </Section>
    </div>
  );
}
