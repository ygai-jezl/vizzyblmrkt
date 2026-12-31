import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Turning on web routing for a domain the brand added. An email on the domain or a domain verified
// for sending proves it, unless another brand holds the address by a fresh tag proof: then the DNS
// record is asked for, and that record takes the address off the other brand. No DNS lookup and no
// reCAPTCHA call leaves the test.

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
const dns = vi.hoisted(() => ({ verifyDnsTxt: vi.fn() }));
vi.mock("@/lib/domains/ownership", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/domains/ownership")>()),
  verifyDnsTxt: dns.verifyDnsTxt,
}));
vi.mock("@/lib/security/recaptcha", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security/recaptcha")>()),
  registerRecaptchaDomain: async () => ({ ok: true, skipped: true }),
}));

const route = await import("./route");

const HOST = "example.com";
const ORIGIN = `https://${HOST}`;
const admin = { tenantId: "ten_me", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "admin@example.com", emailVerified: true };

const post = () =>
  route.POST(
    new Request("https://yougrow.test/api/admin/account/domains/web-routing", {
      method: "POST",
      headers: { "content-type": "application/json", host: "yougrow.test" },
      body: JSON.stringify({ domain: HOST }),
    }),
  );

function tenant(name: string, over: Record<string, unknown> = {}) {
  return {
    tenantName: name,
    rootDomain: `${name.toLowerCase()}.test`,
    status: "active",
    region: "us",
    allowedOrigins: [],
    ownerId: "usr_owner",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...over,
  };
}

const myDomain = (over: Record<string, unknown> = {}) => ({
  emailSenderConfig: { domains: [{ domain: HOST, status: "pending", dkimValid: false, spfValid: false, records: [], addedAt: "2026-12-01T00:00:00Z", ...over }] },
});

function taggedBy(lastFoundAt: string) {
  return {
    pageTagOrigins: [ORIGIN],
    pageTagClaims: [{ origin: ORIGIN, token: "a".repeat(32), state: "proven", addedAt: "2026-12-01T00:00:00.000Z", provenAt: "2026-12-01T00:00:00.000Z", lastFoundAt }],
  };
}

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  session.getAdminContext.mockResolvedValue(admin);
  dns.verifyDnsTxt.mockResolvedValue({ ok: false, detail: "txt_not_found" });
});
afterEach(() => vi.unstubAllEnvs());

const brand = (id: string) => db.raw("tenants", id) ?? {};

describe("web routing on a domain another brand proved by a tag", () => {
  it("asks for the DNS record despite a matching email, and the record takes the address back", async () => {
    db.seed("tenants", "ten_me", tenant("Me", myDomain()));
    db.seed("tenants", "ten_tagged", tenant("Tagged", taggedBy(new Date().toISOString())));

    const first = await (await post()).json();
    expect(first).toMatchObject({ ok: false, needsDns: true, reason: "tag_held", record: { type: "TXT" } });
    expect(brand("ten_me").allowedOrigins).toEqual([]);
    expect(brand("ten_tagged").pageTagOrigins).toEqual([ORIGIN]);

    // Not published yet: still asks.
    expect(await (await post()).json()).toMatchObject({ ok: false, needsDns: true, reason: "txt_not_found" });

    dns.verifyDnsTxt.mockResolvedValue({ ok: true });
    const done = await post();
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ ok: true, domain: { ownership: { method: "dns_txt" }, capabilities: { webRouting: true } } });
    expect(brand("ten_me").allowedOrigins).toEqual([ORIGIN]);
    expect(brand("ten_tagged").pageTagOrigins).toEqual([]);
  });

  it("asks for the DNS record for a domain verified for sending, too", async () => {
    session.getAdminContext.mockResolvedValue({ ...admin, email: "admin@elsewhere.test" });
    db.seed("tenants", "ten_me", tenant("Me", myDomain({ status: "verified" })));
    db.seed("tenants", "ten_tagged", tenant("Tagged", taggedBy(new Date().toISOString())));
    expect(await (await post()).json()).toMatchObject({ ok: false, needsDns: true, reason: "tag_held" });
    expect(brand("ten_me").allowedOrigins).toEqual([]);
  });

  it("goes ahead for a domain verified for sending, but not while its records couldn't be found at the last look", async () => {
    session.getAdminContext.mockResolvedValue({ ...admin, email: "admin@elsewhere.test" });
    db.seed("tenants", "ten_me", tenant("Me", myDomain({ status: "verified", doubtedAt: "2026-12-30T12:00:00.000Z" })));
    expect(await (await post()).json()).toMatchObject({ ok: false, needsDns: true, record: { type: "TXT" } });
    expect(brand("ten_me").allowedOrigins).toEqual([]);
    db.seed("tenants", "ten_me", tenant("Me", myDomain({ status: "verified" })));
    expect(await (await post()).json()).toMatchObject({ ok: true, domain: { ownership: { method: "mandrill_dns" } } });
    expect(brand("ten_me").allowedOrigins).toEqual([ORIGIN]);
  });

  it("goes ahead on a matching email when no brand holds the address, or its proof has lapsed", async () => {
    db.seed("tenants", "ten_me", tenant("Me", myDomain()));
    db.seed("tenants", "ten_tagged", tenant("Tagged", taggedBy("2026-01-01T00:00:00.000Z")));
    const res = await post();
    expect(await res.json()).toMatchObject({ ok: true, domain: { ownership: { method: "email_match" } } });
    expect(dns.verifyDnsTxt).not.toHaveBeenCalled();
    expect(brand("ten_me").allowedOrigins).toEqual([ORIGIN]);
  });

  it("still refuses a domain another brand verified by DNS, whatever the proof", async () => {
    db.seed("tenants", "ten_me", tenant("Me", myDomain()));
    db.seed("tenants", "ten_dns", tenant("Dns", { allowedOrigins: [ORIGIN] }));
    const res = await post();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "provision_failed", reason: "origin_conflict" });
  });
});
