import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireAdminContext } from "@/lib/auth/session";
import { BRAND_KIT_COMPETITORS_ROUTE, BRAND_KIT_ROUTE } from "@/lib/content/brandKit";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isCompetitorArticlesEnabled, isCompetitorsEnabled } from "@/lib/competitors/flags";
import { competitorsWatchedLimit, listCompetitors, onBrandMap, unseenChanges } from "@/lib/competitors/store";
import { summaryOf } from "@/lib/competitors/view";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { competitorsDoor } from "@/lib/brandStrategy/adminApi";
import { COMPETITOR_LIMITS } from "@/lib/types/competitor";
import { CompetitorsPage } from "@/components/admin/brand-kit/CompetitorsPage";
import { PublishersPage } from "@/components/admin/brand-kit/PublishersPage";
import { WhoWeWatchTabs } from "@/components/admin/brand-kit/WhoWeWatchTabs";
import { watchTabOf } from "@/components/admin/brand-kit/watchTab";
import { isPublisherArticlesEnabled, isPublisherSuggestEnabled, isPublishersEnabled } from "@/lib/publishers/flags";
import { suggestionsForScreen } from "@/lib/publishers/pressSignals";
import type { SuggestionView } from "@/lib/types/pressSignals";
import { publisherArticlesOn, publisherReadsMonth, publisherSummaries } from "@/lib/publishers/read";
import { listPublishers, publishersWatchedLimit } from "@/lib/publishers/store";
import { signalNeedsText } from "@/lib/publishers/words";
import { isWatchLimitsEnabled } from "@/lib/plans/flags";
import type { PublisherSummary } from "@/lib/publishers/view";
import type { WatchSource } from "@/lib/plans/limits";

export const dynamic = "force-dynamic";

/**
 * Brand › Competitors (COMPETITORS_ENABLED): the competitors a brand watches. Members can view
 * them; only admins add one, change one or stop watching. How many it may watch is its own limit,
 * or its plan's with WATCH_LIMITS_ENABLED, else the most any brand may (src/lib/plans/limits.ts).
 *
 * With PUBLISHERS_ENABLED it is Brand › Who we watch, with two tabs (`?tab=publishers`): the
 * competitors as before, and the publishers (src/lib/publishers), kept apart. Off: exactly as before.
 */
export default async function CompetitorsRoute({ searchParams }: { searchParams: Promise<{ name?: string; tab?: string }> }) {
  const ctx = await requireAdminContext();
  if (!isCompetitorsEnabled()) notFound();
  const included = await brandCanUse(ctx, "competitors");
  const { list, door } = included
    ? await (async () => {
        const competitors = await listCompetitors(ctx);
        // Joined to the strategy (STRATEGY_COMPETITORS_ENABLED): the finder's suggestions and Find competitors here too.
        const [changes, mapped, joined] = await Promise.all([unseenChanges(ctx), onBrandMap(ctx, competitors), competitorsDoor(ctx, competitors).catch(() => null)]);
        return { list: competitors.map((c) => summaryOf(c, changes, mapped.has(c.id))), door: joined };
      })().catch((err) => {
        console.error("[competitors] read failed", err);
        return { list: [], door: null };
      })
    : { list: [], door: null };
  const watchLimit = included ? await competitorsWatchedLimit(ctx).catch(() => undefined) : undefined;
  const coverage = included && isCompetitorArticlesEnabled() && (await brandCanUse(ctx, "competitor_articles"));
  const asked = await searchParams;
  const prefill = (asked.name ?? "").replace(/[\r\n]/g, " ").trim().slice(0, COMPETITOR_LIMITS.MAX_NAME);
  const publishersOn = isPublishersEnabled();
  const pub = publishersOn ? await publishersTab(ctx, watchTabOf(asked.tab) === "publishers") : null;

  const competitorsPanel = included ? (
    <CompetitorsPage initial={list} canEdit={ctx.role === "admin"} prefillName={prefill} door={door} watchLimit={watchLimit} />
  ) : (
    <NotIncluded what="Competitors" />
  );

  return (
    <div className="space-y-5">
      <div>
        <Link
          href={BRAND_KIT_ROUTE}
          className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
        >
          <ChevronLeft size={14} /> {isNavV2Phase3Enabled() ? "Brand" : "Brand Kit"}
        </Link>
        <h1 className="mt-1 text-lg font-semibold">{publishersOn ? "Who we watch" : "Competitors"}</h1>
        <p className="max-w-2xl text-sm text-neutral-500 dark:text-neutral-400">
          {publishersOn
            ? "Watch the businesses you compete with, and the big independent sites that write about your field. Each list is kept apart from the other."
            : "Watch the businesses you compete with. We learn how their website is built, then tell you when they publish something new or change their site."}
        </p>
        {coverage ? (
          <Link href={`${BRAND_KIT_COMPETITORS_ROUTE}/coverage`} className="mt-2 inline-block text-sm font-medium text-blue-600 hover:underline dark:text-blue-400">
            What they write about
          </Link>
        ) : null}
      </div>
      {pub ? (
        <WhoWeWatchTabs
          initialTab={asked.tab}
          counts={{ competitors: included ? list.length : null, publishers: pub.included ? pub.count : null }}
          competitors={competitorsPanel}
          publishers={
            pub.included ? (
              <PublishersPage
                initial={pub.list}
                canEdit={ctx.role === "admin"}
                watchLimit={pub.watchLimit}
                signalLine={pub.signalLine}
                reads={pub.reads}
                suggest={pub.suggest}
                initialSuggestions={pub.suggestions}
              />
            ) : (
              <NotIncluded what="Publishers" />
            )
          }
        />
      ) : (
        competitorsPanel
      )}
    </div>
  );
}

function NotIncluded({ what }: { what: string }) {
  return (
    <p className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">
      {what} isn&rsquo;t included for this brand.
    </p>
  );
}

/**
 * The Publishers tab's data (PUBLISHERS_ENABLED): the brand's watched limit and, with the watch
 * limits on, the line saying how many publishers the press signals need when the plan watches
 * fewer. Opened on Publishers, the list with this month's numbers (day counters only); opened on
 * Competitors, only how many it watches, so no publisher day is read (the tab reads its list once
 * it is opened). With publisher reads (PUBLISHER_ARTICLES_ENABLED), opened on Publishers, the
 * brand's reads this month against its plan's too. With PUBLISHER_SUGGEST_ENABLED, opened on
 * Publishers, its suggestions too (the section reads them itself otherwise).
 */
async function publishersTab(
  ctx: Awaited<ReturnType<typeof requireAdminContext>>,
  open: boolean,
): Promise<{
  included: boolean;
  list: PublisherSummary[] | null;
  count: number;
  watchLimit: { limit: number; from: WatchSource } | undefined;
  signalLine: string | null;
  reads: { used: number; limit: number } | null;
  suggest: boolean;
  suggestions: SuggestionView[] | null;
}> {
  const included = await brandCanUse(ctx, "publishers");
  const suggest = included && isPublisherSuggestEnabled();
  if (!included) return { included, list: [], count: 0, watchLimit: undefined, signalLine: null, reads: null, suggest, suggestions: null };
  // Read beside the list; a failed read leaves the section to read them itself.
  const suggesting = suggest && open ? suggestionsForScreen(ctx).catch(() => null) : Promise.resolve(null);
  const articles = open && isPublisherArticlesEnabled() && (await publisherArticlesOn(ctx));
  const [list, count, watchLimit, reads] = await Promise.all([
    open
      ? (articles ? publisherSummaries(ctx, {}, { articles }) : publisherSummaries(ctx)).catch((err) => {
          console.error("[publishers] read failed", err);
          return [] as PublisherSummary[];
        })
      : Promise.resolve(null),
    open ? Promise.resolve(0) : listPublishers(ctx).then((l) => l.length).catch(() => 0),
    publishersWatchedLimit(ctx).catch(() => undefined),
    articles ? publisherReadsMonth(ctx).catch(() => null) : Promise.resolve(null),
  ]);
  const signalLine = watchLimit && isWatchLimitsEnabled() ? signalNeedsText(watchLimit.limit, watchLimit.from) : null;
  const suggestions = await suggesting;
  return { included, list, count: list ? list.length : count, watchLimit, signalLine, reads, suggest, suggestions };
}
