"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Banner, Button, CopyField, Section } from "../connect/ui";
import { DraftSaved } from "./DraftSaved";
import { SITE_CANVAS_WORDS, SITE_PAGE_ERRORS, SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { canvasHref } from "@/lib/sites/canvas";
import { WAY_IN_WORDS } from "@/lib/sites/vizzy/words";
import { useShell } from "../nav/ShellProvider";

/** What a refused change says, by the API's reason. */
export function sitePageError(code: unknown, one: string): string {
  const text = typeof code === "string" && code in SITE_PAGE_ERRORS ? SITE_PAGE_ERRORS[code as keyof typeof SITE_PAGE_ERRORS] : SITE_PAGE_ERRORS.failed;
  return sitePageLine(text, { one });
}

/**
 * The page card at the top of an idea's Page & widget tab (SITES_EDITOR_ENABLED): Make a page, free
 * and with no AI, or once there is one, its live version, whether the draft has changes, Open canvas
 * (SITES_CANVAS_ENABLED), Edit page, View it and the address. Members see it; admins make the page.
 */
export function SitePageCard({
  campaignId,
  one,
  canEdit,
  page,
  address,
  notice,
  askVizzy = null,
  canvas = false,
}: {
  campaignId: string;
  one: string;
  canEdit: boolean;
  page: { liveVersion: number | null; draftChanged: boolean; updatedAt: string } | null;
  address: string;
  /** Shown instead of the buttons, such as a take down. */
  notice?: string | null;
  /** Ask Vizzy to write it (VIZZY_SITES_ENABLED, site_build, admins): the idea's name, for the words it asks with. */
  askVizzy?: { idea: string } | null;
  /** The page canvas is on (SITES_CANVAS_ENABLED): Open canvas comes first once there is a page. */
  canvas?: boolean;
}) {
  const router = useRouter();
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const editHref = `/admin/launches/${encodeURIComponent(campaignId)}/page`;

  async function make() {
    setBusy(true);
    setProblem(null);
    const res = await fetch(`/api/admin/campaigns/${encodeURIComponent(campaignId)}/site-page`, { method: "POST" }).catch(() => null);
    if (res && (res.status === 201 || res.status === 409)) {
      router.push(`${editHref}?edit=1`);
      return;
    }
    const body = (await res?.json().catch(() => null)) as { error?: string } | null;
    setProblem(sitePageError(body?.error, one));
    setBusy(false);
  }

  return (
    <Section
      title={SITE_PAGE_WORDS.cardTitle}
      description={sitePageLine(SITE_PAGE_WORDS.cardIntro, { one })}
      actions={
        page ? (
          <div className="flex flex-wrap items-center gap-2">
            {canvas ? (
              <Link href={canvasHref(campaignId, `/admin/launches/${encodeURIComponent(campaignId)}/widget`)} className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200" data-yge-open-canvas="">
                {SITE_CANVAS_WORDS.open}
              </Link>
            ) : null}
            <Link href={canEdit ? `${editHref}?edit=1` : editHref} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900">
              {SITE_PAGE_WORDS.edit}
            </Link>
            {page.liveVersion ? (
              <a href={address} target="_blank" rel="noopener" className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900">
                {SITE_PAGE_WORDS.view}
              </a>
            ) : null}
          </div>
        ) : canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button tone="primary" onClick={make} disabled={busy}>
              {busy ? SITE_PAGE_WORDS.making : SITE_PAGE_WORDS.make}
            </Button>
            {askVizzy && shell && !notice ? (
              <Button onClick={() => shell.ask(WAY_IN_WORDS.ask(askVizzy.idea))} disabled={busy}>
                {WAY_IN_WORDS.button}
              </Button>
            ) : null}
          </div>
        ) : null
      }
    >
      <div className="space-y-3">
        {page ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={page.liveVersion ? "green" : "neutral"}>{page.liveVersion ? sitePageLine(SITE_PAGE_WORDS.live, { n: page.liveVersion }) : SITE_PAGE_WORDS.notLive}</Badge>
            {page.liveVersion && page.draftChanged ? <Badge tone="amber">{SITE_PAGE_WORDS.draftChanged}</Badge> : null}
            <DraftSaved updatedAt={page.updatedAt} />
          </div>
        ) : !canEdit ? (
          <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.memberNote}</p>
        ) : null}
        {notice ? <Banner tone="err">{notice}</Banner> : null}
        {problem ? <Banner tone="err">{problem}</Banner> : null}
        {page?.liveVersion ? <CopyField label={SITE_PAGE_WORDS.address} value={address} /> : null}
      </div>
    </Section>
  );
}
