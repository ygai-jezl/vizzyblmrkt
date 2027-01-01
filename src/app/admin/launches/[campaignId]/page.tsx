import { Suspense } from "react";
import Link from "next/link";
import { requireAdminContext } from "@/lib/auth/session";
import { LaunchSenderWarning } from "@/components/admin/LaunchSenderWarning";
import { aggregateSignups, readCampaignSignups } from "@/lib/analytics/analytics";
import { isSetupGuideEnabled } from "@/lib/help/flags";
import { forTenant } from "@/lib/tenant";
import { loadWelcomeJourney } from "@/lib/journey/launchJourneyLoad";
import { launchEmails } from "@/lib/journey/launchEmails";
import { isNavV2Phase3Enabled, isNavV2Phase4Enabled } from "@/lib/nav/flags";
import { isOneViewEnabled } from "@/lib/audience/flags";
import { launchChecklist } from "@/lib/nav/launchChecklist";
import { isInvitesEnabled, isInvitesUiEnabled } from "@/lib/invites/flags";
import { inviteLockText } from "@/lib/invites/lockText";
import { loadInviteSetup } from "@/lib/invites/waves";
import { loadFunnel } from "@/lib/invites/funnel";
import { LaunchChecklist } from "@/components/admin/LaunchChecklist";
import { IdeaCard } from "@/components/admin/ideas/IdeaCard";
import { readIdeaAudience } from "@/lib/ideas/audience";
import { addUpAnswers } from "@/lib/ideas/answers";
import { referralsLine } from "@/lib/ideas/signalWords";
import { AnswersCard } from "@/components/admin/ideas/AnswersCard";
import { IdeaSteps, IdeaStepsLoading } from "@/components/admin/ideas/IdeaSteps";
import { IdeaCounts } from "@/components/admin/ideas/IdeaCounts";
import { countsOfIdea } from "@/lib/ideas/counts";
import { stepChoices } from "@/lib/ideas/stepChoices";
import { isIdeaOfferEnabled, isIdeasEnabled, isIdeaSignalsEnabled, isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { hasNoApp, offerOf } from "@/lib/ideas/offer";
import { standInLine } from "@/lib/ideas/words";
import { loadHandoff } from "@/lib/ideas/handoff";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { teamMemberNames } from "@/lib/team/names";
import { VoiceThemesCard } from "@/components/admin/VoiceThemesCard";
import { isVoiceInsightsThemesEnabled } from "@/lib/voiceInsights/flags";
import { launchReadsWithAi } from "@/lib/voiceInsights/notice";
import { NO_THEMES_YET, themesForLaunch } from "@/lib/voiceInsights/themeRecords";
import { PageCard } from "@/components/admin/PageCard";
import { isSitesPagesEnabled } from "@/lib/sites/flags";
import { pageDaysOf, pageResults } from "@/lib/sites/pageResults";
import { pagePath } from "@/lib/sites/pages/paths";
import { resolveProductName } from "@/lib/types/campaign";

export const dynamic = "force-dynamic";

/**
 * Compact launch overview: a few headline KPIs (the full breakdown lives in the
 * Analytics tab) plus quick links into the launch's tools. The campaign is
 * guaranteed to exist by the parent layout. With LAUNCH_IDEAS_ENABLED its idea
 * card comes first: admins change it, members read it. With VOICE_INSIGHTS_THEMES_ENABLED, a
 * launch that reads its voice chats with AI (or has themes from when it did) shows What people
 * said under the numbers: everyone sees the themes, admins open one to its people. With
 * SITES_PAGES_ENABLED the Page card comes before the tiles: visits, sign-ups and the sign-up rate
 * for 7 or 30 days (`?pageDays=30`). With IDEA_SIGNALS_ENABLED an idea with steps of its own shows how
 * far people have got in place of the tiles, then come the counts somebody typed, and the answers to
 * its sign-up questions, added up.
 */
export default async function LaunchOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ campaignId: string }>;
  searchParams?: Promise<{ pageDays?: string | string[] }>;
}) {
  const ctx = await requireAdminContext();
  const { campaignId } = await params;
  const joined = await readCampaignSignups(ctx, campaignId);
  const a = aggregateSignups(joined.signups);
  const base = `/admin/launches/${campaignId}`;
  const checklist = isNavV2Phase4Enabled() ? await loadChecklist(ctx, campaignId, a.totalSignups) : null;
  const campaign = await forTenant(ctx).campaigns.getById(campaignId).catch(() => null);
  const idea = isIdeasEnabled() && campaign ? (campaign.idea ?? {}) : null;
  // What somebody counted themselves, such as at a market (IDEA_SIGNALS_ENABLED).
  const typed = idea && !idea.justAList && isIdeaSignalsEnabled() ? countsOfIdea(idea) : null;
  const [names, handoff] = idea
    ? await Promise.all([
        teamMemberNames(ctx, [idea.statusBy, idea.handedOffBy, ...(typed ?? []).map((c) => c.by)]),
        idea.justAList ? null : loadHandoff(ctx, campaignId).catch(() => null),
      ])
    : [{}, null];
  // What the idea is (IDEA_OFFER_ENABLED), and what stands in for who it's for until somebody says.
  const says =
    campaign && idea && !idea.justAList && isIdeaOfferEnabled()
      ? {
          name: resolveProductName(campaign),
          standIn: standInLine(await readIdeaAudience(ctx, { strategy: campaign.strategy })),
          counting: isIdeaSignalsEnabled() && ctx.role === "admin" ? await stepChoices(ctx, campaignId) : null,
        }
      : null;
  const themes = isVoiceInsightsThemesEnabled() && campaign ? await themesForLaunch(ctx, campaign.id).catch(() => null) : null;
  const showThemes = !!campaign && (themes !== null || (isVoiceInsightsThemesEnabled() && launchReadsWithAi(campaign)));
  // Every answer to one question, together (IDEA_SIGNALS_ENABLED). Nobody's own words: those are on their page in People.
  const answers = campaign?.questions?.length && isIdeaSignalsEnabled() ? addUpAnswers(campaign, joined.signups, offerOf(campaign)?.price) : null;
  // An idea with steps of its own counts them in place of the tiles (IDEA_SIGNALS_ENABLED).
  const hasSteps = !!campaign && isIdeaSignalsEnabled() && !!offerOf(campaign)?.then?.length;
  const tiles = (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Tile label="Total signups" value={a.totalSignups} hint="verified + unverified" />
      <Tile label="Verified" value={a.verifiedSignups} />
      <Tile label="Total referrals" value={a.totalReferrals} />
      <Tile label="Last signup" value={relative(a.lastSignupAt)} small />
    </div>
  );
  const peopleHref = isNavV2Phase3Enabled() && isOneViewEnabled() ? `/admin/crm?launch=${encodeURIComponent(campaignId)}` : null;
  const pageDays = pageDaysOf((await searchParams)?.pageDays);
  const showPage = isSitesPagesEnabled() && !!campaign && !campaign.linkOnly;
  const pageNumbers = showPage ? await pageResults(ctx, campaignId, pageDays).catch(() => null) : null;

  return (
    <div className="space-y-6">
      <LaunchSenderWarning ctx={ctx} campaign={campaign} />
      {idea && campaign ? (
        <IdeaCard
          campaignId={campaign.id}
          idea={idea}
          canEdit={ctx.role === "admin"}
          archived={!!campaign.archivedAt}
          viewerId={ctx.userId ?? null}
          names={names}
          handoff={handoff}
          productLinks={isLifecycleEnabled()}
          says={says}
        />
      ) : null}
      {checklist ? <LaunchChecklist steps={checklist} ideas={isIdeaWordsEnabled()} /> : null}
      {showPage ? <PageCard base={base} days={pageDays} results={pageNumbers} ideaWord={isIdeaWordsEnabled() ? "idea" : "launch"} /> : null}
      {campaign && hasSteps ? (
        <Suspense fallback={<IdeaStepsLoading />}>
          <IdeaSteps ctx={ctx} campaign={campaign} joined={joined} below={referralsLine(a.totalReferrals, a.lastSignupAt ? relative(a.lastSignupAt) : null)} otherwise={tiles} />
        </Suspense>
      ) : (
        tiles
      )}

      {campaign && typed ? <IdeaCounts campaignId={campaign.id} counts={typed} canEdit={ctx.role === "admin"} viewerId={ctx.userId ?? null} names={names} /> : null}

      {answers ? <AnswersCard answers={answers} capped={joined.truncated} peopleHref={peopleHref} /> : null}

      {showThemes && campaign ? (
        <VoiceThemesCard campaignId={campaign.id} view={themes ?? NO_THEMES_YET} canOpen={ctx.role === "admin"} />
      ) : null}

      <div className="flex flex-wrap gap-2 text-sm">
        <Quick href={`${base}/signups`}>View signups</Quick>
        <Quick href={`${base}/analytics`}>Full analytics</Quick>
        <Quick href={`${base}/widget`}>Get embed widget</Quick>
        <Quick href={`${base}/settings`}>Edit settings</Quick>
        <Quick href={pagePath(ctx.tenantId, campaignId)}>Open hosted page ↗</Quick>
      </div>
    </div>
  );
}

/** Nav v2 phase 4: the checklist's inputs. Every read fails soft (a step just shows as not done). */
async function loadChecklist(ctx: Awaited<ReturnType<typeof requireAdminContext>>, campaignId: string, signups: number) {
  const repos = forTenant(ctx);
  const invitesOn = isInvitesUiEnabled() && isInvitesEnabled();
  const campaign = await repos.campaigns.getById(campaignId).catch(() => null);
  const [welcome, broadcasts, inviteSetup, funnel] = await Promise.all([
    loadWelcomeJourney(ctx, campaign ?? { id: campaignId }).then((w) => w.view),
    repos.broadcasts.find({ where: [["campaignId", "==", campaignId]] }).catch(() => []),
    invitesOn ? loadInviteSetup(ctx, campaignId).catch(() => null) : null,
    invitesOn ? loadFunnel(ctx, { campaignId }).catch(() => null) : null,
  ]);
  return launchChecklist({
    campaignId,
    signups,
    embeddedAt: campaign?.waitlistUrlLocation ?? null,
    welcomeLive: welcome.status === "active",
    spotsPerReferral: campaign?.spotsToMoveUponReferral ?? 0,
    newslettersSent: launchEmails(welcome, broadcasts).newsletters.sent,
    // Invites go to an app's own sign-up, so a shop or a festival isn't asked for them until it connects one (IDEA_OFFER_ENABLED).
    invites: inviteSetup && !(campaign && hasNoApp(campaign) && inviteSetup.lock === "no_product" && !funnel?.invited)
      ? {
          lockText: inviteSetup.lock ? inviteLockText(inviteSetup.lock, isIdeaWordsEnabled()) : null,
          invited: funnel?.invited ?? 0,
          signedUp: funnel?.signedUp ?? 0,
        }
      : null,
    guide: isSetupGuideEnabled(),
  });
}

function Tile({
  label,
  value,
  hint,
  small,
}: {
  label: string;
  value: number | string;
  hint?: string;
  small?: boolean;
}) {
  return (
    <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div>
      <div className={small ? "mt-1 text-base font-medium" : "mt-1 text-2xl font-semibold tabular-nums"}>
        {value}
      </div>
      {hint ? <div className="text-xs text-neutral-400">{hint}</div> : null}
    </div>
  );
}

function Quick({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="rounded-md border border-neutral-300 px-3 py-1.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
    >
      {children}
    </Link>
  );
}

function relative(iso: string | null): string {
  if (!iso) return "—";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "—";
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}
