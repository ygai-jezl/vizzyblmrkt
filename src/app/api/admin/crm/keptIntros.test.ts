import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// The words of an intro kept on a person are for admins, on the Intro panel. The CRM's lists and
// drawers are for the whole team, so they never carry them.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const people = await import("./contacts/route");
const person = await import("./contacts/[contactId]/route");
const company = await import("./companies/[companyId]/route");
const { deterministicCompanyId, deterministicContactId } = await import("@/lib/crm/identifiers");

const CO = deterministicCompanyId("ten_A", "meadow-seed.test");
const JO = deterministicContactId("ten_A", "jo@meadow-seed.test");
const words = { channel: "email", subject: "Kept subject", body: "Hi Sam, kept words", privacyLine: null, offered: null, drafted: true, at: "2026-12-20T10:00:00.000Z", by: "u_admin" };
const get = (path: string) => new Request(`http://localhost/api/admin/crm/${path}`);
const READS = {
  "the list of people": () => people.GET(get("contacts")),
  "a person's drawer": () => person.GET(get(`contacts/${JO}`), { params: Promise.resolve({ contactId: JO }) }),
  "a company's people": () => company.GET(get(`companies/${CO}`), { params: Promise.resolve({ companyId: CO }) }),
};

beforeEach(() => {
  const db = new FakeFirestore();
  store.db = db;
  db.seed("companies", CO, { tenantId: "ten_A", domain: "meadow-seed.test", name: "Meadow Seed Fund", enrichmentStatus: "manual", contactCount: 1, searchTokens: [] });
  db.seed("contacts", JO, {
    tenantId: "ten_A",
    contactKey: "jo@meadow-seed.test",
    email: "jo@meadow-seed.test",
    firstName: "Jo",
    companyId: CO,
    campaignIds: [],
    campaigns: [],
    memberOf: ["launch:any"],
    createdAt: "2026-12-01T10:00:00.000Z",
    raiseIntro: { draft: { ...words, id: "ind_1", rev: 1, warm: "Sam Rivera" }, sent: [{ ...words, edited: false, docId: null, n: null }] },
  });
});

describe("the intros kept on a person", () => {
  it.each(Object.entries(READS))("aren't in %s, for a member or an admin", async (_name, read) => {
    for (const role of ["member", "admin"]) {
      session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", source: "idtoken", userId: `u_${role}`, role });
      const res = await read();
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain("jo@meadow-seed.test");
      expect(text).not.toMatch(/raiseIntro|Kept subject|kept words|Sam Rivera/);
    }
  });
});
