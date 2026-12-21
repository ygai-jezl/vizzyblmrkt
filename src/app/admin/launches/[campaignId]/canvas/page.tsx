import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";
import { isSitesCanvasEnabled } from "@/lib/sites/flags";
import { canvasBack } from "@/lib/sites/canvas";
import { pageAddress, previewAddress, sitePageView } from "@/lib/sites/pages/admin";
import { runPageChecks } from "@/lib/sites/pages/checkRunner";
import { canAskVizzyForPages } from "@/lib/sites/vizzy/access";
import { CURRENT_CREDIT_TABLE } from "@/lib/plans/credits";
import { getSitePage } from "@/lib/sites/pages/service";
import { forTenant, getTenantById } from "@/lib/tenant";
import { draftPageParts } from "@/components/sites/blocks/renderBlockPage";
import { PageCanvas } from "@/components/admin/sites/PageCanvas";

export const dynamic = "force-dynamic";

/**
 * An idea's page canvas (SITES_CANVAS_ENABLED): the draft at full size in the main pane, beside the
 * Vizzy panel, with its checks run fresh as the page view runs them. `?from=` is the admin page it
 * was opened from, where ✕ and Escape go back to; anything else goes back to the idea's page. Before
 * Make a page there is nothing to show, so it goes to the widget tab, as the page view does.
 */
export default async function LaunchPageCanvas({ params, searchParams }: { params: Promise<{ campaignId: string }>; searchParams: Promise<{ from?: string | string[] }> }) {
  if (!isSitesCanvasEnabled()) notFound();
  const ctx = await requireAdminContext();
  const { campaignId } = await params;
  const { from } = await searchParams;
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
    <PageCanvas
      initial={{ ...view, checks }}
      parts={parts}
      idea={campaign.waitlistName}
      one={ideaWord(isIdeaWordsEnabled()).one}
      canEdit={ctx.role === "admin"}
      address={pageAddress(origin, ctx.tenantId, campaign.id)}
      previewUrl={previewAddress(here, ctx.tenantId, campaign.id)}
      back={canvasBack(campaign.id, from)}
      vizzy={askVizzy ? { idea: campaign.waitlistName, credits: CURRENT_CREDIT_TABLE.page_block_change } : null}
    />
  );
}
