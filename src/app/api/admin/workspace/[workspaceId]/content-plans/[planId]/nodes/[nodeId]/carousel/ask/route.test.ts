import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DrawingBusyError } from "@/lib/carousel/draw/queue";
import type { CarouselWords } from "@/lib/carousel/types";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema } from "@/lib/types/contentPlan";

// What the editor may ask Vizzy for, and what it gets. How a slide is changed has its own tests (change.test.ts).
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const limit = vi.hoisted(() => ({ isRateLimited: vi.fn() }));
vi.mock("@/lib/tenant/rateLimit", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/rateLimit")>()), ...limit }));
const meter = vi.hoisted(() => ({ countAction: vi.fn() }));
vi.mock("@/lib/plans/meter", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/plans/meter")>()), ...meter }));
const vizzy = vi.hoisted(() => ({ askForSlide: vi.fn() }));
vi.mock("@/lib/carousel/vizzy/change", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/carousel/vizzy/change")>()), ...vizzy }));

const { POST } = await import("./route");
const { CAROUSEL_CHANGE_LIMIT } = await import("@/lib/carousel/vizzy/change");

const T = "2026-12-01T09:00:00.000Z";
const member = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_member", role: "member" };
const carousel: CarouselWords = { title: "Bread", slides: [{ id: "a", kind: "words", headline: "Bake twice", points: [] }, { id: "b", kind: "screens", headline: "Orders", cuts: [{ picture: "orders", area: { x: 0, y: 0, width: 600, height: 400 } }] }] };
const at = (nodeId = "hub", workspaceId = "ws_1") => ({ params: Promise.resolve({ workspaceId, planId: "plan_1", nodeId }) });
const ask = async (body: object = {}, where = at(), headers: Record<string, string> = {}) => {
  const res = await POST(new Request("http://localhost/x", { method: "POST", headers, body: JSON.stringify({ carousel, slide: "a", what: "words", ask: "Say it shorter", ...body }) }), where);
  return [res.status, await res.json()] as const;
};
const SHORTER = { ...carousel.slides[0]!, headline: "Bake" };

beforeEach(() => {
  vi.stubEnv("CAROUSELS_ENABLED", "true");
  const db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_A");
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_A", name: "Posts" });
  db.seed("workspaces", "ws_b", { id: "ws_b", tenantId: "ten_B", name: "Theirs" });
  const hub = { id: "hub", type: "hub", channel: "linkedin", role: "LinkedIn post", position: { x: 0, y: 0 }, body: "Words." };
  db.seed("workspaces/ws_1/content_plans", "plan_1", ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_A", workspaceId: "ws_1", name: "P", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "linkedin" },
    graph: { nodes: [hub, { ...hub, id: "x", channel: "x" }], edges: [] }, createdAt: T, updatedAt: T,
  }));
  session.getAdminContext.mockResolvedValue(member);
  limit.isRateLimited.mockResolvedValue(false);
  meter.countAction.mockResolvedValue(undefined);
  vizzy.askForSlide.mockResolvedValue({ ok: true, slide: SHORTER, covers: [] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("asking Vizzy to change the slide on screen", () => {
  it("hands the slide back from the words on screen, saves nothing and counts one change", async () => {
    const before = JSON.stringify((store.db as FakeFirestore).raw("workspaces/ws_1/content_plans", "plan_1"));
    expect(await ask()).toEqual([200, { slide: SHORTER, covers: [] }]);
    expect(vizzy.askForSlide).toHaveBeenCalledWith(member, { workspace: expect.objectContaining({ id: "ws_1" }), plan: expect.objectContaining({ id: "plan_1" }), node: expect.objectContaining({ id: "hub" }) }, { words: carousel, slide: "a", what: "words", ask: "Say it shorter" });
    expect(JSON.stringify((store.db as FakeFirestore).raw("workspaces/ws_1/content_plans", "plan_1"))).toBe(before);
    expect(meter.countAction.mock.calls).toEqual([[member, "carousel_change"]]);
  });

  it("takes an empty ask for a picture, which is Suggest the crop, and not for words", async () => {
    expect((await ask({ slide: "b", what: "picture", ask: " " }))[0]).toBe(200);
    expect(vizzy.askForSlide.mock.calls[0]![2]).toMatchObject({ slide: "b", what: "picture", ask: "" });
    expect(await ask({ ask: " " })).toEqual([400, { error: "invalid_input", issues: ["ask: Say what should change."] }]);
  });

  it("counts nothing for a slide that came out as it was, or didn't come out", async () => {
    vizzy.askForSlide.mockResolvedValueOnce({ ok: true, slide: carousel.slides[0], covers: [] });
    expect(await ask()).toEqual([200, { same: true }]);
    for (const [error, status] of [["write_failed", 502], ["which_screenshot", 422], ["no_screenshots", 422], ["screenshots_unread", 503], ["no_slide", 409]] as const) {
      vizzy.askForSlide.mockResolvedValueOnce({ ok: false, error });
      expect(await ask()).toEqual([status, { error }]);
    }
    // A crop that is only a guess is there to put right, not to pay for.
    vizzy.askForSlide.mockResolvedValueOnce({ ok: true, slide: SHORTER, covers: [], guessed: true });
    expect(await ask()).toEqual([200, { slide: SHORTER, covers: [], guessed: true }]);
    vizzy.askForSlide.mockRejectedValueOnce(new DrawingBusyError());
    expect(await ask()).toEqual([429, { error: "busy" }]);
    expect(meter.countAction).not.toHaveBeenCalled();
  });

  it("stops at the brand's limit, which the chat's changes count towards too", async () => {
    limit.isRateLimited.mockResolvedValue(true);
    expect(await ask()).toEqual([429, { error: "rate_limited" }]);
    expect(limit.isRateLimited).toHaveBeenCalledWith("tenant:ten_A", CAROUSEL_CHANGE_LIMIT);
    expect(vizzy.askForSlide).not.toHaveBeenCalled();
  });

  it("is only for the brand's own LinkedIn posts, and a brand that may make carousels", async () => {
    expect(await ask({}, at("x"))).toEqual([409, { error: "not_linkedin" }]);
    expect(await ask({}, at("gone"))).toEqual([404, { error: "not_found" }]);
    expect(await ask({}, at("hub", "ws_b"))).toEqual([404, { error: "not_found" }]);
    expect((await ask({}, at(), { origin: "https://elsewhere.example.com", "sec-fetch-site": "cross-site" }))[0]).toBe(403);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    expect(await ask()).toEqual([403, { error: "not_included" }]);
    session.getAdminContext.mockResolvedValue(null);
    expect((await ask())[0]).toBe(401);
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    expect((await ask())[0]).toBe(503);
    expect(vizzy.askForSlide).not.toHaveBeenCalled();
  });
});
