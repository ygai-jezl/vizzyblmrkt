import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { ADMIN, foundFirmsSwitches, seedFirm } from "@/lib/raise/find/testing/world";
import { FIND_MESSAGES } from "@/lib/raise/find/words";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";

/** A person at each firm you found: admins only, for the session's brand only. Everyone is made up. */

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const { GET, POST } = await import("./route");
const url = "http://localhost/api/admin/raise/investors/people";
const get = (headers: Record<string, string> = {}) => GET(new Request(url, { headers }));
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
/** Added now, by the clock the route reads. */
const now = () => ({ addedBy: { kind: "member", id: "u_admin", at: new Date().toISOString(), via: "tool", source: "Acme Funds on 24 Dec 2026" } });

let db: FakeFirestore;
let firm: string;
const jo = (over: Record<string, unknown> = {}) => ({ companyId: firm, firstName: "Jo", lastName: "Example", reach: "jo@teal.example", ...over });

beforeEach(async () => {
  vi.clearAllMocks();
  __resetRateLimitState();
  db = new FakeFirestore();
  store.db = db;
  foundFirmsSwitches((k, v) => vi.stubEnv(k, v));
  await boardWorld(db);
  firm = seedFirm(db, "teal.example", "Teal Ventures", now());
  session.getAdminContext.mockResolvedValue(ADMIN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the gate", () => {
  it.each([
    ["the list", get],
    ["an add", (h?: Record<string, string>) => post(jo(), h)],
  ] as const)("%s: not there with its switch off, blocked from another site, 401 signed out, 403 for a member", async (_, call) => {
    for (const k of ["RAISE_FOUND_FIRMS_ENABLED", "CONNECTOR_INVESTORS_ENABLED"]) {
      vi.stubEnv(k, "false");
      expect((await call()).status).toBe(404);
      vi.stubEnv(k, "true");
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect((await call({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...ADMIN, userId: "u_member", role: "member" });
    expect((await call()).status).toBe(403);
    expect(db.dump("contacts")).toEqual([]);
  });
});

describe("the gate with What you're raising on", () => {
  it("adds a person where no tool is switched on, and still gives no list of the firms one found", async () => {
    for (const k of ["RAISE_FOUND_FIRMS_ENABLED", "CONNECTOR_INVESTORS_ENABLED"]) vi.stubEnv(k, "false");
    expect((await post(jo())).status).toBe(404);
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    expect((await get()).status).toBe(404);
    expect((await post(jo(), { "sec-fetch-site": "cross-site" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue({ ...ADMIN, userId: "u_member", role: "member" });
    expect((await post(jo())).status).toBe(403);
    session.getAdminContext.mockResolvedValue(ADMIN);
    expect((await post(jo())).status).toBe(201);
  });
});

describe("a person at a firm", () => {
  it("is added, and the firm leaves the list", async () => {
    const list = await get();
    expect([list.status, list.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(await list.json()).toMatchObject({ show: true, total: 1, stage: "Research", firms: [{ companyId: firm, name: "Teal Ventures", people: [] }] });
    const res = await post(jo());
    expect([res.status, res.headers.get("cache-control")]).toEqual([201, "no-store"]);
    const { person } = await res.json();
    expect(person).toEqual({ id: expect.stringMatching(/^ct_/), name: "Jo Example" });
    expect(await (await get()).json()).toMatchObject({ firms: [], total: 0 });
    // The same press again opens them where they are.
    const again = await post({ companyId: firm, personId: person.id });
    expect([again.status, await again.json()]).toEqual([200, { outcome: "here", person, stage: "Research", intro: true }]);
  });

  it("is turned down in words, and anything but the fields it takes is refused", async () => {
    const res = await post(jo({ reach: "linkedin.com/company/teal" }));
    expect([res.status, await res.json()]).toEqual([400, { error: "company_page", message: FIND_MESSAGES.company_page }]);
    for (const body of [null, {}, jo({ tenantId: "ten_b" }), jo({ consent: true }), { companyId: firm }]) {
      const bad = await post(body);
      expect([bad.status, (await bad.json()).error]).toEqual([400, "invalid_input"]);
    }
    expect(db.dump("contacts")).toEqual([]);
  });

  it("slows a person down after 20 in a minute", async () => {
    const seen: number[] = [];
    for (let i = 0; i < 21; i++) seen.push((await post(jo({ firstName: "" }))).status);
    expect(seen.slice(0, 20).every((s) => s === 400)).toBe(true);
    expect(seen[20]).toBe(429);
  });

  it("logs a failure by its code only, never who was typed in", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    store.db = { collection: () => { throw new TypeError("jo@teal.example"); } };
    const res = await post(jo());
    expect([res.status, await res.json()]).toEqual([500, { error: "failed" }]);
    expect(logged.mock.calls.flat().join(" ")).toContain("[raise-find] person at a firm failed tenant=ten_a code=TypeError");
    expect(logged.mock.calls.flat().filter((l) => String(l).startsWith("[raise-find]")).join(" ")).not.toContain("jo@");
  });
});
