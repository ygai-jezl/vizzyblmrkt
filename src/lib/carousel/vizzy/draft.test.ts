import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bucket } from "@/lib/carousel/testing/pretendBucket";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema, type ContentNode } from "@/lib/types/contentPlan";
import type { CarouselSlide } from "../types";
import { px } from "./testing";

// Vizzy making a carousel, over the real stores, with a pretend bucket, database and model.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const index = vi.hoisted(() => ({ indexPlanAfterSave: vi.fn() }));
vi.mock("@/lib/search/writeThrough", () => index);
vi.mock("firebase-admin/app", async () => (await import("@/lib/carousel/testing/pretendBucket")).app);
vi.mock("firebase-admin/storage", async () => (await import("@/lib/carousel/testing/pretendBucket")).storage);
// How a slide is painted has its own tests (files.test.ts), and takes most of a second.
vi.mock("@/lib/carousel/draw/paint", async () => {
  const painted = await sharp({ create: { width: 216, height: 270, channels: 3, background: "#ffffff" } }).png().toBuffer();
  return { paintSlide: async () => painted };
});

const { draftCarousel } = await import("./draft");
const { saveCarousel } = await import("@/lib/tenant/workspaceContent");

const T = "2026-12-01T09:00:00.000Z";
const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "capability", role: "member" } as unknown as TenantContext;
const db = () => store.db as FakeFirestore;
const post = { workspaceId: "ws_1", planId: "plan_1", nodeId: "hub" };
const node = () => (db().raw("workspaces/ws_1/content_plans", "plan_1") as { graph: { nodes: ContentNode[] } }).graph.nodes[0]!;
const seedPost = (more: Partial<ContentNode> = {}) =>
  db().seed("workspaces/ws_1/content_plans", "plan_1", ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_A", workspaceId: "ws_1", name: "P", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "linkedin" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: "linkedin", role: "LinkedIn post", position: { x: 0, y: 0 }, body: "We bake 310 loaves a day. Order by Friday.", status: "generated", ...more }], edges: [] }, createdAt: T, updatedAt: T,
  }));
const seedScreen = async (id: string, more: object = {}, tenantId = "ten_A") => {
  db().seed("brand_assets", id, { id, tenantId, category: "screenshot", private: true, filename: `${id}.png`, mimeType: "image/png", title: id, byteSize: 1, width: 2880, height: 1800, createdAt: T, ...more });
  bucket.files.set(`brand/${tenantId}/private-screenshots/${id}.png`, await sharp({ create: { width: 2880, height: 1800, channels: 3, background: "#ffffff" } }).png().toBuffer());
};

const slide = (more: object) => ({ kind: "words", headline: "We knead by hand.", line: "", points: [], figures: [], ask: "", screens: [], ...more });
const STORY = JSON.stringify({
  title: "A day at the bakery",
  slides: [
    slide({ kind: "cover", headline: "Your bread was *up before you.*", screens: ["S1"] }),
    slide({ kind: "screens", headline: "Every order in one place.", screens: ["S1"] }),
    slide({ kind: "numbers", headline: "310", figures: [{ value: "310", label: "loaves a day", source: "the post" }] }),
    slide({}),
    slide({ kind: "close", headline: "Fresh tomorrow.", ask: "Order by Friday." }),
  ],
});
/** [top, left, bottom, right], each from 0 to 1,000. */
const MAP = JSON.stringify({ about: "The orders page.", parts: [{ name: "the orders", kind: "table", words: "Orders", people: false, box_2d: [200, 200, 700, 600] }, { name: "the first order", kind: "row", words: "Cafe Sol", people: false, box_2d: [220, 210, 260, 590] }, { name: "who ordered", kind: "column", words: "", people: true, box_2d: [200, 620, 700, 760] }] });
const says = { map: MAP as string | null, story: STORY as string | null, look: `{"slides":[]}`, rewrite: null as string | null, crops: JSON.stringify({ crops: [{ parts: ["a1"], why: "" }], ring: "a2" }) as string | null };
const ask = vi.fn(async (prompt: string, _options?: unknown) => (prompt.startsWith("This picture is") ? says.map : prompt.startsWith("Write a LinkedIn carousel") ? says.story : prompt.startsWith("You look over") ? says.look : prompt.startsWith("This is one slide") ? says.rewrite : says.crops));
const draft = (more: object = {}) => draftCarousel(ctx, { workspace: { id: "ws_1" }, planId: "plan_1", nodeId: "hub", ask: "Show a day at the bakery", ...more }, { ask: ask as never, knowledge: async () => null });
const drafted = async (more: object = {}) => {
  const made = await draft(more);
  if (!made.ok) throw new Error(made.error);
  return made.value;
};
const kinds = (slides: readonly CarouselSlide[]) => slides.map(({ kind }) => kind);

beforeEach(async () => {
  vi.stubEnv("CAROUSELS_ENABLED", "true");
  vi.stubEnv("EMAIL_ASSET_BUCKET", "example-assets");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  Object.assign(says, { map: MAP, story: STORY, look: `{"slides":[]}`, rewrite: null, crops: JSON.stringify({ crops: [{ parts: ["a1"], why: "" }], ring: "a2" }) });
  bucket.empty();
  store.db = new FakeFirestore();
  seedBrand(db(), "ten_A", { tenantName: "Crumbwick" });
  seedPost();
  await seedScreen("orders", { shows: "Today's orders" });
  await seedScreen("theirs", {}, "ten_B");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  ask.mockClear();
  index.indexPlanAfterSave.mockClear();
});

describe("Vizzy making a post's carousel", () => {
  it("writes the words, then chooses what each slide shows, and keeps both on the post", async () => {
    const { carousel, created, left, guessed, screens, leftOut, stopped } = await drafted();
    expect({ created, left, guessed, screens, leftOut, stopped }).toEqual({ created: true, left: null, guessed: [], screens: "used", leftOut: [], stopped: undefined });
    expect([carousel.version, carousel.title, kinds(carousel.slides)]).toEqual([2, "A day at the bakery", ["cover", "screens", "numbers", "words", "close"]]);
    expect(node().carousel).toEqual(carousel);
    const [cover, second] = carousel.slides as [CarouselSlide & { kind: "cover" }, CarouselSlide & { kind: "screens" }];
    // The part Vizzy named, with a little air, and the ring round the row in it.
    for (const cut of [cover.cut!, second.cuts[0]!]) {
      expect(cut.picture).toBe("orders");
      expect(cut.area.x).toBeLessThanOrEqual(576);
      expect(cut.area.width).toBeLessThan(1240);
      expect(cut.ring).toBeTruthy();
    }
    expect(carousel.covers).toBeUndefined();
    expect(index.indexPlanAfterSave).toHaveBeenCalledTimes(2);
  });

  it("leaves the post as it was: not approved, not scheduled, its words the same", async () => {
    await drafted();
    expect(node()).toMatchObject({ status: "generated", body: "We bake 310 loaves a day. Order by Friday." });
    expect([node().scheduledAt, node().distributionStatus, node().carouselFiles]).toEqual([undefined, undefined, undefined]);
  });

  it("looks at each screenshot once, tells the writer what it shows, and never sees another brand's", async () => {
    await drafted();
    const story = ask.mock.calls.find(([prompt]) => prompt.startsWith("Write a LinkedIn carousel"))![0];
    expect(story).toContain("S1 | a picture | orders | Today's orders The orders page.");
    expect(story).not.toContain("theirs");
    expect((db().raw("brand_assets", "orders") as { screenMap: object }).screenMap).toMatchObject({ about: "The orders page." });
    ask.mockClear();
    await drafted({ replace: true });
    expect(ask.mock.calls.some(([prompt]) => prompt.startsWith("This picture is"))).toBe(false);
  });

  it("keeps the words when what the slides show can't be chosen, each with all of its picture and nobody's details", async () => {
    says.crops = null;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const brand = vi.fn().mockRejectedValue(new Error("fonts are down"));
    const made = await draftCarousel(ctx, { workspace: { id: "ws_1" }, planId: "plan_1", nodeId: "hub", ask: "" }, { ask: ask as never, knowledge: async () => null, brand });
    expect(made.ok && made.value.carousel).toMatchObject({ version: 1, covers: [{ picture: "orders" }] });
    expect(node().carousel!.slides[1]).toMatchObject({ cuts: [{ picture: "orders", area: px(0, 0, 1440, 900) }] });
  });

  it("says which crops are only a guess", async () => {
    says.crops = null;
    const { guessed, carousel } = await drafted();
    expect(guessed).toEqual([1, 2]);
    expect(carousel.version).toBe(2);
  });

  it("leaves a slide without a picture when no part of one shows what it says, and says so", async () => {
    says.crops = JSON.stringify({ crops: [], ring: "none" });
    const { bare, guessed, whole, unseen, carousel } = await drafted();
    // A cover only has to show what this is about, so it goes without only when there is hardly a strip to show.
    expect({ bare, guessed, whole, unseen }).toEqual({ bare: [2], guessed: [1], whole: [], unseen: [] });
    expect(kinds(carousel.slides)).toEqual(["cover", "words", "numbers", "words", "close"]);
    expect(carousel.slides[1]).toMatchObject({ headline: "Every order in one place." });
  });

  it("says which slides show a whole screenshot, because it couldn't be looked at", async () => {
    says.map = null;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { unseen, whole, guessed, screens } = await drafted();
    expect({ unseen, whole, guessed, screens }).toEqual({ unseen: [1, 2], whole: [], guessed: [], screens: "used" });
    says.map = MAP;
    expect(await drafted({ replace: true })).toMatchObject({ unseen: [], whole: [] });
  });

  /** A screen with a list of people on it, and nothing else. */
  const ONLY_PEOPLE = JSON.stringify({ about: "The customers.", parts: [{ name: "the customers", kind: "list", words: "", people: true, box_2d: [200, 200, 800, 600] }] });

  it("covers somebody's details on a whole screenshot too, when no part of it will do", async () => {
    says.map = ONLY_PEOPLE;
    const { whole, unseen, bare, carousel } = await drafted();
    // The cover does without, and says so.
    expect([whole, unseen, bare]).toEqual([[2], [], [1]]);
    expect(carousel.slides[0]).toMatchObject({ kind: "cover", headline: "Your bread was *up before you.*" });
    expect((carousel.slides[0] as { cut?: unknown }).cut).toBeUndefined();
    expect(carousel.slides[1]).toMatchObject({ cuts: [{ area: px(0, 0, 1440, 900) }] });
    expect(node().carousel!.covers).toEqual([{ picture: "orders", x: 576, y: 360, width: 1152, height: 1080 }]);
  });

  it("covers them on a screenshot that can't be opened to choose from, next to one that can", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    says.map = ONLY_PEOPLE;
    await drafted();
    says.map = MAP;
    await seedScreen("ovens", { createdAt: "2026-12-02T09:00:00.000Z" });
    bucket.files.delete("brand/ten_A/private-screenshots/orders.png");
    // The cover shows the one that can be opened, whichever of the two it's called.
    ask.mockImplementationOnce(async () => says.map).mockImplementationOnce(async (prompt) => {
      const ovens = /(S\d)[^\n]*ovens/.exec(prompt)![1];
      const each = [ovens, ovens === "S1" ? "S2" : "S1"];
      return STORY.replace(/"S1"/g, () => `"${each.shift()}"`);
    });
    const { carousel } = await drafted({ replace: true });
    const [cover, second] = carousel.slides as [CarouselSlide & { kind: "cover" }, CarouselSlide & { kind: "screens" }];
    expect([cover.cut!.picture, second.cuts[0]!.picture]).toEqual(["ovens", "orders"]);
    expect(carousel.covers!.some(({ picture }) => picture === "orders")).toBe(true);
  });

  it("keeps what somebody covered by hand when it starts again", async () => {
    await drafted();
    const mine = { picture: "orders", x: 700, y: 900, width: 200, height: 40 };
    const { title, slides } = node().carousel!;
    await saveCarousel(ctx, post, { title, slides, covers: [mine, { ...mine, picture: "ovens" }] }, 2);
    // Also on a picture this story doesn't show: somebody may ask for it next.
    expect((await drafted({ replace: true })).carousel.covers).toEqual([mine, { ...mine, picture: "ovens" }]);
  });

  it("still says a crop is a guess after only its words were put right", async () => {
    says.crops = null;
    says.look = JSON.stringify({ slides: [{ slide: 2, wrong: "nobody knows what this is", fix: "words", wish: "Say what it lists." }] });
    says.rewrite = JSON.stringify(slide({ kind: "screens", headline: "Anything", line: "Today's orders, by cafe." }));
    const { fixed, guessed } = await drafted();
    expect({ fixed, guessed }).toEqual({ fixed: [2], guessed: [1, 2] });
  });

  it("looks at its slides drawn, puts right what would stop a reader, and keeps that too", async () => {
    says.look = JSON.stringify({ slides: [{ slide: 4, wrong: "nobody knows what this is about", fix: "words", wish: "Say what is kneaded." }] });
    says.rewrite = JSON.stringify(slide({ headline: "We knead every loaf by hand." }));
    const { fixed, carousel } = await drafted();
    expect([fixed, carousel.version]).toEqual([[4], 3]);
    expect(node().carousel!.slides[3]).toMatchObject({ kind: "words", headline: "We knead every loaf by hand." });
    // All five at first, then only the one that changed.
    expect(ask.mock.calls.filter(([prompt]) => prompt.startsWith("You look over")).map(([, options]) => (options as unknown as { pictures: unknown[] }).pictures.length)).toEqual([5, 1]);
  });

  it("keeps what it has when its slides can't be drawn", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const made = await draftCarousel(ctx, { workspace: { id: "ws_1" }, planId: "plan_1", nodeId: "hub", ask: "" }, { ask: ask as never, knowledge: async () => null, pictures: () => async () => { throw new Error("busy"); } });
    expect(made.ok && [made.value.carousel.version, made.value.fixed, made.value.stopped, made.value.unlooked]).toEqual([2, [], undefined, true]);
    expect((await drafted({ replace: true })).unlooked).toBeUndefined();
  });

  it("never writes over a change somebody makes while it works", async () => {
    ask.mockImplementationOnce(async () => says.map).mockImplementationOnce(async () => says.story).mockImplementationOnce(async () => {
      const mine = { ...node().carousel!, title: "Mine" };
      await saveCarousel(ctx, post, { title: mine.title, slides: mine.slides }, 1);
      return says.crops;
    });
    const { stopped, carousel } = await drafted();
    expect([stopped, carousel.version]).toEqual(["changed", 1]);
    expect(node().carousel).toMatchObject({ title: "Mine", version: 2 });
  });

  /** Something happens to the post while Vizzy chooses what its slides show. */
  const meanwhile = (happens: () => void) => ask.mockImplementationOnce(async () => says.map).mockImplementationOnce(async () => says.story).mockImplementationOnce(async () => (happens(), says.crops));

  it("leaves an approval somebody gives while it works, and says why it stopped", async () => {
    meanwhile(() => seedPost({ status: "approved", carousel: node().carousel }));
    const { stopped, carousel } = await drafted();
    expect([stopped, carousel.version]).toEqual(["post_locked", 1]);
    expect(node()).toMatchObject({ status: "approved", carousel: { version: 1 } });
  });

  it("has made nothing when the post is gone before it's done", async () => {
    meanwhile(() => db().cols.get("workspaces/ws_1/content_plans")!.clear());
    expect(await draft()).toEqual({ ok: false, error: "not_found" });
  });

  it("makes slides of words and numbers when the brand has no screenshots, and says so", async () => {
    db().cols.get("brand_assets")?.clear();
    says.story = JSON.stringify({ ...JSON.parse(STORY), slides: (JSON.parse(STORY) as { slides: { kind: string }[] }).slides.map((each) => ({ ...each, screens: [], kind: each.kind === "screens" ? "words" : each.kind })) });
    const { screens, carousel, left } = await drafted();
    expect([screens, left, carousel.version, kinds(carousel.slides)]).toEqual(["none", null, 1, ["cover", "words", "numbers", "words", "close"]]);
  });

  it.each([
    ["an approved post", { status: "approved" }, "post_locked"],
    ["a scheduled one", { scheduledAt: T }, "post_locked"],
    ["one on its way out", { distributionStatus: "posting" }, "post_locked"],
    ["one on another channel", { channel: "x" }, "not_linkedin"],
    ["one with no words yet", { body: " " }, "no_post"],
  ] as const)("leaves %s alone", async (_, more, error) => {
    seedPost(more as Partial<ContentNode>);
    expect(await draft()).toEqual({ ok: false, error });
    expect([ask.mock.calls.length, node().carousel]).toEqual([0, undefined]);
  });

  it("starts again only when it's told to, and never for a post that isn't there", async () => {
    await drafted();
    expect(await draft()).toEqual({ ok: false, error: "has_slides" });
    expect(await drafted({ replace: true })).toMatchObject({ created: false, carousel: { version: 4 } });
    expect(await draft({ nodeId: "other" })).toEqual({ ok: false, error: "not_found" });
    expect(await draft({ workspace: { id: "ws_9" } })).toEqual({ ok: false, error: "not_found" });
  });

  it("saves nothing when the words can't be written", async () => {
    says.story = null;
    expect(await draft()).toEqual({ ok: false, error: "write_failed" });
    expect(node().carousel).toBeUndefined();
  });
});
