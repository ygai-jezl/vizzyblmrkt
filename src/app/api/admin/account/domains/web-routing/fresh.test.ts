import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { SenderDomain } from "@/lib/types/tenant";

// Turning web routing on or off takes a while, and the Domains page checks the domain for sending by
// itself meanwhile. What that check saved stays: only web routing's own fields change.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
const provision = vi.hoisted(() => ({ provisionWebRouting: vi.fn(), revokeWebRouting: vi.fn() }));
vi.mock("@/lib/domains/provision", () => provision);
const route = await import("./route");

const HOST = "example.com";
const T0 = "2026-12-01T00:00:00.000Z";
const before: SenderDomain = { domain: HOST, status: "pending", dkimValid: false, spfValid: false, records: [], addedAt: T0 };
const checked: SenderDomain = { ...before, status: "verified", dkimValid: true, spfValid: true, verifiedAt: T0, lastCheckedAt: T0, ownRecord: "found", dnsTxtToken: "the-one-shown" };
const call = (handler: (req: Request) => Promise<Response>, method: string) =>
  handler(new Request("https://yougrow.test/api/admin/account/domains/web-routing", { method, headers: { "content-type": "application/json", host: "yougrow.test" }, body: JSON.stringify({ domain: HOST }) }));

let db: FakeFirestore;
const saved = () => (db.raw("tenants", "ten_me") as { emailSenderConfig: { domains: SenderDomain[] } }).emailSenderConfig.domains[0];
/** The background check lands while web routing is being set up, then `answer` comes back. */
const meanwhile = (answer: unknown) => async () => {
  db.seed("tenants", "ten_me", { ...db.raw("tenants", "ten_me"), emailSenderConfig: { domains: [checked] } });
  return answer;
};

beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  db.seed("tenants", "ten_me", { tenantName: "Me", rootDomain: "me.test", status: "active", region: "us", allowedOrigins: [], ownerId: "usr_me", createdAt: T0, updatedAt: T0, emailSenderConfig: { domains: [before] } });
  session.getAdminContext.mockResolvedValue({ tenantId: "ten_me", region: "us", source: "idtoken", userId: "usr_me", role: "admin", email: `me@${HOST}`, emailVerified: true });
});

describe("a check that lands while web routing changes", () => {
  it("stays when it is turned on", async () => {
    provision.provisionWebRouting.mockImplementation(meanwhile({ ok: true, origin: `https://${HOST}` }));
    await call(route.POST, "POST");
    expect(saved()).toMatchObject({ ...checked, capabilities: { webRouting: true } });
  });

  it("stays when it is turned off", async () => {
    provision.revokeWebRouting.mockImplementation(meanwhile({ removed: true }));
    await call(route.DELETE, "DELETE");
    expect(saved()).toMatchObject({ ...checked, capabilities: { webRouting: false } });
  });

  it("keeps the record it already shows when web routing asks for one too", async () => {
    provision.provisionWebRouting.mockImplementation(meanwhile({ ok: false, reason: "tag_held" }));
    const answer = await (await call(route.POST, "POST")).json();
    expect(answer.record.value).toBe("vizzybl-site-verification=the-one-shown");
    expect(saved()).toEqual(checked);
  });
});
