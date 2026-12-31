import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
const reader = vi.hoisted(() => ({ draftOffer: vi.fn() }));
const day = vi.hoisted(() => ({ take: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getAdminContext: async () => session.ctx }));
vi.mock("@/lib/ideas/draftOffer", () => ({ draftOffer: reader.draftOffer, IDEA_DRAFTS_A_DAY: 30 }));
vi.mock("@/lib/tenant", async (original) => ({ ...(await original<object>()), takeIdeaDraft: day.take }));

import { POST } from "./route";

const DRAFT = { run: "shop", what: "Milkshakes", audience: "Cafés", price: null, yes: null, then: ["Ordered", "Ordered again"], claims: ["organic"] };
const ask = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request("http://localhost/api/admin/ideas/draft", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", "true");
  session.ctx = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
  reader.draftOffer.mockReset().mockResolvedValue(DRAFT);
  day.take.mockReset().mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/ideas/draft", () => {
  it("answers in order: another site, the switch, sign-in, role, then the words", async () => {
    expect((await ask({ sentence: "Milkshakes" }, { origin: "https://elsewhere.test" })).status).toBe(403);
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    expect((await ask({ sentence: "Milkshakes" })).status).toBe(404);
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    session.ctx = null;
    expect((await ask({ sentence: "Milkshakes" })).status).toBe(401);
    session.ctx = { tenantId: "ten_A", region: "us", userId: "usr_m", role: "member" };
    expect((await ask({ sentence: "Milkshakes" })).status).toBe(403);
    session.ctx = { tenantId: "ten_A", region: "us", userId: "usr_a", role: "admin" };
    for (const bad of ["{", {}, { sentence: "  " }, { sentence: "a".repeat(241) }, { sentence: "x", lines: {} }, { sentence: "x", tenantId: "ten_B" }, { lines: { yes: "30" } }]) {
      expect((await ask(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(day.take).not.toHaveBeenCalled();
    expect(reader.draftOffer).not.toHaveBeenCalled();
  });

  it("drafts from one sentence, with the idea's name beside it, for the signed in brand", async () => {
    const res = await ask({ sentence: " Organic milkshakes\nfor cafés ", name: "Shakes" });
    expect(await res.json()).toEqual({ ok: true, draft: DRAFT });
    expect(reader.draftOffer).toHaveBeenCalledWith({ name: "Shakes", sentence: "Organic milkshakes for cafés" }, expect.anything());
    expect(day.take).toHaveBeenCalledWith("ten_A", expect.stringMatching(/^\d{4}-\d\d-\d\d$/), 30);
  });

  it("looks for words that need proof in changed lines, and answers with those alone", async () => {
    const res = await ask({ name: "Shakes", lines: { what: "Organic milkshakes", audience: null } });
    expect(await res.json()).toEqual({ ok: true, claims: ["organic"] });
    expect(reader.draftOffer).toHaveBeenCalledWith({ name: "Shakes", what: "Organic milkshakes", audience: null }, expect.anything());
  });

  it("asks nobody about empty lines", async () => {
    expect(await (await ask({ lines: { what: "", audience: null } })).json()).toEqual({ ok: true, claims: [] });
    expect(reader.draftOffer).not.toHaveBeenCalled();
    expect(day.take).not.toHaveBeenCalled();
  });

  it("says when the day's readings are used, and when it couldn't read", async () => {
    day.take.mockResolvedValueOnce(false);
    const used = await ask({ sentence: "Milkshakes" });
    expect([used.status, await used.json()]).toEqual([429, { error: "drafts_used" }]);
    expect(reader.draftOffer).not.toHaveBeenCalled();
    reader.draftOffer.mockResolvedValueOnce(null);
    const not = await ask({ sentence: "Milkshakes" });
    expect([not.status, await not.json()]).toEqual([502, { error: "not_read" }]);
  });
});
