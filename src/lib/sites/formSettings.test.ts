import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import type { Campaign } from "@/lib/types/campaign";
import { formSettings } from "./formSettings";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "api_key" };

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: "spring",
    tenantId: "ten_A",
    waitlistName: "Spring list",
    waitlistUrlLocation: null,
    spotsToMoveUponReferral: 10,
    usesFirstnameLastname: true,
    usesLeaderboard: true,
    usesSignupVerification: true,
    hideCounts: false,
    removeWidgetHeaders: false,
    requiredContactDetail: "EMAIL",
    questions: [
      { question_value: "What do you grow?", answer_value: null, optional: true },
      { question_value: "How big is your garden?", answer_value: ["Small", "Large"], optional: false },
    ],
    sendEmailCongratulationsOnReferral: true,
    leaderboardLength: 5,
    configurationStyleJson: { joinButtonLabel: "Save my place", shareMessage: "secret draft words" },
    createdAt: "2026-06-15T16:00:00Z",
    ...over,
  } as Campaign;
}

function world() {
  const db = new FakeFirestore();
  db.seed("signups", "s1", { tenantId: "ten_A", campaignId: "spring", email: "maya@example.com", status: "verified_active" });
  db.seed("signups", "s2", { tenantId: "ten_A", campaignId: "spring", email: "sam@example.com", status: "unverified" });
  db.seed("signups", "s3", { tenantId: "ten_B", campaignId: "spring", email: "other@example.com", status: "verified_active" });
  return db;
}

afterEach(() => vi.unstubAllEnvs());

describe("formSettings", () => {
  it("gives the parts what the hosted page shows, in the visitor's language", async () => {
    const s = await formSettings(ctx, campaign(), null, { acceptLanguage: "en-GB,en;q=0.9", test: false, localTest: false, db: world() });
    expect(s).toMatchObject({
      launch: "spring",
      name: "Spring list",
      closed: false,
      hideCounts: false,
      count: 2,
      contact: "EMAIL",
      names: true,
      joinLabel: "Save my place",
      leaderboard: true,
      consent: null,
      locale: "en",
      dir: "ltr",
      recaptchaSiteKey: null,
      test: false,
      questions: [
        { question: "What do you grow?", options: null, optional: true },
        { question: "How big is your garden?", options: ["Small", "Large"], optional: false },
      ],
    });
    expect(s.messages["widget.signup.join"]).toBe("Join");
  });

  it("says which question takes several answers and each one's id, never what a question used to say", async () => {
    const questions = [
      { id: "q_aaaaaaaa", question_value: "Which treats?", answer_value: ["Chews", "Bones"], optional: true, ask: "several" as const, was: ["Secret old words"] },
      { id: "q_bbbbbbbb", question_value: "What would you pay?", answer_value: ["£8", "£12"], optional: true, ask: "price" as const, currency: "GBP", amounts: [800, 1200] },
    ];
    const s = await formSettings(ctx, campaign({ questions }), null, { acceptLanguage: "fr", test: false, localTest: false, db: world() });
    expect(s.questions).toEqual([
      { question: "Which treats?", options: ["Chews", "Bones"], optional: true, id: "q_aaaaaaaa", several: true },
      { question: "What would you pay?", options: ["£8", "£12"], optional: true, id: "q_bbbbbbbb" },
    ]);
    expect(s.messages["widget.signup.pickSeveral"]).toBeTruthy();
  });

  it("carries nothing private: no sign-up, address or setting a visitor can't see", async () => {
    const s = await formSettings(ctx, campaign(), null, { test: false, localTest: false, db: world() });
    const text = JSON.stringify(s);
    for (const secret of ["maya@example.com", "sam@example.com", "other@example.com", "secret draft words", "ten_A"]) expect(text).not.toContain(secret);
  });

  it("hides the count when the launch hides counts", async () => {
    const s = await formSettings(ctx, campaign({ hideCounts: true }), null, { test: false, localTest: false, db: world() });
    expect(s.count).toBeNull();
    expect(s.hideCounts).toBe(true);
  });

  it("says when the launch is closed", async () => {
    const s = await formSettings(ctx, campaign({ archivedAt: "2026-12-01T00:00:00Z" } as Partial<Campaign>), null, { test: false, localTest: false, db: world() });
    expect(s.closed).toBe(true);
  });

  it("gives the reCAPTCHA site key while reCAPTCHA is on, except to a test on a person's own computer", async () => {
    vi.stubEnv("RECAPTCHA_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_RECAPTCHA_SITE_KEY", "6Lpublic");
    expect((await formSettings(ctx, campaign(), null, { test: false, localTest: false, db: world() })).recaptchaSiteKey).toBe("6Lpublic");
    const local = await formSettings(ctx, campaign(), null, { test: true, localTest: true, db: world() });
    expect(local.recaptchaSiteKey).toBeNull();
    expect(local.test).toBe(true);
  });
});

describe("formSettings and the brand's look (SITES_LOOKS_ENABLED)", () => {
  const brand = (look?: { key: string }) =>
    ({ id: "ten_A", brandKit: { palette: [{ hex: "#2F5D46", role: "primary" }] }, ...(look ? { look } : {}) }) as never;
  const read = (tenant: unknown) => formSettings(ctx, campaign(), tenant as never, { test: false, localTest: false, db: world() });

  it("carries no look with the switch off, or before the brand picks one", async () => {
    expect((await read(brand({ key: "friendly" }))).look).toBeNull();
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    expect((await read(brand())).look).toBeNull();
    expect((await read(null)).look).toBeNull();
  });

  it("carries the look's button colours and corners once picked, and nothing else from it", async () => {
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    const s = await read(brand({ key: "friendly" }));
    expect(s.look).toEqual({ accent: "#2F5D46", accentText: "#FFFFFF", radius: 16, buttonRadius: 999 });
  });
});
