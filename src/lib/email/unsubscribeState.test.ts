import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { recordConsent, type TenantContext } from "@/lib/tenant";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { suppressEmail, suppressEmailCategory } from "./suppression";
import { preferenceState } from "./unsubscribeState";

// The footer's preferences page (piece F2): after someone confirms again with the check on, the kept
// unsubscribe row must not say they are unsubscribed. Made-up people.
const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const ADA = "ada@example.com";
const ADA_ID = personIdForAddress("ten_A", ADA)!;
const v1 = { version: 1 as const, claims: { tenantId: "ten_A", campaignId: "camp1", signupId: "s1", email: ADA, iat: 0 } };
const v2 = { version: 2 as const, claims: { v: 2 as const, tenantId: "ten_A", email: ADA, recipientKind: "product_user" as const, recipientId: "pu_1", connectionId: "conn1", category: "tips", categoryLabel: "Tips", iat: 0 } };
const CHECK = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_CHECK_ENABLED"];

async function confirmedAgain() {
  const db = new FakeFirestore();
  db.seed("contacts", ADA_ID, { tenantId: "ten_A", contactKey: ADA, email: ADA, campaigns: [], createdAt: "2026-09-01T00:00:00.000Z" });
  await suppressEmail(ctx, { email: ADA, reason: "unsubscribe", source: "footer" }, db);
  await recordConsent(ctx, { personId: ADA_ID, stop: "brand", how: "unsubscribed", source: "unsubscribe_link", at: new Date().toISOString() }, { db });
  await recordConsent(ctx, { personId: ADA_ID, purpose: "marketing_email", scope: "idea:camp1", state: "granted", basis: "consent", how: "confirmed_on_site", source: "site_confirm", at: new Date(Date.now() + 60_000).toISOString() }, { db });
  return db;
}

afterEach(() => vi.unstubAllEnvs());

describe("the preferences page's state", () => {
  it("off: the opt-out rows, as before: confirmed again, the kept row still says unsubscribed", async () => {
    const db = await confirmedAgain();
    expect(await preferenceState(ctx, v1, { db })).toEqual({ allOff: true, categoryOff: false });
  });

  it("check on: someone who confirmed again sees the button; someone stopped sees they are unsubscribed", async () => {
    for (const s of CHECK) vi.stubEnv(s, "true");
    const db = await confirmedAgain();
    expect(await preferenceState(ctx, v1, { db })).toEqual({ allOff: false, categoryOff: false });
    // Another idea they never confirmed again: still off.
    expect(await preferenceState(ctx, { ...v1, claims: { ...v1.claims, campaignId: "camp2" } }, { db })).toEqual({ allOff: true, categoryOff: false });
  });

  it("check on: a product's one-click on its category reads as that category off", async () => {
    for (const s of CHECK) vi.stubEnv(s, "true");
    const db = new FakeFirestore();
    await suppressEmailCategory(ctx, { email: ADA, category: "tips", source: "list-unsubscribe" }, db);
    expect(await preferenceState(ctx, v2, { db })).toEqual({ allOff: false, categoryOff: true });
  });
});
