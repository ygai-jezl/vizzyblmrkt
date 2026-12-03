import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { PublisherSuggestion } from "@/lib/types/pressSignals";

// Suggested publishers: origin, switch, sign-in, admin (to dismiss), then the brand's access, then
// the input. The store runs for real on a fake database, so a dismissal is checked as kept.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const access = vi.hoisted(() => ({ brandCanUse: vi.fn(async () => true) }));
vi.mock("@/lib/plans/brandAccess", () => access);
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant/rateLimit", () => limits);
const fake = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/publishers/pressSignals", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/publishers/pressSignals")>();
  return {
    ...real,
    suggestionsForScreen: (ctx: Parameters<typeof real.suggestionsForScreen>[0]) => real.suggestionsForScreen(ctx, { db: fake.db }),
    dismissSuggestion: (ctx: Parameters<typeof real.dismissSuggestion>[0], site: string) => real.dismissSuggestion(ctx, site, { db: fake.db, now: () => new Date("2026-12-02T12:00:00.000Z") }),
  };
});

const { GET, POST } = await import("./route");
const { saveSuggestions, readPressSignals } = await import("@/lib/publishers/pressSignals");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/brand-kit/publishers/suggestions", {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const suggestion = (site: string, score: number, kind: "google" | "not_competitor" = "google"): PublisherSuggestion => ({
  site,
  name: site.split(".")[0]!,
  address: `https://www.${site}`,
  evidence: [{ kind, count: 3, text: kind === "google" ? "In Google's top 10 for 3 of your questions" : "You marked it Not a competitor" }],
  score,
});

beforeEach(async () => {
  vi.clearAllMocks();
  fake.db = new FakeFirestore();
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
  vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  access.brandCanUse.mockResolvedValue(true);
  limits.isRateLimited.mockResolvedValue(false);
  await saveSuggestions(admin as never, [suggestion("health-desk.example", 3000), suggestion("move-better.example", 1, "not_competitor")], { db: fake.db });
});
afterEach(() => vi.unstubAllEnvs());

describe("the suggestions API", () => {
  it("503 publisher_suggest_disabled with its switch off, or with Publishers off, before sign-in", async () => {
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "");
    const res = await GET(req("GET"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "publisher_suggest_disabled" });
    expect((await POST(req("POST", { action: "dismiss", site: "health-desk.example" }))).status).toBe(503);
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "true");
    vi.stubEnv("PUBLISHERS_ENABLED", "");
    expect((await GET(req("GET"))).status).toBe(503);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses another site's request before anything else", async () => {
    expect((await POST(req("POST", { action: "dismiss", site: "health-desk.example" }, { origin: "https://evil.example" }))).status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401 signed out; a member reads the list but never dismisses", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await GET(req("GET"))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { suggestions: unknown[] }).suggestions).toHaveLength(2);
    expect((await POST(req("POST", { action: "dismiss", site: "health-desk.example" }))).status).toBe(403);
    expect((await readPressSignals(admin as never, { db: fake.db }))!.dismissed).toEqual([]);
  });

  it("403 not_included for a brand without Publishers", async () => {
    access.brandCanUse.mockResolvedValue(false);
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_included" });
    expect(access.brandCanUse).toHaveBeenCalledWith(admin, "publishers");
    expect((await POST(req("POST", { action: "dismiss", site: "health-desk.example" }))).status).toBe(403);
  });

  it("400 on bad input", async () => {
    for (const body of [null, {}, { action: "watch", site: "health-desk.example" }, { action: "dismiss" }, { action: "dismiss", site: 7 }]) {
      const res = await POST(req("POST", body));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_input" });
    }
    for (const site of ["not a site", "localhost", "10.0.0.1"]) {
      const res = await POST(req("POST", { action: "dismiss", site }));
      expect(res.status, site).toBe(400);
      expect(await res.json()).toEqual({ error: "site_invalid" });
    }
    expect(fake.db.raw("press_signals", "ps_ten_A")!.dismissed).toEqual([]);
  });

  it("reads the list, without caching, each with whether it was marked Not a competitor", async () => {
    const res = await GET(req("GET"));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      suggestions: [
        { site: "health-desk.example", name: "health-desk", address: "https://www.health-desk.example", evidence: [{ kind: "google", count: 3, text: "In Google's top 10 for 3 of your questions" }], notCompetitor: false },
        { site: "move-better.example", name: "move-better", address: "https://www.move-better.example", evidence: [{ kind: "not_competitor", count: 3, text: "You marked it Not a competitor" }], notCompetitor: true },
      ],
    });
  });

  it("dismisses a site for good, by its address or its site, and answers the list as it stands", async () => {
    const res = await POST(req("POST", { action: "dismiss", site: "https://news.health-desk.example/running" }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { suggestions: Array<{ site: string }> }).suggestions.map((s) => s.site)).toEqual(["move-better.example"]);
    expect(limits.isRateLimited).toHaveBeenCalledWith("tenant:ten_A", expect.objectContaining({ prefix: "publishers_dismiss" }), expect.anything());
    // Kept: the next week's suggestions leave it out.
    expect((await readPressSignals(admin as never, { db: fake.db }))!.dismissed).toEqual([{ site: "health-desk.example", at: "2026-12-02T12:00:00.000Z" }]);
    expect((await saveSuggestions(admin as never, [suggestion("health-desk.example", 9000)], { db: fake.db })).map((s) => s.site)).toEqual([]);
    expect(((await (await GET(req("GET"))).json()) as { suggestions: unknown[] }).suggestions).toEqual([]);
  });

  it("429 when dismissing too fast, keeping nothing", async () => {
    limits.isRateLimited.mockResolvedValue(true);
    expect((await POST(req("POST", { action: "dismiss", site: "health-desk.example" }))).status).toBe(429);
    expect((await readPressSignals(admin as never, { db: fake.db }))!.dismissed).toEqual([]);
  });

  it("never shows or changes another brand's suggestions", async () => {
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_B" });
    expect(await (await GET(req("GET"))).json()).toEqual({ suggestions: [] });
    await POST(req("POST", { action: "dismiss", site: "health-desk.example" }));
    expect(fake.db.raw("press_signals", "ps_ten_A")!.dismissed).toEqual([]);
    expect(fake.db.raw("press_signals", "ps_ten_B")!.dismissed).toEqual([{ site: "health-desk.example", at: "2026-12-02T12:00:00.000Z" }]);
  });
});
