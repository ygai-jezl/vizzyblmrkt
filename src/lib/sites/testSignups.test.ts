import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import type { Campaign } from "@/lib/types/campaign";
import {
  confirmTestSignup,
  createTestSignup,
  findTestByEmail,
  findTestByReferral,
  isTestToken,
  pageReferralLink,
  TEST_KEEP_MS,
  testSharePayload,
} from "./testSignups";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "api_key" };
const NOW = Date.parse("2026-12-12T10:00:00Z");
const PAGE = "http://localhost:5500/launch";

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: "spring",
    tenantId: "ten_A",
    waitlistName: "Spring list",
    waitlistUrlLocation: null,
    spotsToMoveUponReferral: 10,
    usesFirstnameLastname: false,
    usesLeaderboard: true,
    usesSignupVerification: false,
    hideCounts: false,
    removeWidgetHeaders: false,
    requiredContactDetail: "EMAIL",
    questions: [{ question_value: "What do you grow?", optional: true }],
    sendEmailCongratulationsOnReferral: true,
    leaderboardLength: 5,
    configurationStyleJson: { shareMessage: "I joined {{waitlist_name}}" },
    createdAt: "2026-06-15T16:00:00Z",
    ...over,
  } as Campaign;
}

const notTeam = vi.fn(async () => false);
const team = vi.fn(async () => true);

describe("a test sign-up", () => {
  it("is written only to test_signups, confirmed at once, with a day to live", async () => {
    const db = new FakeFirestore();
    const r = await createTestSignup(ctx, campaign(), { email: "Tester@Example.com", answers: [{ question_value: "What do you grow?", answer_value: "Ferns" }] }, { pageUrl: PAGE, isTeam: notTeam, db, nowMs: NOW });
    expect(r.alreadyJoined).toBe(false);
    expect(r.sendConfirm).toBe(false);
    expect(r.test).toMatchObject({
      campaignId: "spring",
      email: "tester@example.com",
      status: "verified_active",
      verificationToken: null,
      pageUrl: PAGE,
      confirmEmailed: false,
      createdAt: "2026-12-12T10:00:00.000Z",
      answers: [{ question_value: "What do you grow?", optional: true, answer_value: "Ferns" }],
    });
    expect(r.test.ttlAt).toEqual(new Date(NOW + TEST_KEEP_MS));
    expect(r.test.referralLink).toBe(`${PAGE}?ref=${r.test.referralToken}`);
    expect(db.raw("test_signups", r.test.id)).toBeDefined();
    expect(db.raw("signups", r.test.id)).toBeUndefined();
    // A launch that doesn't confirm never asks who is on the team.
    expect(notTeam).not.toHaveBeenCalled();
  });

  it("finds the same test when the same address tries again within the day", async () => {
    const db = new FakeFirestore();
    const first = await createTestSignup(ctx, campaign(), { email: "tester@example.com" }, { pageUrl: PAGE, isTeam: notTeam, db, nowMs: NOW });
    const again = await createTestSignup(ctx, campaign(), { email: "tester@example.com" }, { pageUrl: PAGE, isTeam: notTeam, db, nowMs: NOW + 1000 });
    expect(again.alreadyJoined).toBe(true);
    expect(again.test.referralToken).toBe(first.test.referralToken);
  });

  it("starts again once the old test is a day old", async () => {
    const db = new FakeFirestore();
    const first = await createTestSignup(ctx, campaign(), { email: "tester@example.com" }, { pageUrl: PAGE, isTeam: notTeam, db, nowMs: NOW });
    const later = await createTestSignup(ctx, campaign(), { email: "tester@example.com" }, { pageUrl: PAGE, isTeam: notTeam, db, nowMs: NOW + TEST_KEEP_MS });
    expect(later.alreadyJoined).toBe(false);
    expect(later.test.referralToken).not.toBe(first.test.referralToken);
    expect(later.test.createdAt).toBe(new Date(NOW + TEST_KEEP_MS).toISOString());
  });

  it("is confirmed at once whoever it is, and emails only a team member's own address, on a launch that confirms", async () => {
    const db = new FakeFirestore();
    const confirming = campaign({ usesSignupVerification: true });
    const mine = await createTestSignup(ctx, confirming, { email: "owner@example.com" }, { pageUrl: PAGE, isTeam: team, db, nowMs: NOW });
    expect(mine.sendConfirm).toBe(true);
    expect(mine.test.status).toBe("verified_active");
    expect(isTestToken(mine.test.verificationToken)).toBe(true);
    const theirs = await createTestSignup(ctx, confirming, { email: "visitor@example.com" }, { pageUrl: PAGE, isTeam: notTeam, db, nowMs: NOW });
    expect(theirs.sendConfirm).toBe(false);
    expect(theirs.test.status).toBe("verified_active");
    expect(theirs.test.verificationToken).toBeNull();
    // Trying again never sends a second email.
    expect((await createTestSignup(ctx, confirming, { email: "owner@example.com" }, { pageUrl: PAGE, isTeam: team, db, nowMs: NOW })).sendConfirm).toBe(false);
  });
});

describe("confirming a test", () => {
  it("finds the test by its test token, and changes nothing else", async () => {
    const db = new FakeFirestore();
    const made = await createTestSignup(ctx, campaign({ usesSignupVerification: true }), { email: "owner@example.com" }, { pageUrl: PAGE, isTeam: team, db, nowMs: NOW });
    const token = made.test.verificationToken!;
    expect(await confirmTestSignup(ctx, "spring", token, { db, nowMs: NOW })).toMatchObject({ status: "already_verified", test: { id: made.test.id } });
    // A test kept unconfirmed (from before every test was confirmed at once) is confirmed by its link.
    db.seed("test_signups", "sig_old", { tenantId: "ten_A", campaignId: "spring", status: "unverified", verificationToken: "test.old", referralToken: "R", createdAt: new Date(NOW).toISOString() });
    expect(await confirmTestSignup(ctx, "spring", "test.old", { db, nowMs: NOW })).toMatchObject({ status: "verified", test: { status: "verified_active" } });
    expect(await confirmTestSignup(ctx, "autumn", token, { db, nowMs: NOW })).toEqual({ status: "invalid" });
    expect(await confirmTestSignup(ctx, "spring", "not-a-test-token", { db, nowMs: NOW })).toEqual({ status: "invalid" });
  });

  it("refuses a test that is a day old", async () => {
    const db = new FakeFirestore();
    const made = await createTestSignup(ctx, campaign({ usesSignupVerification: true }), { email: "owner@example.com" }, { pageUrl: PAGE, isTeam: team, db, nowMs: NOW });
    expect(await confirmTestSignup(ctx, "spring", made.test.verificationToken!, { db, nowMs: NOW + TEST_KEEP_MS })).toEqual({ status: "invalid" });
  });
});

describe("finding a test", () => {
  it("by its referral token or address, until it is a day old, and never another brand's", async () => {
    const db = new FakeFirestore();
    const made = await createTestSignup(ctx, campaign(), { email: "tester@example.com" }, { pageUrl: PAGE, isTeam: notTeam, db, nowMs: NOW });
    expect((await findTestByReferral(ctx, "spring", made.test.referralToken, { db, nowMs: NOW }))?.id).toBe(made.test.id);
    expect((await findTestByEmail(ctx, "spring", "TESTER@example.com", { db, nowMs: NOW }))?.id).toBe(made.test.id);
    expect(await findTestByReferral(ctx, "spring", made.test.referralToken, { db, nowMs: NOW + TEST_KEEP_MS })).toBeNull();
    expect(await findTestByEmail(ctx, "spring", "tester@example.com", { db, nowMs: NOW + TEST_KEEP_MS })).toBeNull();
    expect(await findTestByReferral({ ...ctx, tenantId: "ten_B" }, "spring", made.test.referralToken, { db, nowMs: NOW })).toBeNull();
  });
});

describe("a test's You're in", () => {
  it("has the same shape as a real one, never a place or a referral count", async () => {
    const db = new FakeFirestore();
    const made = await createTestSignup(ctx, campaign(), { email: "tester@example.com" }, { pageUrl: PAGE, isTeam: notTeam, db, nowMs: NOW });
    expect(testSharePayload(campaign(), made.test)).toEqual({
      rank: null,
      amountReferred: 0,
      referralLink: made.test.referralLink,
      shareMessage: "I joined Spring list",
      enabledSharePlatforms: expect.any(Array),
      hideCounts: false,
    });
  });
});

describe("pageReferralLink", () => {
  it("adds the token to the page's address", () => {
    expect(pageReferralLink("https://shop.example.com/launch", "abc")).toBe("https://shop.example.com/launch?ref=abc");
    expect(pageReferralLink("https://shop.example.com/launch?x=1", "a b")).toBe("https://shop.example.com/launch?x=1&ref=a%20b");
  });
});
