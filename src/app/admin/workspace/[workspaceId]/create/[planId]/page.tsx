import { notFound, redirect } from "next/navigation";
import { isPageLanguagesEnabled } from "@/lib/i18n/flags";
import Link from "next/link";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant, getTenantById } from "@/lib/tenant";
import { headers } from "next/headers";
import { getContentPlan, listTemplates } from "@/lib/tenant/workspaceContent";
import { isEbookUiEnabled } from "@/lib/content/create/ebook";
import { getPrimaryLogo } from "@/lib/admin/brandLogos";
import { brandLogoAbsoluteUrl } from "@/lib/content/brandKit";
import { platformOrigin } from "@/lib/platform/origin";
import { originFromHeaders } from "@/lib/http/origin";
import { resolveEmailStyle } from "@/lib/email/resolveEmailStyle";
import { resolveFooterBrand } from "@/lib/email/sender";
import { ContentCanvas } from "@/components/admin/workspace/create/ContentCanvas";
import { AutopilotBanner } from "@/components/admin/autopilot/AutopilotBanner";
import { autopilotHolds } from "@/lib/autopilot/planLock";
import { isBlogBarEnabled, isBlogBrandMapEnabled, isBlogEditorialEnabled } from "@/lib/content/blog/flags";
import { outlineOn as brandHasOutlines } from "@/lib/content/blog/articleOutline";
import { figuresForWriting } from "@/lib/brandFigures/forWriting";
import { reviewHolds } from "@/lib/content/blog/refreshHold";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { outlineSkillsChanged } from "@/lib/brandSkills/writers/forPieces";
import { isAiOriginalsEnabled } from "@/lib/content/create/flags";
import { isSeenOn, isSeenQuestionsOn, isSeenRestOn } from "@/lib/content/blog/hubActions";
import { refreshAnswers } from "@/lib/content/blog/seen";
import { askOfPlan, loadArticleMap } from "@/lib/content/blog/mapActions";
import { isBlogDatesEnabled, isBlogFreshnessEnabled, isBlogLiveWatchEnabled, isBlogRefreshEnabled, isBrandMapPagesEnabled, isBrandMapScaleEnabled, isRefreshTheirPointsEnabled } from "@/lib/brandMap/flags";
import { resolveTimezone } from "@/lib/lifecycle/sendWindow";
import { isCompetitorCoverageEnabled } from "@/lib/competitors/flags";
import { isPublisherRefreshEnabled, isPublisherSourcesEnabled } from "@/lib/publishers/flags";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { ISSUES_WORDS } from "@/lib/newsletter/words";
import { isPostPlan } from "@/lib/content/create/ownPost";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { isReleasePlan } from "@/lib/pressReleases/kind";

export const dynamic = "force-dynamic";

/** Canvas for one content workflow — the Architect's graph, filled progressively. */
export default async function ContentPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceId: string; planId: string }>;
  searchParams?: Promise<{ freshness?: string }>;
}) {
  const ctx = await requireAdminContext();
  const { workspaceId, planId } = await params;
  const ws = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!ws) notFound();
  const planRead = getContentPlan(ctx, workspaceId, planId);
  const [plan, templates, emailPreview, brandMap] = await Promise.all([
    planRead,
    listTemplates(ctx, workspaceId),
    // The Email style and footer "sent by" newsletter previews wear, as the send does.
    getTenantById(ctx.tenantId)
      .then((tenant) => ({ style: resolveEmailStyle(tenant), footerBrand: resolveFooterBrand(tenant, null), newsletterId: tenant?.newsletterId ?? null }))
      .catch(() => null),
    // The brand map a blog article is written from: its checklist and markup read it in the
    // browser. Flag off (or none saved): null, and the canvas is as before.
    // At any size, only the part of the map close to this article (read once the plan is).
    isBlogBrandMapEnabled()
      ? (isBrandMapScaleEnabled() ? planRead.then((p) => loadArticleMap(ctx, {}, p ? { ask: askOfPlan(p) } : {})) : loadArticleMap(ctx)).catch(() => null)
      : null,
  ]);
  if (!plan) notFound();
  // A press release has a page of its own, and nothing to lay out on a canvas.
  if (isReleasePlan(plan)) redirect(`/admin/workspace/${workspaceId}/create/${planId}/release`);
  // In the brand's one newsletter the way back is to its Issues (Work task 57).
  const inNewsletter = isOneNewsletterEnabled() && emailPreview?.newsletterId === workspaceId;
  // The answers to a blog article's questions are read live: one given on Brand › What we've seen shows here.
  const shown =
    plan.blog?.seen?.questions?.length && isSeenQuestionsOn()
      ? { ...plan, blog: await refreshAnswers(ctx, plan.blog, {}, `${workspaceId}/${planId}`).catch(() => plan.blog) }
      : plan;
  // True dates (BLOG_DATES_ENABLED): the brand's time zone for an article's date line, copy and markup.
  const datesTimeZone =
    isBlogDatesEnabled() && plan.topology.hubChannel === "blog"
      ? resolveTimezone((await getTenantById(ctx.tenantId).catch(() => null))?.timeZone)
      : undefined;

  // What competitors' articles on a blog article's question cover (COMPETITOR_COVERAGE_ENABLED): only for a
  // brand that has competitor articles. Off: nothing is read.
  const theirCoverageOn =
    isCompetitorCoverageEnabled() && plan.topology.hubChannel === "blog" ? await brandCanUse(ctx, "competitor_articles").catch(() => false) : false;
  // The bar their articles set (CREATE_BLOG_BAR_ENABLED): above what they cover, for the same brands.
  const barOn = theirCoverageOn && isBlogBarEnabled();
  // The article's outline (CREATE_BLOG_OUTLINE_ENABLED), for a brand whose plan has it. Only shown while
  // the autopilot or a refresh review works on the article.
  const outlineOn = plan.topology.hubChannel === "blog" ? await brandHasOutlines(ctx) : false;
  const outlineHeld = outlineOn && (autopilotHolds(plan) || (await reviewHolds(ctx, plan.id)));
  // The brand's own approved figures (BRAND_FIGURES_ENABLED), as an outline points to them: what each says, never its number.
  const ownFigures = outlineOn ? ((await figuresForWriting(ctx))?.figures ?? []).map((f) => ({ key: f.key, text: f.text })) : [];
  // A skill the outline was planned with that has changed or been turned off (BRAND_SKILLS_WRITERS_ENABLED): the box says a new one is made first.
  const outline = outlineOn ? plan.blog?.outline : null;
  const outlineSkillsChangedAt = outline && (await outlineSkillsChanged(ctx, outline)) ? outline.at : undefined;
  // Keep up with them (REFRESH_THEIR_POINTS_ENABLED): a competitor's new points show on the Freshness card only with both grants.
  const theirPointsOn = theirCoverageOn && isRefreshTheirPointsEnabled() ? await brandCanUse(ctx, "article_refresh").catch(() => false) : false;
  // What the press says on a blog article's question (PUBLISHER_SOURCES_ENABLED): only for a brand that has publisher articles.
  const pressOn = isPublisherSourcesEnabled() && plan.topology.hubChannel === "blog" ? await brandCanUse(ctx, "publisher_articles").catch(() => false) : false;
  // Newer sources (PUBLISHER_REFRESH_ENABLED): a newer source the press led to shows on the Freshness card only with both grants.
  const newerSourceOn = pressOn && isPublisherRefreshEnabled() ? await brandCanUse(ctx, "article_refresh").catch(() => false) : false;

  // An eBook that hasn't been finalized (no graph yet) has no canvas to show — send the
  // operator back into the authoring studio to resume (also covers a stale/bookmarked URL).
  if (isEbookUiEnabled() && plan.topology.hubChannel === "ebook" && plan.graph.nodes.length === 0) {
    redirect(`/admin/workspace/${workspaceId}/create/${planId}/ebook`);
  }

  const templateOptions = templates.map((t) => ({
    id: t.id,
    title: t.title,
    channel: t.channel ?? null,
    blockType: t.blockType ?? null,
    tier: t.tier ?? null,
    framework: t.framework ?? null,
  }));

  // The tenant's primary brand logo (ABSOLUTE public URL, so it loads in a real inbox)
  // defaults into new email-layout headers. Fail-soft so a lookup never blocks the canvas.
  // Origin: the platform origin, else the request origin.
  let primaryLogoUrl: string | null = null;
  try {
    const logo = await getPrimaryLogo(ctx);
    if (logo) {
      const origin = platformOrigin() || originFromHeaders(await headers());
      primaryLogoUrl = brandLogoAbsoluteUrl(origin, ctx.tenantId, logo.filename);
    }
  } catch (err) {
    console.error("[create] primary logo lookup failed", err);
  }

  return (
    <div className="space-y-3">
      <Link
        href={`/admin/workspace/${workspaceId}/create`}
        className="text-xs text-neutral-500 hover:underline"
      >
        {inNewsletter ? ISSUES_WORDS.back : "← All workflows"}
      </Link>
      {autopilotHolds(plan) ? <AutopilotBanner workspaceId={workspaceId} planId={plan.id} /> : null}
      <ContentCanvas
        // Remount only when Vizzy saves a new version (nav v2 phase 4), never on the operator's own saves.
        key={plan.agentRevision ?? 0}
        workspaceId={workspaceId}
        initial={shown}
        templates={templateOptions}
        brandName={ws.name}
        primaryLogoUrl={primaryLogoUrl}
        emailStyle={emailPreview?.style ?? null}
        footerBrand={emailPreview?.footerBrand ?? null}
        brandMap={plan.topology.hubChannel === "blog" ? brandMap : null}
        pagesOn={isBrandMapPagesEnabled()}
        liveWatchOn={isBlogLiveWatchEnabled()}
        pageLanguages={isPageLanguagesEnabled() ? { canAct: ctx.role === "admin" } : null}
        {...(datesTimeZone ? { datesTimeZone } : {})}
        {...(isBlogFreshnessEnabled() ? { freshnessOn: true, openHub: (await searchParams)?.freshness === "1" } : {})}
        // A LinkedIn post on its own opens on the post: there is nothing else on its canvas to choose.
        {...(isPostPlan(plan) && plan.graph.nodes.length === 1 ? { openHub: true } : {})}
        carouselsOn={await mayMakeCarousels(ctx)}
        refreshOn={isBlogRefreshEnabled()}
        aiDraftOn={isAiOriginalsEnabled()}
        skillsOn={isBrandSkillsWritersEnabled()}
        outlineSkillsChangedAt={outlineSkillsChangedAt}
        editorialOn={isBlogEditorialEnabled()}
        seenOn={isSeenOn()}
        seenQuestionsOn={isSeenQuestionsOn()}
        seenRestOn={isSeenRestOn()}
        theirCoverageOn={theirCoverageOn}
        barOn={barOn}
        outlineOn={outlineOn}
        outlineHeld={outlineHeld}
        ownFigures={ownFigures}
        theirPointsOn={theirPointsOn}
        pressOn={pressOn}
        newerSourceOn={newerSourceOn}
      />
    </div>
  );
}
