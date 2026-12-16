import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAdminContext } from "@/lib/auth/session";
import { isSitesPublishEnabled } from "@/lib/sites/flags";
import { getSitePage } from "@/lib/sites/pages/service";
import { SITE_PAGE_WORDS } from "@/lib/sites/words";
import { forTenant, getTenantById } from "@/lib/tenant";
import { renderDraftPage } from "@/components/sites/blocks/renderBlockPage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * The draft of an idea's page (SITES_PUBLISH_ENABLED), for signed in members of its brand only:
 * anyone else, and any other brand's idea, is not found. Drawn as the address would draw it, with a
 * bar saying it is a preview; its form sends test sign-ups.
 */
export default async function SitePagePreview({
  params,
  searchParams,
}: {
  params: Promise<{ campaignId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isSitesPublishEnabled()) notFound();
  const ctx = await getAdminContext();
  if (!ctx) notFound();
  const { campaignId } = await params;
  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign || campaign.linkOnly) notFound();
  const page = await getSitePage(ctx, campaignId);
  if (!page) notFound();
  const sp = await searchParams;
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  return renderDraftPage(ctx, campaign, tenant, page.draft, {
    justVerified: sp.verified === "1",
    before: (
      <p role="status" style={{ margin: 0, padding: "10px 16px", background: "#111827", color: "#FFFFFF", fontSize: 14, textAlign: "center" }}>
        {SITE_PAGE_WORDS.previewBar}
      </p>
    ),
  });
}
