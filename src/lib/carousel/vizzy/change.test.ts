import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bucket } from "@/lib/carousel/testing/pretendBucket";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema, type ContentNode } from "@/lib/types/contentPlan";
import { OFF_WORDS } from "../words";
import type { SlideChange } from "./change";

// Vizzy changing one slide of a saved carousel, over the real stores, with a pretend bucket, database and model.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/search/writeThrough", () => ({ indexPlanAfterSave: vi.fn() }));
vi.mock("firebase-admin/app", async () => (await import("@/lib/carousel/testing/pretendBucket")).app);
vi.mock("firebase-admin/storage", async () => (await import("@/lib/carousel/testing/pretendBucket")).storage);

const { askForSlide, changeCarousel } = await import("./change");
const { saveCarousel } = await import("@/lib/tenant/workspaceContent");

const T = "2026-12-01T09:00:00.000Z";
const ctx = { tenantId: "ten_A", region: "us", source: "capability", role: "member" } as unknown as TenantContext;
const db = () => store.db as FakeFirestore;
const node = () => (db().raw("workspaces/ws_1/content_plans", "plan_1") as { graph: { nodes: ContentNode[] } }).graph.nodes[0]!;
const SLIDES = [
  { id: "s1", kind: "cover", headline: "Your bread was *up before you.*" },
  { id: "s2", kind: "words", headline: "We knead by hand.", points: [] },
  { id: "s3", kind: "close", headline: "Fresh tomorrow.", ask: "Order by Friday." },
];
const seedPost = (more: object = {}) =>
  db().seed("workspaces/ws_1/content_plans", "plan_1", ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_A", workspaceId: "ws_1", name: "P", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "linkedin" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: "linkedin", role: "LinkedIn post", position: { x: 0, y: 0 }, body: "We bake 310 loaves a day.", status: "generated", carousel: { title: "A day", version: 3, slides: SLIDES }, ...more }], edges: [] }, createdAt: T, updatedAt: T,
  }));
const seedScreen = async (id: string, title: string, tenantId = "ten_A") => {
  db().seed("brand_assets", id, { id, tenantId, category: "screenshot", private: true, filename: `${id}.png`, mimeType: "image/png", title, byteSize: 1, width: 2880, height: 1800, createdAt: T });
  bucket.files.set(`brand/${tenantId}/private-screenshots/${id}.png`, await ROWS);
};
/** A page with a row of something every 100 pixels: a crop ends at the last row in it, so an empty page would be cut to nothing. */
const ROWS = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2880" height="1800"><rect width="2880" height="1800" fill="#fff"/>${Array.from({ length: 17 }, (_, i) => `<rect x="620" y="${i * 100 + 40}" width="900" height="30" fill="#333"/>`).join("")}</svg>`)).png().toBuffer();
const MAP = JSON.stringify({ about: "The orders page.", parts: [{ name: "the orders", kind: "table", words: "Orders", people: false, box_2d: [200, 200, 700, 600] }, { name: "who ordered", kind: "row", words: "", people: true, box_2d: [300, 210, 400, 590] }] });
const says = { map: MAP, rewrite: "" as string | null, crops: "" as string | null };
const ask = vi.fn(async (prompt: string, _options?: unknown) => (prompt.startsWith("This picture is") ? says.map : prompt.startsWith("This is one slide") ? says.rewrite : says.crops));
const counted = vi.fn(async () => undefined);
const change = (it: SlideChange, more: object = {}) => changeCarousel(ctx, { workspace: { id: "ws_1" }, planId: "plan_1", nodeId: "hub", change: it, ...more }, { ask: ask as never, knowledge: async () => null, counted: counted as never });
const ids = () => node().carousel!.slides.map(({ id }) => id);

beforeEach(async () => {
  vi.stubEnv("EMAIL_ASSET_BUCKET", "example-assets");
  Object.assign(says, { map: MAP, rewrite: JSON.stringify({ headline: "We knead every loaf by hand.", line: "", points: [], figures: [], ask: "" }), crops: JSON.stringify({ crops: [{ parts: ["a1"], why: "" }], ring: "" }) });
  bucket.empty();
  store.db = new FakeFirestore();
  seedBrand(db(), "ten_A", { tenantName: "Crumbwick" });
  seedPost();
  await seedScreen("orders", "Today's orders");
  await seedScreen("ovens", "The ovens");
  await seedScreen("theirs", "Their secret", "ten_B");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  ask.mockClear();
  counted.mockClear();
});

describe("Vizzy changing one slide", () => {
  it("writes a slide's words again, and leaves the others exactly as they were", async () => {
    expect(await change({ what: "words", slide: 2, ask: "Say every loaf" })).toMatchObject({ ok: true, value: { slide: 2, changed: true, carousel: { version: 4 } } });
    expect(node().carousel!.slides).toEqual([SLIDES[0], { ...SLIDES[1], headline: "We knead every loaf by hand." }, SLIDES[2]]);
    expect(node().status).toBe("generated");
    expect(counted).toHaveBeenCalledWith(ctx, "carousel_change", 1, expect.anything());
  });

  it("says which words it took off, and nothing of the kind for a slide it added", async () => {
    seedPost({ carousel: { title: "A day", version: 3, slides: [SLIDES[0], { ...SLIDES[1], line: "Slowly.", points: ["Flour", "Water"] }, SLIDES[2]] } });
    expect(await change({ what: "words", slide: 2, ask: "Only the headline, and say every loaf" })).toMatchObject({ value: { off: [OFF_WORDS.line, OFF_WORDS.points(2)] } });
    expect(await change({ what: "add", after: 2, kind: "words", ask: "Every loaf" })).not.toHaveProperty("value.off");
  });

  it("shows a screenshot by its name, on a slide that had none, with nobody's details", async () => {
    expect(await change({ what: "picture", slide: 2, ask: "Show the orders", screenshot: "today's ORDERS" })).toMatchObject({ ok: true });
    const { slides, covers } = node().carousel!;
    expect(slides[1]).toMatchObject({ id: "s2", kind: "screens", headline: "We knead by hand.", cuts: [{ picture: "orders" }] });
    expect(covers).toHaveLength(1);
    expect(ask.mock.calls.find(([prompt]) => prompt.startsWith("You choose"))![0]).toContain("Show the orders");
  });

  it("asks which screenshot when it can't tell, and never names another brand's", async () => {
    const titles = expect.arrayContaining(["Today's orders", "The ovens"]);
    expect(await change({ what: "picture", slide: 2, ask: "Show it" })).toEqual({ ok: false, error: "which_screenshot", titles });
    const named = await change({ what: "picture", slide: 2, ask: "Show it", screenshot: "theirs" });
    expect(named).toEqual({ ok: false, error: "which_screenshot", titles });
    expect(JSON.stringify(named)).not.toContain("secret");
    db().cols.get("brand_assets")!.clear();
    expect(await change({ what: "picture", slide: 2, ask: "Show it" })).toEqual({ ok: false, error: "no_screenshots" });
    expect([node().carousel!.version, counted.mock.calls.length]).toEqual([3, 0]);
  });

  it("says when the screenshots can't be read, which is not the same as having none", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const list = async () => { throw new Error("unavailable"); };
    const made = await changeCarousel(ctx, { workspace: { id: "ws_1" }, planId: "plan_1", nodeId: "hub", change: { what: "picture", slide: 2, ask: "Show it" } }, { ask: ask as never, knowledge: async () => null, counted: counted as never, list });
    expect([made, counted.mock.calls.length]).toEqual([{ ok: false, error: "screenshots_unread" }, 0]);
  });

  it("is free when what it shows is only a guess", async () => {
    says.crops = null;
    says.map = JSON.stringify({ about: "The ovens.", parts: [{ name: "the ovens", kind: "table", words: "Ovens", people: false, box_2d: [200, 200, 700, 600] }] });
    expect(await change({ what: "picture", slide: 2, ask: "Show the ovens", screenshot: "The ovens" })).toMatchObject({ ok: true, value: { guessed: true, changed: true } });
    expect(counted).not.toHaveBeenCalled();
    // A new slide's words are written all the same.
    await change({ what: "add", after: 1, kind: "screens", ask: "The ovens", screenshot: "The ovens" });
    expect(counted).toHaveBeenCalledTimes(1);
  });

  const cutOf = (picture: string, more: object = {}) => ({ picture, area: { x: 0, y: 0, width: 900, height: 600 }, ...more });
  const showing = (slide: object) => seedPost({ carousel: { title: "A day", version: 3, slides: [SLIDES[0], { id: "s2", headline: "Every order.", ...slide }, SLIDES[2]] } });
  const picturesOn = () => (node().carousel!.slides[1] as unknown as { cuts: { picture: string }[] }).cuts.map(({ picture }) => picture);

  it("leaves the pictures nobody asked about where they are", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // A badge, which is no screenshot.
    showing({ kind: "screens", cuts: [cutOf("badge"), cutOf("orders", { side: "right" })] });
    expect(await change({ what: "picture", slide: 2, ask: "Show the orders" })).toMatchObject({ ok: true });
    expect([picturesOn(), node().carousel!.slides[1]]).toMatchObject([["badge", "orders"], { cuts: [cutOf("badge"), { side: "right" }] }]);
    // A screenshot that can't be opened.
    showing({ kind: "screens", cuts: [cutOf("orders"), cutOf("ovens")] });
    bucket.files.delete("brand/ten_A/private-screenshots/ovens.png");
    const made = await change({ what: "picture", slide: 2, ask: "Show the orders" });
    expect(made).toMatchObject({ ok: true });
    expect(picturesOn()).toEqual(["orders", "ovens"]);
    expect(made).toMatchObject({ value: { unseen: true } });
  });

  it("puts a screenshot they name in the place of the one that was there, and says so", async () => {
    showing({ kind: "screens", cuts: [cutOf("orders")] });
    expect(await change({ what: "picture", slide: 2, ask: "Show the ovens", screenshot: "The ovens" })).toMatchObject({ value: { off: ["Today's orders"] } });
    expect(picturesOn()).toEqual(["ovens"]);
    // One that is there already, beside another, is only shown another way.
    showing({ kind: "screens", cuts: [cutOf("orders", { fade: true }), cutOf("ovens")] });
    const closer = await change({ what: "picture", slide: 2, ask: "Show the ovens closer", screenshot: "The ovens" });
    expect([picturesOn(), node().carousel!.slides[1], closer.ok && closer.value.off]).toMatchObject([["orders", "ovens"], { cuts: [cutOf("orders", { fade: true }), {}] }, undefined]);
  });

  it("covers somebody on a picture that stays, as a new one is", async () => {
    // Nearly all of this one is customers, so Vizzy has no part of it to show.
    const people = { version: 1, about: "The customers.", parts: [{ id: "p1", name: "the customers", kind: "list", words: "", area: { x: 0, y: 200, width: 2880, height: 1500 }, people: true }] };
    db().seed("brand_assets", "ovens", { ...(db().raw("brand_assets", "ovens") as object), screenMap: people });
    showing({ kind: "screens", cuts: [cutOf("orders"), cutOf("ovens")] });
    expect(await change({ what: "picture", slide: 2, ask: "Show the orders closer", screenshot: "Today's orders" })).toMatchObject({ ok: true });
    expect(picturesOn()).toEqual(["orders", "ovens"]);
    expect(node().carousel!.covers).toContainEqual({ picture: "ovens", x: 0, y: 200, width: 2880, height: 1500 });
    expect(node().carousel!.slides[1]).toMatchObject({ cuts: [{}, cutOf("ovens")] });
  });

  it("says what made way for a picture, so that nothing goes without a word", async () => {
    showing({ kind: "words", points: ["Flour", "Water"] });
    expect(await change({ what: "picture", slide: 2, ask: "Show the orders", screenshot: "Today's orders" })).toMatchObject({ value: { off: ["“Flour”", "“Water”"] } });
  });

  it("says why there is nothing to show of a screenshot, when trying again won't help", async () => {
    const show = () => change({ what: "picture", slide: 2, ask: "Show the prices", screenshot: "The ovens" });
    db().seed("brand_assets", "ovens", { ...(db().raw("brand_assets", "ovens") as object), width: 1440, height: 9_000 });
    bucket.files.set("brand/ten_A/private-screenshots/ovens.png", await sharp({ create: { width: 1440, height: 9_000, channels: 3, background: "#fff" } }).png().toBuffer());
    expect(await show()).toEqual({ ok: false, error: "screenshot_too_long" });
    await seedScreen("ovens", "The ovens");
    says.map = JSON.stringify({ about: "The customers.", parts: [{ name: "the customers", kind: "list", words: "", people: true, box_2d: [0, 0, 1000, 1000] }] });
    expect(await show()).toEqual({ ok: false, error: "nothing_to_show" });
    expect([node().carousel!.version, counted.mock.calls.length]).toEqual([3, 0]);
  });

  it("keeps a screenshot with no part that will do, when nobody said what to show", async () => {
    showing({ kind: "screens", cuts: [cutOf("orders"), cutOf("ovens")] });
    const { words, ...rest } = { words: node().carousel!, workspace: { id: "ws_1" } as never };
    const plan = db().raw("workspaces/ws_1/content_plans", "plan_1") as never;
    const got = await askForSlide(ctx, { ...rest, plan, node: node() }, { words, slide: "s2", what: "picture", ask: "" }, { ask: ask as never, knowledge: async () => null });
    expect(got.ok && (got.slide as unknown as { cuts: { picture: string }[] }).cuts.map(({ picture }) => picture)).toEqual(["orders", "ovens"]);
  });

  it("leaves a phone as somebody cropped it, and says it shows all of its screen", async () => {
    db().seed("brand_assets", "phone", { id: "phone", tenantId: "ten_A", category: "screenshot", private: true, filename: "phone.png", mimeType: "image/png", title: "On a phone", byteSize: 1, width: 1170, height: 2532, createdAt: T });
    db().seed("brand_assets", "older", { id: "older", tenantId: "ten_A", category: "screenshot", private: true, filename: "older.png", mimeType: "image/png", title: "An older one", byteSize: 1, createdAt: T });
    bucket.files.set("brand/ten_A/private-screenshots/older.png", await sharp({ create: { width: 1170, height: 2532, channels: 3, background: "#fff" } }).png().toBuffer());
    showing({ kind: "phone", cut: cutOf("phone", { ring: { x: 10, y: 10, width: 50, height: 50 } }) });
    const before = JSON.stringify(node());
    for (const screenshot of [undefined, "On a phone"]) expect(await change({ what: "picture", slide: 2, ask: "Ring the total instead", screenshot })).toEqual({ ok: false, error: "phone_shows_all" });
    expect([JSON.stringify(node()), counted.mock.calls.length, ask.mock.calls.length]).toEqual([before, 0, 0]);
    // One that was added before its size was kept is opened to see.
    showing({ kind: "phone", cut: cutOf("older") });
    expect(await change({ what: "picture", slide: 2, ask: "Ring the total instead" })).toEqual({ ok: false, error: "phone_shows_all" });
  });

  it("leaves a post alone that somebody approves while it works", async () => {
    ask.mockImplementationOnce(async () => (seedPost({ status: "approved" }), says.rewrite));
    expect(await change({ what: "words", slide: 2, ask: "a" })).toEqual({ ok: false, error: "post_locked" });
    expect(node()).toMatchObject({ status: "approved", carousel: { version: 3 } });
  });

  it("finds what was asked for on another of the brand's screenshots, without its name", async () => {
    seedPost({ carousel: { title: "A day", version: 3, slides: [{ id: "s1", kind: "screens", headline: "Orders", cuts: [{ picture: "orders", area: { x: 0, y: 0, width: 2880, height: 1800 } }] }] } });
    ask.mockImplementationOnce(async () => MAP).mockImplementationOnce(async () => JSON.stringify({ crops: [{ parts: ["a1"], why: "" }], ring: "none", instead: "P1" }));
    expect(await change({ what: "picture", slide: 1, ask: "Show the ovens" })).toMatchObject({ ok: true, value: { changed: true } });
    expect(node().carousel!.slides[0]).toMatchObject({ cuts: [{ picture: "ovens" }] });
    const [first, second] = ask.mock.calls.map(([prompt]) => prompt).filter((prompt) => prompt.startsWith("You choose"));
    expect(first).toContain("P1 | The ovens | ");
    expect(second).not.toContain("<others>");
  });

  it("finds a slide's own screenshot however many newer ones there are", async () => {
    for (let i = 0; i < 14; i++) db().seed("brand_assets", `new${i}`, { ...db().raw("brand_assets", "orders"), id: `new${i}`, title: `New ${i}`, createdAt: "2026-12-02T09:00:00.000Z" });
    seedPost({ carousel: { title: "A day", version: 3, slides: [{ id: "s1", kind: "screens", headline: "Orders", cuts: [{ picture: "orders", area: { x: 0, y: 0, width: 2880, height: 1800 } }] }] } });
    expect(await change({ what: "picture", slide: 1, ask: "Closer" })).toMatchObject({ ok: true, value: { changed: true } });
    expect(node().carousel!.slides[0]).toMatchObject({ cuts: [{ picture: "orders" }] });
  });

  it("adds a slide where it's asked to, words first and then what proves them", async () => {
    expect(await change({ what: "add", after: 1, kind: "screens", ask: "The orders page", screenshot: "orders" })).toMatchObject({ ok: true, value: { slide: 2, changed: true } });
    expect(node().carousel!.slides).toMatchObject([SLIDES[0]!, { kind: "screens", headline: "We knead every loaf by hand.", cuts: [{ picture: "orders" }] }, SLIDES[1]!, SLIDES[2]!]);
    await change({ what: "add", after: 0, kind: "words", ask: "An opening" });
    expect(ids().slice(1, 2)).toEqual(["s1"]);
  });

  it("moves a slide and takes one out, for free and without the model", async () => {
    expect(await change({ what: "move", slide: 3, to: 1 })).toMatchObject({ ok: true, value: { slide: 1 } });
    expect(ids()).toEqual(["s3", "s1", "s2"]);
    await change({ what: "remove", slide: 2 });
    expect(ids()).toEqual(["s3", "s2"]);
    expect([ask.mock.calls.length, counted.mock.calls.length]).toEqual([0, 0]);
    // Where it already is, nothing is saved.
    expect(await change({ what: "move", slide: 1, to: 1 })).toMatchObject({ ok: true, value: { changed: false, carousel: { version: 5 } } });
  });

  it("leaves the slide as it was when the answer doesn't hold, and counts nothing", async () => {
    says.rewrite = null;
    expect(await change({ what: "words", slide: 2, ask: "a" })).toEqual({ ok: false, error: "write_failed" });
    expect(await change({ what: "add", after: 1, kind: "words", ask: "a" })).toEqual({ ok: false, error: "write_failed" });
    expect([node().carousel!.version, counted.mock.calls.length]).toEqual([3, 0]);
  });

  it("never writes over a change somebody made meanwhile", async () => {
    ask.mockImplementationOnce(async () => {
      await saveCarousel(ctx, { workspaceId: "ws_1", planId: "plan_1", nodeId: "hub" }, { title: "Mine", slides: node().carousel!.slides }, 3);
      return says.rewrite;
    });
    expect(await change({ what: "words", slide: 2, ask: "a" })).toEqual({ ok: false, error: "changed" });
    expect(node().carousel).toMatchObject({ title: "Mine", version: 4 });
  });

  it("refuses what isn't there or isn't Vizzy's to change", async () => {
    for (const slide of [0, 4]) expect(await change({ what: "words", slide, ask: "a" })).toEqual({ ok: false, error: "no_slide" });
    expect(await change({ what: "remove", slide: 1 }, { nodeId: "other" })).toEqual({ ok: false, error: "not_found" });
    for (const [more, error] of [[{ status: "approved" }, "post_locked"], [{ scheduledAt: T }, "post_locked"], [{ carousel: undefined }, "no_carousel"], [{ carousel: { title: "", version: 1, slides: SLIDES.slice(0, 1) } }, "only_slide"]] as const) {
      seedPost(more);
      expect(await change({ what: "remove", slide: 1 })).toEqual({ ok: false, error });
    }
    seedPost({ carousel: { title: "", version: 1, slides: Array.from({ length: 20 }, (_, i) => ({ ...SLIDES[1], id: `s${i}` })) } });
    expect(await change({ what: "add", after: 2, kind: "words", ask: "a" })).toEqual({ ok: false, error: "too_many" });
    expect(ask).not.toHaveBeenCalled();
  });
});
