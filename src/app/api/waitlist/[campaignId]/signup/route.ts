import { NextResponse } from "next/server";
import {
  resolveTenantForRequest,
  forTenant,
  creditReferral,
  getTenantById,
  TenantNotFoundError,
  type TenantContext,
} from "@/lib/tenant";
import { inboxName, resolveSender } from "@/lib/email/sender";
import { transactionalTag } from "@/lib/email/sends";
import { originFromHeaders } from "@/lib/http/origin";
import { tenantParamFromUrl, appendTenantParam } from "@/lib/http/tenantParam";
import {
  PageSignupInputSchema,
  SignupInputWithWordsSchema,
  validateSignupAgainstCampaign,
} from "@/lib/waitlist/signupInput";
import { createSignup } from "@/lib/waitlist/signupService";
import { buildSharePayload } from "@/lib/waitlist/postSignup";
import { verifyRecaptcha } from "@/lib/security/recaptcha";
import { isClosed, WAITLIST_CLOSED } from "@/lib/waitlist/closed";
import { sendEmail } from "@/lib/email";
import { verificationEmail } from "@/lib/email/templates";
import { resolveTransactionalEmailStyle } from "@/lib/email/resolveEmailStyle";
import { syncSignupToAudience } from "@/lib/mailchimp";
import { enrolSignupInWaitlistJourney } from "@/lib/journey/router";
import { recordSignupContact } from "@/lib/crm/contactService";
import { consentOnOffersTick, consentOnSignup } from "@/lib/consent/record";
import { consentGate } from "@/lib/email/consentGate";
import { personStopped } from "@/lib/email/consentCheck";
import { isConsentCheckEnabled, isConsentWordingEnabled } from "@/lib/consent/flags";
import { keptOffersVersion, keptVersion, offersBoxOn } from "@/lib/consent/wordingStore";
import { resolveVisitorLocale } from "@/lib/i18n/locale";
import { resolveProductName } from "@/lib/types/campaign";
import { confirmPagePath } from "@/lib/waitlist/siteConfirmHttp";
import { platformOrigin } from "@/lib/platform/origin";
import { isSitesPageKeysEnabled, isSitesPublishEnabled } from "@/lib/sites/flags";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { isOwnAddress, previewPath } from "@/lib/sites/pages/preview";
import { isTakenDown } from "@/lib/sites/reporting/takedowns";
import { checkPageRequest, pageKeyFromUrl, pagePreflight, pageRefusal, withPageCors, type PageCheck } from "@/lib/sites/cors";
import { isPageLimited } from "@/lib/sites/limits";
import { isPagesOrigin } from "@/lib/sites/built/hosts";
import { isLocalOrigin, keptAddress, pageAddress, pageOrigins } from "@/lib/sites/origins";
import { brandPageAddresses } from "@/lib/sites/tagVerify";
import { createTestSignup, dropTestSignup, markTestEmailed, testSharePayload } from "@/lib/sites/testSignups";
import { isTeamAddress } from "@/lib/team/address";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A part on a brand's own page (SITES_PAGE_KEYS_ENABLED) asks first, since it posts JSON from
 * another site: answered from its page key in the address. Without a page key, or with the switch
 * off, the answer Next gives a route with only POST.
 */
export async function OPTIONS(req: Request) {
  if (isSitesPageKeysEnabled() && pageKeyFromUrl(req.url)) return pagePreflight(req, "POST, OPTIONS");
  return new NextResponse(null, { status: 204, headers: { Allow: "OPTIONS, POST" } });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ campaignId: string }> },
) {
  const { campaignId } = await params;
  if (isSitesPageKeysEnabled() && pageKeyFromUrl(req.url)) return pagePost(req, campaignId);
  if (new URL(req.url).searchParams.get("preview") === "1") {
    // A preview left open after its switch went off must never become a real, counted sign-up.
    if (!isSitesPublishEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return previewPost(req, campaignId);
  }
  return signup(req, campaignId, null);
}

/**
 * A sign-up from the team only preview of an idea's page (SITES_PUBLISH_ENABLED): from this same
 * address, by a signed in member of the idea's brand. It takes the same checks as any sign-up, then
 * goes to the test store, and the confirm email goes only to the signed in person's own address.
 */
async function previewPost(req: Request, campaignId: string): Promise<Response> {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return signup(req, campaignId, null, ctx);
}

/**
 * A sign-up from a part on a brand's own page. The brand and launch come from the page key, the
 * page must be on one of the brand's verified domains (or, as a test, a person's own computer),
 * and every answer carries the page's CORS headers. A real sign-up then takes the same path as the
 * hosted form's; a test goes to its own store and nothing else happens.
 */
interface PageRun {
  check: Extract<PageCheck, { ok: true }>;
  /** YouGrow's own address, for the confirm link: the platform's, else this request's. */
  appOrigin: string;
  body: unknown;
}

async function pagePost(req: Request, campaignId: string): Promise<Response> {
  const body: unknown = await req.json().catch(() => null);
  const wantsTest = typeof body === "object" && body !== null && (body as { test?: unknown }).test === true;
  const check = await checkPageRequest(req, { campaignId, wantsTest });
  if (!check.ok) return pageRefusal(req, check.error);
  if (await isPageLimited(req, check.key.keyId, check.test ? "test" : "signup")) return pageRefusal(req, "too_many");
  const res = await signup(req, campaignId, { check, appOrigin: platformOrigin() || originFromHeaders(req.headers), body });
  return withPageCors(res, check.origin);
}

async function signup(req: Request, campaignId: string, page: PageRun | null, preview: TenantContext | null = null): Promise<Response> {
  const origin = originFromHeaders(req.headers);
  const tenantId = tenantParamFromUrl(req.url);

  // Resolve tenant + region from the explicit ?t= hint, else the request host
  // (routing only, never an authorization grant). A page's sign-up has its brand from its page key.
  let ctx: TenantContext;
  if (page) ctx = page.check.ctx;
  // The preview's brand is the signed in person's: another brand's idea is not found below.
  else if (preview) ctx = preview;
  else {
    try {
      ctx = await resolveTenantForRequest({ tenantId, origin });
    } catch (err) {
      if (err instanceof TenantNotFoundError) {
        return NextResponse.json({ error: "unknown_tenant" }, { status: 404 });
      }
      throw err;
    }
  }

  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  // A link only list never has a page key, so a page never posts to one, even if it became one later.
  // Nor does it have a page from blocks, so it has no preview.
  if (!campaign || ((page || preview) && campaign.linkOnly)) {
    return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
  }
  // A page taken down after a report (SITES_PUBLISH_ENABLED) takes no sign-ups from its address.
  // Nor from a page we host at the brand's own address, which someone may still have open. A part on
  // the brand's own page elsewhere has a page key and is not that page, so it goes on.
  if ((!page || isPagesOrigin(page.check.origin)) && (await isTakenDown(ctx.tenantId, campaign.id))) {
    return NextResponse.json({ error: "page_taken_down" }, { status: 410 });
  }
  // Archived launches are closed to NEW signups (data preserved, just no intake).
  if (isClosed(campaign)) {
    return NextResponse.json({ error: WAITLIST_CLOSED }, { status: 409 });
  }

  // Shape validation (strict: rejects unknown fields). A form rendered while CONSENT_WORDING_ENABLED
  // was on (F3) also sends the version of the words it showed, and the offers box's when ticked: both
  // are always accepted, so a page still open after the switch goes off never fails, and read only
  // while it is on.
  const body: unknown = page ? page.body : await req.json().catch(() => null);
  const wordingOn = isConsentWordingEnabled() && !campaign.linkOnly;
  const parsed = (page ? PageSignupInputSchema : SignupInputWithWordsSchema).safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "invalid_input",
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }

  // Campaign-specific validation (required contact, name, answers vs questions).
  const v = validateSignupAgainstCampaign(campaign, parsed.data);
  if (!v.ok) {
    return NextResponse.json(
      { error: "validation_failed", issues: v.errors },
      { status: 400 },
    );
  }

  // Bot defense (feature-flagged; passes through when disabled). A page's token must have been made
  // on one of the brand's verified domains. A test on a person's own computer has no token to check
  // (no such host is on the key): its stricter limit stands in.
  const localTest = page !== null && page.check.test && isLocalOrigin(page.check.origin);
  const captcha = localTest
    ? { ok: true, skipped: true }
    : page
      ? await verifyRecaptcha(parsed.data.recaptchaToken, "signup", { allowedHosts: page.check.allowedOrigins.map(hostnameOf).filter(Boolean) })
      : await verifyRecaptcha(parsed.data.recaptchaToken, "signup");
  if (!captcha.ok) {
    return NextResponse.json(
      { error: "captcha_failed", reason: captcha.reason },
      { status: 400 },
    );
  }

  // When resolved via the shared platform host (?t=), links back to ourselves
  // must carry the tenant id so they resolve the same tenant. On a custom domain
  // (origin-resolved) it's omitted: the host already identifies the tenant. A page's sign-up came
  // to YouGrow's own address with only its page key, so its links always carry the tenant id.
  const linkTenantId = page || ctx.source === "tenant_param" ? ctx.tenantId : undefined;
  // Links back to YouGrow: this request's host, or for a page's sign-up YouGrow's own address.
  const appOrigin = page ? page.appOrigin : origin;
  // The page a part signed them up on, when it sits on the page's verified origin.
  const sentPageUrl = (parsed.data as { pageUrl?: string }).pageUrl;
  const pageUrl = page ? pageAddress(sentPageUrl, page.check.origin) : null;

  // Load the tenant once: feeds both the email sender and the locale fallback.
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);

  // Re-validate the visitor's claimed language server-side: an explicit body
  // value is honoured only if the launch supports it, else Accept-Language, else
  // the launch/tenant default. Stored so this signup's emails match the language
  // they signed up in.
  const visitorLocale = resolveVisitorLocale({
    explicit: parsed.data.locale,
    acceptLanguage: req.headers.get("accept-language"),
    campaign,
    tenant,
  });

  // A test from a part (SITES_TEST_SIGNUPS_ENABLED): the same checks as above, then its own store
  // and nothing else. Never a person, consent, referral credit, sync, journey or count.
  if (page?.check.test) {
    return testSignup(ctx, campaign, parsed.data, { tenant, pageUrl: pageUrl ?? `${page.check.origin}/`, appOrigin, linkTenantId: ctx.tenantId, locale: visitorLocale });
  }
  // A test from the preview: back to the preview when confirmed, and mail only to the person's own address.
  if (preview) {
    return testSignup(ctx, campaign, parsed.data, {
      tenant,
      pageUrl: appendTenantParam(`${origin}${previewPath(campaign.id)}`, ctx.tenantId),
      appOrigin: origin,
      linkTenantId: ctx.tenantId,
      locale: visitorLocale,
      isTeam: async (email) => isOwnAddress(email, preview.email),
    });
  }

  // What they agreed to (F3): the version the page sent, as sent (none sent: none kept, never
  // today's in its place), and the offers box's only when they ticked it while the brand has the box
  // on. Kept on the sign-up as ids, never the words, and recorded with their agreement.
  let words: { consentTextVersion: string | null; consentOffersVersion: string | null } | null = null;
  if (wordingOn) {
    words = {
      consentTextVersion: keptVersion(parsed.data.consentVersion),
      consentOffersVersion: keptOffersVersion(parsed.data.offersVersion, parsed.data.offersVersion ? await offersBoxOn(ctx).catch(() => false) : false),
    };
  }

  // With the consent check on (piece F2): an address whose own unsubscribe from everything or spam
  // report stands is asked to confirm, as a site sign-up is, instead of agreeing at once. Only a
  // confirmed agreement lifts a stop they made. A record that can't be read changes nothing.
  const askToConfirm =
    !campaign.linkOnly && !campaign.usesSignupVerification && isConsentCheckEnabled() && parsed.data.email
      ? await personStopped(ctx, parsed.data.email).catch(() => false)
      : false;

  // A page's own fields stay out of the record: only its checked address is kept.
  const { pageUrl: _pageUrl, test: _test, referrerUrl: cameFrom, ...input } = parsed.data as typeof parsed.data & { pageUrl?: string; test?: boolean };
  // Where they came from is kept as a visit keeps it: the page around an embed with its path on one of the
  // brand's verified domains, and any other address as its site alone. A part names its page itself.
  const ownPages = page ? [] : pageOrigins(brandPageAddresses(tenant), [platformOrigin(), origin]);
  const referrerUrl = cameFrom ? keptAddress(cameFrom, ownPages) : null;
  const extra = { ...(words ?? {}), ...(pageUrl ? { pageUrl } : {}) };
  const result = await createSignup(ctx, campaign, { ...input, ...(referrerUrl ? { referrerUrl } : {}) }, {
    // A link only list always asks people to confirm, whatever its settings say.
    ...(campaign.linkOnly || askToConfirm ? { requireVerification: true } : {}),
    hostedPageBaseUrl: appOrigin,
    captchaValid: captcha.ok && !captcha.skipped,
    tenantId: linkTenantId,
    locale: visitorLocale,
    ...(Object.keys(extra).length ? { extra } : {}),
    ...(pageUrl ? { referralPageUrl: pageUrl } : {}),
  });

  // Double opt-in: an unverified signup gets a confirmation email; the referrer
  // is credited only once the referee verifies (see the verify route).
  if (
    !result.alreadyJoined &&
    result.signup.status === "unverified" &&
    result.signup.email &&
    result.signup.verificationToken
  ) {
    // A link only list's email always opens the Confirm subscription page, where only pressing the
    // button confirms, so a mail scanner that opens links can't confirm for someone.
    const verifyUrl =
      campaign.linkOnly
        ? `${origin}${confirmPagePath(campaign.id, { token: result.signup.verificationToken }, linkTenantId)}`
        : appendTenantParam(`${appOrigin}/api/waitlist/${campaign.id}/verify?token=${encodeURIComponent(result.signup.verificationToken)}`, linkTenantId);
    // The confirmation is transactional (F2): with the consent check on, only a spam report or a
    // hard bounce on the address stops it, and the sign-up keeps why. The answer is the same as for
    // anyone, so it never says an address is blocked. Off: sent whatever the address's state.
    // A read that fails sends it, as today: the sign-up must never be stranded half way.
    const consent = await consentGate(ctx, "hosted_confirm", { email: result.signup.email, purpose: "transactional" }, () => true).catch(() => ({ ok: true, why: null }));
    const blocked = !consent.ok;
    if (blocked) await forTenant(ctx).signups.update(result.signup.id, { confirmationSkip: consent.why ?? "never_agreed" }).catch(() => {});
    let emailSent = false;
    if (!blocked) {
      try {
        const email = {
          to: result.signup.email,
          // Name the product in copy, not the (possibly CTA-style) <h1> headline.
          waitlistName: resolveProductName(campaign),
          firstName: result.signup.firstName,
          verifyUrl,
          locale: visitorLocale,
          // A link only list confirms a subscription, never a place on a waitlist.
          ...(campaign.linkOnly ? { kind: "newsletter" as const } : {}),
        };
        // The Email style's colour header, button colour and card. A styled render that throws
        // sends today's plain email instead: a throw here would otherwise cost the visitor their
        // signup (the 503 below).
        let message = verificationEmail(email);
        try {
          const style = resolveTransactionalEmailStyle(tenant);
          if (style) message = verificationEmail({ ...email, style });
        } catch (err) {
          console.warn(`styled verification email failed for ${campaign.id}, sending it plain:`, err);
        }
        // Send from the tenant/campaign custom domain when configured + verified.
        const sender = resolveSender(tenant, campaign);
        const r = await sendEmail({
          ...message,
          fromEmail: sender.fromEmail,
          fromName: inboxName(tenant, sender),
          replyTo: sender.replyTo,
          ...transactionalTag(ctx.tenantId),
        });
        emailSent = r.sent;
      } catch (err) {
        console.warn(`verification email failed for ${campaign.id}:`, err);
      }
    }
    // If a verification-required campaign couldn't actually send the email in a
    // real environment (no/broken provider), don't strand the user as a stuck
    // unverified signup: remove it and fail loudly so a retry can try again.
    // The emulator log-provider path (dev/tests) is intentionally allowed.
    if (!emailSent && !blocked && !process.env.FIRESTORE_EMULATOR_HOST) {
      try {
        await forTenant(ctx).signups.delete(result.signup.id);
      } catch {
        /* best effort */
      }
      return NextResponse.json(
        { error: "verification_unavailable" },
        { status: 503 },
      );
    }
  }

  // Credit the referrer — only on a genuinely NEW, verified signup (idempotent
  // re-submits skip this). A credit failure must never fail the signup itself.
  if (
    !result.alreadyJoined &&
    result.signup.status === "verified_active" &&
    result.signup.referredBySignupToken
  ) {
    try {
      await creditReferral(
        ctx,
        campaign.id,
        result.signup.referredBySignupToken,
        result.signup.referralToken,
        campaign.spotsToMoveUponReferral,
      );
    } catch (err) {
      // Best-effort: never block the signup on referral attribution. Log so a
      // dropped credit is observable (transient Firestore/contention error).
      console.warn(
        `referral credit failed for campaign=${campaign.id} referrer=${result.signup.referredBySignupToken}:`,
        err,
      );
    }
  }

  // Unified CRM: materialise/refresh the person-level contact for ANY retained
  // signup (verified or unverified — a failed-verification signup was already
  // deleted above, so no orphan contact). Best-effort: a CRM hiccup must never
  // fail the signup. Corporate + verified contacts also queue Agent-1 enrichment.
  try {
    await recordSignupContact(ctx, campaign, result.signup);
  } catch (err) {
    console.warn(`[crm] contact upsert on signup failed for ${campaign.id}:`, err);
  }
  // Consent in one place (CONSENT_RECORD_ENABLED): an idea that needs no confirming is agreed to
  // now, after the person record above and before the journey and the audience sync below, so they
  // find it. Never fails the sign-up.
  if (!result.alreadyJoined && result.signup.status === "verified_active") {
    await consentOnSignup(ctx, result.signup, "sign_up_form");
  }
  // Someone already on the list who ticked the offers box this time (F3): recorded now when their
  // sign-up is confirmed, else kept on it for their confirm. Never fails the sign-up.
  if (result.alreadyJoined && words?.consentOffersVersion) {
    if (result.signup.status === "verified_active") await consentOnOffersTick(ctx, result.signup, words.consentOffersVersion);
    else if (result.signup.status === "unverified") await forTenant(ctx).signups.update(result.signup.id, { consentOffersVersion: words.consentOffersVersion }).catch(() => {});
  }

  // No-verification campaigns are verified_active immediately → sync to the
  // marketing audience now (verification campaigns sync on the verify step).
  if (
    !result.alreadyJoined &&
    result.signup.status === "verified_active" &&
    result.signup.email
  ) {
    try {
      await syncSignupToAudience(ctx, campaign, result.signup);
    } catch (err) {
      console.warn(
        `[mailchimp] audience sync on signup failed for ${campaign.id}:`,
        err,
      );
    }
    // Enrol immediately-active (no-verification) signups into the journey too —
    // verification campaigns enrol on the verify step instead.
    try {
      await enrolSignupInWaitlistJourney(ctx, campaign.id, result.signup);
    } catch (err) {
      console.warn(
        `[journey] enrollment on signup failed for ${campaign.id}:`,
        err,
      );
    }
  }


  // A link only list (an updates list, RAISE_UPDATES_ENABLED) answers the same for a new address
  // and one already on it, so the answer never says who is on the list: never a count, a position
  // or a referral link either.
  if (campaign.linkOnly) {
    return NextResponse.json(
      {
        ok: true,
        ...(process.env.FIRESTORE_EMULATOR_HOST && !result.alreadyJoined && result.signup.verificationToken
          ? { _devVerificationToken: result.signup.verificationToken }
          : {}),
      },
      { status: 202 },
    );
  }

  // Gamified payoff: the verified user's live position + a ready-to-share message
  // (rank only exists once verified_active — unverified signups aren't counted).
  const share = await buildSharePayload(ctx, campaign, result.signup);

  return NextResponse.json(
    {
      alreadyJoined: result.alreadyJoined,
      status: result.signup.status,
      needsVerification: result.signup.status === "unverified",
      referralToken: result.signup.referralToken,
      totalSignups: result.totalSignups,
      // Post-signup share section (see components/waitlist/ShareSection).
      ...share,
      // Emulator-only test hook — never exposed against real Firestore.
      ...(process.env.FIRESTORE_EMULATOR_HOST && result.signup.verificationToken
        ? { _devVerificationToken: result.signup.verificationToken }
        : {}),
    },
    { status: result.alreadyJoined ? 200 : 201 },
  );
}

function hostnameOf(origin: string): string {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * A test sign-up from a part (SITES_TEST_SIGNUPS_ENABLED): written only to `test_signups`, and
 * confirmed at once. Every test gets the same answer, whoever's address it is, with no count: the
 * answer never says who is on the brand's team or how many people joined. On a launch that asks
 * people to confirm, a team member's own address also gets the confirm email, with no name in it,
 * since anyone can send a test.
 */
async function testSignup(
  ctx: TenantContext,
  campaign: Campaign,
  input: Parameters<typeof createTestSignup>[2],
  opts: { tenant: Tenant | null; pageUrl: string; appOrigin: string; linkTenantId: string; locale: string | null; isTeam?: (email: string) => Promise<boolean> },
): Promise<Response> {
  const result = await createTestSignup(ctx, campaign, input, {
    pageUrl: opts.pageUrl,
    locale: opts.locale,
    isTeam: opts.isTeam ?? ((email) => isTeamAddress(ctx, email)),
  });
  const { test } = result;
  if (result.sendConfirm && test.email && test.verificationToken) {
    const verifyUrl = appendTenantParam(`${opts.appOrigin}/api/waitlist/${campaign.id}/verify?token=${encodeURIComponent(test.verificationToken)}`, opts.linkTenantId);
    let sent = false;
    try {
      const sender = resolveSender(opts.tenant, campaign);
      const r = await sendEmail({
        ...verificationEmail({ to: test.email, waitlistName: resolveProductName(campaign), firstName: null, verifyUrl, locale: opts.locale }),
        fromEmail: sender.fromEmail,
        fromName: inboxName(opts.tenant, sender),
        replyTo: sender.replyTo,
        ...transactionalTag(ctx.tenantId),
      });
      sent = r.sent;
    } catch (err) {
      console.warn(`test verification email failed for ${campaign.id}:`, err);
    }
    if (sent) await markTestEmailed(ctx, test.id);
    else if (!process.env.FIRESTORE_EMULATOR_HOST) {
      await dropTestSignup(ctx, test.id);
      return NextResponse.json({ error: "verification_unavailable" }, { status: 503 });
    }
  }
  return NextResponse.json(
    {
      test: true,
      alreadyJoined: result.alreadyJoined,
      status: "verified_active",
      needsVerification: false,
      referralToken: test.referralToken,
      totalSignups: null,
      ...testSharePayload(campaign, test),
      ...(process.env.FIRESTORE_EMULATOR_HOST && test.verificationToken ? { _devVerificationToken: test.verificationToken } : {}),
    },
    { status: result.alreadyJoined ? 200 : 201 },
  );
}
