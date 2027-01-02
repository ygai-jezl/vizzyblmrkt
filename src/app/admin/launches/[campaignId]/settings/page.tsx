import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant, getTenantById } from "@/lib/tenant";
import { toCampaignSettings } from "@/lib/admin/campaignSettings";
import { getSenderConfig } from "@/lib/admin/senderConfig";
import { CampaignSettingsForm } from "@/components/admin/CampaignSettingsForm";
import { isVoiceInsightsEnabled } from "@/lib/voiceInsights/flags";
import { isLanguageReadersEnabled } from "@/lib/i18n/flags";
import { brandLanguages } from "@/lib/i18n/languageReaders";
import { isPageLanguagesEnabled } from "@/lib/i18n/flags";
import { ArchiveLaunchSection } from "@/components/admin/ArchiveLaunchSection";
import { DeleteLaunchSection } from "@/components/admin/DeleteLaunchSection";
import { EngineSection } from "@/components/admin/EngineSection";
import { isWaitlistEngineUiEnabled } from "@/lib/lifecycle/waitlist/flags";
import { loadWelcomeJourney } from "@/lib/journey/launchJourneyLoad";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isHoldOnPauseEnabled } from "@/lib/journey/flags";
import { countWaitingForLaunch } from "@/lib/journey/service";
import { isIdeaOfferEnabled, isIdeaSignalsEnabled, isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { offerOf } from "@/lib/ideas/offer";
import { ownWords } from "@/lib/ideas/audience";
import { ideaWord } from "@/lib/nav/terms";
import { isConsentWordingEnabled } from "@/lib/consent/flags";
import { confirmWhy } from "@/lib/consent/confirmByRegion";
import { ConsentWordingIdeaCard } from "@/components/admin/ConsentWordingIdeaCard";
import { brandHasWhatsNew } from "@/lib/whatsNew/access";
import { launchNewsletterOf } from "@/lib/newsletter/launch";
import { leftInMailchimp } from "@/lib/mailchimp/sync";

export const dynamic = "force-dynamic";

export default async function LaunchSettingsPage({
  params,
}: {
  params: Promise<{ campaignId: string }>;
}) {
  const ctx = await requireAdminContext();
  const { campaignId } = await params;
  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign) notFound();
  const [senderConfig, welcome, own, tenant] = await Promise.all([
    getSenderConfig(ctx.tenantId),
    isNavV2Phase3Enabled() ? loadWelcomeJourney(ctx, campaign).catch(() => null) : null,
    ownWords(ctx),
    getTenantById(ctx.tenantId),
  ]);
  const journeyPaused = welcome?.view.status === "paused";
  // How many people are waiting part-way through the paused journey, on both engines (engine move).
  // Counted whatever WAITLIST_JOURNEY_HOLD_ON_PAUSE says: a brand that was stopped and started
  // again has everyone held (src/lib/brands/startAgain.ts). Null when it couldn't be counted.
  const moved = welcome?.view.engine === "lifecycle";
  const waiting = journeyPaused ? await countWaitingForLaunch(ctx, campaign).catch(() => null) : null;
  // Pausing ends people's sequences only on the original engine with that switch off, and then nobody waits.
  const holdOnPause = moved || isHoldOnPauseEnabled() || waiting !== 0 || welcome?.legacy?.keepsPlaces === true;

  return (
    <div className="max-w-3xl space-y-4">
      <h2 className="text-sm font-semibold">Settings</h2>
      {campaign.archivedAt ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          This {ideaWord(isIdeaWordsEnabled()).one} is <span className="font-medium">archived</span>. Its
          public waitlist is closed to new signups. Restore it below to reopen.
        </div>
      ) : null}
      <CampaignSettingsForm
        campaignId={campaign.id}
        initial={toCampaignSettings(campaign)}
        senderConfig={senderConfig}
        ownWords={own}
        brandLanguages={isLanguageReadersEnabled() ? brandLanguages(tenant) : undefined}
        pageLanguages={isPageLanguagesEnabled() ? { canAct: ctx.role === "admin" } : undefined}
        voiceInsights={isVoiceInsightsEnabled()}
        confirmWhy={confirmWhy(ctx)}
        saysOnOverview={isIdeaOfferEnabled() && !campaign.idea?.justAList}
        idea={(await brandHasWhatsNew(ctx)) ? (campaign.idea ?? null) : undefined}
        newsletter={await launchNewsletterOf(ctx, campaign.id).catch(() => null)}
        asksMore={isIdeaSignalsEnabled()}
        price={offerOf(campaign)?.price}
      />
      {isConsentWordingEnabled() && !campaign.linkOnly ? <ConsentWordingIdeaCard campaignId={campaign.id} /> : null}
      {ctx.role === "admin" ? (
        <>
          {isWaitlistEngineUiEnabled() ? <EngineSection campaignId={campaign.id} /> : null}
          <ArchiveLaunchSection
            campaignId={campaign.id}
            campaignName={campaign.waitlistName}
            archived={!!campaign.archivedAt}
            journeyPaused={journeyPaused}
            waiting={waiting}
            holdOnPause={holdOnPause}
          />
          <DeleteLaunchSection
            campaignId={campaign.id}
            campaignName={campaign.waitlistName}
            inMailchimp={leftInMailchimp(tenant, campaign.id)}
          />
        </>
      ) : null}
    </div>
  );
}
