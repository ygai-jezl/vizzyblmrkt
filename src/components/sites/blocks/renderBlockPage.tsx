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
import { pageTokens } from "@/lib/looks/tokens";
import { activePlanOf } from "@/lib/plans/catalog";
import { platformOrigin } from "@/lib/platform/origin";
import { isPlansEnabled } from "@/lib/plans/flags";
import { loadThemeInput } from "@/lib/raise/docs/theme";
import { blockOf, type PageDraft } from "@/lib/sites/blocks/schema";
import { pageState, type PageState } from "@/lib/sites/pages/states";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import type { SignupConsent } from "@/components/waitlist/SignupForm";
import type { buildSharePayload } from "@/lib/waitlist/postSignup";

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
 * An idea's page drawn from its blocks (SITES_BLOCKS_ENABLED): the look's tokens from Brand, the
 * Waitlist block holding today's form parts (or You're in after confirming, the closed state, or
 * Get started), and the footer every page we host carries.
 */
export async function renderBlockPage(input: BlockPageInput) {
  const { ctx, campaign, tenant, draft, state, locale } = input;
  const t = (key: string, vars?: Record<string, string | number>) => getMessage(locale, key, vars);
  const messages = getWidgetMessages(locale);
  const theme = await loadThemeInput(ctx, { loadTenant: async () => tenant, fonts: async () => [] });
  const tokens = pageTokens(theme, draft.look) ?? pageTokens(theme, "clean")!;
  const buttonColor = tokens.button.fill;
  const style = campaign.configurationStyleJson;
  const successLine = style.statusDescription ?? t("widget.success.onList");
  const status = <StatusCheck campaignId={campaign.id} buttonColor={buttonColor} messages={messages} locale={locale} />;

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
        {status}
      </>
    );
  } else if (state.action === "get_started" && state.startUrl) {
    form = (
      <>
        <a className="ygp-button" href={state.startUrl} rel="noopener">
          {t("page.launched.cta")}
        </a>
        {status}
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
          questions={campaign.questions}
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
        {status}
      </>
    );
  }

  const notes: string[] = [];
  if (state.line === "validated") {
    notes.push(t("page.validated.line"));
    if (state.waveSize) notes.push(t("page.validated.nextWave", { count: formatNumber(locale, state.waveSize) }));
  }
  if (state.line === "launched") notes.push(t("page.launched.line"));

  return (
    <BlockPage
      draft={draft}
      tokens={tokens}
      locale={locale}
      dir={localeInfo(locale).dir}
      brandName={tenant?.tenantName ?? ""}
      t={t}
      count={campaign.hideCounts || input.totalSignups <= 0 ? null : formatNumber(locale, input.totalSignups)}
      notes={notes}
      form={form}
      footer={{
        privacyUrl: resolvePrivacyUrl(tenant) || null,
        privacyLabel: t("email.footer.privacy"),
        reportHref: input.reportHref,
        // YouGrow's own address, never the brand's domain the page may be served on.
        madeWithHref: activePlanOf(tenant, isPlansEnabled())?.id === "free" ? `${platformOrigin()}/` : null,
      }}
      before={input.before}
    />
  );
}

/** The live page's title and description, from its Hero. */
export function blockMetadata(draft: PageDraft): { title: string; description?: string } {
  const hero = blockOf(draft, "hero");
  return { title: hero.heading, ...(hero.lede ? { description: hero.lede.replace(/\s+/g, " ") } : {}) };
}

/**
 * A draft drawn as the idea's address would draw it, even for an idea still exploring: the preview
 * (its form sends test sign-ups) and the page view in admin both use it. Members of the brand only.
 */
export async function renderDraftPage(
  ctx: TenantContext,
  campaign: Campaign,
  tenant: Tenant | null,
  draft: PageDraft,
  opts: { justVerified: boolean; before?: ReactNode },
) {
  const locale = resolveCampaignLocale(campaign, tenant);
  const [state, totalSignups, words] = await Promise.all([
    addressState(ctx, campaign),
    forTenant(ctx).signups.count([["campaignId", "==", campaign.id]]).catch(() => 0),
    isClosed(campaign) ? Promise.resolve(null) : shownWords(ctx, campaign, tenant).catch(() => null),
  ]);
  return renderBlockPage({
    ctx,
    campaign,
    tenant,
    draft,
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
  });
}
