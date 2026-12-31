import Link from "next/link";
import { requireAdminContext } from "@/lib/auth/session";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { isInvitesEnabled, isInvitesUiEnabled } from "@/lib/invites/flags";
import { isContentSteeringUiEnabled } from "@/lib/content/brandKit";
import { isLinkTagsEnabled, linkTagsOn } from "@/lib/linkTags/flags";
import { nameLinkCodes } from "@/lib/linkTags/names";
import { isBrandResultEnabled } from "@/lib/results/flags";
import { getTenantById } from "@/lib/tenant";
import { loadInsightsOverview, sourcesNote, type SignupSources } from "@/lib/insights/overview";
import { WeeklyBars } from "@/components/admin/charts/WeeklyBars";
import { LaunchFunnel } from "@/components/admin/invites/LaunchFunnel";
import { LinkTagsTick } from "./LinkTagsTick";
import { Card, RoadmapCard, Tiles, pct } from "./parts";
import { ResultSection } from "./ResultSection";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";

/** Signups by source as labelled rows (one series: each row names itself). */
export function SourceList({ sources }: { sources: SignupSources }) {
  if (sources.rows.length === 0) return <p className="text-sm text-neutral-500">No signups in the last 30 days.</p>;
  const max = Math.max(1, ...sources.rows.map((r) => r.count));
  return (
    <ul className="space-y-1.5" aria-label="Signups by source">
      {sources.rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[9.5rem_1fr_3rem] items-center gap-2 text-xs" title={`${r.label}: ${r.count}`}>
          <span className="truncate text-neutral-600 dark:text-neutral-300">
            {r.label}
            {r.content ? <span className="ml-1 text-neutral-400">· content</span> : null}
          </span>
          <span className="h-3 rounded bg-neutral-100 dark:bg-neutral-900" aria-hidden>
            <span className="block h-3 rounded bg-blue-600 dark:bg-blue-500" style={{ width: `${(r.count / max) * 100}%` }} />
          </span>
          <span className="text-right tabular-nums">{r.count.toLocaleString("en-GB")}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Insights › Overview (nav v2 phase 4). `changingNumber`: an admin asked to change the brand's one
 * number (BRAND_RESULT_ENABLED), which its section at the top answers.
 */
export async function InsightsOverviewSection({ changingNumber = false }: { changingNumber?: boolean } = {}) {
  const ctx = await requireAdminContext();
  const invites = isInvitesUiEnabled() && isInvitesEnabled();
  const o = await loadInsightsOverview(ctx, { lifecycle: isLifecycleEnabled(), invites });
  // With LINK_TAGS_ENABLED, by the link each came by: one YouGrow tagged is named after what it was in.
  const tagging = isLinkTagsEnabled();
  const topContent = tagging ? await nameLinkCodes(ctx, (o.sources.links ?? []).slice(0, 3)) : o.sources.contentCampaigns.slice(0, 3);
  const results = isBrandResultEnabled();
  // The brand's tick and its one number. A brand that couldn't be read is null, never "not ticked".
  const tenant = tagging || results ? await getTenantById(ctx.tenantId).catch(() => null) : null;
  const w = ideaWord(isIdeaWordsEnabled());

  return (
    <div className="space-y-6">
      {results ? <ResultSection ctx={ctx} tenant={tenant} changing={changingNumber} /> : null}
      <Tiles tiles={o.tiles} />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <WeeklyBars title={`Signups per week, all ${w.many}`} unit="signups" points={o.weeks.map((w) => ({ start: w.start, value: w.signups }))} />
        </section>
        <Card title="Where signups come from" note={sourcesNote(o.sources)}>
          <SourceList sources={o.sources} />
        </Card>
      </div>
      <Card title="What's working">
        <ul className="space-y-2 text-sm">
          <li>
            <span className="font-medium">Content that brings signups: </span>
            {topContent.length ? (
              topContent.map((c, i) => (
                <span key={c.value}>
                  {i > 0 ? ", " : ""}
                  {c.label ?? `“${c.value}”`} ({c.count.toLocaleString("en-GB")})
                </span>
              ))
            ) : tagging ? (
              <span className="text-neutral-500">
                {o.sources.basis === "none" ? "not available right now." : "no signups from a tagged post or email in the last 30 days."}
              </span>
            ) : (
              <span className="text-neutral-500">
                none tagged yet. Add <code className="text-xs">utm_campaign</code> to the links in your posts and newsletters to see which ones work.
              </span>
            )}
            {/* With one number on, the tick is up there with it. */}
            {tagging && !results ? <LinkTagsTick on={tenant ? linkTagsOn(tenant) : null} isAdmin={ctx.role === "admin"} /> : null}
          </li>
          <li>
            <span className="font-medium">Best email by clicks: </span>
            {o.bestEmail ? (
              <span>
                {o.bestEmail.name} · {pct(o.bestEmail.clickRate)} clicked ({o.bestEmail.sends.toLocaleString("en-GB")} sent, last 30 days)
              </span>
            ) : (
              <span className="text-neutral-500">not enough sends yet (an email needs 50).</span>
            )}
          </li>
          {isContentSteeringUiEnabled() ? (
            <li>
              <Link href="/admin/brand-kit/steering" className="font-medium text-blue-700 hover:underline dark:text-blue-300">
                What&rsquo;s working in your content posts →
              </Link>
            </li>
          ) : null}
        </ul>
      </Card>
      {o.funnel ? (
        <Card title="From waitlist to product" note={`every ${w.one}`}>
          <LaunchFunnel funnel={o.funnel} />
        </Card>
      ) : null}
      <RoadmapCard />
    </div>
  );
}
