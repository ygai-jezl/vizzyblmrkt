import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/content/create/activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));

import { NO_USAGE } from "@/lib/agents/gemini";
import { checkPlanBlogFacts } from "@/lib/content/blog/hubActions";
import { applyReview, dismissReview } from "@/lib/content/blog/refreshPropose";
import { advanceReview, startReview, type ReviewDeps } from "@/lib/content/blog/refreshReview";
import { alsoSaid, besideOlderSaid, changeByHandSaid, OWN_FIGURES_UNREAD, ownFigureEvidence, sizeSaid } from "@/lib/content/blog/refreshOwnFigures";
import { evidenceLine } from "@/lib/content/blog/refreshWords";
import { readVersions, restoreVersion } from "@/lib/content/blog/versions";
import { fillPlanNode } from "@/lib/content/create/fillPlan";
import type { TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { ArticleReviewDoc } from "@/lib/types/articleRefresh";
import type { BrandFigure } from "@/lib/types/brandFigure";
import { BlogArticleFreshnessSchema, BlogArticleMetaSchema, BlogBriefSchema, ContentPlanSchema, type BlogArticleMeta, type ContentNode, type ContentPlan } from "@/lib/types/contentPlan";
import { blogHubOf, forgetWorkspaceArticles, keepArticleFigures } from "./articles";
import type { OwnStated } from "./render";
import { withdrawFigure } from "./store";
import { acmeApp, ACME_APP, approvedFigure, FIGURES_NOW, madeUpBrand, seedFigure } from "./testing/product";

/** An article that states a figure, from the day it is written: its check, its refresh, its versions and the figure's own list. */

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const OTHER: TenantContext = { ...ACME, tenantId: "ten_other" };
const PLANS = "workspaces/ws_1/content_plans";
const WS = { id: "ws_1", name: "Acme", audience: null };
const NOV = "bfg_clinics_nov";
const DEC = "bfg_clinics_dec";
const SAID = "1,437 clinics took a booking (Acme's own data, November 2026).";
const ITEM = "Of those 1,437 clinics, most used [the web form](https://gone.example.com/form).";
const BODY = `# Do clinics need online booking?\n\nMost do. ${SAID} Few called.\n\n## What does it take?\n\n- ${ITEM}\n\n${Array.from({ length: 120 }, (_, i) => `detail${i % 11}`).join(" ")}.`;
const inOne = (id: string, said: string, dates: string, lines: OwnStated["lines"]): OwnStated => ({ figures: [{ id, said, dates, ref: "F1" }], lines });
const STATED = inOne(NOV, "1,437", "November 2026", [
  { text: SAID, source: "{{F1}} clinics took a booking{{F1:note}}." },
  { text: ITEM, source: "Of those {{F1}} clinics, most used [the web form](https://gone.example.com/form)." },
]);
const live = { url: "https://acme.example/blog/booking", at: "2026-12-03T09:00:00.000Z", by: "check" as const, titleMatched: true, checkedAt: "2026-12-03T09:00:00.000Z" };
const DUE = BlogArticleFreshnessSchema.parse({ clockDays: 20, arm: "fixed", assignedAt: live.at, state: "due", reasons: [], dueAt: "2026-12-23T09:00:00.000Z", sweptAt: "2026-12-28T06:00:00.000Z" });

let db: FakeFirestore;
const now = () => FIGURES_NOW;
const raw = (id: string) => db.raw("brand_figures", id) as unknown as BrandFigure;
const hub = () => blogHubOf(db.raw(PLANS, "plan_1") as unknown as ContentPlan)!;

function seedArticle(blog: Partial<BlogArticleMeta> = { ownFigures: STATED }, over: Partial<ContentNode> = {}): ContentPlan {
  const plan = ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_acme", workspaceId: "ws_1", name: "Online booking",
    strategy: { objective: "brand_visibility", hubUrl: live.url }, scope: { spark: "People want to book online." }, knowledge: { proofAssets: [] }, topology: { hubChannel: "blog" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: "blog", role: "Hub", position: { x: 0, y: 0 }, body: BODY, status: "generated", blog: { ...BlogArticleMetaSchema.parse({ metaTitle: "Booking" }), ...blog }, ...over }], edges: [] },
    blog: BlogBriefSchema.parse({ primaryQuestion: "Do clinics need online booking?", publisherName: "Acme" }), createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z",
  });
  db.seed(PLANS, plan.id, plan as unknown as Record<string, unknown>);
  return plan;
}

beforeEach(() => {
  db = new FakeFirestore();
  db.seed("tenants", "ten_acme", madeUpBrand("Acme"));
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_acme", name: "Acme" });
  db.seed("product_connections", ACME_APP, acmeApp() as unknown as Record<string, unknown>);
  for (const s of ["BRAND_FIGURES_ENABLED", "CREATE_BLOG_CITABLE_ENABLED", "BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED", "BLOG_REFRESH_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const newerMonth = () => {
  db.seed("brand_figures", NOV, { ...raw(NOV), status: "replaced", replacedBy: DEC } as unknown as Record<string, unknown>);
  seedFigure(db, { id: DEC, value: 1502, period: { from: "2026-12-01", to: "2026-12-31" }, approvedAt: "2027-01-04T09:00:00.000Z" });
};

describe("a figure's list of articles", () => {
  const listed = (id = NOV) => raw(id).articles.map((a) => [a.ref, a.title]);
  const article = (body: string, ownFigures = STATED) => ({ body, blog: BlogArticleMetaSchema.parse({ ownFigures }) });

  it("has an article while its words state the figure, once, under its name now", async () => {
    seedFigure(db);
    const plan = seedArticle();
    await keepArticleFigures(ACME, { plan, before: null, after: article(BODY) }, { db, now });
    await keepArticleFigures(ACME, { plan: { ...plan, name: "Booking online" }, before: article(BODY), after: article(BODY) }, { db, now });
    expect(raw(NOV).articles).toEqual([{ ref: "ws_1/plan_1", title: "Booking online", at: FIGURES_NOW.toISOString() }]);
    // Its record still names the figure, but a person took the words out.
    await keepArticleFigures(ACME, { plan, before: article(BODY), after: article("Nothing now.") }, { db, now });
    expect(listed()).toEqual([]);
  });

  it("loses a deleted one, keeps the newest 50, and is never another brand's to change", async () => {
    seedFigure(db, { articles: Array.from({ length: 50 }, (_, i) => ({ ref: `ws_1/p${i}`, title: "T", at: "2026-12-01T09:00:00.000Z" })) });
    const plan = seedArticle();
    await keepArticleFigures(OTHER, { plan, before: null, after: article(BODY) }, { db, now });
    expect(raw(NOV).articles).toHaveLength(50);
    await keepArticleFigures(ACME, { plan, before: null, after: article(BODY) }, { db, now });
    expect(listed()).toHaveLength(50);
    expect(listed().at(-1)).toEqual(["ws_1/plan_1", "Online booking"]);
    await keepArticleFigures(ACME, { plan, before: article(BODY), after: null }, { db, now });
    expect(listed().at(-1)![0]).toBe("ws_1/p49");
  });

  it("never fails the article it is for", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = { collection: () => ({ doc: () => ({}) }), runTransaction: async () => { throw new Error("down"); } } as unknown as FirestoreLike;
    await keepArticleFigures(ACME, { plan: seedArticle(), before: null, after: article(BODY) }, { db: broken, now });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("follows an article as it is written and written again", async () => {
    seedFigure(db);
    const plan = seedArticle({}, { body: "", status: "empty" });
    const write = (body: string, ownFigures?: typeof STATED) =>
      fillPlanNode(ACME, { workspace: WS, plan: { ...plan, graph: { ...plan.graph, nodes: [hub()] } }, nodeId: "hub" }, {
        db, preferences: async () => [], loadMap: async () => null,
        generate: (async () => ({ body, placeholderValues: {}, status: "generated", warnings: [], format: "blog", blog: BlogArticleMetaSchema.parse({ ...(ownFigures ? { ownFigures } : {}) }) })) as never,
      });
    expect(await write(BODY, STATED)).toMatchObject({ ok: true, node: { blog: { ownFigures: STATED } } });
    expect(listed()).toEqual([["ws_1/plan_1", "Online booking"]]);
    expect(await write("# Again\n\nWith no figure.")).toMatchObject({ ok: true });
    expect(hub().blog).not.toHaveProperty("ownFigures");
    expect(listed()).toEqual([]);
  });
});

describe("deleting a programme", () => {
  it("takes its articles off every figure, and nobody else's", async () => {
    const at = "2026-12-01T09:00:00.000Z";
    const of = (...refs: string[]) => refs.map((ref) => ({ ref, title: "Booking", at }));
    seedFigure(db, { articles: of("ws_1/plan_1", "ws_10/plan_1", "ws_1/plan_2") });
    seedFigure(db, { id: DEC, status: "withdrawn", articles: of("ws_1/plan_3") });
    db.seed("brand_figures", "bfg_theirs", { ...approvedFigure({ id: "bfg_theirs", tenantId: "ten_other", articles: of("ws_1/plan_1") }) } as unknown as Record<string, unknown>);
    await forgetWorkspaceArticles(ACME, "ws_1", { db, now });
    expect(raw(NOV).articles.map((a) => a.ref)).toEqual(["ws_10/plan_1"]);
    expect(raw(DEC).articles).toEqual([]);
    expect(raw("bfg_theirs").articles).toHaveLength(1);
    // The programme goes all the same when they can't be read.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await forgetWorkspaceArticles(ACME, "ws_1", { db: { collection: () => { throw new Error("down"); } } as unknown as FirestoreLike, now });
    expect(console.warn).toHaveBeenCalled();
  });
});

describe("its fact check", () => {
  const check = async (o: { answer?: string } = {}) => {
    const generate = vi.fn(async (_prompt: string) => o.answer ?? "OK");
    const plan = db.raw(PLANS, "plan_1") as unknown as ContentPlan;
    const r = await checkPlanBlogFacts(ACME, { workspace: WS, plan, nodeId: "hub" }, { db, generate, retrieve: (async () => ({ formatted: "", chunks: [] })) as never, now });
    return { r, prompt: String(generate.mock.calls[0]?.[0] ?? "") };
  };

  it("counts a figure the brand stands by as its own material, whatever its age, and the switch off", async () => {
    seedFigure(db, { status: "replaced", period: { from: "2025-11-01", to: "2025-11-30" } });
    seedArticle();
    vi.stubEnv("BRAND_FIGURES_ENABLED", "false");
    const { r, prompt } = await check();
    expect(prompt).toContain("The brand's own figures, counted from its product and approved by its team:\n1,437 clinics took a booking");
    expect(r).toMatchObject({ ok: true, node: { blog: { unsupportedFigures: [], ownFigures: STATED } } });
  });

  it("lists a withdrawn one's number to check, and lets it go once its sentences are out", async () => {
    seedFigure(db, { articles: [{ ref: "ws_1/plan_1", title: "Online booking", at: "2026-12-20T09:00:00.000Z" }] });
    seedArticle();
    await withdrawFigure(ACME, ACME_APP, NOV, { db, now });
    const flagged = await check();
    expect(flagged.prompt).not.toContain("The brand's own figures, counted");
    expect(flagged.r).toMatchObject({ ok: true, node: { blog: { unsupportedFigures: [expect.stringContaining("1,437")], ownFigures: STATED } } });
    const fixed = await check({ answer: [`OLD: ${SAID}`, "NEW: delete", "WHY: not given", "OLD: Of those 1,437 clinics, most used", "NEW: Most used", "WHY: not given"].join("\n") });
    expect(fixed.r).toMatchObject({ ok: true, corrected: 2 });
    expect(hub().body).not.toContain("1,437");
    expect(hub().blog).not.toHaveProperty("ownFigures");
    expect(raw(NOV).articles).toEqual([]);
  });

  it("says it couldn't run when they can't be read, rather than list approved numbers", async () => {
    seedFigure(db);
    seedArticle();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const open = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name) => {
      if (name === "brand_figures") throw new Error("down");
      return open(name);
    });
    const { r, prompt } = await check();
    expect(r).toEqual({ ok: false, status: 502, error: "check_unavailable" });
    expect(prompt).toBe("");
  });

  it("still lists an approved number typed about something else, and one an edit left beside the wrong words", async () => {
    seedFigure(db);
    seedArticle({ ownFigures: STATED }, { body: BODY.replace("Few called.", "Our rival has 1,437 staff.") });
    const { r } = await check();
    expect(r).toMatchObject({ ok: true, node: { blog: { unsupportedFigures: [expect.stringContaining("1,437")] } } });
  });

  it("reads as before for an article that states none", async () => {
    seedFigure(db);
    seedArticle({});
    const { prompt } = await check();
    expect(prompt).not.toContain("own figures, counted");
    expect(hub().blog).not.toHaveProperty("ownFigures");
  });
});

describe("its refresh review", () => {
  const generate = vi.fn(async (_prompt: string) => JSON.stringify({ changes: [] }));
  const deps = (over: Partial<ReviewDeps> = {}): ReviewDeps => ({
    db, now, usage: NO_USAGE, brand: async () => ({ name: "Acme", sites: ["acme.example"] }), checkLink: async () => "ok", fetchPage: async () => null,
    research: async (input) => ({ brief: input.plan.blog, searched: true, found: { questions: 0, links: 0, facts: 0, sources: 0, verifiedSources: 0 } }) as never,
    openQuestions: async () => [], retrieve: async () => null, pageSearches: async () => ({ rows: [], note: null }), generate, ...over,
  });
  async function review(over: Partial<ReviewDeps> = {}): Promise<ArticleReviewDoc> {
    const plan = db.raw(PLANS, "plan_1") as unknown as ContentPlan;
    await startReview(ACME, { plan, by: "person" }, deps(over));
    let r: ArticleReviewDoc | null = null;
    for (let i = 0; i < 6; i++) r = (await advanceReview(ACME, "plan_1", { deadlineMs: Date.now() + 60_000 }, deps(over))) ?? r;
    return r!;
  }
  const apply = (ids: string[]) => applyReview(ACME, { workspace: WS, planId: "plan_1", ids }, { db, now });
  beforeEach(() => generate.mockClear());

  it("swaps in a newer month everywhere, with no model, and Restore brings the old one back", async () => {
    seedFigure(db, { articles: [{ ref: "ws_1/plan_1", title: "Online booking", at: "2026-12-20T09:00:00.000Z" }] });
    seedArticle({ ownFigures: STATED, live });
    newerMonth();
    const r = await review({ checkLink: async (url) => (url.includes("gone") ? "dead" : "ok") });
    expect(generate).not.toHaveBeenCalled();
    // The figure first, then the link in one of its sentences: both still fit when both are applied.
    expect(r.proposals.map((p) => [p.id, p.kind, p.also?.length ?? 0, p.real, p.ticked])).toEqual([["p1", "own_newer", 1, true, true], ["p2", "dead_source", 0, false, true]]);
    expect(evidenceLine(r.evidence.find((e) => e.kind === "own_figure")!)).toBe("Your figures: 1,502 clinics took a booking in December 2026, approved since this article was written");
    expect(await apply(["p1", "p2"])).toMatchObject({ ok: true, applied: 2, skipped: 0, real: true });
    expect(hub().body).toContain("Most do. 1,502 clinics took a booking (Acme's own data, December 2026). Few called.");
    expect(hub().body).toContain("- Of those 1,502 clinics, most used the web form.");
    expect(hub().body).not.toContain("1,437");
    expect(hub().blog!.ownFigures).toEqual(inOne(DEC, "1,502", "December 2026", [
      { text: "1,502 clinics took a booking (Acme's own data, December 2026).", source: STATED.lines[0]!.source },
      { text: "Of those 1,502 clinics, most used the web form.", source: "Of those {{F1}} clinics, most used the web form." },
    ]));
    expect([raw(NOV).articles, raw(DEC).articles.map((a) => a.ref)]).toEqual([[], ["ws_1/plan_1"]]);

    expect((await readVersions(ACME, "plan_1", { db }))!.versions[0]!.ownFigures).toEqual(STATED);
    expect(await restoreVersion(ACME, { plan: db.raw(PLANS, "plan_1") as unknown as ContentPlan, nodeId: "hub", n: 1 }, { db, now })).toMatchObject({ ok: true });
    expect(hub().blog!.ownFigures).toEqual(STATED);
    expect([raw(NOV).articles.length, raw(DEC).articles.length]).toEqual([1, 0]);
  });

  it("takes a withdrawn one out, sentence by sentence", async () => {
    seedFigure(db, { articles: [{ ref: "ws_1/plan_1", title: "Online booking", at: "2026-12-20T09:00:00.000Z" }] });
    seedArticle({ ownFigures: STATED, live });
    await withdrawFigure(ACME, ACME_APP, NOV, { db, now });
    const r = await review();
    expect(r.proposals).toMatchObject([{ kind: "own_withdrawn", old: SAID, new: "", also: [{ new: "" }] }]);
    expect(evidenceLine(r.evidence[0]!)).toBe("Your figures: 1,437 clinics took a booking in November 2026, withdrawn by your team");
    expect(await apply(["p1"])).toMatchObject({ ok: true, applied: 1 });
    expect(hub().body).toMatch(/^# Do clinics need online booking\?\n\nMost do\. Few called\.\n\n## What does it take\?\n\ndetail0/);
    expect(hub().blog).not.toHaveProperty("ownFigures");
    expect(raw(NOV).articles).toEqual([]);
  });

  it("makes every one of a figure's changes or none, and never beside a change of the model's to the same words", async () => {
    seedFigure(db);
    const plan = seedArticle({ ownFigures: STATED, live });
    newerMonth();
    generate.mockResolvedValueOnce(JSON.stringify({ changes: [{ kind: "product_fact", old: "Most do. 1,437 clinics took a booking", new: "Most do now. 1,437 clinics took a booking", after: null, evidence: ["e2"], why: "x" }, { kind: "product_fact", old: "Few called.", new: "Few of them called.", after: null, evidence: ["e2"], why: "x" }] }));
    const r = await review({ retrieve: (async () => ({ formatted: "", chunks: [{ content: "Clinics can take calls too.", sourceUri: "", title: "Calls", heading: "" }] })) as never });
    expect(String(generate.mock.calls[0]![0])).not.toContain("own_figure");
    expect(r.proposals.map((p) => [p.kind, p.old])).toEqual([["own_newer", SAID], ["product_fact", "Few called."]]);
    // A person changed one of the two places since: the number is never half changed.
    const edited = hub().body.replace("Of those 1,437 clinics", "Of the 1,437 clinics");
    db.seed(PLANS, "plan_1", { ...plan, graph: { ...plan.graph, nodes: [{ ...hub(), body: edited }] } } as unknown as Record<string, unknown>);
    expect(await apply(["p1", "p2"])).toMatchObject({ ok: true, applied: 1, skipped: 1 });
    expect(hub().body).toContain(SAID);
    expect(hub().blog!.ownFigures).toEqual(STATED);
    // They ticked it, so it isn't dismissed: the next review looks at it again.
    expect((db.raw("article_reviews", "ar_plan_1") as unknown as ArticleReviewDoc).dismissed).toEqual([]);
  });

  it("waits for a person when code can't change a figure, though nothing else was found, and Done starts the clock again", async () => {
    seedFigure(db);
    const said = "Back in November, 1,437 clinics took a booking (Acme's own data, November 2026).";
    seedArticle({ ownFigures: inOne(NOV, "1,437", "November 2026", [{ text: said, source: "Back in November, {{F1}} clinics took a booking{{F1:note}}." }]), live, dates: { published: { at: "2026-12-03", source: "page" } }, freshness: DUE }, { body: BODY.replace(SAID, said).replace(ITEM, "Most used the web form.") });
    newerMonth();
    const r = await review();
    const byHand = changeByHandSaid("1,437 clinics took a booking in November 2026", false);
    expect(r).toMatchObject({ state: "ready", proposals: [], byHand: [byHand] });
    expect(r.notes).not.toContain(byHand);
    expect(await apply([])).toMatchObject({ ok: false });
    expect(await dismissReview(ACME, { workspaceId: "ws_1", planId: "plan_1" }, { db, now })).toMatchObject({ ok: true, review: { state: "dismissed" } });
    expect(hub().body).toContain(said);
    expect(hub().blog!.freshness).toMatchObject({ state: "fresh", checkedAt: FIGURES_NOW.toISOString() });
    // The next one looks again, and starts with nothing to say.
    await startReview(ACME, { plan: db.raw(PLANS, "plan_1") as unknown as ContentPlan, by: "person" }, deps());
    expect(db.raw("article_reviews", "ar_plan_1")).toMatchObject({ state: "running", byHand: [] });
  });

  it("never applies a figure the team has decided about since the review", async () => {
    seedFigure(db);
    seedArticle({ ownFigures: STATED, live });
    newerMonth();
    await review();
    const ready = db.raw("article_reviews", "ar_plan_1")!;
    const again = () => db.seed("article_reviews", "ar_plan_1", ready);
    // Withdrawn, replaced by a newer one still, or approved again with another number.
    for (const now of [{ status: "withdrawn" }, { status: "replaced" }, { value: 1510 }]) {
      const dec = raw(DEC);
      db.seed("brand_figures", DEC, { ...dec, ...now } as unknown as Record<string, unknown>);
      again();
      expect(await apply(["p1"])).toEqual({ ok: false, status: 409, error: "nothing_fits" });
      db.seed("brand_figures", DEC, dec as unknown as Record<string, unknown>);
    }
    // Nor one nobody could check just now.
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const open = db.collection.bind(db);
    const down = vi.spyOn(db, "collection").mockImplementation((name) => {
      if (name === "brand_figures") throw new Error("down");
      return open(name);
    });
    again();
    expect(await apply(["p1"])).toMatchObject({ ok: false, error: "nothing_fits" });
    down.mockRestore();
    expect(hub().body).toBe(BODY);
    again();
    expect(await apply(["p1"])).toMatchObject({ ok: true, applied: 1, skipped: 0 });
  });

  it("never takes out one the team approved again since", async () => {
    seedFigure(db);
    seedArticle({ ownFigures: STATED, live });
    await withdrawFigure(ACME, ACME_APP, NOV, { db, now });
    expect((await review()).proposals.map((p) => p.kind)).toEqual(["own_withdrawn"]);
    db.seed("brand_figures", NOV, { ...raw(NOV), status: "approved" } as unknown as Record<string, unknown>);
    expect(await apply(["p1"])).toMatchObject({ ok: false, error: "nothing_fits" });
    expect(hub().body).toBe(BODY);
  });

  it("is never left out because the review found a lot before it", async () => {
    seedFigure(db);
    const links = Array.from({ length: 60 }, (_, i) => `[Guide ${i}](https://gone.example.com/${i})`);
    seedArticle({ ownFigures: STATED, live }, { body: `${BODY}\n\n${links.join("\n\n")}` });
    newerMonth();
    const r = await review({ checkLink: async () => "dead" });
    expect(r.evidence.filter((e) => e.kind === "own_figure")).toHaveLength(1);
    expect(r.proposals[0]!.kind).toBe("own_newer");
  });

  it("names the same number said about something else, and leaves it", async () => {
    seedFigure(db, { value: 24 });
    const body = "We answer within 24 hours.\n\n24 clinics took a booking (Acme's own data, November 2026).";
    const blog = BlogArticleMetaSchema.parse({ ownFigures: inOne(NOV, "24", "November 2026", [{ text: "24 clinics took a booking (Acme's own data, November 2026).", source: "{{F1}} clinics took a booking{{F1:note}}." }]) });
    newerMonth();
    const got = await ownFigureEvidence(ACME, { body, blog }, { db, now });
    expect(got.evidence.map((e) => e.figure!.swaps.length)).toEqual([1]);
    expect(got.notes).toEqual([alsoSaid("24", ["We answer within 24 hours."]), sizeSaid("24", "1,502")]);
    expect(got.notes[0]).toBe("“24” is also in words this review leaves as they are. If you apply the change to your figure, check them: “We answer within 24 hours.”");
  });

  it("says which figure beside it has no newer month yet, so approving that one is the way out", async () => {
    seedFigure(db);
    newerMonth();
    seedFigure(db, { id: "bfg_shared_nov", event: "report_shared", label: "Report shared", words: "reports were shared", value: 1204, thing: null, thingKind: null });
    const text = ["In November 2026, 1,437 clinics took a booking (Acme's own data).", "Between them they shared 1,204 reports."];
    const ownFigures: OwnStated = {
      figures: [...STATED.figures, { id: "bfg_shared_nov", said: "1,204", dates: "November 2026", ref: "F2" }],
      lines: [{ text: text[0]!, source: "In {{F1:period}}, {{F1}} clinics took a booking{{F1:note}}." }, { text: text[1]!, source: "Between them they shared {{F2}} reports." }],
    };
    const got = await ownFigureEvidence(ACME, { body: text.join(" "), blog: BlogArticleMetaSchema.parse({ ownFigures }) }, { db, now });
    expect(got).toEqual({ evidence: [], notes: [], byHand: [besideOlderSaid("1,437 clinics took a booking in November 2026", "1,204 reports were shared in November 2026")] });
  });

  it("says so when a person must change it, or the figures can't be read, and is silent when nothing moved", async () => {
    seedFigure(db);
    expect(await ownFigureEvidence(ACME, { body: BODY, blog: BlogArticleMetaSchema.parse({ ownFigures: STATED }) }, { db, now })).toEqual({ evidence: [], byHand: [], notes: [] });
    const title = "## Why 1,437 clinics book online";
    const heading = { body: `${title}\n\nThey like it.`, blog: BlogArticleMetaSchema.parse({ ownFigures: inOne(NOV, "1,437", "November 2026", [{ text: title, source: "## Why {{F1}} clinics book online" }]) }) };
    await withdrawFigure(ACME, ACME_APP, NOV, { db, now });
    expect(await ownFigureEvidence(ACME, heading, { db, now })).toEqual({ evidence: [], byHand: [changeByHandSaid("1,437 clinics took a booking in November 2026", true)], notes: [] });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const down = { collection: () => { throw new Error("down"); } } as unknown as FirestoreLike;
    expect(await ownFigureEvidence(ACME, heading, { db: down, now })).toEqual({ evidence: [], byHand: [], notes: [OWN_FIGURES_UNREAD] });
    // Off, or an article that states none: nothing is read.
    expect(await ownFigureEvidence(ACME, { body: BODY, blog: BlogArticleMetaSchema.parse({}) }, { db: down, now })).toEqual({ evidence: [], byHand: [], notes: [] });
    vi.stubEnv("BRAND_FIGURES_ENABLED", "");
    expect(await ownFigureEvidence(ACME, heading, { db: down, now })).toEqual({ evidence: [], byHand: [], notes: [] });
  });

  it("moves two of one sentence in one change, and applies both or neither", async () => {
    seedFigure(db);
    newerMonth();
    seedFigure(db, { id: "bfg_shared_nov", event: "report_shared", label: "Report shared", words: "clinics shared a report", value: 1204, status: "replaced" });
    seedFigure(db, { id: "bfg_shared_dec", event: "report_shared", label: "Report shared", words: "clinics shared a report", value: 1310, period: approvedFigure({ period: { from: "2026-12-01", to: "2026-12-31" } }).period });
    const text = "1,437 clinics took a booking and 1,204 clinics shared a report (Acme's own data, November 2026).";
    const ownFigures: OwnStated = {
      figures: [...STATED.figures, { id: "bfg_shared_nov", said: "1,204", dates: "November 2026", ref: "F2" }],
      lines: [{ text, source: "{{F1}} clinics took a booking and {{F2}} clinics shared a report{{F1,F2:note}}." }],
    };
    const next = "1,502 clinics took a booking and 1,310 clinics shared a report (Acme's own data, December 2026).";
    seedArticle({ ownFigures, live }, { body: BODY.replace(SAID, text).replace(ITEM, "Most used the web form.") });
    const r = await review();
    expect(r.byHand ?? []).toEqual([]);
    expect(r.proposals).toMatchObject([{ id: "p1", kind: "own_newer", old: text, new: next, why: "Your team approved newer counts" }]);
    expect(evidenceLine(r.evidence[0]!)).toBe("Your figures: 1,502 clinics took a booking in December 2026; 1,310 clinics shared a report in December 2026, approved since this article was written");
    // One of the two withdrawn since: neither goes in.
    const ready = db.raw("article_reviews", "ar_plan_1")!;
    const shared = raw("bfg_shared_dec");
    db.seed("brand_figures", "bfg_shared_dec", { ...shared, status: "withdrawn" } as unknown as Record<string, unknown>);
    expect(await apply(["p1"])).toMatchObject({ ok: false, error: "nothing_fits" });
    db.seed("brand_figures", "bfg_shared_dec", shared as unknown as Record<string, unknown>);
    db.seed("article_reviews", "ar_plan_1", ready);
    expect(await apply(["p1"])).toMatchObject({ ok: true, applied: 1 });
    expect(hub().body).toContain(next);
    expect(hub().blog!.ownFigures!.figures.map((f) => [f.id, f.said])).toEqual([[DEC, "1,502"], ["bfg_shared_dec", "1,310"]]);
    expect(raw("bfg_shared_dec").articles.map((a) => a.ref)).toEqual(["ws_1/plan_1"]);
  });

  it.each([true, false])("counts a figure as done once a person changed it as asked, for the review, the check and its list (facts checked since: %s)", async (checked) => {
    seedFigure(db, { articles: [{ ref: "ws_1/plan_1", title: "Online booking", at: "2026-12-20T09:00:00.000Z" }] });
    const said = "Back in November, 1,437 clinics took a booking (Acme's own data, November 2026).";
    const ownFigures = inOne(NOV, "1,437", "November 2026", [{ text: said, source: "Back in November, {{F1}} clinics took a booking{{F1:note}}." }]);
    const plan = seedArticle({ ownFigures, live }, { body: BODY.replace(SAID, said).replace(ITEM, "Most used the web form.") });
    newerMonth();
    expect((await review()).byHand).toEqual([changeByHandSaid("1,437 clinics took a booking in November 2026", false)]);
    const before = hub();
    const mine = "In December, 1,502 clinics took a booking (Acme's own data, December 2026).";
    // The open page saves the words, with its own copy of the record.
    db.seed(PLANS, "plan_1", { ...plan, graph: { ...plan.graph, nodes: [{ ...before, body: before.body.replace(said, mine) }] } } as unknown as Record<string, unknown>);
    await keepArticleFigures(ACME, { plan, before, after: hub() }, { db, now });
    expect([raw(NOV).articles, raw(DEC).articles.map((a) => a.ref)]).toEqual([[], ["ws_1/plan_1"]]);
    await dismissReview(ACME, { workspaceId: "ws_1", planId: "plan_1" }, { db, now });
    expect(await review()).toMatchObject({ byHand: [], proposals: [] });
    // Its check knows the new number, and keeps the record.
    const generateCheck = vi.fn(async (_prompt: string) => "OK");
    if (checked) {
      const r = await checkPlanBlogFacts(ACME, { workspace: WS, plan: db.raw(PLANS, "plan_1") as unknown as ContentPlan, nodeId: "hub" }, { db, generate: generateCheck, retrieve: (async () => ({ formatted: "", chunks: [] })) as never, now });
      expect(String(generateCheck.mock.calls[0]![0])).toContain("approved by its team:\n1,502 clinics took a booking");
      expect(r).toMatchObject({ ok: true, node: { blog: { unsupportedFigures: [], ownFigures: { figures: [{ id: DEC, said: "1,502" }] } } } });
    }
    // Withdrawn next: it is that month's figure the review asks about.
    await withdrawFigure(ACME, ACME_APP, DEC, { db, now });
    await dismissReview(ACME, { workspaceId: "ws_1", planId: "plan_1" }, { db, now });
    expect((await review()).proposals).toMatchObject([{ kind: "own_withdrawn", old: mine, new: "", reads: "Most do. Few called." }]);
  });
});
