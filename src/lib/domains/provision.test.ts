import { describe, it, expect, vi } from "vitest";
import { provisionWebRouting, revokeWebRouting } from "./provision";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { DomainOwnership } from "@/lib/types/tenant";

// One-shot hooks that run just before and just after the origin is written, to land another write there.
const hooks = vi.hoisted(() => ({ beforeAdd: null as null | (() => void), afterAdd: null as null | (() => void) }));
vi.mock("@/lib/tenant", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tenant")>();
  return {
    ...real,
    addAllowedOrigin: async (...args: Parameters<typeof real.addAllowedOrigin>) => {
      const before = hooks.beforeAdd;
      hooks.beforeAdd = null;
      before?.();
      const out = await real.addAllowedOrigin(...args);
      const after = hooks.afterAdd;
      hooks.afterAdd = null;
      after?.();
      return out;
    },
  };
});

const NOW = "2026-06-18T20:00:00.000Z";
const ownership: DomainOwnership = {
  method: "email_match",
  verifiedAt: NOW,
  verifiedBy: "uid_admin",
  evidence: "acme.com",
};

function tenant(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tenantName: "Acme",
    rootDomain: "acme.com",
    status: "active",
    region: "us",
    allowedOrigins: [],
    billingTier: "mvp_free",
    ownerId: "uid_admin",
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

const okRegistrar = async () => ({ ok: true as const });

describe("provisionWebRouting", () => {
  it("never takes an origin off a brand with a fresh tag proof on an email match or a shared sending domain", async () => {
    const claim = (lastFoundAt: string) => ({ origin: "https://acme.com", token: "a".repeat(32), state: "proven", addedAt: NOW, provenAt: NOW, lastFoundAt });
    for (const method of ["email_match", "mandrill_dns"] as const) {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_me", tenant());
      db.seed("tenants", "ten_tagged", tenant({ tenantName: "Tagged", pageTagOrigins: ["https://acme.com"], pageTagClaims: [claim(NOW)] }));
      const res = await provisionWebRouting({ tenantId: "ten_me", host: "acme.com", ownership: { ...ownership, method }, now: NOW, db, registrar: okRegistrar });
      expect(res, method).toEqual({ ok: false, reason: "tag_held" });
      expect(db.raw("tenants", "ten_me")?.allowedOrigins, method).toEqual([]);
      expect(db.raw("tenants", "ten_tagged")?.pageTagOrigins, method).toEqual(["https://acme.com"]);
    }
    // A tag proof that lands while a weak proof is being made: the weak proof gives way, unlogged.
    for (const method of ["email_match", "mandrill_dns"] as const) {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_me", tenant());
      db.seed("tenants", "ten_tagged", tenant({ tenantName: "Tagged" }));
      hooks.beforeAdd = () => db.seed("tenants", "ten_tagged", tenant({ tenantName: "Tagged", pageTagOrigins: ["https://acme.com"], pageTagClaims: [claim(NOW)] }));
      let registered = false;
      const res = await provisionWebRouting({ tenantId: "ten_me", host: "acme.com", ownership: { ...ownership, method }, now: NOW, db, registrar: async () => ((registered = true), { ok: true as const }) });
      expect(res, method).toEqual({ ok: false, reason: "tag_held" });
      expect(db.raw("tenants", "ten_me")?.allowedOrigins, method).toEqual([]);
      expect(registered, method).toBe(false);
      expect(db.dump("domain_grants"), method).toEqual([]);
    }
    // Found already there, then taken back by another enable that gave way to a tag proof: nothing
    // to grant, so routing is never left on with no origin.
    {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_me", tenant({ allowedOrigins: ["https://acme.com"] }));
      hooks.afterAdd = () => db.seed("tenants", "ten_me", tenant({ allowedOrigins: [] }));
      expect(await provisionWebRouting({ tenantId: "ten_me", host: "acme.com", ownership, now: NOW, db, registrar: okRegistrar })).toEqual({ ok: false, reason: "tag_held" });
      expect(db.dump("domain_grants")).toEqual([]);
    }
    // Once the tag proof is stale, a weak proof goes ahead, and leaves the stale claim be.
    const db = new FakeFirestore();
    db.seed("tenants", "ten_me", tenant());
    db.seed("tenants", "ten_tagged", tenant({ tenantName: "Tagged", pageTagOrigins: ["https://acme.com"], pageTagClaims: [claim("2026-05-01T00:00:00.000Z")] }));
    expect(await provisionWebRouting({ tenantId: "ten_me", host: "acme.com", ownership, now: NOW, db, registrar: okRegistrar })).toMatchObject({ ok: true });
    expect(db.raw("tenants", "ten_tagged")?.pageTagOrigins).toEqual(["https://acme.com"]);
  });

  it("takes the origin off every other brand that proved it by a tag on a DNS record, keeping the granting brand's own", async () => {
    const db = new FakeFirestore();
    const claim = (state: string) => ({ origin: "https://acme.com", token: "a".repeat(32), state, addedAt: NOW, ...(state === "proven" ? { provenAt: NOW } : {}) });
    db.seed("tenants", "ten_me", tenant({ pageTagOrigins: ["https://acme.com"], pageTagClaims: [claim("proven")] }));
    db.seed("tenants", "ten_squat", tenant({ tenantName: "Squat", pageTagOrigins: ["https://acme.com"], pageTagClaims: [claim("proven")] }));
    db.seed("tenants", "ten_unrelated", tenant({ tenantName: "Other", pageTagOrigins: ["https://other.example"], pageTagClaims: [{ ...claim("proven"), origin: "https://other.example" }] }));

    const LATER = "2026-06-18T20:00:04.000Z";
    const res = await provisionWebRouting({ tenantId: "ten_me", host: "acme.com", ownership: { ...ownership, method: "dns_txt" }, now: NOW, db, registrar: okRegistrar, clock: () => Date.parse(LATER) });

    expect(res).toMatchObject({ ok: true, tagHoldsReleased: 1 });
    // The drop and its revoke line carry the time of the drop, not of the request.
    expect((db.raw("tenants", "ten_squat")?.pageTagClaims as Array<Record<string, unknown>>)[0]).toMatchObject({ droppedAt: LATER });
    expect(db.dump("domain_grants").find((g) => g.tenantId === "ten_squat")).toMatchObject({ createdAt: LATER });
    expect(db.raw("tenants", "ten_squat")?.pageTagOrigins).toEqual([]);
    expect((db.raw("tenants", "ten_squat")?.pageTagClaims as Array<Record<string, unknown>>)[0]).toMatchObject({ state: "dropped", droppedWhy: "taken" });
    expect(db.raw("tenants", "ten_me")?.pageTagOrigins).toEqual(["https://acme.com"]);
    expect(db.raw("tenants", "ten_unrelated")?.pageTagOrigins).toEqual(["https://other.example"]);
    expect(db.dump("domain_grants").map((g) => [g.tenantId, g.action, g.method])).toEqual(
      expect.arrayContaining([
        ["ten_me", "grant", "dns_txt"],
        ["ten_squat", "revoke", "page_tag"],
      ]),
    );
    expect(db.dump("domain_grants")).toHaveLength(2);
  });

  it("adds the origin to allowedOrigins, registers reCAPTCHA, and audits", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_me", tenant());

    const res = await provisionWebRouting({
      tenantId: "ten_me",
      host: "acme.com",
      ownership,
      now: NOW,
      db,
      registrar: okRegistrar,
    });

    expect(res).toMatchObject({ ok: true, origin: "https://acme.com", allowedOriginsAdded: true });
    expect(db.raw("tenants", "ten_me")?.allowedOrigins).toContain("https://acme.com");
    // an audit row was written
    const grants = db.dump("domain_grants");
    expect(grants.length).toBe(1);
    expect(grants[0]).toMatchObject({ tenantId: "ten_me", host: "acme.com", action: "grant", method: "email_match" });
  });

  it("is idempotent on the allowlist (second call doesn't re-add)", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_me", tenant());
    await provisionWebRouting({ tenantId: "ten_me", host: "acme.com", ownership, now: NOW, db, registrar: okRegistrar });
    const second = await provisionWebRouting({ tenantId: "ten_me", host: "acme.com", ownership, now: NOW, db, registrar: okRegistrar });
    expect(second.allowedOriginsAdded).toBe(false);
    expect(db.raw("tenants", "ten_me")?.allowedOrigins).toEqual(["https://acme.com"]);
  });

  it("refuses a reserved host without touching the allowlist", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_me", tenant());
    const res = await provisionWebRouting({ tenantId: "ten_me", host: "localhost", ownership, now: NOW, db, registrar: okRegistrar });
    expect(res).toMatchObject({ ok: false, reason: "reserved_host" });
    expect(db.raw("tenants", "ten_me")?.allowedOrigins).toEqual([]);
  });

  it("refuses an origin already owned by another tenant", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_me", tenant());
    db.seed("tenants", "ten_other", tenant({ allowedOrigins: ["https://acme.com"] }));
    const res = await provisionWebRouting({ tenantId: "ten_me", host: "acme.com", ownership, now: NOW, db, registrar: okRegistrar });
    expect(res).toMatchObject({ ok: false, reason: "origin_conflict" });
  });

  it("still routes (allowlist added) when reCAPTCHA registration fails", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_me", tenant());
    const res = await provisionWebRouting({
      tenantId: "ten_me",
      host: "acme.com",
      ownership,
      now: NOW,
      db,
      registrar: async () => ({ ok: false, reason: "cap_reached" }),
    });
    expect(res.ok).toBe(true);
    expect(res.allowedOriginsAdded).toBe(true);
    expect(res.recaptcha).toMatchObject({ ok: false, reason: "cap_reached" });
  });
});

describe("revokeWebRouting", () => {
  it("removes the origin and audits the revoke", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_me", tenant({ allowedOrigins: ["https://acme.com"] }));
    const res = await revokeWebRouting({ tenantId: "ten_me", host: "acme.com", now: NOW, actorUid: "uid_admin", db });
    expect(res.removed).toBe(true);
    expect(db.raw("tenants", "ten_me")?.allowedOrigins).toEqual([]);
    expect(db.dump("domain_grants").some((g) => g.action === "revoke")).toBe(true);
  });
});
