import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { recordConsent, type TenantContext } from "@/lib/tenant";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { suppressionDocId } from "@/lib/email/suppression";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { agentAudienceCounts } from "@/lib/audience/agentCounts";
import { addressesReach, ideaReach, reachOf, REACH_READ_MAX } from "./reach";

/**
 * Before a send (piece F2): who gets it, counted from the consent record a send asks, and why not
 * for the rest; "at least" past the read limit. Made-up people at example.com.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const T0 = "2026-09-01T10:00:00.000Z";
const T1 = "2026-10-01T10:00:00.000Z";

/** Five people on camp1: two agreed, one unsubscribed after agreeing, one bounced, one never agreed. */
async function world() {
  const db = new FakeFirestore();
  const people = ["ann", "bo", "cy", "di", "ed"].map((n) => `${n}@example.com`);
  for (const [i, email] of people.entries()) {
    const personId = personIdForAddress("ten_A", email)!;
    db.seed("signups", `s_${i}`, { tenantId: "ten_A", campaignId: "camp1", email, status: "verified_active", createdAt: T0 });
    db.seed("contacts", personId, { tenantId: "ten_A", contactKey: email, email, campaigns: [], createdAt: T0 });
    if (i <= 2) await recordConsent(ctx, { personId, purpose: "marketing_email", scope: "idea:camp1", state: "granted", basis: "consent", how: "signed_up", source: "sign_up_form", at: T0 }, { db });
    if (i === 2) await recordConsent(ctx, { personId, stop: "brand", how: "unsubscribed", source: "one_click", at: T1 }, { db });
    if (i === 3) db.seed("email_suppressions", suppressionDocId("ten_A", email), { tenantId: "ten_A", email, reason: "hard_bounce", createdAt: T1 });
  }
  db.seed("signups", "s_waiting", { tenantId: "ten_A", campaignId: "camp1", email: "fay@example.com", status: "unverified", createdAt: T0 });
  db.seed("signups", "s_phone", { tenantId: "ten_A", campaignId: "camp1", email: null, phone: "+447700900123", status: "verified_active", createdAt: T0 });
  db.seed("signups", "s_other", { tenantId: "ten_B", campaignId: "camp1", email: "gus@example.com", status: "verified_active", createdAt: T0 });
  return { db, people };
}

describe("who gets a send", () => {
  it("counts answers, with the reasons most first", () => {
    expect(reachOf([{ ok: true, why: null }, { ok: false, why: "bounced" }, { ok: false, why: "unsubscribed" }, { ok: false, why: "unsubscribed" }], 4)).toEqual({
      get: 1,
      total: 4,
      atLeast: false,
      reasons: [
        { why: "unsubscribed", n: 2 },
        { why: "bounced", n: 1 },
      ],
    });
  });

  it("counts an idea's confirmed sign-ups in this brand only, as Mailchimp's tags leave them out, a phone-only one apart", async () => {
    const { db } = await world();
    // Ed confirmed but the record says nothing: his send writes it again, and the re-tag keeps his tag, so he gets it.
    expect(await ideaReach(ctx, "camp1", { db })).toEqual({
      get: 3,
      total: 5,
      atLeast: false,
      reasons: [
        { why: "unsubscribed", n: 1 },
        { why: "bounced", n: 1 },
      ],
      phoneOnly: 1,
    });
    expect(REACH_READ_MAX).toBe(20_000);
  });

  it("says at least past the read limit, with the whole count beside it", async () => {
    const { db } = await world();
    const r = await ideaReach(ctx, "camp1", { db, max: 3 });
    expect(r.atLeast).toBe(true);
    expect(r.total).toBeGreaterThanOrEqual(5);
    expect(r.reasons.reduce((n, x) => n + x.n, 0) + r.get).toBeLessThanOrEqual(3);
  });

  it("counts a wave's people", async () => {
    const { db, people } = await world();
    expect(await addressesReach(ctx, "camp1", [people[0]!, people[2]!, null], { db })).toEqual({ get: 1, total: 2, atLeast: false, reasons: [{ why: "unsubscribed", n: 1 }], phoneOnly: 1 });
  });
});

describe("Vizzy's counts with the consent check on", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("say how many each launch's emails can reach, from the record, and nothing while the check is off", async () => {
    __resetRateLimitState();
    const { db } = await world();
    db.seed("campaigns", "camp1", { tenantId: "ten_A", waitlistName: "Beta" });
    for (const s of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED"]) vi.stubEnv(s, "true");
    const off = (await agentAudienceCounts(ctx, db)).body as { launches: Array<Record<string, unknown>>; note: string };
    expect(off.launches[0]).not.toHaveProperty("canEmail");
    for (const s of ["ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_CHECK_ENABLED"]) vi.stubEnv(s, "true");
    const on = (await agentAudienceCounts(ctx, db)).body as { launches: Array<Record<string, unknown>>; note: string };
    expect(on.launches[0]).toMatchObject({ name: "Beta", canEmail: 3 });
    expect(on.note).toContain("canEmail is how many of its confirmed people its emails can reach");
    expect(JSON.stringify(on)).not.toContain("@");
  });
});
