import type { ComponentProps, ReactNode } from "react";
import { BlockPage } from "@/components/sites/blocks/BlockPage";
import { SignupForm } from "@/components/waitlist/SignupForm";
import { SignupSuccess } from "@/components/waitlist/SignupSuccess";
import { StatusCheck } from "@/components/waitlist/StatusCheck";
import { WaitlistClosed } from "@/components/waitlist/WaitlistClosed";
import { resolvePrivacyUrl } from "@/lib/email/footer";
import { formatNumber, getMessage, getWidgetMessages } from "@/lib/i18n/messages";
import { localeInfo, resolveCampaignLocale } from "@/lib/i18n/locale";
import { formConsent, shownWords } from "@/lib/consent/wordingStore";
import { isClosed } from "@/lib/waitlist/closed";
import { listWaves } from "@/lib/invites/waves";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { activePlanOf } from "@/lib/plans/catalog";
import { platformOrigin } from "@/lib/platform/origin";
import { isPlansEnabled } from "@/lib/plans/flags";
import { loadThemeInput } from "@/lib/raise/docs/theme";
import { blockOf, isBlockShown, type PageDraft } from "@/lib/sites/blocks/schema";
import { isSitesFullEditorEnabled } from "@/lib/sites/flags";
import { pagePictures } from "@/lib/sites/pages/pictures";
import { pageState, type PageState } from "@/lib/sites/pages/states";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import type { SignupConsent } from "@/components/waitlist/SignupForm";
import type { buildSharePayload } from "@/lib/waitlist/postSignup";
import { leaderboardRows } from "./leaderboardRows";
import { BLOCK_PAGE_WORD_KEYS, type DraftPageParts, type StatusParts } from "./types";
import { formQuestions } from "@/lib/waitlist/questions";

/** What the idea's address shows now: its waves and product are read only when its status needs them. */
export async function addressState(ctx: TenantContext, campaign: Campaign): Promise<PageState> {
  const status = campaign.idea?.status;
  const waves = status === "validated" ? await listWaves(ctx, campaign.id).catch(() => []) : [];
  const product =
    status === "launched" && campaign.idea?.productConnectionId ? await forTenant(ctx).productConnections.getById(campaign.idea.productConnectionId).catch(() => null) : null;
  return pageState({ campaign, waves, product });
}

export interface BlockPageInput {
  ctx: TenantContext;
  campaign: Campaign;
  tenant: Tenant | null;
  draft: PageDraft;
  state: PageState;
  /** The page's language: the one its words were written in. */
  locale: string;
  totalSignups: number;
  referredBySignupToken: string | undefined;
  justVerified: boolean;
  verified: (Awaited<ReturnType<typeof buildSharePayload>> & { referralToken: string }) | null;
  autoOpenVoice: boolean;
  aiConversation: ComponentProps<typeof SignupForm>["aiConversation"];
  consent: SignupConsent | undefined;
  /** Where Report this page goes, or null. */
  reportHref: string | null;
  /** The team only preview: its form sends test sign-ups. */
  preview?: boolean;
  /** Anything that goes first, such as the visit beacon. */
  before?: ReactNode;
}

/**
 * What a block page draws around its blocks: the look's tokens from Brand, the Waitlist block's
 * form from today's sign-up page (or You're in after confirming, the closed state, or Get started),
 * Check your place (under the form, or open in the Status check block), the lines the idea's
 * status adds, the count, and the footer every page we host carries.
 */
async function pageParts(input: Omit<BlockPageInput, "draft"> & { look: PageLookKey }) {
  const { ctx, campaign, tenant, state, locale } = input;
  const t = (key: string, vars?: Record<string, string | number>) => getMessage(locale, key, vars);
  const messages = getWidgetMessages(locale);
  const theme = await loadThemeInput(ctx, { loadTenant: async () => tenant, fonts: async () => [] });
  const tokensFor = (key: PageLookKey): PageTokens => pageTokens(theme, key) ?? pageTokens(theme, "clean")!;
  const tokens = tokensFor(input.look);
  const buttonColor = tokens.button.fill;
  const style = campaign.configurationStyleJson;
  const successLine = style.statusDescription ?? t("widget.success.onList");
  const status: StatusParts = {
    link: <StatusCheck campaignId={campaign.id} buttonColor={buttonColor} messages={messages} locale={locale} />,
    open: <StatusCheck campaignId={campaign.id} buttonColor={buttonColor} messages={messages} locale={locale} defaultOpen bare />,
  };

  let form: ReactNode;
  if (input.verified) {
    form = (
      <>
        {input.justVerified ? <p className="ygp-note">{t("widget.verified.banner")}</p> : null}
        <SignupSuccess
          campaignId={campaign.id}
          heading={successLine}
          hideCounts={input.verified.hideCounts}
          rank={input.verified.rank}
          amountReferred={input.verified.amountReferred}
          referralLink={input.verified.referralLink}
          referralToken={input.verified.referralToken}
          shareMessage={input.verified.shareMessage}
          enabledPlatforms={input.verified.enabledSharePlatforms}
          buttonColor={buttonColor}
          aiConversation={input.aiConversation}
          autoOpenVoice={input.autoOpenVoice}
          messages={messages}
          locale={locale}
        />
      </>
    );
  } else if (state.action === "closed") {
    form = (
      <>
        <WaitlistClosed message={t("widget.closed.message")} />
      </>
    );
  } else if (state.action === "get_started" && state.startUrl) {
    form = (
      <>
        <a className="ygp-button" href={state.startUrl} rel="noopener">
          {t("page.launched.cta")}
        </a>
      </>
    );
  } else {
    form = (
      <>
        {input.justVerified ? <p className="ygp-note">{t("widget.verified.banner")}</p> : null}
        <SignupForm
          campaignId={campaign.id}
          requiredContactDetail={campaign.requiredContactDetail}
          usesFirstnameLastname={campaign.usesFirstnameLastname}
          questions={formQuestions(campaign.questions)}
          referredBySignupToken={input.referredBySignupToken}
          buttonColor={buttonColor}
          successMessage={successLine}
          joinButtonLabel={style.joinButtonLabel ?? t("widget.signup.joinCta")}
          aiConversation={input.aiConversation}
          messages={messages}
          locale={locale}
          {...(input.consent ? { consent: input.consent } : {})}
          {...(input.preview ? { preview: true } : {})}
        />
      </>
    );
  }

  const notes: string[] = [];
  if (state.line === "validated") {
    notes.push(t("page.validated.line"));
    if (state.waveSize) notes.push(t("page.validated.nextWave", { count: formatNumber(locale, state.waveSize) }));
  }
  if (state.line === "launched") notes.push(t("page.launched.line"));

  return {
    t,
    tokens,
    tokensFor,
    locale,
    dir: localeInfo(locale).dir,
    brandName: tenant?.tenantName ?? "",
    count: campaign.hideCounts || input.totalSignups <= 0 ? null : formatNumber(locale, input.totalSignups),
    notes,
    form,
    // Someone who just confirmed sees their place already.
    status: input.verified ? null : status,
    footer: {
      privacyUrl: resolvePrivacyUrl(tenant) || null,
      privacyLabel: t("email.footer.privacy"),
      reportHref: input.reportHref,
      // YouGrow's own address, never the brand's domain the page may be served on.
      madeWithHref: activePlanOf(tenant, isPlansEnabled())?.id === "free" ? `${platformOrigin()}/` : null,
    },
  };
}

/** An idea's page drawn from its blocks (SITES_BLOCKS_ENABLED), in the draft's look. */
export async function renderBlockPage(input: BlockPageInput) {
  const showsBoard = input.draft.blocks.some((b) => b.kind === "leaderboard" && isBlockShown(b));
  const [parts, leaderboard, pictures] = await Promise.all([
    pageParts({ ...input, look: input.draft.look }),
    showsBoard ? leaderboardRows(input.ctx, input.campaign, input.locale) : null,
    pagePictures(input.ctx, [input.draft]).catch(() => ({})),
  ]);
  return (
    <BlockPage
      draft={input.draft}
      tokens={parts.tokens}
      locale={parts.locale}
      dir={parts.dir}
      brandName={parts.brandName}
      t={parts.t}
      count={parts.count}
      notes={parts.notes}
      form={parts.form}
      status={parts.status}
      leaderboard={leaderboard}
      pictures={pictures}
      footer={parts.footer}
      before={input.before}
    />
  );
}

/** The live page's title and description, from its Hero. */
export function blockMetadata(draft: PageDraft): { title: string; description?: string } {
  const hero = blockOf(draft, "hero");
  return { title: hero.heading, ...(hero.lede ? { description: hero.lede.replace(/\s+/g, " ") } : {}) };
}

/** What a draft is drawn with as its address would draw it, even for an idea still exploring: its form sends test sign-ups. */
async function draftInput(ctx: TenantContext, campaign: Campaign, tenant: Tenant | null, opts: { justVerified: boolean; before?: ReactNode }): Promise<Omit<BlockPageInput, "draft">> {
  const locale = resolveCampaignLocale(campaign, tenant);
  const [state, totalSignups, words] = await Promise.all([
    addressState(ctx, campaign),
    forTenant(ctx).signups.count([["campaignId", "==", campaign.id]]).catch(() => 0),
    isClosed(campaign) ? Promise.resolve(null) : shownWords(ctx, campaign, tenant).catch(() => null),
  ]);
  return {
    ctx,
    campaign,
    tenant,
    state: { ...state, show: "block" },
    locale,
    totalSignups,
    referredBySignupToken: undefined,
    justVerified: opts.justVerified,
    verified: null,
    autoOpenVoice: false,
    aiConversation: undefined,
    consent: isClosed(campaign) ? undefined : formConsent(words, getMessage(locale, "email.footer.privacy")),
    reportHref: null,
    preview: true,
    before: opts.before,
  };
}

/**
 * A draft drawn as the idea's address would draw it, even for an idea still exploring: the preview
 * uses it (its form sends test sign-ups). Members of the brand only.
 */
export async function renderDraftPage(
  ctx: TenantContext,
  campaign: Campaign,
  tenant: Tenant | null,
  draft: PageDraft,
  opts: { justVerified: boolean; before?: ReactNode },
) {
  return renderBlockPage({ ...(await draftInput(ctx, campaign, tenant, opts)), draft });
}

/**
 * The parts the page view and its editor draw a draft with (SITES_EDITOR_ENABLED): as
 * renderDraftPage would, with each look's tokens and the catalogue words passed as they are, so the
 * browser draws the blocks again on every change. The form keeps the draft's look's button colour;
 * the editor's styles repaint it from the look in use. Members of the brand only.
 */
export async function draftPageParts(ctx: TenantContext, campaign: Campaign, tenant: Tenant | null, draft: PageDraft): Promise<DraftPageParts> {
  const input = await draftInput(ctx, campaign, tenant, { justVerified: false });
  // With the full editor on, the rows come whenever the idea has a leaderboard, so a Leaderboard
  // added in the editor draws at once. Otherwise only a page that already has one reads them.
  const readsBoard = isSitesFullEditorEnabled() || draft.blocks.some((b) => b.kind === "leaderboard");
  const [parts, leaderboard] = await Promise.all([pageParts({ ...input, look: draft.look }), readsBoard ? leaderboardRows(ctx, campaign, input.locale) : null]);
  const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((key) => [key, parts.tokensFor(key)])) as Record<PageLookKey, PageTokens>;
  return {
    tokens,
    locale: parts.locale,
    dir: parts.dir,
    brandName: parts.brandName,
    words: Object.fromEntries(BLOCK_PAGE_WORD_KEYS.map((key) => [key, parts.t(key)])),
    count: parts.count,
    notes: parts.notes,
    form: parts.form,
    status: parts.status,
    leaderboard,
    footer: parts.footer,
  };
}
