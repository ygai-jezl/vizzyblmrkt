import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant } from "@/lib/tenant";
import { LaunchChrome } from "@/components/admin/LaunchChrome";
import { LaunchTabs } from "@/components/admin/LaunchTabs";
import { InviteButton } from "@/components/admin/invites/InviteButton";
import { isInvitesEnabled, isInvitesUiEnabled } from "@/lib/invites/flags";
import { inviteLockText } from "@/lib/invites/lockText";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { hasNoApp } from "@/lib/ideas/offer";
import { ideaWord } from "@/lib/nav/terms";
import { loadInviteSetup } from "@/lib/invites/waves";
import { pagePath } from "@/lib/sites/pages/paths";

export const dynamic = "force-dynamic";

/**
 * Launch (campaign) workspace shell. Resolves the campaign once and renders the
 * launch header + sub-tabs; each tab surfaces an existing waitlist tool scoped
 * to this launch. The campaign existence is enforced here, so the tab pages can
 * assume it exists. With the words on (isIdeaWordsEnabled()) the header says Idea. The page canvas
 * (SITES_CANVAS_ENABLED) is drawn without them.
 */
export default async function LaunchLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ campaignId: string }>;
}) {
  const ctx = await requireAdminContext();
  const { campaignId } = await params;
  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign) notFound();
  const words = isIdeaWordsEnabled();
  // Nav v2 phase 4: "Invite waitlist to product", locked (with the reason) until
  // there's a live production product with a sign-up link. Fails soft to hidden.
  const invites =
    isInvitesUiEnabled() && isInvitesEnabled()
      ? await loadInviteSetup(ctx, campaign.id).catch(() => null)
      : null;
  // A shop or a festival isn't told to connect an app it doesn't have (IDEA_OFFER_ENABLED).
  const asksForApp = invites?.lock === "no_product" && hasNoApp(campaign);

  const header = (
    <div className="space-y-1">
      <p className="text-xs uppercase tracking-wide text-neutral-400">{ideaWord(words).One}</p>
      <h1 className="text-xl font-semibold">{campaign.waitlistName}</h1>
      <p className="text-sm text-neutral-500">
        /{campaign.id} · hosted at{" "}
        <code className="text-neutral-600 dark:text-neutral-400">{pagePath(ctx.tenantId, campaign.id)}</code>
      </p>
    </div>
  );

  // The page canvas takes the whole main pane: LaunchChrome leaves the header and tabs out there.
  const chrome = (
    <>
      {invites && !asksForApp ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          {header}
          <InviteButton campaignId={campaign.id} lockText={invites.lock ? inviteLockText(invites.lock, words) : null} />
        </div>
      ) : (
        header
      )}
      <LaunchTabs campaignId={campaign.id} />
    </>
  );
  return <LaunchChrome chrome={chrome}>{children}</LaunchChrome>;
}
