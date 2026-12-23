import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant } from "@/lib/tenant";
import { listContentPlans } from "@/lib/tenant/workspaceContent";
import { listReadyHubs } from "@/lib/distribute/weeklyHubs";
import { WeeklyClient } from "@/components/admin/workspace/weekly/WeeklyClient";
import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { brandHasWhatsNew } from "@/lib/whatsNew/access";
import { isWhatsNewOn } from "@/lib/types/whatsNew";
import { workspaceKind } from "@/lib/types/workspace";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { loadThisWeek } from "@/lib/newsletter/thisWeek";
import { ThisWeek } from "@/components/admin/newsletter/ThisWeek";

export const dynamic = "force-dynamic";

/**
 * Weekly newsletter: a library of ready hub newsletters across the workspace's
 * plans. The operator picks one each week, confirms the subject, and sends it to
 * a launch's weekly-newsletter audience (the opt-in subset from the Exit node).
 */
export default async function WeeklyPage({
  params,
}: {
  params: Promise<{ workspaceId: string }>;
}) {
  const ctx = await requireAdminContext();
  const { workspaceId } = await params;
  const ws = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!ws) notFound();

  // The brand's newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57) has This week instead:
  // this week's issue, who gets it, and one send to every ticked list.
  if (isOneNewsletterEnabled() && workspaceKind(ws) === "newsletter") {
    const view = await loadThisWeek(ctx, ws);
    if (view) return <ThisWeek view={view} />;
  }

  const [plans, allCampaigns] = await Promise.all([
    listContentPlans(ctx, workspaceId),
    forTenant(ctx).campaigns.find({ orderBy: [["createdAt", "desc"]] }),
  ]);

  const hubs = listReadyHubs(plans);
  // A launch your own site signs people up to is usually the newsletter: offer it first
  // (LAUNCH_SITE_SIGNUPS_ENABLED). Otherwise newest first, as before.
  const keyed = isSiteSignupsEnabled()
    ? new Set(
        (await forTenant(ctx).siteKeys.find({ where: [["status", "==", "active"]], limit: 50 }).catch(() => [])).map((k) => k.campaignId),
      )
    : new Set<string>();
  const campaigns = allCampaigns
    .filter((c) => !c.archivedAt)
    .sort((a, b) => Number(keyed.has(b.id)) - Number(keyed.has(a.id)))
    .map((c) => ({ id: c.id, name: c.waitlistName || c.id }));

  // Products with What's new on (NEWSLETTER_WHATS_NEW_ENABLED, Work task 39): a card each, above
  // the ready newsletters its section can go into. None for a brand without whats_new.
  const whatsNew = (await brandHasWhatsNew(ctx))
    ? {
        canEdit: ctx.role === "admin",
        products: (await forTenant(ctx).productConnections.find({ limit: 100 }).catch(() => []))
          .filter((c) => c.kind === "custom" && c.status !== "revoked" && isWhatsNewOn(c))
          .map((c) => ({ id: c.id, name: c.name })),
      }
    : null;

  return (
    <WeeklyClient workspaceId={workspaceId} hubs={hubs} campaigns={campaigns} whatsNew={whatsNew} />
  );
}
