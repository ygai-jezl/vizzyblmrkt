import { headers, cookies } from "next/headers";
import { notFound } from "next/navigation";
import { resolveTenantForRequest, forTenant, getTenantById } from "@/lib/tenant";
import { widgetVoiceNotice } from "@/lib/voiceInsights/notice";
import { originFromHeaders } from "@/lib/http/origin";
import { getLeaderboard } from "@/lib/waitlist/leaderboard";
import { SignupForm } from "@/components/waitlist/SignupForm";
import { StatusCheck } from "@/components/waitlist/StatusCheck";
import { WaitlistClosed } from "@/components/waitlist/WaitlistClosed";
import { LanguageSwitcher } from "@/components/waitlist/LanguageSwitcher";
import { isClosed } from "@/lib/waitlist/closed";
import { withVoiceChatAsOffered } from "@/lib/waitlist/voiceOffered";
import { localeInfo, resolveVisitorLocale, supportedLocalesFor } from "@/lib/i18n/locale";
import { getMessage, getWidgetMessages, formatNumber, pluralText } from "@/lib/i18n/messages";
import {
  parseWidgetType,
  parseWidgetMode,
  widgetVariant,
  parseThemeOverrides,
} from "@/lib/widget/types";
import { waitlistNameSizeClass, signupCountSizeClass } from "@/lib/widget/textSize";
import { EmbedAutoResize } from "./EmbedAutoResize";
import { isSitesVisitsEnabled } from "@/lib/sites/flags";
import { isTakenDown } from "@/lib/sites/reporting/takedowns";
import { FORM_LOOK_CLASS, formColourRules, usesOwnColours } from "@/lib/sites/formLook";
import { pageFormLook } from "@/lib/sites/pageFormLook";
import { formConsent, shownWords } from "@/lib/consent/wordingStore";
import { formQuestions } from "@/lib/waitlist/questions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Chrome-free, framable signup widget. Served from our origin and dropped into
 * a customer's site via an iframe (see /embed.js). Resolves tenant + campaign
 * exactly like the hosted page, so the signup API, referral attribution, and
 * reCAPTCHA all work same-origin inside the frame. Frame-ancestors for this
 * route are relaxed in next.config.ts.
 */
export default async function EmbedPage({
  params,
  searchParams,
}: {
  params: Promise<{ campaignId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { campaignId } = await params;
  const sp = await searchParams;
  const get = (k: string): string | undefined =>
    typeof sp[k] === "string" ? (sp[k] as string) : undefined;

  const widgetType = parseWidgetType(get("type"));
  const variant = widgetVariant(widgetType);
  const mode = parseWidgetMode(get("mode"));
  const referredBySignupToken = get("ref");
  const theme = parseThemeOverrides(get);

  const hdrs = await headers();
  const origin = originFromHeaders(hdrs);
  const ctx = await resolveTenantForRequest({
    tenantId: get("t"),
    origin,
  }).catch(() => null);
  if (!ctx) notFound();

  const repo = forTenant(ctx);
  const stored = await repo.campaigns.getById(campaignId);
  // A link only list (an updates list) has its own page only: it is never embedded on a site.
  if (!stored || stored.linkOnly) notFound();
  // A page taken down after a report (SITES_PUBLISH_ENABLED) refuses sign-ups, so its form isn't drawn either.
  if (await isTakenDown(ctx.tenantId, campaignId)) notFound();

  // Per-visitor content language: ?lng= / cookie → Accept-Language → launch
  // default, clamped to the launch's supported set (campaign over tenant).
  // Resolved server-side so SSR and hydration agree.
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  // The voice chat only where the brand's plan includes it (AI credits on, decision 34).
  const campaign = await withVoiceChatAsOffered(ctx, stored, tenant);
  const cookieLng = (await cookies()).get("lng")?.value;
  const locale = resolveVisitorLocale({
    explicit: (get("lng") || undefined) ?? cookieLng,
    acceptLanguage: hdrs.get("accept-language"),
    campaign,
    tenant,
  });
  const messages = getWidgetMessages(locale);
  const dir = localeInfo(locale).dir;
  const supportedLocales = supportedLocalesFor(campaign, tenant);
  const t = (key: string, vars?: Record<string, string | number>) => getMessage(locale, key, vars);

  const style = campaign.configurationStyleJson;
  // Once the idea's page is live, the form takes the colours its Waitlist block has there
  // (SITES_FORM_FOLLOWS_PAGE_ENABLED), unless the idea uses its own colours or the pasted code sets
  // a colour of its own, which keeps every colour as that code and Branding say.
  const pastedColours = Boolean(theme.buttonColor || theme.fontColor || theme.backgroundColor);
  const look = pastedColours || usesOwnColours(style) ? null : (await pageFormLook(ctx, campaign, tenant))?.look ?? null;
  const buttonColor = look?.button ?? theme.buttonColor ?? style.widgetButtonColor ?? "#111827";
  const fontColor = look?.ink ?? theme.fontColor ?? style.widgetFontColor;
  // Like button/font above, the saved campaign colour is the fallback when no
  // per-embed query override is present — otherwise a saved background never
  // reaches a real embed (the snippet carries no colour; only the preview does).
  const backgroundColor = look?.ground ?? theme.backgroundColor ?? style.widgetBackgroundColor;
  const showHeader = !campaign.removeWidgetHeaders;
  const showCount = !campaign.hideCounts;
  // Post-signup voice CTA. Applies to every variant: the compact mini/docked
  // treatment is pre-signup only — on success all variants render the same
  // SignupSuccess card, and EmbedAutoResize grows the iframe to fit it (exactly
  // as it already does for the social-share section). Mic delegation for the
  // iframe is handled in next.config.ts + embed.js.
  // The notice line shows while the launch reads its chats with AI (VOICE_INSIGHTS_ENABLED, ADR-0032).
  const aiNotice = campaign.aiConversation?.enabled ? await widgetVoiceNotice(ctx, campaign, tenant, async () => tenant) : undefined;
  const aiConversation = campaign.aiConversation?.enabled
    ? { enabled: true, introLine: campaign.aiConversation.introLine, ...(aiNotice ? { notice: aiNotice } : {}) }
    : undefined;

  // What people agree to, under the button (CONSENT_WORDING_ENABLED, piece F3); off: nothing.
  const consent =
    mode === "CHECK" || isClosed(campaign) ? undefined : formConsent(await shownWords(ctx, campaign, tenant).catch(() => null), t("email.footer.privacy"));

  const totalSignups = showCount
    ? await repo.signups.count([["campaignId", "==", campaignId]])
    : 0;
  // Only the full widget shows the leaderboard; mini/docked and the status-check
  // mode stay compact.
  const leaderboard =
    mode !== "CHECK" && variant === "full"
      ? await getLeaderboard(ctx, campaign)
      : [];

  return (
    <>
      {/* Force a transparent canvas so the widget blends into the host page. */}
      <style>{"html,body{background:transparent!important}body{margin:0}"}</style>
      {look ? <style>{formColourRules(`.${FORM_LOOK_CLASS}`)}</style> : null}
      <EmbedAutoResize background={backgroundColor} campaignId={campaign.id} countVisits={isSitesVisitsEnabled()}>
        <div
          className={`mx-auto flex max-w-md flex-col gap-5 px-4 py-4${look ? ` ${FORM_LOOK_CLASS}` : ""}`}
          lang={locale}
          dir={dir}
          style={look ? { ...look.style, color: look.ink } : fontColor ? { color: fontColor } : undefined}
        >
          <LanguageSwitcher
            locales={supportedLocales}
            current={locale}
            label={t("widget.common.language")}
          />
          {showHeader ? (
            <header className="space-y-1 text-center">
              <h1
                className={`${waitlistNameSizeClass("widget", style.waitlistNameSize)} font-semibold tracking-tight`}
              >
                {campaign.waitlistName}
              </h1>
              {showCount && totalSignups > 0 ? (
                <p className={`${signupCountSizeClass("widget", style.signupCountSize)} text-neutral-500`}>
                  {t("widget.header.joinOthers", { count: formatNumber(locale, totalSignups) })}
                </p>
              ) : null}
            </header>
          ) : null}

          {mode === "CHECK" ? (
            <StatusCheck
              campaignId={campaign.id}
              buttonColor={buttonColor}
              defaultOpen
              messages={messages}
              locale={locale}
            />
          ) : isClosed(campaign) ? (
            // Archived launch: show a compact closed notice instead of the form.
            <WaitlistClosed compact message={t("widget.closed.message")} />
          ) : (
            <SignupForm
              campaignId={campaign.id}
              requiredContactDetail={campaign.requiredContactDetail}
              usesFirstnameLastname={campaign.usesFirstnameLastname}
              questions={formQuestions(campaign.questions)}
              referredBySignupToken={referredBySignupToken}
              buttonColor={buttonColor}
              successMessage={style.statusDescription ?? t("widget.success.onList")}
              joinButtonLabel={style.joinButtonLabel ?? t("widget.signup.joinCta")}
              joinButtonShape={style.joinButtonShape ?? "rounded"}
              variant={variant}
              embedded
              aiConversation={aiConversation}
              messages={messages}
              locale={locale}
              {...(consent ? { consent } : {})}
            />
          )}

          {leaderboard.length > 0 ? (
            <section className="space-y-2">
              <h2 className="text-center text-xs font-semibold uppercase tracking-widest text-neutral-500">
                {t("widget.leaderboard.title")}
              </h2>
              <ol className="space-y-1">
                {leaderboard.map((entry) => (
                  <li
                    key={entry.rank}
                    className="flex items-center justify-between rounded-md border border-neutral-200 px-3 py-1.5 text-xs dark:border-neutral-800"
                  >
                    <span>
                      <span className="mr-2 tabular-nums text-neutral-400">
                        #{entry.rank}
                      </span>
                      {entry.first_name ?? t("widget.leaderboard.someone")} {entry.last_name ?? ""}
                    </span>
                    <span className="font-medium tabular-nums">
                      {pluralText(messages, locale, entry.amount_referred, "widget.leaderboard.referrals")}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </div>
      </EmbedAutoResize>
    </>
  );
}
