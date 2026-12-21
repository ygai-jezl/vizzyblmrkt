import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";
import { isSitesCanvasEnabled, isSitesEditorEnabled, isSitesFullEditorEnabled } from "@/lib/sites/flags";
import { canvasHref } from "@/lib/sites/canvas";
import { pageAddress, previewAddress, sitePageView } from "@/lib/sites/pages/admin";
import { runPageChecks } from "@/lib/sites/pages/checkRunner";
import { canAskVizzyForPages } from "@/lib/sites/vizzy/access";
import { CURRENT_CREDIT_TABLE } from "@/lib/plans/credits";
import { getSitePage } from "@/lib/sites/pages/service";
import { forTenant, getTenantById } from "@/lib/tenant";
import { draftPageParts } from "@/components/sites/blocks/renderBlockPage";
import { SitePageView } from "@/components/admin/sites/SitePageView";

export const dynamic = "force-dynamic";

/**
 * An idea's page (SITES_EDITOR_ENABLED): the draft drawn in its look, its checks run fresh (the
 * brand's look, privacy link or consent words may have changed since it was saved), the editor,
 * Publish, Preview and Versions. `?edit=1` opens straight into the editor for an admin. Where Vizzy
 * can change this brand's pages (VIZZY_SITES_ENABLED and site_build), a block can be selected and
 * asked about. In the full editor (SITES_FULL_EDITOR_ENABLED) blocks are selected and moved with or
 * without Vizzy. With the page canvas (SITES_CANVAS_ENABLED) Open canvas sits beside Edit page.
 * Before Make a page there is nothing here, so it goes back to the widget tab.
 */
export default async function LaunchSitePage({ params, searchParams }: { params: Promise<{ campaignId: string }>; searchParams: Promise<{ edit?: string | string[] }> }) {
  if (!isSitesEditorEnabled()) notFound();
  const ctx = await requireAdminContext();
  const { campaignId } = await params;
  const { edit } = await searchParams;
  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign || campaign.linkOnly) notFound();
  const page = await getSitePage(ctx, campaign.id);
  if (!page) redirect(`/admin/launches/${encodeURIComponent(campaign.id)}/widget`);
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  const [view, checks, parts, askVizzy] = await Promise.all([
    sitePageView(ctx, campaign, page),
    runPageChecks(ctx, page.draft, campaign, tenant).catch(() => page.draftChecks ?? []),
    draftPageParts(ctx, campaign, tenant, page.draft),
    canAskVizzyForPages(ctx).catch(() => false),
  ]);
  const here = originFromHeaders(await headers());
  // The preview opens where this person is signed in; the address is the one visitors use.
  const origin = platformOrigin() || here;
  return (
    <SitePageView
      initial={{ ...view, checks }}
      parts={parts}
      startEditing={edit === "1"}
      one={ideaWord(isIdeaWordsEnabled()).one}
      canEdit={ctx.role === "admin"}
      address={pageAddress(origin, ctx.tenantId, campaign.id)}
      previewUrl={previewAddress(here, ctx.tenantId, campaign.id)}
      vizzy={askVizzy ? { idea: campaign.waitlistName, credits: CURRENT_CREDIT_TABLE.page_block_change } : null}
      full={isSitesFullEditorEnabled()}
      canvas={isSitesCanvasEnabled() ? canvasHref(campaign.id) : null}
    />
  );
}
