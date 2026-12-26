import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closePick } from "@/lib/autopilot/adminApi";
import { addLearned, learnedLine, listLearned } from "@/lib/autopilot/learned";
import { saveBrandMap } from "@/lib/brandMap/store";
import { withDerivedFacts } from "@/lib/content/blog/pageRow";
import { sampleHub, samplePlan } from "@/lib/content/blog/testing/samplePlan";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { NextUpPick } from "@/lib/types/autopilot";
import { BrandMapDecidedSchema } from "@/lib/types/brandMap";
import { BrandMapPageFactsSchema } from "@/lib/types/brandMapPage";
import { BlogArticleMetaSchema, BlogBriefSchema } from "@/lib/types/contentPlan";
import { COMBINED_REASON, ContentPlanSchema, type ContentPlan } from "@/lib/types/contentStrategy";
import { entryFromRequest, markCombined } from "./adminApi";
import { entriesNow, skipsNow, slotNow, slotsInNextUp, startRefreshFor } from "./entryActions";
import { roadmapCandidates } from "./nextUp";
import { approvePlan, saveMadePlan } from "./store";

/** From plan to article: where each plan entry stands, and Start refresh and Done from the plan or from Next up. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "u2", role: "admin" };
const NOW = new Date("2026-12-21T12:00:00.000Z");
const PLANS = "workspaces/ws1/content_plans";

const DECIDED = BrandMapDecidedSchema.parse({
  identity: { name: "Acme Physio" },
  subjects: [
    {
      id: "sub_aaaaaa01",
      name: "Runner's knee",
      questions: [
        { id: "q_aaaaaa01", text: "How long does runner's knee take to heal?", intent: "how_to" },
        { id: "q_aaaaaa02", text: "How long is recovery from runner's knee?", intent: "how_to" },
        { id: "q_aaaaaa03", text: "Is running bad for my knees after 50?", intent: "definition" },
        { id: "q_aaaaaa04", text: "Best stretches for runner's knee", intent: "how_to" },
        { id: "q_aaaaaa05", text: "Does running after 50 wear out knees?", intent: "definition" },
      ],
    },
  ],
});
const scores = { fit: 0, demand: 0, gap: 0, depth: 0, balance: 0, total: 10 };
const PLAN: ContentPlan = ContentPlanSchema.parse({
  slots: [
    { id: "slt_aaaaaa01", title: "Runner's knee recovery", questionIds: ["q_aaaaaa01", "q_aaaaaa02"], subjectIds: ["sub_aaaaaa01"], kind: "combine", pillarId: "pil_aaaaaa01", coveredBy: ["p_plan1", "p_plan2"], scores },
    { id: "slt_aaaaaa02", title: "Is running bad for my knees after 50?", questionIds: ["q_aaaaaa03", "q_aaaaaa05"], subjectIds: ["sub_aaaaaa01"], stage: "learn", pillarId: "pil_aaaaaa01", scores },
    { id: "slt_aaaaaa03", title: "Best stretches for runner's knee", questionIds: ["q_aaaaaa04"], subjectIds: ["sub_aaaaaa01"], kind: "refresh", pillarId: "pil_aaaaaa01", coveredBy: ["p_plan_3"], scores },
  ],
  pillars: [{ id: "pil_aaaaaa01", name: "Older runners" }],
  roadmap: [
    { week: "2026-W52", slotId: "slt_aaaaaa01", action: "combine" },
    { week: "2026-W52", slotId: "slt_aaaaaa02", action: "write" },
    { week: "2027-W01", slotId: "slt_aaaaaa03", action: "refresh" },
  ],
  at: "2026-12-21T09:00:00.000Z",
});

function page(id: string, over: Record<string, unknown>, tenantId = "ten_A") {
  const facts = withDerivedFacts(BrandMapPageFactsSchema.parse({ kind: "article", workspaceId: "ws1", planId: id.slice(2), title: id, state: "live", url: `https://physio.example/${id}`, liveAt: "2026-11-01T00:00:00.000Z", ...over }));
  return { ...facts, id, tenantId, fingerprint: `f_${id}`, updatedAt: "" };
}

const live = { url: "https://physio.example/p_plan_3", at: "2026-10-19T09:00:00.000Z", by: "check" as const, titleMatched: true };
function seedArticle(db: FakeFirestore, id = "plan_3", over: Record<string, unknown> = {}) {
  db.seed(PLANS, id, samplePlan({ id, blog: BlogBriefSchema.parse({ primaryQuestion: "Best stretches for runner's knee" }), ...over }, sampleHub({ status: "approved", blog: { ...BlogArticleMetaSchema.parse({}), live } })));
}

async function seeded() {
  const db = new FakeFirestore();
  await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: NOW.getTime() });
  db.seed("brand_map_pages", "p_plan1", page("p_plan1", { primaryRef: "q_aaaaaa01", title: "Runner's knee recovery" }) as never);
  // Both written for the same question: a real repeat.
  db.seed("brand_map_pages", "p_plan2", page("p_plan2", { primaryRef: "q_aaaaaa01", title: "Healing times for knee pain" }) as never);
  db.seed("brand_map_pages", "p_plan_3", page("p_plan_3", { primaryQuestion: "Stretches", title: "Best stretches for runner's knee" }) as never);
  return db;
}
async function approved(db: FakeFirestore, plan: ContentPlan = PLAN) {
  const made = await saveMadePlan(A, plan, { db });
  await approvePlan(A, { baseRev: made.ok ? made.value.rev : 0 }, { db });
}

const pick = (over: Partial<NextUpPick>): NextUpPick => ({ questionId: "q_aaaaaa03", question: "Is running bad for my knees after 50?", subjectId: "sub_aaaaaa01", subjectName: "Runner's knee", because: "Why now.", chips: [], from: "gemini", ...over });
async function seedNextUp(db: FakeFirestore, picks: NextUpPick[], ctx: TenantContext = A, more: Record<string, unknown> = {}) {
  await forTenant(ctx, db).nextUp.create(`nu_${ctx.tenantId}`, { picks, notOnMap: [], missing: [], candidates: 5, at: NOW.toISOString(), by: "person", ...more } as never);
}
const combinePick = pick({ questionId: "combine:q_aaaaaa01", question: "Runner's knee recovery", kind: "combine", slot: { id: "slt_aaaaaa01", title: "Runner's knee recovery", pillar: "Older runners", kind: "guide", stage: "learn", action: "combine", week: "2026-W52" } });
const refreshPick = pick({ questionId: "refresh:plan_3", question: "Best stretches for runner's knee", kind: "refresh", planId: "plan_3", workspaceId: "ws1" });

const SWITCHES = [
  "BRAND_MAP_ENABLED",
  "BRAND_MAP_PAGES_ENABLED",
  "BRAND_MAP_NEXT_UP_ENABLED",
  "BRAND_STRATEGY_ENABLED",
  "CONTENT_STRATEGY_ENABLED",
  "CONTENT_STRATEGY_NEXT_UP_ENABLED",
  "CONTENT_PLAN_ACTIONS_ENABLED",
  "BLOG_DATES_ENABLED",
  "BLOG_FRESHNESS_ENABLED",
  "BLOG_REFRESH_ENABLED",
];
beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

const statusOf = (r: Awaited<ReturnType<typeof entriesNow>>) => Object.fromEntries([...r.now].map(([k, v]) => [k, v.status]));

describe("where each plan entry stands", () => {
  it("reads it from the questions, the article rows and Next up: a combine, a write to do and a refresh due", async () => {
    const db = await seeded();
    await seedNextUp(db, [pick({ slot: { id: "slt_aaaaaa02", title: "Is running bad for my knees after 50?", pillar: "Older runners", kind: "guide", stage: "learn", action: "write", week: "2026-W52" } })]);
    const r = await entriesNow(A, PLAN, PLAN.roadmap, { db, now: () => NOW });
    expect(statusOf(r)).toEqual({ slt_aaaaaa01: "combine", slt_aaaaaa02: "to_write", slt_aaaaaa03: "due_refresh" });
    expect(r.now.get("slt_aaaaaa01")).toMatchObject({ pages: [{ title: "Runner's knee recovery", planId: "plan1" }, { title: "Healing times for knee pain", planId: "plan2" }] });
    expect(r.now.get("slt_aaaaaa02")).toEqual({ status: "to_write", questionId: "q_aaaaaa03" });
    expect(r.now.get("slt_aaaaaa03")).toEqual({ status: "due_refresh", article: { planId: "plan_3", workspaceId: "ws1" }, url: "https://physio.example/p_plan_3" });
    expect([...r.inNextUp]).toEqual(["slt_aaaaaa02"]);
    expect([...r.actions]).toEqual([]);
  });

  it("reads a combine whose live articles answer different questions as the refresh it is, or as live with nothing open", async () => {
    const db = await seeded();
    db.seed("brand_map_pages", "p_plan2", page("p_plan2", { primaryRef: "q_aaaaaa02", title: "Healing times for knee pain" }) as never);
    const r = await entriesNow(A, PLAN, PLAN.roadmap, { db, now: () => NOW });
    expect(r.now.get("slt_aaaaaa01")).toEqual({ status: "live", url: "https://physio.example/p_plan1" });
    expect(r.actions.get("slt_aaaaaa01")).toBe("refresh");
    // Nothing open: the page its words give, so no combine or refresh why line; both articles are its own.
    expect(r.slots.get("slt_aaaaaa01")).toEqual({ kind: "guide", coveredBy: ["p_plan1", "p_plan2"] });
    // An open question left in the slot: a refresh of its first live article.
    const wider = ContentPlanSchema.parse({ ...PLAN, slots: [{ ...PLAN.slots[0]!, questionIds: ["q_aaaaaa01", "q_aaaaaa02", "q_aaaaaa05"] }, { ...PLAN.slots[1]!, questionIds: ["q_aaaaaa03"] }, PLAN.slots[2]!] });
    const w = await entriesNow(A, wider, wider.roadmap, { db, now: () => NOW });
    expect(w.now.get("slt_aaaaaa01")).toEqual({ status: "due_refresh", article: { planId: "plan1", workspaceId: "ws1" }, url: "https://physio.example/p_plan1" });
    expect(w.actions.get("slt_aaaaaa01")).toBe("refresh");
    expect(w.slots.get("slt_aaaaaa01")).toEqual({ kind: "refresh", coveredBy: ["p_plan1", "p_plan2"] });
    // Next up's repeat check paired them by meaning: a real combine again.
    await seedNextUp(db, [], A, { repeatsLive: [{ question: "How long does runner's knee take to heal?", pages: [{ title: "a", url: null, planId: "plan1", workspaceId: "ws1" }, { title: "b", url: null, planId: "plan2", workspaceId: "ws1" }], sim: 0.96 }] });
    const paired = await entriesNow(A, wider, wider.roadmap, { db, now: () => NOW });
    expect(paired.now.get("slt_aaaaaa01")?.status).toBe("combine");
    expect(paired.actions.has("slt_aaaaaa01")).toBe(false);
    expect(paired.slots.has("slt_aaaaaa01")).toBe(false);
  });

  it("reads a combine stored on a slot about another question as that slot's own refresh, and keeps the real one", async () => {
    // A plan made before the rule: Next up's pair (both written for q_aaaaaa01) also landed on the
    // stretches slot, which holds one of them as a live article.
    const db = await seeded();
    db.seed("brand_map_pages", "p_plan_3", page("p_plan_3", { primaryRef: "q_aaaaaa04", title: "Best stretches for runner's knee" }) as never);
    await seedNextUp(db, [], A, { repeatsLive: [{ question: "How long does runner's knee take to heal?", pages: [{ title: "a", url: null, planId: "plan1", workspaceId: "ws1" }, { title: "b", url: null, planId: "plan2", workspaceId: "ws1" }], sim: 0.96 }] });
    const stored = { ...PLAN.slots[2]!, kind: "combine" as const, coveredBy: ["p_plan1", "p_plan2", "p_plan_3"] };
    const plan = ContentPlanSchema.parse({ ...PLAN, slots: [PLAN.slots[0]!, PLAN.slots[1]!, stored], roadmap: [PLAN.roadmap[0]!, PLAN.roadmap[1]!, { week: "2027-W01", slotId: "slt_aaaaaa03", action: "combine" }] });
    const r = await entriesNow(A, plan, plan.roadmap, { db, now: () => NOW });
    expect(r.now.get("slt_aaaaaa01")).toMatchObject({ status: "combine", pages: [{ planId: "plan1" }, { planId: "plan2" }] });
    expect(r.actions.has("slt_aaaaaa01")).toBe(false);
    expect(r.now.get("slt_aaaaaa03")).toEqual({ status: "live", url: "https://physio.example/p_plan_3" });
    expect(r.actions.get("slt_aaaaaa03")).toBe("refresh");
    // It reads as its own article alone, never the pair's ("Best ..." makes it a list).
    expect(r.slots.get("slt_aaaaaa03")).toEqual({ kind: "list", coveredBy: ["p_plan_3"] });
    expect(r.slots.has("slt_aaaaaa01")).toBe(false);
    // An open question left there: a refresh of the slot's own article, not of the pair.
    const wider = ContentPlanSchema.parse({ ...plan, slots: [plan.slots[0]!, { ...plan.slots[1]!, questionIds: ["q_aaaaaa03"] }, { ...stored, questionIds: ["q_aaaaaa04", "q_aaaaaa05"] }] });
    const w = await entriesNow(A, wider, wider.roadmap, { db, now: () => NOW });
    expect(w.now.get("slt_aaaaaa03")).toEqual({ status: "due_refresh", article: { planId: "plan_3", workspaceId: "ws1" }, url: "https://physio.example/p_plan_3" });
    expect(w.slots.get("slt_aaaaaa03")).toEqual({ kind: "refresh", coveredBy: ["p_plan_3"] });
  });

  it("reads a pair stored on another slot as not that slot's, even when its own article was written for other words", async () => {
    // The stretches slot's live article was written for "Stretches", not the slot's question, and
    // Next up's pair landed beside it.
    const db = await seeded();
    await seedNextUp(db, [], A, { repeatsLive: [{ question: "How long does runner's knee take to heal?", pages: [{ title: "a", url: null, planId: "plan1", workspaceId: "ws1" }, { title: "b", url: null, planId: "plan2", workspaceId: "ws1" }], sim: 0.96 }] });
    const stored = { ...PLAN.slots[2]!, kind: "combine" as const, coveredBy: ["p_plan1", "p_plan2", "p_plan_3"] };
    const plan = ContentPlanSchema.parse({ ...PLAN, slots: [PLAN.slots[0]!, PLAN.slots[1]!, stored], roadmap: [PLAN.roadmap[0]!, PLAN.roadmap[1]!, { week: "2027-W01", slotId: "slt_aaaaaa03", action: "combine" }] });
    const r = await entriesNow(A, plan, plan.roadmap, { db, now: () => NOW });
    expect(r.now.get("slt_aaaaaa03")).toEqual({ status: "live", url: "https://physio.example/p_plan_3" });
    expect(r.slots.get("slt_aaaaaa03")).toEqual({ kind: "list", coveredBy: ["p_plan_3"] });
    const wider = ContentPlanSchema.parse({ ...plan, slots: [plan.slots[0]!, { ...plan.slots[1]!, questionIds: ["q_aaaaaa03"] }, { ...stored, questionIds: ["q_aaaaaa04", "q_aaaaaa05"] }] });
    const w = await entriesNow(A, wider, wider.roadmap, { db, now: () => NOW });
    expect(w.now.get("slt_aaaaaa03")).toEqual({ status: "due_refresh", article: { planId: "plan_3", workspaceId: "ws1" }, url: "https://physio.example/p_plan_3" });
    expect(w.slots.get("slt_aaaaaa03")).toEqual({ kind: "refresh", coveredBy: ["p_plan_3"] });
  });

  it("lays what a slot reads as over it, and leaves any other slot as planned", () => {
    const slot = PLAN.slots[0]!;
    const standing = { slots: new Map([[slot.id, { kind: "refresh" as const, coveredBy: ["p_plan1"] }]]) };
    expect(slotNow(slot, standing)).toEqual({ ...slot, kind: "refresh", coveredBy: ["p_plan1"] });
    expect(slotNow(PLAN.slots[2]!, standing)).toBe(PLAN.slots[2]);
    expect(slotNow(slot, null)).toBe(slot);
  });

  it("lists only the live articles that repeat each other on a combine", async () => {
    const db = await seeded();
    db.seed("brand_map_pages", "p_plan_9", page("p_plan_9", { primaryRef: "q_aaaaaa04", title: "Stretches again" }) as never);
    const plan = ContentPlanSchema.parse({ ...PLAN, slots: [{ ...PLAN.slots[0]!, coveredBy: ["p_plan_9", "p_plan1", "p_plan2"] }, PLAN.slots[1]!, PLAN.slots[2]!] });
    const r = await entriesNow(A, plan, plan.roadmap, { db, now: () => NOW });
    expect(r.now.get("slt_aaaaaa01")).toMatchObject({ status: "combine", pages: [{ planId: "plan1" }, { planId: "plan2" }] });
  });

  it("says Writing while any of a write's questions is planned or drafted, then Live once one is answered", async () => {
    const db = await seeded();
    db.seed("brand_map_pages", "p_new", page("p_new", { primaryRef: "q_aaaaaa05", state: "planned", url: null, liveAt: null }) as never);
    expect((await entriesNow(A, PLAN, PLAN.roadmap, { db })).now.get("slt_aaaaaa02")).toEqual({ status: "writing", article: { planId: "new", workspaceId: "ws1" } });
    db.seed("brand_map_pages", "p_new", page("p_new", { primaryRef: "q_aaaaaa05", url: "https://physio.example/knees-after-50" }) as never);
    expect((await entriesNow(A, PLAN, PLAN.roadmap, { db })).now.get("slt_aaaaaa02")).toEqual({ status: "live", url: "https://physio.example/knees-after-50" });
  });

  it("says a refresh is running, then ready, from the article's own review", async () => {
    const db = await seeded();
    const review = (state: string, active: boolean) => ({ tenantId: "ten_A", planId: "plan_3", workspaceId: "ws1", nodeId: "hub", reviewId: "rv_1", by: "person", state, active }) as never;
    db.seed("article_reviews", "ar_plan_3", review("running", true));
    expect((await entriesNow(A, PLAN, PLAN.roadmap, { db })).now.get("slt_aaaaaa03")).toEqual({ status: "refresh_running", article: { planId: "plan_3", workspaceId: "ws1" } });
    db.seed("article_reviews", "ar_plan_3", review("ready", false));
    expect((await entriesNow(A, PLAN, PLAN.roadmap, { db })).now.get("slt_aaaaaa03")).toMatchObject({ status: "refresh_ready" });
    db.seed("article_reviews", "ar_plan_3", review("applied", false));
    expect((await entriesNow(A, PLAN, PLAN.roadmap, { db })).now.get("slt_aaaaaa03")).toMatchObject({ status: "due_refresh" });
  });

  it("keeps a skip for 30 days and a combine marked done for good", async () => {
    const db = await seeded();
    await addLearned(A, { kind: "skipped_pick", text: "Is running bad for my knees after 50?", questionId: "q_aaaaaa03", from: "person" }, { db, now: () => NOW });
    await addLearned(A, { kind: "skipped_pick", text: "Runner's knee recovery", reason: COMBINED_REASON, questionId: "combine:q_aaaaaa01", from: "person" }, { db, now: () => NOW });
    expect(statusOf(await entriesNow(A, PLAN, PLAN.roadmap, { db, now: () => NOW }))).toMatchObject({ slt_aaaaaa01: "combined", slt_aaaaaa02: "skipped" });
    const later = () => new Date(NOW.getTime() + 40 * 86_400_000);
    expect(statusOf(await entriesNow(A, PLAN, PLAN.roadmap, { db, now: later }))).toMatchObject({ slt_aaaaaa01: "combined", slt_aaaaaa02: "to_write" });
    const skips = await skipsNow(A, { db, now: later });
    expect([...skips.combined]).toEqual(["combine:q_aaaaaa01"]);
    expect([...skips.skipped]).toEqual(["combine:q_aaaaaa01"]);
  });

  it("says Live or gone when a combine or refresh no longer has its articles", async () => {
    const db = await seeded();
    db.seed("brand_map_pages", "p_plan2", page("p_plan2", { primaryRef: "q_aaaaaa02", state: "draft", url: null }) as never);
    db.seed("brand_map_pages", "p_plan_3", page("p_plan_3", { state: "draft", url: null }) as never);
    expect(statusOf(await entriesNow(A, PLAN, PLAN.roadmap, { db }))).toMatchObject({ slt_aaaaaa01: "live", slt_aaaaaa03: "gone" });
  });

  it("gives no status, never gone, when an entry's records can't be read", async () => {
    const db = new FakeFirestore();
    const r = await entriesNow(A, PLAN, PLAN.roadmap, { db });
    expect(r.now.size).toBe(0);
  });

  it("never reads another brand's article rows or Next up", async () => {
    const db = await seeded();
    db.seed("brand_map_pages", "p_theirs", page("p_theirs", { primaryRef: "q_aaaaaa03", url: "https://other.example/knees" }, "ten_B") as never);
    await seedNextUp(db, [pick({ slot: { id: "slt_aaaaaa02", title: "x", pillar: "y", kind: "guide", stage: "learn", action: "write", week: "2026-W52" } })], B);
    const r = await entriesNow(A, PLAN, PLAN.roadmap, { db });
    expect(r.now.get("slt_aaaaaa02")).toEqual({ status: "to_write", questionId: "q_aaaaaa03" });
    expect(r.inNextUp.size).toBe(0);
  });

  it("names the slots Next up's picks fill", () => {
    expect([...slotsInNextUp({ picks: [pick({}), combinePick] })]).toEqual(["slt_aaaaaa01"]);
    expect(slotsInNextUp(null).size).toBe(0);
  });
});

describe("Done, they're combined", () => {
  it("keeps it on the Learned list under the combine's id, takes it off Next up, and leaves another brand alone", async () => {
    const db = await seeded();
    await seedNextUp(db, [combinePick, pick({})]);
    await seedNextUp(db, [combinePick], B);
    await markCombined(A, PLAN.slots[0]!, { db });
    const rows = await listLearned(A, { db });
    expect(rows.map((e) => [e.kind, e.reason, e.questionId])).toEqual([["skipped_pick", COMBINED_REASON, "combine:q_aaaaaa01"]]);
    expect(learnedLine(rows[0]!)).toBe('Combined the live articles that answer: "Runner\'s knee recovery"');
    expect((await forTenant(A, db).nextUp.getById("nu_ten_A"))?.picks.map((p) => p.questionId)).toEqual(["q_aaaaaa03"]);
    expect((await forTenant(B, db).nextUp.getById("nu_ten_B"))?.picks).toHaveLength(1);
    expect(await listLearned(B, { db })).toEqual([]);
  });

  it("keeps the combine out of Next up's roadmap picks from then on", async () => {
    const db = await seeded();
    await markCombined(A, PLAN.slots[0]!, { db });
    const exclude = (await skipsNow(A, { db })).skipped;
    const out = await roadmapCandidates(A, PLAN, { exclude, refreshes: [] }, { db });
    expect(out.map((c) => c.questionId)).not.toContain("combine:q_aaaaaa01");
  });
});

describe("Start refresh", () => {
  const deps = (db: FakeFirestore) => ({ db, loadTenant: async () => null });

  it("starts a person's review of the article and links to it", async () => {
    const db = await seeded();
    seedArticle(db);
    const r = await startRefreshFor(A, { planId: "plan_3", workspaceId: "ws1" }, deps(db));
    expect(r).toMatchObject({ ok: true, started: true, link: expect.stringContaining("plan_3") });
    expect(await forTenant(A, db).articleReviews.getById("ar_plan_3")).toMatchObject({ by: "person", active: true });
  });

  it("says why it can't: refresh off, the month's cap, a missing article, the autopilot at work", async () => {
    const db = await seeded();
    expect(await startRefreshFor(A, { planId: "plan_3", workspaceId: "ws1" }, deps(db))).toMatchObject({ ok: false, status: 404, error: "article_gone" });
    seedArticle(db, "plan_9", { autopilot: { state: "working", runId: "run_1", at: NOW.toISOString() } });
    expect(await startRefreshFor(A, { planId: "plan_9", workspaceId: "ws1" }, deps(db))).toMatchObject({ ok: false, status: 409, error: "autopilot_running" });
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "article_refresh=0");
    expect(await startRefreshFor(A, { planId: "plan_3", workspaceId: "ws1" }, deps(db))).toMatchObject({ ok: false, status: 429, error: "monthly_limit" });
    vi.stubEnv("BLOG_REFRESH_ENABLED", "false");
    expect(await startRefreshFor(A, { planId: "plan_3", workspaceId: "ws1" }, deps(db))).toMatchObject({ ok: false, status: 503, error: "refresh_unavailable" });
  });
});

describe("the plan's entry route", () => {
  const json = async (r: Response) => ({ status: r.status, body: await r.json() });
  const deps = (db: FakeFirestore) => ({ db, loadTenant: async () => null });

  it("starts the refresh of a refresh entry's live article, read from the brand's own plan", async () => {
    const db = await seeded();
    seedArticle(db);
    await approved(db);
    const r = await json(await entryFromRequest(A, { slotId: "slt_aaaaaa03", action: "refresh" }, deps(db)));
    expect(r).toMatchObject({ status: 200, body: { ok: true, started: true, link: expect.stringContaining("plan_3") } });
  });

  it("marks a combine entry done", async () => {
    const db = await seeded();
    await approved(db);
    expect((await json(await entryFromRequest(A, { slotId: "slt_aaaaaa01", action: "combined" }, deps(db)))).status).toBe(200);
    expect((await listLearned(A, { db })).map((e) => e.questionId)).toEqual(["combine:q_aaaaaa01"]);
  });

  it("refuses bad input, a slot not on the approved plan, and the wrong action for the entry", async () => {
    const db = await seeded();
    expect(await json(await entryFromRequest(A, { slotId: "slt_aaaaaa03", action: "refresh" }, deps(db)))).toMatchObject({ status: 404, body: { error: "not_found" } });
    await approved(db);
    for (const bad of [null, { slotId: "slt_aaaaaa03" }, { slotId: "slt_aaaaaa03", action: "delete" }, { slotId: "nope", action: "refresh" }, { slotId: "slt_aaaaaa03", action: "refresh", tenantId: "ten_B" }]) {
      expect((await entryFromRequest(A, bad, deps(db))).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await json(await entryFromRequest(A, { slotId: "slt_zzzzzz09", action: "refresh" }, deps(db)))).status).toBe(404);
    expect(await json(await entryFromRequest(A, { slotId: "slt_aaaaaa02", action: "combined" }, deps(db)))).toMatchObject({ status: 409, body: { error: "not_a_combine" } });
    expect(await json(await entryFromRequest(A, { slotId: "slt_aaaaaa01", action: "refresh" }, deps(db)))).toMatchObject({ status: 409, body: { error: "not_a_refresh" } });
    db.seed("brand_map_pages", "p_plan_3", page("p_plan_3", { planId: null, workspaceId: null, kind: "site" }) as never);
    expect(await json(await entryFromRequest(A, { slotId: "slt_aaaaaa03", action: "refresh" }, deps(db)))).toMatchObject({ status: 409, body: { error: "not_written_here" } });
    expect(await listLearned(A, { db })).toEqual([]);
  });

  it("starts a refresh on a combine whose live articles turn out to answer different questions", async () => {
    const db = await seeded();
    db.seed("brand_map_pages", "p_plan2", page("p_plan2", { primaryRef: "q_aaaaaa02", title: "Healing times for knee pain" }) as never);
    await approved(db);
    // Past the combine check: it reaches the article, which isn't seeded here.
    expect(await json(await entryFromRequest(A, { slotId: "slt_aaaaaa01", action: "refresh" }, deps(db)))).toMatchObject({ status: 404, body: { error: "article_gone" } });
  });

  it("starts the refresh of the slot's own article, never the pair's, on a combine stored on a slot about another question", async () => {
    const db = await seeded();
    db.seed("brand_map_pages", "p_plan_3", page("p_plan_3", { primaryRef: "q_aaaaaa04", title: "Best stretches for runner's knee" }) as never);
    await seedNextUp(db, [], A, { repeatsLive: [{ question: "How long does runner's knee take to heal?", pages: [{ title: "a", url: null, planId: "plan1", workspaceId: "ws1" }, { title: "b", url: null, planId: "plan2", workspaceId: "ws1" }], sim: 0.96 }] });
    seedArticle(db);
    // The pair first in what the old plan stored, and an open question left on the slot.
    const stored = { ...PLAN.slots[2]!, questionIds: ["q_aaaaaa04", "q_aaaaaa05"], kind: "combine" as const, coveredBy: ["p_plan1", "p_plan2", "p_plan_3"] };
    const plan = ContentPlanSchema.parse({ ...PLAN, slots: [PLAN.slots[0]!, { ...PLAN.slots[1]!, questionIds: ["q_aaaaaa03"] }, stored], roadmap: [PLAN.roadmap[0]!, PLAN.roadmap[1]!, { week: "2027-W01", slotId: "slt_aaaaaa03", action: "combine" }] });
    await approved(db, plan);
    const r = await json(await entryFromRequest(A, { slotId: "slt_aaaaaa03", action: "refresh" }, deps(db)));
    expect(r).toMatchObject({ status: 200, body: { ok: true, started: true, link: expect.stringContaining("plan_3") } });
  });

  it("never reaches another brand's plan", async () => {
    const db = await seeded();
    await approved(db);
    expect((await entryFromRequest(B, { slotId: "slt_aaaaaa01", action: "combined" }, deps(db))).status).toBe(404);
    expect(await listLearned(A, { db })).toEqual([]);
  });

  it("is off with its switch off", async () => {
    vi.stubEnv("CONTENT_PLAN_ACTIONS_ENABLED", "false");
    const r = await entryFromRequest(A, { slotId: "slt_aaaaaa01", action: "combined" }, { db: new FakeFirestore() });
    expect(await json(r)).toEqual({ status: 503, body: { error: "content_plan_actions_disabled" } });
  });
});

describe("Start refresh and Combine on Next up's own picks", () => {
  const deps = (db: FakeFirestore) => ({ db, canUse: async () => true, loadTenant: async () => null });

  it("Start refresh on a refresh pick starts the review, sends the person to it and takes the pick off", async () => {
    const db = await seeded();
    seedArticle(db);
    await seedNextUp(db, [refreshPick, pick({})]);
    const r = await closePick(A, { questionId: "refresh:plan_3", action: "refresh" }, deps(db));
    expect(r).toMatchObject({ status: 200, body: { started: true, link: expect.stringContaining("plan_3") } });
    expect((await forTenant(A, db).nextUp.getById("nu_ten_A"))?.picks.map((p) => p.questionId)).toEqual(["q_aaaaaa03"]);
  });

  it("Done on a combine pick marks it combined, as the plan's Done does", async () => {
    const db = await seeded();
    await seedNextUp(db, [combinePick]);
    const r = await closePick(A, { questionId: "combine:q_aaaaaa01", action: "combined" }, deps(db));
    expect(r.status).toBe(200);
    expect((await listLearned(A, { db })).map((e) => [e.reason, e.questionId])).toEqual([[COMBINED_REASON, "combine:q_aaaaaa01"]]);
    expect((await forTenant(A, db).nextUp.getById("nu_ten_A"))?.picks).toEqual([]);
  });

  it("refuses a pick of the wrong kind, one not on the list, and both while the switch is off", async () => {
    const db = await seeded();
    await seedNextUp(db, [combinePick, refreshPick]);
    expect((await closePick(A, { questionId: "combine:q_aaaaaa01", action: "refresh" }, deps(db))).status).toBe(404);
    expect((await closePick(A, { questionId: "refresh:plan_3", action: "combined" }, deps(db))).status).toBe(404);
    expect((await closePick(A, { questionId: "refresh:plan_7", action: "refresh" }, deps(db))).status).toBe(404);
    vi.stubEnv("NEXT_UP_REPEATS_ENABLED", "true");
    expect((await closePick(A, { questionId: "combine:q_aaaaaa01", action: "add" }, deps(db))).status).toBe(400);
    vi.stubEnv("NEXT_UP_REPEATS_ENABLED", "false");
    vi.stubEnv("CONTENT_PLAN_ACTIONS_ENABLED", "false");
    expect((await closePick(A, { questionId: "combine:q_aaaaaa01", action: "combined" }, deps(db))).status).toBe(503);
    expect(await listLearned(A, { db })).toEqual([]);
  });
});

describe("one slot, one article", () => {
  it("passes over a write slot once any of its questions is being written, and offers it as before with the switch off", async () => {
    const db = await seeded();
    db.seed("brand_map_pages", "p_new", page("p_new", { primaryRef: "q_aaaaaa03", state: "draft", url: null, liveAt: null }) as never);
    const ids = async () => (await roadmapCandidates(A, PLAN, { exclude: new Set(), refreshes: [] }, { db })).map((c) => c.questionId);
    expect(await ids()).not.toContain("q_aaaaaa05");
    vi.stubEnv("CONTENT_PLAN_ACTIONS_ENABLED", "false");
    expect(await ids()).toContain("q_aaaaaa05");
  });
});
