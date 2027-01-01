import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Carousel } from "@/lib/carousel/types";
import { DrawingBusyError } from "@/lib/carousel/draw/queue";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import { CAROUSEL_CHANGE_LIMIT } from "@/lib/carousel/vizzy/change";
import { CAROUSEL_DRAFT_LIMIT } from "@/lib/carousel/vizzy/draft";
import { authorPostCarousel } from "./postCarousel";

// What Vizzy may ask for, and what it says back. Making and changing have their own tests (draft.test.ts, change.test.ts).
const T = "2026-12-01T09:00:00.000Z";
const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "agent", userId: "u1", role: "member" } as unknown as TenantContext;
const carousel: Carousel = {
  title: "A day at the bakery",
  version: 2,
  slides: [
    { id: "s1", kind: "cover", headline: "Your bread was *up before you.*" },
    { id: "s2", kind: "screens", headline: "", cuts: [{ picture: "orders", area: { x: 0, y: 0, width: 600, height: 400 } }] },
    { id: "s3", kind: "close", headline: "Fresh tomorrow." },
  ],
};
const post = (id: string, channel = "linkedin") => ({ id, type: "hub", channel, role: `Post ${id}`, position: { x: 0, y: 0 }, body: "We bake 310 loaves a day.", status: "generated" });
let db: FakeFirestore;
const seedPlan = (id: string, nodes: object[], tenantId = "ten_A", ws = "ws_1") =>
  db.seed(`workspaces/${ws}/content_plans`, id, ContentPlanSchema.parse({ id, tenantId, workspaceId: ws, name: "P", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "linkedin" }, graph: { nodes, edges: [] }, createdAt: T, updatedAt: T }));

const made = { plan: {} as never, carousel, created: true, left: null, leftOut: [] as string[], guessed: [] as number[], whole: [] as number[], unseen: [] as number[], bare: [] as number[], fixed: [], screens: "used" as "used" | "none" | "unread", skills: null };
const draft = vi.fn();
const change = vi.fn();
const granted = vi.fn(async () => true);
const limited = vi.fn(async (..._: unknown[]) => false);
const ask = (input: object, scope: object = { workspaceId: "ws_1", planId: "plan_1" }) =>
  authorPostCarousel({ ctx, input: { kind: "post_carousel", scope, ...input }, brief: "", made: { unstamped: "loops_off" } }, { db, draft, change, granted, limited });

beforeEach(() => {
  vi.stubEnv("CAROUSELS_ENABLED", "true");
  vi.stubEnv("CONTENT_CHAT_AUTHORING_ENABLED", "true");
  db = new FakeFirestore();
  seedBrand(db, "ten_A", {});
  db.seed("workspaces", "ws_1", { tenantId: "ten_A", name: "Crumbwick news", createdAt: T });
  db.seed("workspaces", "ws_2", { tenantId: "ten_B", name: "Not yours", createdAt: T });
  seedPlan("plan_1", [post("hub")]);
  draft.mockReset().mockResolvedValue({ ok: true, value: made });
  change.mockReset().mockResolvedValue({ ok: true, value: { plan: {}, carousel, slide: 2, changed: true } });
  granted.mockClear().mockResolvedValue(true);
  limited.mockClear().mockResolvedValue(false);
});
afterEach(() => vi.unstubAllEnvs());

describe("a carousel from the chat", () => {
  it("is made for the plan's only LinkedIn post, and shown as a card that opens it", async () => {
    const out = await ask({ mode: "draft", ask: "Show a day" });
    expect(draft.mock.calls[0]![1]).toMatchObject({ workspace: { id: "ws_1" }, planId: "plan_1", nodeId: "hub", ask: "Show a day" });
    expect(limited).toHaveBeenCalledWith(ctx, CAROUSEL_DRAFT_LIMIT);
    expect(out).toMatchObject({
      ok: true,
      id: "hub",
      status: "draft",
      saved: "none",
      url: "/admin/workspace/ws_1/create/plan_1/carousel?post=hub",
      card: { kind: "post_carousel", title: "A day at the bakery", subtitle: "Crumbwick news", warnings: 0, stats: [{ value: 3, label: "slides" }], outline: [{ name: "1. Cover", says: "Your bread was up before you." }, { name: "2. Screens", says: "No words" }, { name: "3. Close", says: "Fresh tomorrow." }] },
    });
    expect(out.ok && out.summary).toBe("Made “A day at the bakery”, a carousel of 3 slides, and kept it as a draft on the post. Look through the slides before you approve the post, above all for anyone's name or details in a picture.");
  });

  it("says what Vizzy couldn't do, in plain words", async () => {
    const says = async (more: object) => {
      draft.mockResolvedValue({ ok: true, value: { ...made, ...more } });
      const out = await ask({ mode: "draft" });
      return out.ok ? out.summary : out.error;
    };
    const wordsOnly = { ...carousel, slides: [carousel.slides[0]!, carousel.slides[2]!] };
    expect(await says({ screens: "none", carousel: wordsOnly })).toMatch(/no screenshots yet.*Brand › Screenshots, and ask me to show them\.$/);
    expect(await says({ screens: "unread", carousel: wordsOnly })).toContain("couldn't open your screenshots just now");
    expect(await says({ guessed: [2, 4] })).toContain("what to show on slides 2 and 4, so they show");
    expect(await says({ bare: [3] })).toContain("left slide 3 without a picture, because no part of the screenshot I could use shows what it says.");
    expect(await says({ whole: [3] })).toContain("couldn't pick a part to show on slide 3, so it shows the whole screenshot. Crop it");
    expect(await says({ unseen: [3] })).toContain("couldn't look at the screenshot on slide 3, so all of it shows and nothing on it is covered.");
    expect(await says({ leftOut: ["40%", "£3"] })).toContain("I left out 40% and £3, because I couldn't find them in the post or your brand's facts.");
    expect(await says({ unlooked: true })).toContain("couldn't look over the finished slides");
    expect(await says({ stopped: "changed", unlooked: true })).toMatch(/Somebody changed it while I was working(?!.*look over)/);
    expect(await says({ stopped: "post_locked" })).toContain("Somebody approved or scheduled the post");
    expect(await says({ stopped: "too_big" })).toContain("no room in its plan for my last changes");
    expect(await says({ left: { name: false, slides: [2] } })).toContain("Slide 2 isn't finished yet.");
    expect(await says({ created: false })).toMatch(/^Made the carousel again/);
    expect(await says({ skills: { used: [{ name: "Our carousels" }, { name: "Bakery voice" }], unread: false } })).toContain("on the post. Its words follow your brand's skills “Our carousels” and “Bakery voice”.");
    expect(await says({ skills: { used: [], unread: true } })).toContain("couldn't check your brand's skills this time, so I wrote it without them.");
    expect(await says({ skills: { used: [], unread: false } })).not.toContain("skill");
  });

  it("changes one slide, each in its own way", async () => {
    const asked = async (input: object) => {
      const out = await ask({ mode: "change", ...input });
      return [change.mock.lastCall?.[1].change, out.ok ? out.summary.split(". ")[0] : out.error];
    };
    expect(await asked({ what: "words", slide: 2, ask: "Shorter" })).toEqual([{ what: "words", slide: 2, ask: "Shorter" }, "Changed slide 2"]);
    expect(await asked({ what: "picture", slide: 2, ask: "The ovens", screenshot: "Ovens" })).toEqual([{ what: "picture", slide: 2, ask: "The ovens", screenshot: "Ovens" }, "Changed slide 2"]);
    expect(await asked({ what: "add", slide: 1, ask: "The ovens", screenshot: "Ovens" })).toEqual([{ what: "add", after: 1, kind: "screens", ask: "The ovens", screenshot: "Ovens" }, "Added a slide"]);
    expect((await asked({ what: "add", slide: 0, ask: "A hook", slideKind: "cover" }))[0]).toMatchObject({ after: 0, kind: "cover" });
    expect(await asked({ what: "move", slide: 3, to: 2 })).toEqual([{ what: "move", slide: 3, to: 2 }, "Moved it"]);
    expect(await asked({ what: "remove", slide: 2 })).toEqual([{ what: "remove", slide: 2 }, "Took slide 2 out."]);
    expect(limited).toHaveBeenLastCalledWith(ctx, CAROUSEL_CHANGE_LIMIT);
    change.mockResolvedValue({ ok: true, value: { plan: {}, carousel, slide: 2, changed: true, skills: { names: ["Bakery voice"], unread: false } } });
    expect(await ask({ mode: "change", what: "words", slide: 2, ask: "Shorter" })).toMatchObject({ summary: "Changed slide 2. The others are as they were. Slide 2's words follow your brand's skill “Bakery voice”." });
    change.mockResolvedValue({ ok: true, value: { plan: {}, carousel, slide: 2, changed: false, skills: { names: ["Bakery voice"], unread: false } } });
    expect(await ask({ mode: "change", what: "words", slide: 2, ask: "Same" })).toMatchObject({ saved: "none", summary: "Slide 2 came out just as it was, so nothing changed." });
  });

  it("says what a change is missing", async () => {
    for (const input of [{}, { what: "words" }, { what: "words", slide: 2 }, { what: "move", slide: 2 }, { what: "add", slide: 2, ask: "a", slideKind: "poster" }]) expect(await ask({ mode: "change", ...input })).toMatchObject({ ok: false, status: 400, error: "invalid_input" });
    expect(change).not.toHaveBeenCalled();
  });

  it("asks which post when the plan has several, and finds none of another brand's", async () => {
    seedPlan("plan_2", [post("a"), post("b"), post("c", "x")]);
    seedPlan("plan_3", [post("hub")], "ten_B", "ws_2");
    seedPlan("plan_4", [post("c", "x")]);
    expect(await ask({ mode: "draft" }, { workspaceId: "ws_1", planId: "plan_2" })).toMatchObject({ status: 422, error: "which_post", issues: ["a: Post a", "b: Post b"] });
    expect(await ask({ mode: "draft" }, { workspaceId: "ws_1", planId: "plan_2", nodeId: "b" })).toMatchObject({ ok: true, id: "b" });
    expect(await ask({ mode: "draft" }, { workspaceId: "ws_2", planId: "plan_3" })).toMatchObject({ status: 404 });
    expect(await ask({ mode: "draft" }, { workspaceId: "ws_1", planId: "plan_2", nodeId: "zz" })).toMatchObject({ status: 404 });
    expect(await ask({ mode: "draft" }, { workspaceId: "ws_1", planId: "plan_4" })).toMatchObject({ status: 409, error: "not_linkedin" });
  });

  it("is off with its switch, closed to a brand without it, and held to its limit", async () => {
    limited.mockResolvedValue(true);
    expect(await ask({ mode: "draft" })).toMatchObject({ status: 429, error: "rate_limited" });
    granted.mockResolvedValue(false);
    expect(await ask({ mode: "draft" })).toMatchObject({ status: 403, error: "not_included" });
    vi.stubEnv("CAROUSELS_ENABLED", "");
    expect(await ask({ mode: "draft" })).toMatchObject({ status: 503 });
    expect(draft).not.toHaveBeenCalled();
  });

  it("passes on what stood in the way", async () => {
    draft.mockResolvedValue({ ok: false, error: "post_locked" });
    expect(await ask({ mode: "draft" })).toMatchObject({ ok: false, status: 409, error: "post_locked" });
    change.mockResolvedValue({ ok: false, error: "which_screenshot", titles: ["The ovens"] });
    expect(await ask({ mode: "change", what: "picture", slide: 2, ask: "a" })).toMatchObject({ status: 422, error: "which_screenshot", issues: ["The ovens"] });
    draft.mockRejectedValue(new DrawingBusyError());
    expect(await ask({ mode: "draft" })).toMatchObject({ status: 429, error: "busy" });
  });
});
