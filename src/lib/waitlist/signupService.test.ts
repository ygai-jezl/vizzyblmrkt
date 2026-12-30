import { describe, it, expect, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import { createSignup } from "./signupService";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: "camp1",
    tenantId: "ten_A",
    waitlistName: "Beta",
    waitlistUrlLocation: null,
    spotsToMoveUponReferral: 10,
    usesFirstnameLastname: false,
    usesLeaderboard: true,
    usesSignupVerification: false,
    hideCounts: false,
    removeWidgetHeaders: false,
    requiredContactDetail: "EMAIL",
    questions: [],
    sendEmailCongratulationsOnReferral: true,
    leaderboardLength: 5,
    configurationStyleJson: {},
    createdAt: "2026-06-15T16:00:00Z",
    ...over,
  };
}

const opts = (db: FakeFirestore) => ({
  db,
  hostedPageBaseUrl: "https://example.test",
  now: "2026-06-15T16:00:00Z",
});

describe("createSignup", () => {
  it("creates a signup with server-controlled fields", async () => {
    const db = new FakeFirestore();
    const { signup, alreadyJoined, totalSignups } = await createSignup(
      ctx,
      campaign(),
      { email: "Maya@Example.com" },
      opts(db),
    );

    expect(alreadyJoined).toBe(false);
    expect(totalSignups).toBe(1);
    expect(signup.tenantId).toBe("ten_A");
    expect(signup.email).toBe("maya@example.com"); // normalized
    expect(signup.status).toBe("verified_active"); // no verification required
    expect(signup.verified).toBe(true);
    expect(signup.amountReferred).toBe(0);
    expect(signup.score).toBe(0); // 0 referrals * 10
    expect(signup.referralToken).toMatch(/^[A-Z0-9]{9}$/);
    expect(signup.referralLink).toContain(`ref=${signup.referralToken}`);
  });

  it("is idempotent for the same email (returns the existing signup)", async () => {
    const db = new FakeFirestore();
    const first = await createSignup(ctx, campaign(), { email: "a@b.com" }, opts(db));
    const second = await createSignup(ctx, campaign(), { email: "A@B.com" }, opts(db));

    expect(second.alreadyJoined).toBe(true);
    expect(second.signup.referralToken).toBe(first.signup.referralToken);
    expect(second.totalSignups).toBe(1); // not double-counted
  });

  it("marks signups unverified when the campaign requires verification", async () => {
    const db = new FakeFirestore();
    const { signup } = await createSignup(
      ctx,
      campaign({ usesSignupVerification: true }),
      { email: "c@d.com" },
      opts(db),
    );
    expect(signup.status).toBe("unverified");
    expect(signup.verified).toBe(false);
    expect(signup.verificationToken).toBeTruthy();
  });

  it("has no verification token when verification is not required", async () => {
    const db = new FakeFirestore();
    const { signup } = await createSignup(ctx, campaign(), { email: "n@o.com" }, opts(db));
    expect(signup.verificationToken).toBeNull();
  });

  it("uses the campaign's waitlist URL for the referral link when set", async () => {
    const db = new FakeFirestore();
    const { signup } = await createSignup(
      ctx,
      campaign({ waitlistUrlLocation: "https://brand.example/join" }),
      { email: "e@f.com" },
      opts(db),
    );
    expect(signup.referralLink).toMatch(/^https:\/\/brand\.example\/join\?ref=/);
  });

  it("puts the code where a page reads it, whatever else the Waitlist URL says, and changes nothing else of it", async () => {
    const linkFor = async (waitlistUrlLocation: string) => {
      const { signup } = await createSignup(ctx, campaign({ waitlistUrlLocation }), { email: "e@f.com" }, opts(new FakeFirestore()));
      return signup.referralLink!.replace(signup.referralToken, "CODE");
    };
    expect(await linkFor("https://brand.example")).toBe("https://brand.example?ref=CODE");
    expect(await linkFor("https://brand.example/join/")).toBe("https://brand.example/join/?ref=CODE");
    expect(await linkFor("https://brand.example/?lang=en%20gb&x")).toBe("https://brand.example/?lang=en%20gb&x&ref=CODE");
    // In front of a #, where a browser tells the page about it.
    expect(await linkFor("https://brand.example/early-access#waitlist")).toBe("https://brand.example/early-access?ref=CODE#waitlist");
    expect(await linkFor("https://brand.example/?plan=pro#/join?tab=1#x")).toBe("https://brand.example/?plan=pro&ref=CODE#/join?tab=1#x");
    // In place of one the brand pasted with it.
    expect(await linkFor("https://brand.example/?ref=producthunt&lang=en&ref")).toBe("https://brand.example/?lang=en&ref=CODE");
    expect(await linkFor("https://brand.example/?preference=a&ref=b")).toBe("https://brand.example/?preference=a&ref=CODE");
  });

  it("persists mapped answers with their optional flag", async () => {
    const db = new FakeFirestore();
    const c = campaign({
      questions: [
        { question_value: "Role?", optional: false, answer_value: ["Eng", "PM"] },
      ],
    });
    const { signup } = await createSignup(
      ctx,
      c,
      { email: "g@h.com", answers: [{ question_value: "Role?", answer_value: "Eng" }] },
      opts(db),
    );
    expect(signup.answers).toEqual([
      { question_value: "Role?", optional: false, answer_value: "Eng" },
    ]);
  });

  describe("the friend somebody came by", () => {
    let joined = 0;
    // Somebody new each time: whoever is on the list already keeps the friend they first came by.
    const joinedBy = async (db: FakeFirestore, referredBySignupToken: string, over: Partial<Campaign> = {}, who: TenantContext = ctx) => {
      const { alreadyJoined, signup } = await createSignup(who, campaign(over), { email: `sam${(joined += 1)}@example.com`, referredBySignupToken }, opts(db));
      expect(alreadyJoined).toBe(false);
      return signup.referredBySignupToken;
    };

    it("is kept when the code is somebody's in this launch", async () => {
      const db = new FakeFirestore();
      const { signup: maya } = await createSignup(ctx, campaign(), { email: "maya@example.com" }, opts(db));
      expect(await joinedBy(db, maya.referralToken)).toBe(maya.referralToken);
    });

    it("is nobody when it isn't: the site's own ?ref=, another launch's code, another brand's", async () => {
      const db = new FakeFirestore();
      const { signup: maya } = await createSignup(ctx, campaign({ id: "autumn" }), { email: "maya@example.com" }, opts(db));
      expect(await joinedBy(db, "producthunt")).toBeNull();
      expect(await joinedBy(db, maya.referralToken)).toBeNull();
      expect(await joinedBy(db, maya.referralToken, { id: "autumn", tenantId: "ten_B" }, { ...ctx, tenantId: "ten_B" })).toBeNull();
    });

    it("is kept when nobody could look, and the sign-up goes through", async () => {
      const db = new FakeFirestore();
      const open = db.collection.bind(db);
      let asked = 0;
      vi.spyOn(db, "collection").mockImplementation((name: string) => {
        if (name === "signups" && (asked += 1) === 1) throw new Error("unavailable");
        return open(name);
      });
      expect(await joinedBy(db, "K7M2P9QXA")).toBe("K7M2P9QXA");
      expect(asked).toBeGreaterThan(1);
    });

    it("costs nobody else a read", async () => {
      const db = new FakeFirestore();
      const reads = vi.spyOn(db, "collection");
      await createSignup(ctx, campaign(), { email: "maya@example.com" }, opts(db));
      const without = reads.mock.calls.length;
      reads.mockClear();
      await createSignup(ctx, campaign(), { email: "sam@example.com", referredBySignupToken: "K7M2P9QXA" }, opts(db));
      expect(reads.mock.calls.length).toBe(without + 1);
    });
  });

  it("site sign-ups start unconfirmed with a token, even when the launch doesn't ask for confirmation", async () => {
    const db = new FakeFirestore();
    const { signup } = await createSignup(ctx, campaign({ usesSignupVerification: false }), { email: "sam@example.com" }, {
      ...opts(db),
      requireVerification: true,
      extra: { joinedVia: "site", siteSource: "blog/one", confirmationSentAt: "2026-06-15T16:00:00Z" },
    });
    expect(signup.status).toBe("unverified");
    expect(signup.verified).toBe(false);
    expect(signup.verificationToken).toBeTruthy();
    expect(signup.joinedVia).toBe("site");
    expect(signup.siteSource).toBe("blog/one");
    expect(signup.confirmationSentAt).toBe("2026-06-15T16:00:00Z");
  });

  it("form sign-ups carry none of the site fields", async () => {
    const db = new FakeFirestore();
    const { signup } = await createSignup(ctx, campaign(), { email: "maya@example.com" }, opts(db));
    expect(signup).not.toHaveProperty("joinedVia");
    expect(signup).not.toHaveProperty("siteSource");
    expect(signup.status).toBe("verified_active");
  });

  it("a sign-up from a part on the brand's own page keeps the page and shares it", async () => {
    const db = new FakeFirestore();
    const { signup } = await createSignup(ctx, campaign({ waitlistUrlLocation: "https://example.test/join" }), { email: "maya@example.com" }, {
      ...opts(db),
      referralPageUrl: "https://shop.example.test/launch",
      extra: { pageUrl: "https://shop.example.test/launch" },
    });
    expect(signup.pageUrl).toBe("https://shop.example.test/launch");
    expect(signup.referralLink).toBe(`https://shop.example.test/launch?ref=${signup.referralToken}`);
  });

  it("without a page, the referral link is today's", async () => {
    const db = new FakeFirestore();
    const { signup } = await createSignup(ctx, campaign(), { email: "maya@example.com" }, opts(db));
    expect(signup).not.toHaveProperty("pageUrl");
    expect(signup.referralLink).toBe(`https://example.test/waitlist/camp1?ref=${signup.referralToken}`);
  });
});
