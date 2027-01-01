import { z } from "zod";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { isClosed } from "@/lib/waitlist/closed";
import { formQuestions } from "@/lib/waitlist/questions";
import { formConsent, shownWords } from "@/lib/consent/wordingStore";
import { getMessage, getWidgetMessages } from "@/lib/i18n/messages";
import { localeInfo, resolveVisitorLocale, supportedLocalesFor } from "@/lib/i18n/locale";
import { recaptchaEnabled } from "@/lib/security/recaptcha";
import { isSitesVisitsEnabled } from "./flags";
import { partsLook } from "@/lib/looks/parts";

/**
 * What the waitlist parts on a brand's own page need to draw the launch's form
 * (SITES_COMPONENTS_ENABLED): its questions, the consent words under the button, the visitor's
 * language and its words, whether it is closed, and the count unless the launch hides counts.
 * Everything here is what the hosted page already shows anyone; nothing private (no sign-up, no
 * address, no setting a visitor can't see). A link only list never gets here: it has no page key.
 * The schema documents GET /api/sites/form in the OpenAPI spec.
 */
export const FormSettingsSchema = z.object({
  launch: z.string().describe("The launch's id, as the waitlist routes name it."),
  name: z.string().describe("The launch's heading, as the hosted page shows it."),
  closed: z.boolean().describe("The launch takes no new sign-ups."),
  hideCounts: z.boolean(),
  count: z.number().int().nullable().describe("People on the list, or null when the launch hides counts."),
  contact: z.enum(["EMAIL", "PHONE", "BOTH", "EITHER"]).describe("What the form asks for."),
  names: z.boolean().describe("First and last name too."),
  questions: z.array(
    z.object({
      question: z.string(),
      options: z.array(z.string()).nullable(),
      optional: z.boolean(),
      id: z.string().optional().describe("Sent back with an answer as question_id, so the question can be reworded meanwhile."),
      several: z.literal(true).optional().describe("People may pick several options: send an answer for each."),
    }),
  ),
  joinLabel: z.string().nullable().describe("The launch's own button label, else null for the language's."),
  leaderboard: z.boolean(),
  consent: z
    .object({
      words: z.string(),
      version: z.string(),
      privacyUrl: z.string().nullable(),
      privacyLabel: z.string(),
      offers: z.object({ words: z.string(), version: z.string() }).nullable(),
    })
    .nullable()
    .describe("The words under the button and the versions a sign-up sends back, while What people agree to is on."),
  locale: z.string(),
  languages: z.array(z.string()),
  dir: z.enum(["ltr", "rtl"]),
  messages: z.record(z.string(), z.string()).describe("The parts' words in the visitor's language."),
  recaptchaSiteKey: z.string().nullable().describe("The public reCAPTCHA site key, while reCAPTCHA is on and the page isn't a test on localhost."),
  test: z.boolean().describe("The page is a test: nothing it sends is counted."),
  countVisits: z.boolean().describe("The parts send one visit per page load to POST /api/sites/visit. Never for a test page."),
  look: z
    .object({
      accent: z.string().describe("The button's fill, six digit hex."),
      accentText: z.string().describe("The button's text, six digit hex, at least 4.5 to 1 on the fill."),
      radius: z.number().int().describe("Corners of fields, in px."),
      buttonRadius: z.number().int().describe("Corners of the button, in px (999 is a pill)."),
    })
    .nullable()
    .describe("The brand's look for the parts' button and corners, once the brand has picked one on Brand › Look. The parts use it under any --yg- variable the page sets."),
});
export type FormSettings = z.infer<typeof FormSettingsSchema>;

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
    questions: formQuestions(campaign.questions).map((q) => ({
      question: q.question_value,
      options: q.answer_value ?? null,
      optional: Boolean(q.optional),
      ...(q.id ? { id: q.id } : {}),
      ...(q.several ? { several: q.several } : {}),
    })),
    joinLabel: campaign.configurationStyleJson.joinButtonLabel?.trim() || null,
    leaderboard: campaign.usesLeaderboard,
    consent: formConsent(shown, getMessage(locale, "email.footer.privacy")) ?? null,
    locale,
    languages: supportedLocalesFor(campaign, tenant),
    dir: localeInfo(locale).dir === "rtl" ? "rtl" : "ltr",
    messages: getWidgetMessages(locale),
    recaptchaSiteKey: recaptchaEnabled() && !opts.localTest ? siteKey : null,
    test: opts.test,
    countVisits: isSitesVisitsEnabled() && !opts.test,
    look: partsLook(tenant),
  };
}
