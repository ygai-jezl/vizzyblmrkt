import { describe, it, expect, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { suppressEmail, isSuppressed, suppressionDocId, liftUnsubscribe, suppressionReasonOf } from "./suppression";

const ctxA: TenantContext = { tenantId: "ten_a", region: "us", source: "system" };
const ctxB: TenantContext = { tenantId: "ten_b", region: "us", source: "system" };

describe("suppressionDocId", () => {
  it("is deterministic per (tenant, normalized email)", () => {
    expect(suppressionDocId("ten_a", "Jo@Acme.com")).toBe(suppressionDocId("ten_a", "jo@acme.com "));
  });
  it("differs across tenants for the same address (no cross-tenant collision)", () => {
    expect(suppressionDocId("ten_a", "jo@acme.com")).not.toBe(suppressionDocId("ten_b", "jo@acme.com"));
  });
});

describe("suppressEmail / isSuppressed", () => {
  it("records an opt-out and reads it back (case/space-insensitive)", async () => {
    const db = new FakeFirestore();
    expect(await isSuppressed(ctxA, "jo@acme.com", db)).toBe(false);
    await suppressEmail(ctxA, { email: "Jo@Acme.com ", reason: "unsubscribe", source: "footer" }, db);
    expect(await isSuppressed(ctxA, "jo@acme.com", db)).toBe(true);
  });

  it("is idempotent (a repeat opt-out does not throw)", async () => {
    const db = new FakeFirestore();
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "unsubscribe", source: "footer" }, db);
    await expect(
      suppressEmail(ctxA, { email: "jo@acme.com", reason: "spam", source: "mandrill-spam" }, db),
    ).resolves.toBeUndefined();
    expect(await isSuppressed(ctxA, "jo@acme.com", db)).toBe(true);
  });

  it("is tenant-scoped: suppressing in tenant A does not suppress in tenant B", async () => {
    const db = new FakeFirestore();
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "unsubscribe", source: "footer" }, db);
    expect(await isSuppressed(ctxB, "jo@acme.com", db)).toBe(false);
  });

  it("ignores blank addresses", async () => {
    const db = new FakeFirestore();
    await suppressEmail(ctxA, { email: "  ", reason: "unsubscribe", source: "footer" }, db);
    expect(await isSuppressed(ctxA, "", db)).toBe(false);
  });
});

describe("liftUnsubscribe", () => {
  it("lifts only an unsubscribe, and only for this brand", async () => {
    const db = new FakeFirestore();
    await suppressEmail(ctxA, { email: "jo@example.com", reason: "unsubscribe", source: "footer" }, db);
    await suppressEmail(ctxB, { email: "jo@example.com", reason: "unsubscribe", source: "footer" }, db);
    expect(await suppressionReasonOf(ctxA, "Jo@Example.com", db)).toBe("unsubscribe");
    expect(await liftUnsubscribe(ctxA, "jo@example.com", db)).toBe(true);
    expect(await isSuppressed(ctxA, "jo@example.com", db)).toBe(false);
    expect(await isSuppressed(ctxB, "jo@example.com", db)).toBe(true);
    expect(await liftUnsubscribe(ctxA, "jo@example.com", db)).toBe(false);
  });

  it("never lifts a spam report or a hard bounce", async () => {
    const db = new FakeFirestore();
    await suppressEmail(ctxA, { email: "spam@example.com", reason: "spam", source: "mailchimp" }, db);
    await suppressEmail(ctxA, { email: "gone@example.com", reason: "hard_bounce", source: "mandrill" }, db);
    expect(await liftUnsubscribe(ctxA, "spam@example.com", db)).toBe(false);
    expect(await liftUnsubscribe(ctxA, "gone@example.com", db)).toBe(false);
    expect(await suppressionReasonOf(ctxA, "spam@example.com", db)).toBe("spam");
    expect(await suppressionReasonOf(ctxA, "gone@example.com", db)).toBe("hard_bounce");
    expect(await suppressionReasonOf(ctxA, "nobody@example.com", db)).toBeNull();
  });
});

describe("an opt-out row that was there already (piece F2)", () => {
  it("upgrades to a spam report or a bounce, never down", async () => {
    const db = new FakeFirestore();
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "unsubscribe", source: "footer" }, db);
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "spam", source: "mandrill-spam" }, db);
    expect(await suppressionReasonOf(ctxA, "jo@acme.com", db)).toBe("spam");
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "hard_bounce", source: "mandrill-hard_bounce" }, db);
    expect(await suppressionReasonOf(ctxA, "jo@acme.com", db)).toBe("hard_bounce");
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "unsubscribe", source: "footer" }, db);
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "spam", source: "mandrill-spam" }, db);
    expect(await suppressionReasonOf(ctxA, "jo@acme.com", db)).toBe("hard_bounce");
    // Another brand's row is never touched.
    expect(await suppressionReasonOf(ctxB, "jo@acme.com", db)).toBeNull();
  });

  it("moves a repeat unsubscribe's time on only with the consent check on", async () => {
    const db = new FakeFirestore();
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "unsubscribe", source: "footer" }, db);
    const id = suppressionDocId("ten_a", "jo@acme.com");
    await suppressEmail(ctxA, { email: "jo@acme.com", reason: "unsubscribe", source: "footer" }, db);
    expect(db.raw("email_suppressions", id)?.latestAt).toBeUndefined();
    for (const s of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_CHECK_ENABLED"]) vi.stubEnv(s, "true");
    try {
      await suppressEmail(ctxA, { email: "jo@acme.com", reason: "unsubscribe", source: "list-unsubscribe" }, db);
      expect(typeof db.raw("email_suppressions", id)?.latestAt).toBe("string");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
