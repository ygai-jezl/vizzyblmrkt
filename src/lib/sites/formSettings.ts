import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { isClosed } from "@/lib/waitlist/closed";
import { formConsent, shownWords } from "@/lib/consent/wordingStore";
import { getMessage, getWidgetMessages } from "@/lib/i18n/messages";
import { localeInfo, resolveVisitorLocale, supportedLocalesFor } from "@/lib/i18n/locale";
import { recaptchaEnabled } from "@/lib/security/recaptcha";

/**
 * What the waitlist parts on a brand's own page need to draw the launch's form
 * (SITES_COMPONENTS_ENABLED): its questions, the consent words under the button, the visitor's
 * language and its words, whether it is closed, and the count unless the launch hides counts.
 * Everything here is what the hosted page already shows anyone; nothing private (no sign-up, no
 * address, no setting a visitor can't see). A link only list never gets here: it has no page key.
 */
export interface FormSettings {
  launch: string;
  /** The launch's heading, as the hosted page shows it. */
  name: string;
  closed: boolean;
  hideCounts: boolean;
  /** People on the list, or null when the launch hides counts. */
  count: number | null;
  /** What the form asks for: EMAIL, PHONE, BOTH or EITHER. */
  contact: Campaign["requiredContactDetail"];
  /** First and last name too. */
  names: boolean;
  questions: Array<{ question: string; options: string[] | null; optional: boolean }>;
  /** The launch's own button label, else the language's. */
  joinLabel: string | null;
  leaderboard: boolean;
  /** The words under the button and their versions (CONSENT_WORDING_ENABLED), else null. */
  consent: ReturnType<typeof formConsent> | null;
  locale: string;
  languages: string[];
  dir: "ltr" | "rtl";
  /** The parts' words in the visitor's language. */
  messages: Record<string, string>;
  /** The public reCAPTCHA site key, while reCAPTCHA is on and the page isn't a test on a person's own computer. */
  recaptchaSiteKey: string | null;
  /** The page is a test: nothing it sends is counted. */
  test: boolean;
}

export async function formSettings(
  ctx: TenantContext,
  campaign: Campaign,
  tenant: Tenant | null,
  opts: { acceptLanguage?: string | null; lang?: string | null; test: boolean; localTest: boolean; db?: FirestoreLike },
): Promise<FormSettings> {
  const locale = resolveVisitorLocale({ explicit: opts.lang ?? undefined, acceptLanguage: opts.acceptLanguage ?? null, campaign, tenant });
  const closed = isClosed(campaign);
  const count = campaign.hideCounts ? null : await forTenant(ctx, opts.db).signups.count([["campaignId", "==", campaign.id]]).catch(() => null);
  const shown = closed ? null : await shownWords(ctx, campaign, tenant, opts.db).catch(() => null);
  const siteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY || null;
  return {
    launch: campaign.id,
    name: campaign.waitlistName,
    closed,
    hideCounts: campaign.hideCounts,
    count,
    contact: campaign.requiredContactDetail,
    names: campaign.usesFirstnameLastname,
    questions: campaign.questions.map((q) => ({ question: q.question_value, options: q.answer_value ?? null, optional: Boolean(q.optional) })),
    joinLabel: campaign.configurationStyleJson.joinButtonLabel?.trim() || null,
    leaderboard: campaign.usesLeaderboard,
    consent: formConsent(shown, getMessage(locale, "email.footer.privacy")) ?? null,
    locale,
    languages: supportedLocalesFor(campaign, tenant),
    dir: localeInfo(locale).dir === "rtl" ? "rtl" : "ltr",
    messages: getWidgetMessages(locale),
    recaptchaSiteKey: recaptchaEnabled() && !opts.localTest ? siteKey : null,
    test: opts.test,
  };
}
