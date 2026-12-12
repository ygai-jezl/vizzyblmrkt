import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import type { TestSignup } from "@/lib/types/testSignup";
import type { SignupInput } from "@/lib/waitlist/signupInput";
import { deterministicSignupId, generateReferralToken, generateVerificationToken, normalizeEmail } from "@/lib/waitlist/identifiers";
import { DEFAULT_SHARE_MESSAGE, parseEnabledPlatforms } from "@/lib/waitlist/socialPlatforms";
import type { SharePayload } from "@/lib/waitlist/postSignup";
import { renderMergeVars } from "@/lib/email/mergeVars";

/**
 * Test sign-ups (SITES_TEST_SIGNUPS_ENABLED): the whole loop of a launch's waitlist parts, tried
 * on a person's own computer before any domain is verified, with nothing real touched. A test is
 * written only to `test_signups` (never `signups`), so nothing that reads sign-ups can count it.
 * It skips every side effect a real sign-up has: no person record, consent record, referral
 * credit, audience sync, journey or count. Every test is confirmed at once, so the form shows
 * You're in and every test gets the same answer: the answer never says whether an address is on
 * the brand's team. On a launch that asks people to confirm, a team member's own address also gets
 * the confirm email, so they can see it and where its link lands; no one else is ever emailed.
 * Each test is deleted a day after it was made, by a time to live on `ttlAt`, and reads treat an
 * older one as gone even before the time to live removes it.
 */

/** How long a test lasts. */
export const TEST_KEEP_MS = 24 * 60 * 60 * 1000;

/** A test's confirm token starts with this, which a real token (base64url) never contains. */
export const TEST_TOKEN_PREFIX = "test.";

export function isTestToken(token: string | null | undefined): boolean {
  return typeof token === "string" && token.startsWith(TEST_TOKEN_PREFIX);
}

/** The page's own address with the referral token: where a share link lands. */
export function pageReferralLink(pageUrl: string, referralToken: string): string {
  return `${pageUrl}${pageUrl.includes("?") ? "&" : "?"}ref=${encodeURIComponent(referralToken)}`;
}

function expired(test: Pick<TestSignup, "createdAt">, nowMs: number): boolean {
  const made = Date.parse(test.createdAt);
  return !Number.isFinite(made) || nowMs - made >= TEST_KEEP_MS;
}

export interface CreateTestSignupOptions {
  /** The page the test came from (scheme, host, port and path), already checked against its origin. */
  pageUrl: string;
  /** Whether an address is a team member's own: only then does a confirm email go. */
  isTeam: (email: string) => Promise<boolean>;
  locale?: string | null;
  db?: FirestoreLike;
  nowMs?: number;
}

export interface TestSignupResult {
  test: TestSignup;
  /** The same address tried this launch within the day. */
  alreadyJoined: boolean;
  /** Send the confirm email now (a new test, to a team member's own address, on a launch that confirms). Never changes the answer. */
  sendConfirm: boolean;
}

/**
 * Make a test sign-up, after the caller ran the same checks as a real one (the form's input and
 * the launch's questions). Writes only to `test_signups`. A test older than a day with the same
 * address is replaced, as if the time to live had already removed it.
 */
export async function createTestSignup(
  ctx: TenantContext,
  campaign: Campaign,
  input: SignupInput,
  opts: CreateTestSignupOptions,
): Promise<TestSignupResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const email = input.email ? normalizeEmail(input.email) : null;
  const phone = input.phone?.trim() || null;
  const id = deterministicSignupId(campaign.id, email ?? phone ?? "");
  // A launch that asks people to confirm also emails a test's confirm link, only to the team's own inbox.
  const team = campaign.usesSignupVerification && email ? await opts.isTeam(email) : false;
  const referralToken = generateReferralToken();
  const fresh: Omit<TestSignup, "id" | "tenantId"> = {
    campaignId: campaign.id,
    firstName: input.firstName ?? null,
    lastName: input.lastName ?? null,
    email,
    phone,
    ...(input.answers?.length
      ? {
          answers: input.answers.map((a) => ({
            question_value: a.question_value,
            optional: campaign.questions.find((q) => q.question_value === a.question_value)?.optional ?? true,
            answer_value: a.answer_value,
          })),
        }
      : {}),
    status: "verified_active",
    verificationToken: team ? `${TEST_TOKEN_PREFIX}${generateVerificationToken()}` : null,
    referralToken,
    referralLink: pageReferralLink(opts.pageUrl, referralToken),
    pageUrl: opts.pageUrl,
    locale: opts.locale ?? null,
    confirmEmailed: false,
    createdAt: new Date(nowMs).toISOString(),
    ttlAt: new Date(nowMs + TEST_KEEP_MS),
  };
  const repo = forTenant(ctx, opts.db).testSignups;
  // A test older than a day is gone, even if the time to live hasn't removed it yet.
  const existing = await repo.getById(id);
  if (existing && expired(existing, nowMs)) await repo.delete(id).catch(() => {});
  const { doc, created } = await repo.upsert(id, () => fresh, () => null);
  return { test: doc, alreadyJoined: !created, sendConfirm: created && Boolean(doc.verificationToken) };
}

/** Note that a test's confirm email went. Best effort. */
export async function markTestEmailed(ctx: TenantContext, id: string, db?: FirestoreLike): Promise<void> {
  await forTenant(ctx, db)
    .testSignups.update(id, { confirmEmailed: true })
    .catch(() => {});
}

/** Take a test back out, when its confirm email couldn't go. Best effort. */
export async function dropTestSignup(ctx: TenantContext, id: string, db?: FirestoreLike): Promise<void> {
  await forTenant(ctx, db)
    .testSignups.delete(id)
    .catch(() => {});
}

/**
 * Confirm a test by its confirm link's token. Nothing else happens: no referral credit, person,
 * consent, sync or journey. A test older than a day is gone.
 */
export async function confirmTestSignup(
  ctx: TenantContext,
  campaignId: string,
  token: string,
  opts: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<{ status: "verified" | "already_verified"; test: TestSignup } | { status: "invalid" }> {
  if (!isTestToken(token)) return { status: "invalid" };
  const nowMs = opts.nowMs ?? Date.now();
  const repo = forTenant(ctx, opts.db).testSignups;
  const rows = await repo.find({ where: [["campaignId", "==", campaignId], ["verificationToken", "==", token]], limit: 1 }).catch(() => []);
  const test = rows[0];
  if (!test || expired(test, nowMs)) return { status: "invalid" };
  if (test.status === "verified_active") return { status: "already_verified", test };
  const updated = await repo.claim(test.id, (cur) => (cur.status === "unverified" ? { status: "verified_active" as const } : null));
  return updated ? { status: "verified", test: updated } : { status: "already_verified", test };
}

/** A test by its (public) referral token, for the page a confirm link lands on. Null once it is a day old. */
export async function findTestByReferral(
  ctx: TenantContext,
  campaignId: string,
  referralToken: string,
  opts: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<TestSignup | null> {
  const rows = await forTenant(ctx, opts.db)
    .testSignups.find({ where: [["campaignId", "==", campaignId], ["referralToken", "==", referralToken]], limit: 1 })
    .catch(() => []);
  const test = rows[0];
  return test && !expired(test, opts.nowMs ?? Date.now()) ? test : null;
}

/** A test by its address, for Check my place on a test page. Null once it is a day old. */
export async function findTestByEmail(
  ctx: TenantContext,
  campaignId: string,
  email: string,
  opts: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<TestSignup | null> {
  const test = await forTenant(ctx, opts.db).testSignups.getById(deterministicSignupId(campaignId, normalizeEmail(email)));
  return test && !expired(test, opts.nowMs ?? Date.now()) ? test : null;
}

/**
 * The You're in payload for a test, in the same shape a real sign-up's has: never a place (a test
 * is never counted) and never a referral count.
 */
export function testSharePayload(campaign: Campaign, test: TestSignup): SharePayload {
  const asSignup = { firstName: test.firstName, lastName: test.lastName, referralLink: test.referralLink, amountReferred: 0, metadata: undefined } as unknown as Signup;
  return {
    rank: null,
    amountReferred: 0,
    referralLink: test.referralLink,
    shareMessage: renderMergeVars(campaign.configurationStyleJson.shareMessage || DEFAULT_SHARE_MESSAGE, { signup: asSignup, campaign }),
    enabledSharePlatforms: parseEnabledPlatforms(campaign.configurationStyleJson.enabledSharePlatforms),
    hideCounts: campaign.hideCounts,
  };
}
