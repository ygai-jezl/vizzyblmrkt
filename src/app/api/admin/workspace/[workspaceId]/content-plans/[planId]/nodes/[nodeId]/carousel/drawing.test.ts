import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inTurn } from "@/lib/carousel/draw/queue";
import type { CarouselPreview } from "@/lib/carousel/preview";
import { bucket } from "@/lib/carousel/testing/pretendBucket";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema, type ContentNode } from "@/lib/types/contentPlan";

// How a carousel looks and the files made of it, over the real routes, with a pretend bucket and database.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/search/writeThrough", () => ({ indexPlanAfterSave: vi.fn() }));
// A twentieth of their size, or each slide would take a second.
vi.mock("@/lib/carousel/draw/paint", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/carousel/draw/paint")>();
  return { ...real, paintSlide: (...[slide, fonts]: Parameters<typeof real.paintSlide>) => real.paintSlide(slide, fonts, 0.1) };
});
vi.mock("firebase-admin/app", async () => (await import("@/lib/carousel/testing/pretendBucket")).app);
vi.mock("firebase-admin/storage", async () => (await import("@/lib/carousel/testing/pretendBucket")).storage);

const { POST: preview } = await import("./preview/route");
const { POST: files } = await import("./files/route");
const { PUT: save } = await import("./route");
const { updateContentPlan } = await import("@/lib/tenant/workspaceContent");

const T = "2026-12-01T09:00:00.000Z";
const member = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_member", role: "member" };
const FOLDER = "workspace/ten_A/ws_1/";
const at = (nodeId = "hub", workspaceId = "ws_1") => ({ params: Promise.resolve({ workspaceId, planId: "plan_1", nodeId }) });
const ask = (method: string, body: unknown, headers: Record<string, string> = {}) => new Request("http://localhost/x", { method, headers, body: JSON.stringify(body) });
const said = async (res: Response | Promise<Response>) => [(await res).status, await (await res).json()] as const;

const screens = (picture = "people") => ({ id: "s", kind: "screens", headline: "Watch people arrive.", cuts: [{ picture, area: { x: 0, y: 0, width: 200, height: 100 } }] });
const words = (...slides: object[]) => ({ title: "Bread", slides: slides.length ? slides : [{ id: "a", kind: "cover", headline: "Bake *twice* a day" }, screens()] });
const plans = () => store.db as FakeFirestore;
const node = () => (plans().raw(`workspaces/ws_1/content_plans`, "plan_1") as { graph: { nodes: ContentNode[] } }).graph.nodes[0]!;
const kept = () => bucket.names(FOLDER).sort();
/** Saves a carousel over the last one, and gives its version. */
const saved = async (carousel: object = words(), base = 0) => ((await said(save(ask("PUT", { base, carousel }), at())))[1] as { carousel: { version: number } }).carousel.version;
const made = async (version = 1) => said(files(ask("POST", { version }), at()));

beforeEach(async () => {
  vi.stubEnv("CAROUSELS_ENABLED", "true");
  vi.stubEnv("EMAIL_ASSET_BUCKET", "example-assets");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  bucket.empty();
  const db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_A", { tenantName: "Acme Bakery", brandKit: { palette: [{ hex: "#101014" }, { hex: "#e4572e" }] } });
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_A", name: "Posts" });
  db.seed("workspaces", "ws_b", { id: "ws_b", tenantId: "ten_B", name: "Theirs" });
  const hub = { id: "hub", type: "hub", channel: "linkedin", role: "LinkedIn post", position: { x: 0, y: 0 }, body: "Words." };
  db.seed("workspaces/ws_1/content_plans", "plan_1", ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_A", workspaceId: "ws_1", name: "P", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "linkedin" },
    graph: { nodes: [hub, { ...hub, id: "x", channel: "x" }], edges: [] }, createdAt: T, updatedAt: T,
  }));
  for (const [id, tenantId, more] of [["people", "ten_A", { shows: "Five new sign-ups", madeUp: true }], ["theirs", "ten_B", {}]] as const) {
    db.seed("brand_assets", id, { id, tenantId, category: "screenshot", private: true, filename: `${id}.png`, mimeType: "image/png", title: id, byteSize: 1, width: 200, height: 100, createdAt: T, ...more });
    bucket.files.set(`brand/${tenantId}/private-screenshots/${id}.png`, await sharp({ create: { width: 200, height: 100, channels: 3, background: "#33aa77" } }).png().toBuffer());
  }
  session.getAdminContext.mockResolvedValue(member);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("how a carousel looks while somebody writes it", () => {
  const look = async (body: object) => said(preview(ask("POST", body), at()));

  it("comes back for every slide in the brand's own look, and nothing is saved or painted", async () => {
    const [status, { slides, logos, brand }] = (await look({ carousel: words() })) as [number, CarouselPreview];
    expect([status, logos, brand, slides.map((s) => [s.id, s.view.width, s.view.height, s.view.ground, s.missing, s.gone, s.advice, s.alt])]).toEqual([
      // The picture is only 200 pixels wide.
      200, {}, [], [["a", 1080, 1350, "#101014", [], [], [], ""], ["s", 1080, 1350, "#101014", [], [], ["soft_picture"], "Five new sign-ups."]],
    ]);
    const [cover, second] = slides.map((s) => s.view.marks);
    expect(cover!.flatMap((m) => (m.kind === "words" ? m.shapes.map((s) => s.color) : []))).toContain("#e4572e");
    expect(second!.find((m) => m.kind === "picture")).toMatchObject({ image: { picture: "people", width: 200, height: 100 } });
    expect([node().carousel, kept(), bucket.reads]).toEqual([undefined, [], []]);
  });

  it("can be asked for only the slides somebody changed, which keep their number", async () => {
    const [, all] = (await look({ carousel: words() })) as [number, CarouselPreview];
    const [, one] = (await look({ carousel: words(), only: ["s", "gone"] })) as [number, CarouselPreview];
    expect(one).toEqual({ slides: [all.slides[1]] });
  });

  it("shows the brand's logo, sent once and named on every slide", async () => {
    const logo = await sharp({ create: { width: 100, height: 100, channels: 4, background: "#e4572e" } }).png().toBuffer();
    bucket.files.set("brand/ten_A/logos/mark.png", logo);
    plans().seed("brand_logos", "l1", { id: "l1", tenantId: "ten_A", filename: "mark.png", mimeType: "image/png", title: "Mark", byteSize: 1, isPrimary: true, createdAt: T });
    const [, { slides, logos }] = (await look({ carousel: words() })) as [number, CarouselPreview];
    expect(Object.keys(logos!)).toEqual(["dark", "light"]);
    const { data } = await sharp(Buffer.from(logos!.dark!.split(",")[1]!, "base64")).raw().toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 3)]).toEqual([0xe4, 0x57, 0x2e]);
    for (const { view } of slides) expect(view.marks).toContainEqual(expect.objectContaining({ kind: "picture", image: expect.objectContaining({ width: 100, height: 100 }) }));
    expect(JSON.stringify(slides)).not.toContain("base64");
  });

  it("says what can't be drawn: letters no font has, and pictures that are gone or another brand's", async () => {
    const [, { slides }] = (await look({ carousel: words({ id: "a", kind: "words", headline: "Bread 🥐" }, screens("theirs"), { ...screens("never"), id: "t" }) })) as [number, CarouselPreview];
    expect(slides.map((s) => [s.missing, s.gone])).toEqual([[["🥐"], []], [[], ["theirs"]], [[], ["never"]]]);
  });

  it("says that Brand's logo can't be opened", async () => {
    bucket.files.set("brand/ten_A/logos/torn.png", Buffer.from("not a picture"));
    plans().seed("brand_logos", "l1", { id: "l1", tenantId: "ten_A", filename: "torn.png", mimeType: "image/png", title: "Mark", byteSize: 1, isPrimary: true, createdAt: T });
    expect((await look({ carousel: words() }))[1]).toMatchObject({ logos: {}, brand: ["logo"] });
  });

  it("waits for its own slow picture, and nobody else's", async () => {
    // One from before screenshots were private is opened to see how large it is.
    plans().seed("brand_assets", "old", { id: "old", tenantId: "ten_A", category: "screenshot", filename: "old.png", mimeType: "image/png", title: "old", byteSize: 1, createdAt: T });
    bucket.files.set("brand/ten_A/screenshots/old.png", bucket.files.get("brand/ten_A/private-screenshots/people.png")!);
    let opened = () => {};
    bucket.onRead = () => new Promise<void>((done) => (opened = done));
    const slow = look({ carousel: words(screens("old")) });
    expect((await look({ carousel: words({ id: "a", kind: "words", headline: "Hi", points: [] }) }))[0]).toBe(200);
    expect(bucket.reads).toEqual(["brand/ten_A/screenshots/old.png"]);
    opened();
    expect((await slow)[0]).toBe(200);
  });

  it("takes words that aren't finished, and refuses what isn't a carousel", async () => {
    expect((await look({ carousel: { title: "", slides: [] } }))[1]).toEqual({ slides: [], logos: {}, brand: [] });
    expect(await look({ carousel: words({ id: "a", kind: "poster" }) })).toMatchObject([400, { error: "invalid_input" }]);
    expect(await look({})).toMatchObject([400, { error: "invalid_input" }]);
  });
});

describe("the files of a carousel", () => {
  it("are one PDF and a picture of each slide, private to the workspace and kept on the post", async () => {
    await saved();
    const [status, answer] = await made();
    expect([status, answer]).toEqual([200, { pdf: expect.stringMatching(/\.pdf$/), slides: [expect.stringMatching(/\.png$/), expect.stringMatching(/\.png$/)] }]);
    expect(kept()).toEqual([answer.pdf, ...answer.slides].sort());
    const { width, height } = await sharp(bucket.files.get(FOLDER + answer.slides[1])).metadata();
    expect([width, height, bucket.files.get(FOLDER + answer.pdf)!.toString("latin1", 0, 5)]).toEqual([108, 135, "%PDF-"]);
    expect(node().carouselFiles).toEqual({ key: expect.any(String), ...answer });
  });

  it("are the same ones again until something they show changes", async () => {
    await saved();
    const [, first] = await made();
    expect((await made())[1]).toEqual(first);
    // Another colour in Brand, and they are drawn again. The old ones go.
    seedBrand(plans(), "ten_A", { tenantName: "Acme Bakery", brandKit: { palette: [{ hex: "#101014" }, { hex: "#2e57e4" }] } });
    const [, second] = await made();
    expect(second.pdf).not.toBe(first.pdf);
    expect(kept()).toEqual([second.pdf, ...second.slides].sort());
    // So does what a picture shows, which the PDF says to people who can't see it.
    plans().seed("brand_assets", "people", { ...(plans().raw("brand_assets", "people") as object), shows: "Six new sign-ups" });
    expect((await made())[1].pdf).not.toBe(second.pdf);
  });

  it("go with the next change of a slide, and with a save that changes nothing they stay", async () => {
    await saved();
    const [, first] = await made();
    expect([await saved(words(), 1), kept().length]).toEqual([1, 3]);
    expect(node().carouselFiles).toMatchObject(first);
    expect(await saved(words({ id: "a", kind: "cover", headline: "Bake once" }), 1)).toBe(2);
    expect([node().carouselFiles, kept()]).toEqual([undefined, []]);
  });

  it("are only made of the version somebody has in front of them", async () => {
    await saved();
    await saved(words({ id: "a", kind: "cover", headline: "Ben's words" }), 1);
    expect(await made(1)).toEqual([409, { error: "changed", carousel: expect.objectContaining({ version: 2 }) }]);
    expect(kept()).toEqual([]);
  });

  it("aren't kept when somebody changes a slide while they are drawn", async () => {
    await saved();
    bucket.onSave = () => saved(words({ id: "a", kind: "cover", headline: "Ben's words" }), 1);
    expect(await made(1)).toEqual([409, { error: "changed", carousel: expect.objectContaining({ version: 2 }) }]);
    expect([kept(), node().carouselFiles]).toEqual([[], undefined]);
  });

  it("are drawn once for two people who ask at once", async () => {
    await saved();
    const stored = vi.spyOn(bucket.files, "set");
    const [mine, hers] = await Promise.all([made(), made()]);
    expect(mine).toEqual(hers);
    expect([mine[0], stored.mock.calls.length, kept().length]).toEqual([200, 3, 3]);
    // Not remembered after that: a font may have changed.
    expect(await made()).toEqual(mine);
  });

  it("go with a post that a save takes off the canvas, and only with it", async () => {
    await saved();
    await made();
    const graph = async (...ids: string[]) => {
      const now = ContentPlanSchema.parse(plans().raw("workspaces/ws_1/content_plans", "plan_1")).graph;
      await updateContentPlan(member as never, "ws_1", "plan_1", { graph: { ...now, nodes: now.nodes.filter((n) => ids.includes(n.id)) } });
    };
    await graph("hub");
    expect(kept()).toHaveLength(3);
    await graph("x");
    expect(kept()).toEqual([]);
  });

  it("stay when they were kept and only the answer was lost", async () => {
    await saved();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ways = [() => {} /* the database tries again, and finds its own write there */, () => Promise.reject(new Error("UNAVAILABLE")) /* it gives up, and the write is there */];
    for (const [version, lost] of ways.entries()) {
      if (version) await saved(words(screens()), version);
      plans().answerLost = lost;
      const [status, answer] = await made(version + 1);
      expect([status, kept(), node().carouselFiles]).toEqual([200, [answer.pdf, ...answer.slides].sort(), expect.objectContaining(answer)]);
    }
  });

  it("aren't left behind when the post can't keep them", async () => {
    await saved();
    vi.spyOn(console, "error").mockImplementation(() => {});
    plans().onBeforeCommit = () => Promise.reject(new Error("UNAVAILABLE"));
    expect(await made()).toEqual([502, { error: "not_kept" }]);
    expect([kept(), node().carouselFiles]).toEqual([[], undefined]);
  });

  it("are refused when a slide's picture is gone, with the slide's number", async () => {
    await saved(words({ id: "a", kind: "cover", headline: "Hi" }, screens("theirs")));
    expect(await made()).toEqual([409, { error: "pictures_gone", slides: [2] }]);
    // Or when Brand still lists it and the file isn't there.
    await saved(words({ id: "a", kind: "cover", headline: "Hi" }, screens()), 1);
    bucket.files.delete("brand/ten_A/private-screenshots/people.png");
    expect(await made(2)).toEqual([409, { error: "pictures_gone", slides: [2] }]);
    expect(kept()).toEqual([]);
  });

  it("say so when the storage doesn't take them, and leave nothing behind", async () => {
    await saved();
    vi.spyOn(console, "error").mockImplementation(() => {});
    bucket.fails = "save";
    expect(await made()).toEqual([502, { error: "not_kept" }]);
    expect(node().carouselFiles).toBeUndefined();
  });

  it("are refused while something is left to do, with the slides it is on", async () => {
    await saved({ title: " ", slides: [{ id: "a", kind: "cover", headline: "**" }, { id: "b", kind: "words", headline: "Hi" }, { id: "c", kind: "screens", headline: "Look" }] });
    expect(await made()).toEqual([409, { error: "unfinished", name: true, slides: [3] }]);
    await saved(words({ id: "c", kind: "screens", headline: "" }), 1);
    expect(await made(2)).toEqual([409, { error: "unfinished", name: false, slides: [1] }]);
    expect(kept()).toEqual([]);
  });

  it("need slides, and a LinkedIn post", async () => {
    await saved(words());
    await saved({ title: "", slides: [] }, 1);
    expect(await made(2)).toEqual([409, { error: "no_slides" }]);
    expect(await said(files(ask("POST", { version: 1 }), at("x")))).toEqual([409, { error: "not_linkedin" }]);
    expect(await said(files(ask("POST", { version: 1 }), at("gone")))).toEqual([404, { error: "not_found" }]);
    expect(await said(files(ask("POST", {}), at()))).toMatchObject([400, { error: "invalid_input" }]);
  });
});

describe("both", () => {
  const both = [
    ["preview", (...where: Parameters<typeof at>) => said(preview(ask("POST", { carousel: words() }), at(...where)))],
    ["files", (...where: Parameters<typeof at>) => said(files(ask("POST", { version: 1 }), at(...where)))],
  ] as const;

  it.each(both)("are refused for another brand's workspace, a brand it isn't open to, signed out and switched off: %s", async (_name, run) => {
    await saved();
    expect(await run("hub", "ws_b")).toEqual([404, { error: "not_found" }]);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    expect(await run()).toEqual([403, { error: "not_included" }]);
    session.getAdminContext.mockResolvedValue(null);
    expect(await run()).toEqual([401, { error: "unauthorized" }]);
    vi.stubEnv("CAROUSELS_ENABLED", "");
    expect(await run()).toEqual([503, { error: "carousels_disabled" }]);
    const elsewhere = _name === "files" ? files : preview;
    expect((await elsewhere(ask("POST", {}, { "sec-fetch-site": "cross-site" }), at())).status).toBe(403);
  });

  it("let one brand ask for only so much at once, and say they're busy past that", async () => {
    await saved(words({ id: "a", kind: "words", headline: "Hi" }));
    const looks = await Promise.all(Array.from({ length: 12 }, () => both[0][1]()));
    expect(looks.map(([status]) => status).sort()).toEqual([...Array(8).fill(200), ...Array(4).fill(429)]);
    expect((await both[0][1]())[0]).toBe(200);
  });

  it("say they're busy when too many slides are waiting to be drawn", async () => {
    await saved(words({ id: "a", kind: "words", headline: "Hi" }));
    const turns = Array.from({ length: 40 }, () => inTurn(() => new Promise((done) => setTimeout(done, 5))));
    expect(await made()).toEqual([429, { error: "busy" }]);
    await Promise.all(turns);
    expect((await made())[0]).toBe(200);
  });
});
