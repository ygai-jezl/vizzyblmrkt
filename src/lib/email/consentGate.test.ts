import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { recordConsent, type TenantContext } from "@/lib/tenant";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { CONSENT_HOLD_MAX_MS, consentGate, noShadow, SHADOW_PREFIX, ShadowTally, signupGate } from "./consentGate";

/**
 * consentGate (piece F2): off reads nothing, shadow keeps today's answer and counts only the
 * disagreements (never an address or id), check gives the record's answer. Made-up people.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const ADA = "ada@example.com";
const ADA_ID = personIdForAddress("ten_A", ADA)!;
const RECORD = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];
const ask = { email: ADA, purpose: "marketing_email" as const, scope: "idea:camp1" as const };

async function world(granted: boolean) {
  const db = new FakeFirestore();
  db.seed("contacts", ADA_ID, { tenantId: "ten_A", contactKey: ADA, email: ADA, campaigns: [], createdAt: "2026-09-01T00:00:00.000Z" });
  if (granted) {
    await recordConsent(ctx, { personId: ADA_ID, purpose: "marketing_email", scope: "idea:camp1", state: "granted", basis: "consent", how: "signed_up", source: "sign_up_form", at: "2026-09-01T00:00:00.000Z" }, { db });
  }
  db.getAllCalls.length = 0;
  return db;
}

let info: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  info.mockRestore();
});

describe("consentGate", () => {
  it("off: today's check alone, and the record isn't read", async () => {
    const db = await world(false);
    const today = vi.fn(() => true);
    expect(await consentGate(ctx, "legacy_journey", ask, today, { db })).toMatchObject({ ok: true, by: "today" });
    expect(today).toHaveBeenCalledTimes(1);
    expect(db.getAllCalls).toEqual([]);
    // The check switch alone, without the record, is off too.
    vi.stubEnv("CONSENT_CHECK_ENABLED", "true");
    vi.stubEnv("CONSENT_CHECK_SHADOW_ENABLED", "true");
    expect(await consentGate(ctx, "legacy_journey", ask, () => true, { db })).toMatchObject({ ok: true, by: "today" });
    expect(db.getAllCalls).toEqual([]);
  });

  it("shadow: today's answer stands, and only a disagreement is logged, as a count with no address or id", async () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_CHECK_SHADOW_ENABLED", "true");
    const agrees = await world(true);
    expect(await consentGate(ctx, "legacy_journey", ask, () => true, { db: agrees })).toMatchObject({ ok: true, by: "today" });
    expect(info).not.toHaveBeenCalled();

    const never = await world(false);
    const tally = new ShadowTally();
    for (let n = 0; n < 3; n += 1) expect(await consentGate(ctx, "legacy_journey", ask, () => true, { db: never, tally })).toMatchObject({ ok: true, by: "today" });
    expect(await consentGate(ctx, "invite", ask, () => false, { db: agrees, tally })).toMatchObject({ ok: false, by: "today" });
    expect(info).not.toHaveBeenCalled();
    tally.flush();
    const lines = info.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(lines).toEqual([
      `${SHADOW_PREFIX} {"tenant":"ten_A","path":"legacy_journey","way":"check_skips","why":"never_agreed","n":3}`,
      `${SHADOW_PREFIX} {"tenant":"ten_A","path":"invite","way":"check_sends","why":"none","n":1}`,
    ]);
    // The brand's id, as the owner asked; never an address, a person id or a token.
    for (const line of lines) {
      expect(line).not.toContain("example.com");
      expect(line).not.toContain(ADA_ID);
      expect(line).not.toContain("ct_");
    }
    // Flushed: the tally starts again empty.
    expect(tally.counts()).toEqual([]);
  });

  it("shadow: a disagreement with no run tally is logged at once; a failed read never touches the send", async () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_CHECK_SHADOW_ENABLED", "true");
    await consentGate(ctx, "hosted_confirm", ask, () => true, { db: await world(false) });
    expect(info).toHaveBeenCalledTimes(1);
    const broken = await world(true);
    vi.spyOn(broken, "getAll").mockRejectedValue(new Error("UNAVAILABLE: contacts/ct_x"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await consentGate(ctx, "invite", ask, () => true, { db: broken })).toMatchObject({ ok: true, by: "today" });
    expect(String(warn.mock.calls[0]?.[0])).toBe("[consent] shadow read failed path=invite error=Error");
    warn.mockRestore();
  });

  it("check: the record decides, today's check isn't run, and the read is kept for a second question", async () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_CHECK_ENABLED", "true");
    vi.stubEnv("CONSENT_CHECK_SHADOW_ENABLED", "true");
    const today = vi.fn(() => true);
    const never = await consentGate(ctx, "legacy_journey", ask, today, { db: await world(false) });
    expect(never).toMatchObject({ ok: false, by: "record", why: "never_agreed" });
    expect(today).not.toHaveBeenCalled();
    const db = await world(true);
    const yes = await consentGate(ctx, "legacy_journey", ask, today, { db });
    expect(yes).toMatchObject({ ok: true, by: "record", why: null });
    expect(yes.inputs?.entries).toHaveLength(1);
    const again = await consentGate(ctx, "legacy_journey", { ...ask, scope: "idea:other" }, today, { db, inputs: yes.inputs });
    expect(again).toMatchObject({ ok: false, why: "never_agreed" });
    expect(db.getAllCalls).toEqual([2]);
    // Shadow says nothing while the check is on.
    expect(info).not.toHaveBeenCalled();
  });

  it("shadow neither reads nor counts a step that sends nothing (noShadow), and the check still asks", async () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_CHECK_SHADOW_ENABLED", "true");
    const db = await world(false);
    expect(await consentGate(ctx, "legacy_journey", ask, () => true, { db, ...noShadow() })).toMatchObject({ ok: true, by: "today" });
    expect(db.getAllCalls).toEqual([]);
    expect(info).not.toHaveBeenCalled();
    vi.stubEnv("CONSENT_CHECK_ENABLED", "true");
    expect(noShadow()).toEqual({});
  });

  it("keeps today's no beside the record's yes when asked (offboarding), in check and in what shadow counts", async () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_CHECK_SHADOW_ENABLED", "true");
    const db = await world(true);
    const tx = { email: ADA, purpose: "transactional" as const };
    // Today says no (unsubscribed with the style on), the record's transactional yes keeps it: no disagreement.
    await consentGate(ctx, "offboarding", tx, () => false, { db, keepToday: "unsubscribed" });
    expect(info).not.toHaveBeenCalled();
    vi.stubEnv("CONSENT_CHECK_ENABLED", "true");
    expect(await consentGate(ctx, "offboarding", tx, () => false, { db, keepToday: "unsubscribed" })).toMatchObject({ ok: false, by: "record", why: "unsubscribed" });
    expect(await consentGate(ctx, "offboarding", tx, () => true, { db, keepToday: "unsubscribed" })).toMatchObject({ ok: true });
  });
});

describe("signupGate's hold", () => {
  // A confirmed sign-up with no person record: the agreement can't be written again, so the record keeps saying nothing.
  const signup = { id: "s1", campaignId: "camp1", email: ADA, phone: null, status: "verified_active" as const, joinedVia: null, createdAt: "2026-09-01T00:00:00.000Z" };
  const NOW = Date.parse("2026-10-01T10:00:00.000Z");
  const gate = (db: FakeFirestore, heldSince: string | null, nowMs: number) =>
    signupGate(ctx, "legacy_journey", signup as never, async () => null, () => true, { db, heldSince, nowMs });
  const check = () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_CHECK_ENABLED", "true");
  };

  it("is 7 days", () => {
    expect(CONSENT_HOLD_MAX_MS).toBe(7 * 86_400_000);
  });

  it("holds from now on the first hold, keeps the first hold's time after, and ends at 7 days with the record's reason", async () => {
    check();
    const db = new FakeFirestore();
    const first = await gate(db, null, NOW);
    expect(first).toMatchObject({ ok: false, hold: true, heldSince: new Date(NOW).toISOString(), why: "never_agreed" });
    const sixDays = await gate(db, first.heldSince, NOW + 6 * 86_400_000);
    expect(sixDays).toMatchObject({ hold: true, heldSince: first.heldSince });
    const justUnder = await gate(db, first.heldSince, NOW + CONSENT_HOLD_MAX_MS - 1);
    expect(justUnder.hold).toBe(true);
    const sevenDays = await gate(db, first.heldSince, NOW + CONSENT_HOLD_MAX_MS);
    expect(sevenDays).toMatchObject({ ok: false, by: "record", hold: false, heldSince: first.heldSince, why: "never_agreed" });
  });

  it("starts the 7 days now when the kept time can't be read or lies ahead", async () => {
    check();
    const db = new FakeFirestore();
    for (const kept of ["not a time", new Date(NOW + 86_400_000).toISOString()]) {
      expect(await gate(db, kept, NOW)).toMatchObject({ hold: true, heldSince: new Date(NOW).toISOString() });
    }
  });

  it("never holds when the record answers, or with the check off", async () => {
    const db = await world(true);
    check();
    expect(await gate(db, "2026-09-01T00:00:00.000Z", NOW)).toMatchObject({ ok: true, hold: false, heldSince: null });
    vi.unstubAllEnvs();
    expect(await gate(new FakeFirestore(), null, NOW)).toMatchObject({ ok: true, by: "today", hold: false, heldSince: null });
  });
});
