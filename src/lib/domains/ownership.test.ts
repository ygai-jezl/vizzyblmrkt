import { afterEach, describe, it, expect, vi } from "vitest";
import {
  tryEmailFastPath,
  issueDnsTxtToken,
  dnsChallengeRecord,
  verifyDnsTxt,
  globalOriginConflict,
  sendingProof,
  withOwnRecord,
} from "./ownership";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

describe("tryEmailFastPath", () => {
  const verified = (email: string) => ({ email, emailVerified: true });

  it("approves a verified email matching the claimed domain (eTLD+1)", () => {
    expect(tryEmailFastPath("acme.com", verified("jez@acme.com"))).toMatchObject({
      ok: true,
      evidence: "acme.com",
    });
    // subdomain email still matches the registrable domain
    expect(tryEmailFastPath("acme.com", verified("jez@mail.acme.com")).ok).toBe(true);
  });

  it("rejects an unverified email", () => {
    expect(
      tryEmailFastPath("acme.com", { email: "jez@acme.com", emailVerified: false }),
    ).toMatchObject({ ok: false, reason: "email_unverified" });
  });

  it("rejects public email providers even on an exact match", () => {
    expect(tryEmailFastPath("gmail.com", verified("attacker@gmail.com"))).toMatchObject({
      ok: false,
      reason: "public_provider",
    });
  });

  it("rejects a domain mismatch", () => {
    expect(tryEmailFastPath("victim.com", verified("jez@acme.com"))).toMatchObject({
      ok: false,
      reason: "domain_mismatch",
    });
  });

  it("reads the domain after the last @, whatever an odd address holds before it", () => {
    for (const email of ['"x@victim.com/"@attacker.test', '"x@victim.com?"@attacker.test', "x@victim.com/@attacker.test", "x@victim.com@attacker.test"]) {
      expect(tryEmailFastPath("victim.com", verified(email)), email).toMatchObject({ ok: false, reason: "domain_mismatch" });
    }
    expect(tryEmailFastPath("victim.com", verified("nobody@"))).toMatchObject({ ok: false, reason: "bad_email" });
  });

  it("tells apart two names under a domain that is sold to anyone", () => {
    expect(tryEmailFastPath("fernhill.uk.com", verified("sam@mail.fernhill.uk.com"))).toEqual({ ok: true, evidence: "fernhill.uk.com" });
    for (const claimed of ["fernhill.uk.com", "uk.com"]) expect(tryEmailFastPath(claimed, verified("sam@stranger.uk.com")), claimed).toMatchObject({ ok: false, reason: "domain_mismatch" });
  });
});

describe("DNS-TXT challenge", () => {
  it("issues a unguessable token and a well-formed record", () => {
    const token = issueDnsTxtToken();
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    const rec = dnsChallengeRecord("www.acme.com", token);
    expect(rec).toEqual({
      type: "TXT",
      host: "_vizzybl-challenge.acme.com",
      value: `vizzybl-site-verification=${token}`,
    });
  });

  it("asks for the record on the name the brand holds, where it can publish one", () => {
    expect(dnsChallengeRecord("mail.fernhill.uk.com", "t").host).toBe("_vizzybl-challenge.fernhill.uk.com");
    expect(dnsChallengeRecord("fernhill.com.de", "t").host).toBe("_vizzybl-challenge.fernhill.com.de");
    expect(dnsChallengeRecord("uk.com", "t").host).toBe("_vizzybl-challenge.uk.com");
  });

  it("verifies only when the published TXT carries the token", async () => {
    const token = "tok123";
    const value = `vizzybl-site-verification=${token}`;
    const ok = await verifyDnsTxt("acme.com", token, async () => [["other"], [value]]);
    expect(ok.ok).toBe(true);
    const miss = await verifyDnsTxt("acme.com", token, async () => [["nope"]]);
    expect(miss).toMatchObject({ ok: false, detail: "txt_not_found" });
  });

  it("treats a missing record as not-found, other DNS errors as dns_error", async () => {
    const notFound = await verifyDnsTxt("acme.com", "t", async () => {
      throw Object.assign(new Error("x"), { code: "ENOTFOUND" });
    });
    expect(notFound).toMatchObject({ ok: false, detail: "txt_not_found" });
  });
});

describe("globalOriginConflict", () => {
  function tenant(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      tenantName: "Other",
      rootDomain: "other.com",
      status: "active",
      region: "us",
      allowedOrigins: ["https://acme.com"],
      billingTier: "mvp_free",
      ownerId: "u",
      createdAt: "2026-06-15T16:00:00Z",
      updatedAt: "2026-06-15T16:00:00Z",
      ...over,
    };
  }

  it("flags an origin already owned by a DIFFERENT tenant", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_other", tenant());
    expect(await globalOriginConflict("https://acme.com", "ten_me", db)).toBe(true);
  });

  it("allows re-claiming an origin the SAME tenant already holds", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_me", tenant());
    expect(await globalOriginConflict("https://acme.com", "ten_me", db)).toBe(false);
  });

  it("allows a brand-new origin", async () => {
    const db = new FakeFirestore();
    expect(await globalOriginConflict("https://acme.com", "ten_me", db)).toBe(false);
  });

  it("never lets another brand's page address proven by a tag block a DNS proof", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_other", tenant({ allowedOrigins: [], pageTagOrigins: ["https://fernhill.example"], pageTagClaims: [{ origin: "https://fernhill.example", token: "a".repeat(32), state: "proven", addedAt: "2026-12-15T10:00:00Z", provenAt: "2026-12-15T10:00:00Z" }] }));
    expect(await globalOriginConflict("https://fernhill.example", "ten_me", db)).toBe(false);
  });
});

// The rule through the real routes, with two brands, is in
// src/app/api/admin/account/domains/ownRecord.test.ts. Here: what only the rule itself knows.
describe("sendingProof", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ask = (domain: string, tenantId = "ten_other") => sendingProof({ tenantId, domain, entry: null, says: "pending" }, { db: new FakeFirestore() });

  it("always asks for a record for the copy's own domains, except from its main brand", async () => {
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.copy.example");
    vi.stubEnv("PLATFORM_RESERVED_DOMAINS", "reserved.example");
    for (const from of ["Copy <hello@mail.sender.example>", "hello@mail.sender.example"]) {
      vi.stubEnv("EMAIL_FROM", from);
      for (const domain of ["app.copy.example", "mail.app.copy.example", "reserved.example", "mail.sender.example", "news.mail.sender.example"]) {
        expect((await ask(domain)).ownRecord, `${from} ${domain}`).toBe("needed");
        expect(await ask(domain, "ten_main"), `${from} ${domain}`).toEqual({ counts: true });
      }
      expect(await ask("fernhill.example")).toEqual({ counts: true });
    }
    // A copy that names no main brand hands its own domains to nobody on the provider's word.
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "");
    expect((await ask("app.copy.example", "ten_main")).ownRecord).toBe("needed");
  });

  it("counts a domain above it as having it, but not one that is sold to anyone", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_first", { emailSenderConfig: { domains: [{ domain: "uk.com" }, { domain: "harbour.uk.com" }] } });
    db.seed("domain_grants", "g1", { tenantId: "ten_first", host: "uk.com", action: "revoke", use: "sending", createdAt: "2026-12-01T00:00:00.000Z" });
    const asked = async (domain: string) => (await sendingProof({ tenantId: "ten_other", domain, entry: null, says: "pending" }, { db })).ownRecord;
    expect(await asked("fernhill.uk.com")).toBeUndefined();
    expect(await asked("mail.fernhill.uk.com")).toBeUndefined();
    expect(await asked("mail.harbour.uk.com")).toBe("needed");
    expect(await asked("uk.com")).toBe("needed");
  });

  it("asks when another brand was once given it, or a domain above it, for anything at all", async () => {
    const db = new FakeFirestore();
    db.seed("domain_grants", "g1", { tenantId: "ten_gone", host: "harbour.example", action: "grant", method: "email_match", createdAt: "2026-12-01T00:00:00.000Z" });
    const asked = async (tenantId: string) => (await sendingProof({ tenantId, domain: "mail.harbour.example", entry: null, says: "pending" }, { db })).ownRecord;
    expect(await asked("ten_other")).toBe("needed");
    expect(await asked("ten_gone")).toBeUndefined();
  });

  it("gives every ask its own token, and lists one own record at most", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", "ten_first", { emailSenderConfig: { domains: [{ domain: "fernhill.example" }] } });
    const one = await sendingProof({ tenantId: "ten_a", domain: "fernhill.example", entry: null, says: "pending" }, { db });
    const two = await sendingProof({ tenantId: "ten_b", domain: "fernhill.example", entry: null, says: "pending" }, { db });
    expect(one.token).toMatch(/^[0-9a-f]{48}$/);
    expect(two.token).not.toBe(one.token);
    const spf = { type: "TXT" as const, host: "fernhill.example", value: "v=spf1 ~all", valid: true };
    const listed = withOwnRecord([spf], "fernhill.example", one);
    expect(withOwnRecord(listed, "fernhill.example", { ownRecord: "found", token: one.token })).toEqual([
      spf,
      { ...dnsChallengeRecord("fernhill.example", one.token!), valid: true },
    ]);
    expect(withOwnRecord(listed, "fernhill.example", {})).toEqual([spf]);
  });
});
