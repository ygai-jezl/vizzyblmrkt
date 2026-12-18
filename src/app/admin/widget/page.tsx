import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant, getTenantById } from "@/lib/tenant";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { toCampaignSettings } from "@/lib/admin/campaignSettings";
import { WidgetBuilder } from "@/components/admin/WidgetBuilder";
import { isNavV2Enabled } from "@/lib/nav/flags";
import { isSitesFormFollowsPageEnabled } from "@/lib/sites/flags";
import { pageFormLook } from "@/lib/sites/pageFormLook";

export const dynamic = "force-dynamic";

export default async function WidgetPage() {
  // Nav v2: each launch has its own Embed & Design tab; pick the launch first.
  if (isNavV2Enabled()) redirect("/admin/launches");
  const ctx = await requireAdminContext();
  const origin = originFromHeaders(await headers());
  const embedOrigin = platformOrigin() || origin;

  const campaigns = await forTenant(ctx).campaigns.find({
    orderBy: [["createdAt", "desc"]],
    limit: 50,
  });

  // Each idea's live page look, which its embeds take unless own colours is on (SITES_FORM_FOLLOWS_PAGE_ENABLED).
  const looks = new Map<string, { label: string; button: string }>();
  if (isSitesFormFollowsPageEnabled()) {
    const tenant = await getTenantById(ctx.tenantId).catch(() => null);
    await Promise.all(
      campaigns.map(async (c) => {
        const found = await pageFormLook(ctx, c, tenant);
        if (found) looks.set(c.id, { label: found.label, button: found.look.button });
      }),
    );
  }

  if (campaigns.length === 0) {
    return <p className="text-sm text-neutral-500">No campaigns yet.</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Widget</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Embed the waitlist on any site. Pick a campaign and widget type, then
          copy the snippet.
        </p>
      </div>
      <WidgetBuilder
        origin={origin}
        embedOrigin={embedOrigin}
        tenantId={ctx.tenantId}
        campaigns={campaigns.map((c) => ({
          id: c.id,
          waitlistName: c.waitlistName,
          settings: toCampaignSettings(c),
          ...(looks.has(c.id) ? { formLook: looks.get(c.id)! } : {}),
        }))}
        initialCampaignId={campaigns[0]!.id}
      />
    </div>
  );
}
