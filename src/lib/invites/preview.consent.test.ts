import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A wave's preview, with the consent check on (piece F2): how many of the people it picked the
// consent record lets the invite reach, before Send. Made-up people at example.test.
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, getTenantById: vi.fn(async () => null) };
});

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { recordConsent } from "@/lib/tenant";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { previewWave } from "./adminApi";
import { createWaveDraft } from "./waves";
import { ctx, seedConnection, seedLaunch, seedSignup } from "./testing/fixtures";

beforeEach(() => {
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://yougrow.test");
  vi.stubEnv("INVITES_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

async function draft() {
  const db = new FakeFirestore();
  seedLaunch(db);
  seedConnection(db);
  seedSignup(db, "s1", { amountReferred: 2 });
  seedSignup(db, "s2", { amountReferred: 1 });
  const email = "s1@example.test";
  const personId = personIdForAddress("ten_A", email)!;
  db.seed("contacts", personId, { tenantId: "ten_A", contactKey: email, email, campaigns: [], createdAt: "2026-09-01T00:00:00.000Z" });
  await recordConsent(ctx, { personId, purpose: "marketing_email", scope: "idea:beta", state: "granted", basis: "consent", how: "signed_up", source: "sign_up_form", at: "2026-09-01T00:00:00.000Z" }, { db });
  const d = await createWaveDraft(ctx, "beta", { size: 2 }, { authoredBy: "human", made: { unstamped: "person_wrote" } }, db);
  if (!d.ok) throw new Error("draft failed");
  return { db, waveId: d.value.id };
}

describe("a wave's preview", () => {
  it("off: as today, with no count from the record", async () => {
    const { db, waveId } = await draft();
    const r = await previewWave(ctx, "beta", waveId, db);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ selected: 2 });
    expect(r.body).not.toHaveProperty("reach");
  });

  it("with the check on: N of M get it, and why not for the rest", async () => {
    for (const s of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_CHECK_ENABLED"]) vi.stubEnv(s, "true");
    const { db, waveId } = await draft();
    const r = await previewWave(ctx, "beta", waveId, db);
    // s2 confirmed but the record says nothing: the invite writes it again, so it counts as getting it.
    expect(r.body).toMatchObject({ selected: 2, reach: { get: 2, total: 2, atLeast: false, reasons: [] } });
  });
});
