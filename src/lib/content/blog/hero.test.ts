import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { keepPick, pickHash, readPicks } from "@/lib/loops/picks/keep";
import { LOOP_RULES } from "@/lib/loops/registry";
import { BlogArticleMetaSchema, ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { updateBlogHero, updateContentPlan, updateContentPlanNode } from "@/lib/tenant/workspaceContent";
import { cleanAlt, heroFromUpload, heroTitle, makeBlogHero, setHeroAlt, type HeroDeps } from "./hero";
import { sampleHub, samplePlan } from "./testing/samplePlan";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const PLANS = "workspaces/ws1/content_plans";
const ids = { workspaceId: "ws1", planId: "plan_1", nodeId: "hub" };
const T0 = Date.parse("2026-10-19T10:00:00.000Z");
const png = (tag: string) => ({ png: Buffer.from(tag), width: 1600, height: 900 });

function setup(over: Partial<HeroDeps> = {}, plan: ContentPlan = samplePlan()) {
  const db = new FakeFirestore();
  db.seed(PLANS, plan.id, plan);
  let clock = T0;
  let stored = 0;
  const deps: HeroDeps = {
    now: () => clock,
    render: vi.fn(async (r) => png(`${r.template}:${r.size}`)),
    brief: vi.fn(async () => "A lighthouse over a calm sea"),
    paint: vi.fn(async () => ({ bytes: Buffer.from("art"), mimeType: "image/png" })),
    alt: vi.fn(async () => "A lighthouse beam crossing a dark sea — at dusk."),
    store: vi.fn(async () => ({ ok: true as const, filename: `f${++stored}.png` })),
    record: vi.fn(async () => ({ id: "asset_1" }) as never),
    update: (c, w, p, n, next) => updateBlogHero(c, w, p, n, next, db),
    chart: vi.fn(async () => null),
    scene: vi.fn(async () => ({ bytes: Buffer.from("scene"), mimeType: "image/png" })),
    ...over,
  };
  const tick = (ms: number) => (clock += ms);
  const hero = () => ContentPlanSchema.parse(db.raw(PLANS, "plan_1")).graph.nodes[0]!.blog?.hero;
  return { db, deps, tick, hero };
}

const tenant = (imageStyle?: Tenant["imageStyle"]) => ({ id: "ten_A", tenantName: "Acme", rootDomain: "acme.example", imageStyle }) as Tenant;
const input = (t: Tenant | null, over: Record<string, unknown> = {}) => ({ ctx, tenant: t, ...ids, budgetMs: 140_000, retry: true, ...over });

beforeEach(() => {
});
afterEach(() => vi.unstubAllEnvs());

describe("makeBlogHero", () => {
  it("before the brand picks, draws a Headline card hero and share card", async () => {
    const { deps, hero } = setup();
    const r = await makeBlogHero(input(tenant()), deps);
    expect(r.ok).toBe(true);
    expect((deps.render as ReturnType<typeof vi.fn>).mock.calls.map((c) => `${c[0].template}:${c[0].size}`)).toEqual(["headline_card:hero", "headline_card:share"]);
    expect(deps.paint).not.toHaveBeenCalled();
    expect(hero()).toMatchObject({
      status: "ready",
      styleId: "headline_card",
      heroRef: "f1.png",
      shareRef: "f2.png",
      alt: heroTitle(sampleHub()),
      forTitle: heroTitle(sampleHub()),
      assetId: "asset_1",
    });
  });

  it("a painted style: picture brief, Nano Banana, art cropped to the hero, title over the share card", async () => {
    const { deps, hero } = setup();
    await makeBlogHero(input(tenant({ defaultStyleId: "soft_3d" })), deps);
    expect(deps.paint).toHaveBeenCalledWith("A lighthouse over a calm sea", 40_000, expect.anything());
    const calls = (deps.render as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(calls[0]).toMatchObject({ template: "art_overlay", size: "hero", showHeadline: false, showLogo: false });
    expect(calls[1]).toMatchObject({ template: "art_overlay", size: "share", headline: heroTitle(sampleHub()) });
    expect(hero()).toMatchObject({ status: "ready", styleId: "soft_3d", prompt: "A lighthouse over a calm sea", attempts: 1, alt: "A lighthouse beam crossing a dark sea, at dusk." });
  });

  it("the picture brief carries what was learned for the hero's own style", async () => {
    const { deps } = setup();
    const learned = vi.fn((l: string | null | undefined) => `ctx:${l}`);
    await makeBlogHero(
      input(tenant({ defaultStyleId: "soft_3d", learned: { soft_3d: { directive: "Pastel ground.", sampleCount: 3, updatedAt: "t" } } }), { brandContextFor: learned }),
      deps,
    );
    expect(learned).toHaveBeenCalledWith("Pastel ground.");
    expect((deps.brief as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toContain("ctx:Pastel ground.");
  });

  it("keeps a style a person picks for the article, never one Vizzy set or one nobody touched", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const { db, deps, hero, tick } = setup();
    const brand = tenant({ defaultStyleId: "soft_3d" });
    const picks = async () => (await readPicks(ctx, "image_style_pick", ["blogHero"], db))[0]!.map((p) => [p.offered, p.picked]);
    const chosen = () => (deps.record as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1].styleChosen;
    const make = async (over: Record<string, unknown> = {}) => {
      tick(200_000);
      await makeBlogHero(input(brand, over), { ...deps, db });
    };
    // The canvas makes it by itself: nobody's choice.
    await make();
    expect(chosen()).toEqual({ by: "default", offered: "soft_3d" });
    // Vizzy sets a style; Make again, and the same pick sent again, leave it Vizzy's.
    await make({ ctx: { ...ctx, source: "agent" }, styleOverride: "headline_card" });
    await make();
    await make({ styleOverride: "headline_card" });
    expect(hero()).toMatchObject({ styleOverride: "headline_card", styleBy: "vizzy" });
    expect(chosen()).toEqual({ by: "vizzy", offered: "soft_3d" });
    expect(await picks()).toEqual([]);
    // A person puts the brand's back in place of Vizzy's, picks another, then goes back: one article, one choice.
    await make({ styleOverride: null });
    expect(await picks()).toEqual([["soft_3d", "soft_3d"]]);
    await make({ styleOverride: "illustration" });
    expect(hero()).toMatchObject({ styleBy: "person" });
    expect(await picks()).toEqual([["soft_3d", "illustration"]]);
    await make({ styleOverride: null });
    expect(hero()).toMatchObject({ styleOverride: null, styleBy: null });
    expect(await picks()).toEqual([["soft_3d", "soft_3d"]]);
  });

  it("keeps a style picked for a hero that couldn't be saved once Make again, which sends no style, saves one", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const { db, deps, hero, tick } = setup();
    const brand = tenant({ defaultStyleId: "soft_3d" });
    const picks = async () => (await readPicks(ctx, "image_style_pick", ["blogHero"], db))[0]!.map((p) => [p.offered, p.picked]);
    (deps.store as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, reason: "store_failed" });
    await makeBlogHero(input(brand, { styleOverride: "headline_card" }), { ...deps, db });
    expect(hero()).toMatchObject({ status: "failed", styleOverride: "headline_card", styleBy: "person" });
    expect(await picks()).toEqual([]);
    tick(200_000);
    await makeBlogHero(input(brand), { ...deps, db });
    expect(await picks()).toEqual([["soft_3d", "headline_card"]]);
  });

  it("leaves a kept style as it was when the image is made again in it, even once newer ones pushed it out", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const { db, deps, tick } = setup();
    const brand = tenant({ defaultStyleId: "soft_3d" });
    const kept = async () => (await readPicks(ctx, "image_style_pick", ["blogHero"], db))[0]!;
    await makeBlogHero(input(brand, { styleOverride: "illustration" }), { ...deps, db });
    const first = await kept();
    expect(first).toEqual([expect.objectContaining({ picked: "illustration", on: "2026-10-19" })]);
    tick(60 * 86_400_000);
    await makeBlogHero(input(brand), { ...deps, db });
    expect(await kept()).toEqual(first);
    for (let i = 0; i < LOOP_RULES.picksKept; i++) await keepPick(ctx, "image_style_pick", "blogHero", { offered: "soft_3d", picked: "line_art", piece: pickHash("other", String(i)) }, { db });
    const others = await kept();
    expect(others.map((p) => p.piece)).not.toContain(first[0]!.piece);
    tick(200_000);
    await makeBlogHero(input(brand), { ...deps, db });
    expect(await kept()).toEqual(others);
  });

  it("forgets who picked the style once another takes its place while picks aren't kept", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const { db, deps, hero, tick } = setup();
    const make = async (over: Record<string, unknown> = {}) => {
      tick(200_000);
      await makeBlogHero(input(tenant({ defaultStyleId: "soft_3d" }), over), { ...deps, db });
    };
    await make({ styleOverride: "illustration" });
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    await make({ styleOverride: "illustration" });
    expect(hero()).toMatchObject({ styleBy: "person" });
    await make({ ctx: { ...ctx, source: "agent" }, styleOverride: "headline_card" });
    expect(hero()).toMatchObject({ styleOverride: "headline_card", styleBy: null });
    // Kept again: nobody is said to have picked Vizzy's style.
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    await make();
    expect((deps.record as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1].styleChosen).toBeNull();
    expect((await readPicks(ctx, "image_style_pick", ["blogHero"], db))[0]!.map((p) => p.picked)).toEqual(["illustration"]);
  });

  it("says nothing about who picked a style with picks not kept", async () => {
    const { db, deps, hero } = setup();
    await makeBlogHero(input(tenant({ defaultStyleId: "soft_3d" }), { styleOverride: "illustration" }), { ...deps, db });
    expect(hero()).toMatchObject({ styleOverride: "illustration" });
    expect(hero()).not.toHaveProperty("styleBy");
    expect(db.dump("loop_days")).toEqual([]);
  });

  it("the article's own pick wins, is kept for next time, and \"brand\" (null) clears it", async () => {
    const { deps, hero, tick } = setup();
    await makeBlogHero(input(tenant({ defaultStyleId: "soft_3d" }), { styleOverride: "headline_card" }), deps);
    expect(hero()).toMatchObject({ styleId: "headline_card", styleOverride: "headline_card" });
    tick(200_000);
    await makeBlogHero(input(tenant({ defaultStyleId: "soft_3d" })), deps);
    expect(hero()).toMatchObject({ styleId: "headline_card" });
    tick(200_000);
    await makeBlogHero(input(tenant({ defaultStyleId: "soft_3d" }), { styleOverride: null }), deps);
    expect(hero()).toMatchObject({ styleId: "soft_3d", styleOverride: null });
  });

  it("tries the model twice, then falls back to the title card", async () => {
    const { deps, hero } = setup({ paint: vi.fn(async () => null) });
    const r = await makeBlogHero(input(tenant({ defaultStyleId: "natural_photo" })), deps);
    expect(r.ok).toBe(true);
    expect(deps.paint).toHaveBeenCalledTimes(2);
    expect(hero()).toMatchObject({ status: "fallback", styleId: "title_card", attempts: 2, heroRef: "f1.png" });
  });

  it("at the month's image cap, no second try: straight to the title card", async () => {
    const { deps, hero } = setup({ paint: vi.fn(async () => ({ limited: true as const, used: 50, limit: 50 })) });
    const r = await makeBlogHero(input(tenant({ defaultStyleId: "natural_photo" })), deps);
    expect(r.ok).toBe(true);
    expect(deps.paint).toHaveBeenCalledTimes(1);
    expect(hero()).toMatchObject({ status: "fallback", styleId: "title_card", attempts: 1 });
  });

  it("no retry when it isn't allowed, or when the time left is too short", async () => {
    const a = setup({ paint: vi.fn(async () => null) });
    await makeBlogHero(input(tenant({ defaultStyleId: "natural_photo" }), { retry: false }), a.deps);
    expect(a.deps.paint).toHaveBeenCalledTimes(1);
    const b = setup({ paint: vi.fn(async () => null) });
    await makeBlogHero(input(tenant({ defaultStyleId: "natural_photo" }), { budgetMs: 15_000 }), b.deps);
    expect(b.deps.paint).not.toHaveBeenCalled();
    expect(b.hero()).toMatchObject({ status: "fallback" });
  });

  it("a short Vizzy turn: one painting try, and the title as alt text when time runs out", async () => {
    let clock = T0;
    const { deps, hero } = setup({
      now: () => clock,
      // Painting takes 18 s, as measured on dev.
      paint: vi.fn(async () => ((clock += 18_000), { bytes: Buffer.from("art"), mimeType: "image/png" })),
    });
    await makeBlogHero(input(tenant({ defaultStyleId: "soft_3d" }), { budgetMs: 22_000, retry: false }), deps);
    expect(deps.paint).toHaveBeenCalledTimes(1);
    expect(deps.alt).not.toHaveBeenCalled();
    expect(hero()).toMatchObject({ status: "ready", alt: heroTitle(sampleHub()) });
  });

  it("one run at a time: a second within 150 s is told it's running; an old lease is taken over", async () => {
    const { deps } = setup();
    let second: Awaited<ReturnType<typeof makeBlogHero>> | null = null;
    const slow: HeroDeps = {
      ...deps,
      render: vi.fn(async (r) => {
        if (!second) second = await makeBlogHero(input(tenant()), deps);
        return png(`${r.template}`);
      }),
    };
    await makeBlogHero(input(tenant()), slow);
    expect(second).toEqual({ ok: false, status: 409, error: "hero_running" });

    // A run that died mid-way leaves a pending hero; after the lease it can be made again.
    const d = setup();
    await d.deps.update(ctx, "ws1", "plan_1", "hub", () => ({ status: "pending", startedAt: new Date(T0).toISOString() }) as never);
    expect(await makeBlogHero(input(tenant()), d.deps)).toMatchObject({ ok: false, error: "hero_running" });
    d.tick(151_000);
    expect(await makeBlogHero(input(tenant()), d.deps)).toMatchObject({ ok: true });
  });

  it("a storage failure is `failed`, and the last good image stays", async () => {
    const { deps, hero, tick } = setup();
    await makeBlogHero(input(tenant()), deps);
    tick(200_000);
    const broken: HeroDeps = { ...deps, store: vi.fn(async () => ({ ok: false as const, reason: "store_failed" as const })) };
    await makeBlogHero(input(tenant()), broken);
    expect(hero()).toMatchObject({ status: "failed", error: "store_failed", heroRef: "f1.png", shareRef: "f2.png" });
  });

  it("only a blog article with copy gets a hero", async () => {
    const empty = setup({}, samplePlan({}, sampleHub({ body: "" })));
    expect(await makeBlogHero(input(tenant()), empty.deps)).toEqual({ ok: false, status: 400, error: "no_article" });
    const none = setup();
    expect(await makeBlogHero({ ...input(tenant()), nodeId: "nope" }, none.deps)).toEqual({ ok: false, status: 404, error: "not_found" });
  });
});

describe("nothing else can wipe the hero", () => {
  it("survives a fact check or rewrite (a whole-meta write) and a canvas save", async () => {
    const { db, deps, hero } = setup();
    const before = ContentPlanSchema.parse(db.raw(PLANS, "plan_1"));
    await makeBlogHero(input(tenant()), deps);
    const made = hero();
    // The fact check saves the whole meta it read before the hero was made.
    await updateContentPlanNode(ctx, "ws1", "plan_1", "hub", { blog: BlogArticleMetaSchema.parse({ metaTitle: "Checked" }), made: { unstamped: "nothing_made" } }, db);
    expect(hero()).toEqual(made);
    // A canvas save sends its own stale copy of the graph.
    await updateContentPlan(ctx, "ws1", "plan_1", { graph: before.graph }, db);
    expect(hero()).toEqual(made);
    // Nor can a client send one in.
    const forged = { ...before.graph, nodes: [{ ...before.graph.nodes[0]!, blog: { ...BlogArticleMetaSchema.parse({}), hero: { ...made!, heroRef: "evil.png" } } }] };
    await updateContentPlan(ctx, "ws1", "plan_1", { graph: forged }, db);
    expect(hero()!.heroRef).toBe(made!.heroRef);
  });

  it("a person's alt text is saved, cleaned", async () => {
    const { db, deps, hero } = setup();
    await makeBlogHero(input(tenant()), deps);
    await setHeroAlt(ctx, ids, "  A chart — rising  ", (c, w, p, n, next) => updateBlogHero(c, w, p, n, next, db));
    expect(hero()!.alt).toBe("A chart, rising");
  });
});

describe("an uploaded hero", () => {
  it("is cropped to the hero, given a share card, and wins over a run in progress", async () => {
    const { deps, hero } = setup();
    await deps.update(ctx, "ws1", "plan_1", "hub", () => ({ status: "pending", startedAt: new Date(T0).toISOString() }) as never);
    const r = await heroFromUpload({ ctx, tenant: tenant(), ...ids }, { bytes: Buffer.from("mine"), mimeType: "image/jpeg" }, deps);
    expect(r.ok).toBe(true);
    expect(hero()).toMatchObject({ status: "ready", styleId: "upload", heroRef: "f1.png", shareRef: "f2.png" });
  });
});

describe("helpers", () => {
  it("cleans alt text: one line, no quotes, no dashes, at most 250", () => {
    expect(cleanAlt('"A desk — with a laptop"\nmore', "x")).toBe("A desk, with a laptop");
    expect(cleanAlt(null, "The title")).toBe("The title");
    expect(cleanAlt("a".repeat(400), "x")).toHaveLength(250);
  });
});

describe("v2: the four drawn styles and formats on the hero", () => {
  beforeEach(() => {
  });
  const calls = (deps: HeroDeps) => (deps.render as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
  const CHART = { kind: "line" as const, unit: "%", points: [{ label: "a", value: 1 }, { label: "b", value: 2 }] };

  it("Data story charts the article's checked numbers, from the article and its checked facts only", async () => {
    const { deps, hero } = setup({ chart: vi.fn(async () => CHART) });
    await makeBlogHero(input(tenant({ defaultStyleId: "data_story" })), deps);
    expect(calls(deps)[0]).toMatchObject({ template: "data_story", chart: CHART, size: "hero" });
    expect(hero()).toMatchObject({ status: "ready", styleId: "data_story", chart: CHART });
    const copy = (deps.chart as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(copy.text).toContain(sampleHub().body.slice(0, 40));
  });

  it("isn't titled with one of the brand's own figures", () => {
    const node = { role: "Hub", body: "# How 1,437 clinics book\n\nOnline.", blog: BlogArticleMetaSchema.parse({ metaTitle: "Do clinics need online booking?" }) };
    expect(heroTitle(node)).toBe("How 1,437 clinics book");
    const ownFigures = { figures: [{ id: "bfg_1", said: "1,437", dates: "November 2026", ref: "F1" }], lines: [{ text: "# How 1,437 clinics book", source: "# How {{F1}} clinics book" }] };
    expect(heroTitle({ ...node, blog: { ...node.blog, ownFigures } })).toBe("Do clinics need online booking?");
    expect(heroTitle({ ...node, body: "# How clinics book", blog: { ...node.blog, ownFigures } })).toBe("How clinics book");
    // Still held back once a person has edited the words round the number.
    expect(heroTitle({ ...node, body: "# How our 1,437 clinics take bookings", blog: { ...node.blog, ownFigures } })).toBe("Do clinics need online booking?");
  });

  it("never draws one of the brand's own figures, which an image can't say the source of or change later", async () => {
    const text = "1,437 clinics took a booking (Acme's own data, November 2026).";
    const own = { figures: [{ id: "bfg_1", said: "1,437", dates: "November 2026", ref: "F1" }], lines: [{ text, source: "{{F1}} clinics took a booking{{F1:note}}." }] };
    const hub = sampleHub();
    const { deps } = setup({}, samplePlan({}, { ...hub, body: `${hub.body}\n\n${text} It took 9 days.`, blog: { ...BlogArticleMetaSchema.parse(hub.blog ?? {}), ownFigures: own } }));
    await makeBlogHero(input(tenant({ defaultStyleId: "data_story" })), deps);
    const copy = (deps.chart as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(copy.text).not.toContain("1,437");
    expect(copy.text).toContain("It took 9 days.");
  });

  it("without enough numbers it steps down to Type poster, then the Headline card, and says so", async () => {
    const a = setup();
    await makeBlogHero(input(tenant({ defaultStyleId: "data_story" })), a.deps);
    const used = calls(a.deps)[0];
    expect(["type_poster", "headline_card"]).toContain(used.template);
    expect(a.hero()).toMatchObject({ note: "no_numbers" });
  });

  it("Split card paints its photo first; Line art is drawn with no model", async () => {
    const a = setup();
    await makeBlogHero(input(tenant({ defaultStyleId: "split_card" })), a.deps);
    expect(a.deps.paint).toHaveBeenCalled();
    expect(calls(a.deps)[0]).toMatchObject({ template: "split_card", art: Buffer.from("art") });
    const b = setup();
    await makeBlogHero(input(tenant({ defaultStyleId: "line_art" })), b.deps);
    expect(b.deps.paint).not.toHaveBeenCalled();
    expect(calls(b.deps)[0]).toMatchObject({ template: "line_art", seed: expect.any(Number) });
  });

  it("a portrait hero: the person's quote, the brief's author, a painted scene, the style's skin", async () => {
    const { deps, hero } = setup();
    const brief = { author: "Sam Rivera", authorRole: "Founder", sources: [], entities: [] } as never;
    await makeBlogHero(input(tenant({ defaultStyleId: "soft_3d" }), { format: "portrait", formatInputs: { quote: "Ship small." }, brief }), deps);
    expect((deps.scene as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ format: "portrait", aspectRatio: "16:9" });
    expect(calls(deps)[0]).toMatchObject({ template: "portrait", skin: "soft_3d", formatInputs: { quote: "Ship small.", name: "Sam Rivera", role: "Founder" }, art: Buffer.from("scene") });
    expect(hero()).toMatchObject({ format: "portrait", alt: "Sam Rivera: Ship small." });
    expect(deps.paint).not.toHaveBeenCalled();
  });

  it("a report cover in a drawn style paints nothing; a portrait without a quote is made in the style instead", async () => {
    const a = setup();
    await makeBlogHero(input(tenant({ defaultStyleId: "headline_card" }), { format: "report_cover" }), a.deps);
    expect(a.deps.scene).not.toHaveBeenCalled();
    expect(calls(a.deps)[0]).toMatchObject({ template: "report_cover", formatInputs: { title: heroTitle(sampleHub()) } });
    const b = setup();
    await makeBlogHero(input(tenant({ defaultStyleId: "headline_card" }), { format: "portrait", formatInputs: {} }), b.deps);
    expect(calls(b.deps)[0]).toMatchObject({ template: "headline_card" });
  });
});
