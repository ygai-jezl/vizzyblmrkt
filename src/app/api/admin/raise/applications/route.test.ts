import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Content › Raise kit › Applications (RAISE_APPLICATIONS_ENABLED): the switch, then sign-in, then the
// role, then input. Members read; admins change. Made-up brands, people and questions only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));

const list = await import("./route");
const one = await import("./[applicationId]/route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" };
const other = { tenantId: "ten_fernhill", region: "us", source: "idtoken", userId: "usr_fern", role: "admin", email: "fern@example.test" };
const req = (method: string, body?: unknown, path = "/api/admin/raise/applications") =>
  new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (applicationId: string) => ({ params: Promise.resolve({ applicationId }) });

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

async function make(): Promise<string> {
  const res = await list.POST(req("POST", { name: "Spring accelerator", paste: "What does your company do? (300)\nWhy now?" }));
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

describe("/api/admin/raise/applications", () => {
  it("404s with the switch or the Raise kit off, before anything else", async () => {
    for (const [k, v] of [
      ["RAISE_APPLICATIONS_ENABLED", "false"],
      ["RAISE_KIT_ENABLED", "false"],
    ] as const) {
      vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "true");
      vi.stubEnv("RAISE_KIT_ENABLED", "true");
      vi.stubEnv(k, v);
      for (const res of [await list.GET(req("GET")), await list.POST(req("POST", { name: "x" })), await one.GET(req("GET"), params("rap_abcdefghijkl"))]) {
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "not_found" });
      }
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401s signed out; a member reads but can't create, save or delete", async () => {
    const id = await make();
    session.getAdminContext.mockResolvedValue(null);
    expect((await list.GET(req("GET"))).status).toBe(401);
    expect((await one.PUT(req("PUT", { baseVersion: 1, name: "x" }), params(id))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    const read = await list.GET(req("GET"));
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toBe("no-store");
    expect(await read.json()).toMatchObject({ granted: true, applications: [{ id, name: "Spring accelerator", total: 2, answered: 0 }] });
    expect((await one.GET(req("GET"), params(id))).status).toBe(200);
    expect((await list.POST(req("POST", { name: "Mine" }))).status).toBe(403);
    expect((await one.PUT(req("PUT", { baseVersion: 1, name: "Mine" }), params(id))).status).toBe(403);
    expect((await one.DELETE(req("DELETE"), params(id))).status).toBe(403);
  });

  it("refuses bad input, and a request from another site", async () => {
    expect((await list.POST(req("POST", { nope: true }))).status).toBe(400);
    const cross = new Request("http://localhost/api/admin/raise/applications", { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example.test" }, body: JSON.stringify({ name: "x" }) });
    expect((await list.POST(cross)).status).toBe(403);
  });

  it("saves an answer from the version it was opened at, and never shows another brand's application", async () => {
    const id = await make();
    const got = (await (await one.GET(req("GET"), params(id))).json()) as { application: { version: number; questions: Array<{ id: string; q: string }> } };
    const q = got.application.questions[0]!;
    const saved = await one.PUT(req("PUT", { baseVersion: got.application.version, questions: got.application.questions.map((x) => ({ id: x.id, q: x.q, answer: x.id === q.id ? "We help cafés sell more figs." : "" })) }), params(id));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ saved: true, application: { answered: 1, questions: [{ answer: "We help cafés sell more figs.", by: "You" }, { answer: "" }] } });
    session.getAdminContext.mockResolvedValue(other);
    expect((await one.GET(req("GET"), params(id))).status).toBe(404);
    expect((await one.DELETE(req("DELETE"), params(id))).status).toBe(404);
  });
});
