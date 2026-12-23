import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { skipPick } from "@/lib/autopilot/adminApi";
import { addLearned, learnedLine } from "@/lib/autopilot/learned";
import { pickStep } from "@/lib/autopilot/draftSteps";
import { saveBrandMap } from "@/lib/brandMap/store";
import { withDerivedFacts } from "@/lib/content/blog/pageRow";
import type { Candidate } from "@/lib/nextUp/candidates";
import { pickNextUp, readNextUp, type PickDeps } from "@/lib/nextUp/pick";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { AutopilotRun, NextUpPick } from "@/lib/types/autopilot";
import { BrandMapDecidedSchema } from "@/lib/types/brandMap";
import { BrandMapPageFactsSchema } from "@/lib/types/brandMapPage";
import { ContentPlanSchema, type ContentPlan, type PickSlot } from "@/lib/types/contentStrategy";
import { freePicksOf, mixRoadmap, passedOverOf, planForNextUp, planInOrder, roadmapCandidates, skippedSlotQuestions, slotQuestionsFor } from "./nextUp";
import { approvePlan, saveMadePlan } from "./store";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const SYSTEM: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const NOW = new Date("2026-11-26T12:00:00.000Z");

const slotOf = (id: string): PickSlot => ({ id, title: `Slot ${id}`, pillar: "Get cited", kind: "guide", stage: "learn", action: "write", week: "2026-W48" });
const cand = (id: string, over: Partial<Candidate> = {}): Candidate => ({
  questionId: id,
  question: `Question ${id}?`,
  subjectId: "sub_aaaaaaaa",
  subjectName: "Share of voice",
  answered: 1,
  total: 4,
  lastArticleAt: null,
  focus: false,
  ...over,
});
const roadmapCand = (n: number) => cand(`q_rrrrrr0${n}`, { slot: slotOf(`slt_rrrrrr0${n}`) });
const freeCand = (n: number) => cand(`q_ffffff0${n}`);

const DECIDED = BrandMapDecidedSchema.parse({
  identity: { name: "Acme" },
  subjects: [
    {
      id: "sub_aaaaaa01",
      name: "Tracking",
      questions: [
        { id: "q_aaaaaa01", text: "What is AI visibility tracking?", intent: "definition" },
        { id: "q_aaaaaa02", text: "What does AI visibility tracking mean?", intent: "definition" },
        { id: "q_aaaaaa03", text: "How much does tracking cost?", intent: "pricing" },
        { id: "q_aaaaaa04", text: "How do you audit for AI search?", intent: "how_to" },
      ],
    },
  ],
});
const scores = { fit: 0, demand: 0, gap: 0, depth: 0, balance: 0, total: 10 };
const PLAN: ContentPlan = ContentPlanSchema.parse({
  slots: [
    { id: "slt_aaaaaa01", title: "AI visibility tracking, explained", questionIds: ["q_aaaaaa01", "q_aaaaaa02"], subjectIds: ["sub_aaaaaa01"], kind: "combine", pillarId: "pil_aaaaaa01", coveredBy: ["p_plan1", "p_plan2"], scores },
    { id: "slt_aaaaaa02", title: "How much does tracking cost?", questionIds: ["q_aaaaaa03"], subjectIds: ["sub_aaaaaa01"], stage: "choose", pillarId: "pil_aaaaaa01", scores },
    { id: "slt_aaaaaa03", title: "How do you audit for AI search?", questionIds: ["q_aaaaaa04"], subjectIds: ["sub_aaaaaa01"], kind: "refresh", pillarId: "pil_aaaaaa01", coveredBy: ["p_plan3"], scores },
  ],
  pillars: [{ id: "pil_aaaaaa01", name: "Measure AI visibility" }],
  roadmap: [
    { week: "2026-W48", slotId: "slt_aaaaaa01", action: "combine" },
    { week: "2026-W48", slotId: "slt_aaaaaa02", action: "write" },
    { week: "2026-W49", slotId: "slt_aaaaaa03", action: "refresh" },
  ],
  at: "2026-11-26T09:00:00.000Z",
});

function page(id: string, over: Record<string, unknown>) {
  const facts = withDerivedFacts(BrandMapPageFactsSchema.parse({ kind: "article", workspaceId: "ws1", planId: id.slice(2), title: id, state: "live", url: `https://acme.example/${id}`, liveAt: "2026-11-01T00:00:00.000Z", ...over }));
  return { ...facts, id, tenantId: "ten_A", fingerprint: `f_${id}`, updatedAt: "" };
}

async function seeded() {
  const db = new FakeFirestore();
  await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: NOW.getTime() });
  db.seed("brand_map_pages", "p_plan1", page("p_plan1", { primaryRef: "q_aaaaaa01", title: "What Is AI Search Visibility Tracking" }) as never);
  db.seed("brand_map_pages", "p_plan2", page("p_plan2", { primaryRef: "q_aaaaaa02", title: "AI visibility tracking, explained" }) as never);
  db.seed("brand_map_pages", "p_plan3", page("p_plan3", { primaryQuestion: "Running an audit", title: "Running an audit" }) as never);
  return db;
}

const SWITCHES = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BRAND_MAP_NEXT_UP_ENABLED", "BRAND_STRATEGY_ENABLED", "CONTENT_STRATEGY_ENABLED", "CONTENT_STRATEGY_NEXT_UP_ENABLED"];
beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the plan's order kept", () => {
  const combine = (n: number) => cand(`combine:q_cccccc0${n}`, { slot: { ...slotOf(`slt_cccccc0${n}`), action: "combine" }, combine: { pages: [] } });
  const refresh = (n: number) => cand(`refresh:plan${n}`, { slot: { ...slotOf(`slt_eeeeee0${n}`), action: "refresh" }, refresh: { planId: `plan${n}`, workspaceId: "ws1", reasons: [] } });

  it("takes the first entries in order, passing over a second combine and a refresh past the brand's share", () => {
    const r = planInOrder([combine(1), combine(2), refresh(1), refresh(2), roadmapCand(1), roadmapCand(2)], { take: 3, refreshShare: 1 });
    expect(r.take.map((c) => c.questionId)).toEqual(["combine:q_cccccc01", "refresh:plan1", "q_rrrrrr01"]);
    expect([...r.passed]).toEqual([
      ["combine:q_cccccc02", "one_combine"],
      ["refresh:plan2", "refresh_share"],
    ]);
    expect(planInOrder([refresh(1), roadmapCand(1)], { take: 2, refreshShare: 0 }).take.map((c) => c.questionId)).toEqual(["q_rrrrrr01"]);
  });

  it("says what was passed over before the last entry taken, in plan order, and only with a reason", () => {
    const plan = [roadmapCand(1), roadmapCand(2), combine(2), roadmapCand(3), roadmapCand(4)];
    const reasons = new Map([["q_rrrrrr01", "being_written"], ["combine:q_cccccc02", "one_combine"], ["q_rrrrrr04", "answered_live"]] as const);
    expect(passedOverOf(plan, new Set(["q_rrrrrr02", "q_rrrrrr03"]), reasons)).toEqual([
      { slotId: "slt_rrrrrr01", reason: "being_written" },
      { slotId: "slt_cccccc02", reason: "one_combine" },
    ]);
    // Nothing taken: every entry with a reason.
    expect(passedOverOf(plan, new Set(), reasons).map((p) => p.slotId)).toEqual(["slt_rrrrrr01", "slt_cccccc02", "slt_rrrrrr04"]);
  });
});

describe("3 of every 4 from the roadmap", () => {
  it("mixes three roadmap candidates to one free, each once, the rest from whichever lasts", () => {
    const mixed = mixRoadmap([1, 2, 3, 4, 5, 6].map(roadmapCand), [1, 2, 3, 4].map(freeCand), 0.75, 10);
    expect(mixed.map((c) => (c.slot ? "R" : "F")).join("")).toBe("RRRFRRRFFF");
    expect(mixRoadmap([roadmapCand(1)], [freeCand(1), roadmapCand(1), freeCand(2)], 0.75, 10).map((c) => c.questionId)).toEqual(["q_rrrrrr01", "q_ffffff01", "q_ffffff02"]);
    expect(freePicksOf(3, 0.75)).toBe(1);
  });

  it("reads the approved plan only with both switches on", async () => {
    const db = new FakeFirestore();
    const made = await saveMadePlan(A, PLAN, { db });
    await approvePlan(A, { baseRev: made.ok ? made.value.rev : 0 }, { db });
    expect((await planForNextUp(A, { db }))?.roadmap).toHaveLength(3);
    vi.stubEnv("CONTENT_STRATEGY_NEXT_UP_ENABLED", "false");
    expect(await planForNextUp(A, { db })).toBeNull();
    vi.stubEnv("CONTENT_STRATEGY_NEXT_UP_ENABLED", "true");
    vi.stubEnv("CONTENT_STRATEGY_ENABLED", "false");
    expect(await planForNextUp(A, { db })).toBeNull();
  });
});

/** Next up's repeat check found the two tracking articles repeating each other, by meaning. */
const PAIRS = [{ pages: [{ planId: "plan1" }, { planId: "plan2" }] }];

describe("the roadmap's next open entries as candidates", () => {
  it("offers a combine of the two live articles, the slot's first open question, and a refresh as an addition to its live article", async () => {
    const db = await seeded();
    const out = await roadmapCandidates(A, PLAN, { exclude: new Set(), refreshes: [], pairs: PAIRS }, { db });
    expect(out.map((c) => c.questionId)).toEqual(["combine:q_aaaaaa01", "q_aaaaaa03", "q_aaaaaa04"]);
    expect(out[0]).toMatchObject({ subjectName: "two live articles", slot: { action: "combine", pillar: "Measure AI visibility" } });
    expect(out[0]!.combine?.pages.map((p) => p.title)).toEqual(["What Is AI Search Visibility Tracking", "AI visibility tracking, explained"]);
    expect(out[1]).toMatchObject({ question: "How much does tracking cost?", subjectName: "Tracking", slot: { id: "slt_aaaaaa02", stage: "choose", action: "write" } });
    expect(out[2]!.closeTo).toMatchObject({ planId: "plan3", title: "Running an audit" });
  });

  it("skips the whole slot when any of its picks was skipped: never offering it again through its next question", async () => {
    const db = await seeded();
    const two = ContentPlanSchema.parse({ ...PLAN, slots: [{ id: "slt_cccccc01", title: "Costs and audits", questionIds: ["q_aaaaaa03", "q_aaaaaa04"], subjectIds: ["sub_aaaaaa01"], scores }], roadmap: [{ week: "2026-W48", slotId: "slt_cccccc01", action: "write" }] });
    expect((await roadmapCandidates(A, two, { exclude: new Set(), refreshes: [] }, { db })).map((c) => c.questionId)).toEqual(["q_aaaaaa03"]);
    expect(await roadmapCandidates(A, two, { exclude: new Set(["q_aaaaaa03"]), refreshes: [] }, { db })).toEqual([]);
    expect([...skippedSlotQuestions(two, new Set(["q_aaaaaa03"]))]).toEqual(["q_aaaaaa03", "q_aaaaaa04"]);
  });

  it("never offers a refresh someone skipped as an addition to its live article instead", async () => {
    const db = await seeded();
    const out = await roadmapCandidates(A, PLAN, { exclude: new Set(["refresh:plan3"]), refreshes: [], pairs: PAIRS }, { db });
    expect(out.map((c) => c.questionId)).toEqual(["combine:q_aaaaaa01", "q_aaaaaa03"]);
  });

  it("reads a combine whose live articles don't repeat each other as the refresh it is", async () => {
    const db = await seeded();
    // Nothing pairs the two articles, written for different questions: no combine, and with both
    // questions answered there is nothing to add to either.
    expect((await roadmapCandidates(A, PLAN, { exclude: new Set(), refreshes: [] }, { db })).map((c) => c.questionId)).toEqual(["q_aaaaaa03", "q_aaaaaa04"]);
    // With a question still open in the slot, it is offered as an addition to the slot's live article.
    const wider = ContentPlanSchema.parse({ ...PLAN, slots: [{ ...PLAN.slots[0]!, questionIds: ["q_aaaaaa01", "q_aaaaaa02", "q_aaaaaa03"] }, ...PLAN.slots.slice(1)] });
    const out = await roadmapCandidates(A, wider, { exclude: new Set(), refreshes: [] }, { db });
    expect(out[0]).toMatchObject({ questionId: "q_aaaaaa03", slot: { id: "slt_aaaaaa01", action: "refresh" }, closeTo: { planId: "plan1" } });
    expect(out.some((c) => c.combine)).toBe(false);
  });

  it("never combines a pair on a slot about another question, and refreshes that slot's own article", async () => {
    // A plan made before the rule: the tracking pair also landed on the audit slot, which holds
    // its own live article.
    const db = await seeded();
    db.seed("brand_map_pages", "p_plan3", page("p_plan3", { primaryRef: "q_aaaaaa04", title: "Running an audit" }) as never);
    const pairs = [{ question: "What is AI visibility tracking?", pages: PAIRS[0]!.pages }];
    const stored = ContentPlanSchema.parse({ ...PLAN, slots: [PLAN.slots[0]!, PLAN.slots[1]!, { ...PLAN.slots[2]!, kind: "combine", coveredBy: ["p_plan1", "p_plan2", "p_plan3"] }], roadmap: [PLAN.roadmap[0]!, PLAN.roadmap[1]!, { week: "2026-W49", slotId: "slt_aaaaaa03", action: "combine" }] });
    const due = (n: number) => cand(`refresh:plan${n}`, { refresh: { planId: `plan${n}`, workspaceId: "ws1", reasons: [] }, subjectName: "a live article" });
    const out = await roadmapCandidates(A, stored, { exclude: new Set(), refreshes: [due(1), due(3)], pairs }, { db });
    expect(out.map((c) => [c.questionId, c.slot?.id, c.slot?.action])).toEqual([
      ["combine:q_aaaaaa01", "slt_aaaaaa01", "combine"],
      ["q_aaaaaa03", "slt_aaaaaa02", "write"],
      ["refresh:plan3", "slt_aaaaaa03", "refresh"],
    ]);
    // Its own article written for other words: still that one, never the pair's.
    db.seed("brand_map_pages", "p_plan3", page("p_plan3", { primaryRef: null, primaryQuestion: "How do I run one?", title: "Running an audit" }) as never);
    const other = await roadmapCandidates(A, stored, { exclude: new Set(), refreshes: [due(1), due(3)], pairs }, { db });
    expect(other.map((c) => [c.questionId, c.slot?.id, c.slot?.action])[2]).toEqual(["refresh:plan3", "slt_aaaaaa03", "refresh"]);
  });

  it("gives back an entry a run holds, marked and in its place, never holds a combine, and keeps a skip silent", async () => {
    const db = await seeded();
    // Runs of the last 30 days hold q_aaaaaa01 (the combine's) and q_aaaaaa04 (the refresh's); nothing is skipped.
    const runs = new Set(["q_aaaaaa01", "q_aaaaaa04"]);
    const out = await roadmapCandidates(A, PLAN, { exclude: runs, skipped: new Set(), refreshes: [], pairs: PAIRS }, { db });
    expect(out.map((c) => [c.questionId, c.slot?.id, Boolean(c.held)])).toEqual([
      ["combine:q_aaaaaa01", "slt_aaaaaa01", false],
      ["q_aaaaaa03", "slt_aaaaaa02", false],
      ["q_aaaaaa04", "slt_aaaaaa03", true],
    ]);
    // Without the skips told apart, as before: a held slot is passed over without a word.
    expect((await roadmapCandidates(A, PLAN, { exclude: runs, refreshes: [], pairs: PAIRS }, { db })).map((c) => c.questionId)).toEqual(["q_aaaaaa03"]);
    // A skip says so on the plan itself: no mark.
    const skips = new Set(["q_aaaaaa04"]);
    const skipped = await roadmapCandidates(A, PLAN, { exclude: new Set([...runs, ...skips]), skipped: skips, refreshes: [], pairs: PAIRS }, { db });
    expect(skipped.map((c) => c.questionId)).toEqual(["combine:q_aaaaaa01", "q_aaaaaa03"]);
  });

  it("never counts a held entry toward the most it offers", async () => {
    const db = await seeded();
    const out = await roadmapCandidates(A, PLAN, { exclude: new Set(["q_aaaaaa03"]), skipped: new Set(), refreshes: [], pairs: PAIRS, max: 2 }, { db });
    expect(out.map((c) => [c.questionId, Boolean(c.held)])).toEqual([
      ["combine:q_aaaaaa01", false],
      ["q_aaaaaa03", true],
      ["q_aaaaaa04", false],
    ]);
  });

  it("uses the freshness watch's candidate for a due article, and passes over what was skipped", async () => {
    const db = await seeded();
    const due = cand("refresh:plan3", { refresh: { planId: "plan3", workspaceId: "ws1", reasons: [] }, subjectName: "a live article" });
    const out = await roadmapCandidates(A, PLAN, { exclude: new Set(["combine:q_aaaaaa01", "q_aaaaaa03"]), refreshes: [due] }, { db });
    expect(out.map((c) => [c.questionId, c.slot?.id])).toEqual([["refresh:plan3", "slt_aaaaaa03"]]);
  });
});

describe("Next up with an approved plan", () => {
  const free = [1, 2, 3, 4].map(freeCand);
  const roadmap = [1, 2, 3, 4, 5, 6].map(roadmapCand);
  async function setup(over: Partial<PickDeps> = {}): Promise<PickDeps & { db: FakeFirestore }> {
    const db = await seeded();
    return {
      now: () => NOW,
      loadTenant: async () => ({ id: "ten_A" }) as never,
      candidates: async () => free,
      search: async () => ({ ok: false, error: "unavailable" }) as never,
      flags: async () => null,
      notOnMap: async () => [],
      competitorNames: async () => [],
      searchPlanning: async () => null,
      refreshCandidates: async () => [],
      strategy: async () => null,
      configured: () => true,
      ...over,
      db,
    };
  }

  it("takes 3 of every 4 candidates from the roadmap, names each slot for the model, and lets one pick in three be free", async () => {
    let prompt = "";
    const d = await setup({
      contentPlan: async () => PLAN,
      roadmap: async () => roadmap,
      generate: vi.fn(async (p: string) => {
        prompt = p;
        // Two free picks asked for: only one is kept.
        return JSON.stringify({ picks: [{ n: 4, because: "Nobody answers it yet.", uses: ["4.1"] }, { n: 8, because: "Also open.", uses: [] }, { n: 1, because: "It fills Get cited.", uses: ["1.2"] }] });
      }),
    });
    const r = await pickNextUp(A, { by: "person", deadlineMs: Date.now() + 60_000 }, d);
    expect(r.ok).toBe(true);
    const heads = prompt.split("\n").filter((l) => /^\d+\. /.test(l));
    expect(heads.slice(0, 8).map((l) => (l.includes("PLAN") ? "R" : "F")).join("")).toBe("RRRFRRRF");
    expect(prompt).toContain('Content plan (approved by the brand): the slot "Slot slt_rrrrrr01" in the pillar "Get cited", a learn stage article, planned for week 2026-W48 to write it as a guide.');
    expect(prompt).toContain("choose at least 2 of your three from them");
    const picks = r.ok ? r.doc.picks : [];
    expect(picks.map((p) => p.questionId)).toEqual(["q_ffffff01", "q_rrrrrr01", "q_rrrrrr02"]);
    expect(picks.filter((p) => p.slot)).toHaveLength(2);
    expect(picks[1]!.slot).toMatchObject({ id: "slt_rrrrrr01", pillar: "Get cited" });
    expect(picks[1]!.chips.map((c) => c.label)).toEqual(["Content plan"]);
  });

  it("leaves a skipped slot out of the free picks too", async () => {
    const two = ContentPlanSchema.parse({ ...PLAN, slots: [{ id: "slt_cccccc01", title: "Costs and audits", questionIds: ["q_aaaaaa03", "q_aaaaaa04"], subjectIds: ["sub_aaaaaa01"], scores }], roadmap: [{ week: "2026-W48", slotId: "slt_cccccc01", action: "write" }] });
    const d = await setup({ contentPlan: async () => two, candidates: async () => [cand("q_aaaaaa04"), ...free], generate: vi.fn(async () => JSON.stringify({ picks: [] })) });
    await addLearned(A, { kind: "skipped_pick", text: "How much does tracking cost?", questionId: "q_aaaaaa03", from: "person" }, { db: d.db, now: () => NOW });
    const r = await pickNextUp(A, { by: "person", deadlineMs: Date.now() + 60_000 }, d);
    expect(r.ok && r.doc.picks.map((p) => p.questionId)).toEqual(["q_ffffff01", "q_ffffff02", "q_ffffff03"]);
  });

  it("picks exactly as before without an approved plan", async () => {
    let prompt = "";
    const d = await setup({ contentPlan: async () => null, generate: vi.fn(async (p: string) => ((prompt = p), JSON.stringify({ picks: [] }))) });
    const r = await pickNextUp(A, { by: "person", deadlineMs: Date.now() + 60_000 }, d);
    expect(prompt).not.toContain("PLAN");
    expect(r.ok && r.doc.picks.map((p) => p.questionId)).toEqual(["q_ffffff01", "q_ffffff02", "q_ffffff03"]);
    expect(r.ok && r.doc.picks.some((p) => p.slot)).toBe(false);
  });

  it("never reads the plan with its switch off, even with one approved", async () => {
    vi.stubEnv("CONTENT_STRATEGY_NEXT_UP_ENABLED", "false");
    const d = await setup({ generate: vi.fn(async () => JSON.stringify({ picks: [] })) });
    const made = await saveMadePlan(A, PLAN, { db: d.db });
    await approvePlan(A, { baseRev: made.ok ? made.value.rev : 0 }, { db: d.db });
    const r = await pickNextUp(A, { by: "person", deadlineMs: Date.now() + 60_000 }, d);
    expect(r.ok && r.doc.picks.map((p) => p.questionId)).toEqual(["q_ffffff01", "q_ffffff02", "q_ffffff03"]);
  });

  it("with plan actions on, takes the plan's first open entries in order and saves what it passed over, adding a plan pick the model left out", async () => {
    vi.stubEnv("CONTENT_PLAN_ACTIONS_ENABLED", "true");
    vi.stubEnv("NEXT_UP_REPEATS_ENABLED", "true");
    const week = (c: Candidate, w: string) => ({ ...c, slot: { ...c.slot!, week: w } });
    const comb = (n: number) => week(cand(`combine:q_cccccc0${n}`, { slot: { ...slotOf(`slt_cccccc0${n}`), action: "combine", kind: "combine" }, combine: { pages: [{ title: "A", url: null, planId: `plan${n}a`, workspaceId: "ws1" }, { title: "B", url: null, planId: `plan${n}b`, workspaceId: "ws1" }] } }), "2026-W52");
    const wk52 = week(roadmapCand(1), "2026-W52");
    const wk53 = [roadmapCand(2), roadmapCand(3)].map((c) => week(c, "2026-W53"));
    let prompt = "";
    const d = await setup({
      contentPlan: async () => PLAN,
      roadmap: async () => [comb(1), wk52, comb(2), ...wk53],
      repeats: async () => ({ linked: [], inProgress: ["q_rrrrrr01"], close: new Map(), repeatsLive: [], byMeaning: true }),
      generate: vi.fn(async (p: string) => {
        prompt = p;
        // The model chooses only free ones: one is kept, and the plan's two are added by code.
        return JSON.stringify({ picks: [{ n: 3, because: "Nobody answers it yet.", uses: ["3.1"] }, { n: 4, because: "Also open.", uses: [] }] });
      }),
    });
    const r = await pickNextUp(A, { by: "person", deadlineMs: Date.now() + 60_000 }, d);
    if (!r.ok) throw new Error("no picks");
    expect(prompt).toContain("choose every one of them");
    expect(prompt).not.toContain("combine:q_cccccc02");
    expect(prompt).not.toContain("q_rrrrrr03");
    expect(r.doc.picks.map((p) => [p.questionId, p.from])).toEqual([
      ["combine:q_cccccc01", "code"],
      ["q_rrrrrr02", "code"],
      ["q_ffffff01", "gemini"],
    ]);
    expect(r.doc.picks[0]).toMatchObject({ kind: "combine", because: 'Your content plan has this for Wk 52, in the pillar "Get cited".' });
    expect(r.doc.passedOver).toEqual([
      { slotId: "slt_rrrrrr01", reason: "being_written" },
      { slotId: "slt_cccccc02", reason: "one_combine" },
    ]);
    expect((await readNextUp(A, { db: d.db }))?.passedOver).toHaveLength(2);
  });

  it("with plan actions on, says an entry a run holds waits, never offering it, and tells the plan the skips apart", async () => {
    vi.stubEnv("CONTENT_PLAN_ACTIONS_ENABLED", "true");
    let asked: { exclude: ReadonlySet<string>; skipped?: ReadonlySet<string> } | null = null;
    let prompt = "";
    const d = await setup({
      contentPlan: async () => PLAN,
      activeQuestionIds: async () => ["q_rrrrrr01"],
      roadmap: async (_c, _p, o) => ((asked = o), [{ ...roadmapCand(1), held: true }, roadmapCand(2), roadmapCand(3), roadmapCand(4)]),
      generate: vi.fn(async (p: string) => ((prompt = p), JSON.stringify({ picks: [] }))),
    });
    await addLearned(A, { kind: "skipped_pick", text: "Question q_ssssss01?", questionId: "q_ssssss01", from: "person" }, { db: d.db, now: () => NOW });
    const r = await pickNextUp(A, { by: "person", deadlineMs: Date.now() + 60_000 }, d);
    if (!r.ok) throw new Error("no picks");
    expect([...asked!.exclude].sort()).toEqual(["q_rrrrrr01", "q_ssssss01"]);
    expect([...asked!.skipped!]).toEqual(["q_ssssss01"]);
    expect(prompt).not.toContain("q_rrrrrr01");
    expect(r.doc.picks.filter((p) => p.slot).map((p) => p.questionId)).toEqual(["q_rrrrrr02", "q_rrrrrr03"]);
    expect(r.doc.passedOver).toEqual([{ slotId: "slt_rrrrrr01", reason: "recent_article" }]);
  });

  it("with plan actions on, keeps the model's own reason for a plan pick", async () => {
    vi.stubEnv("CONTENT_PLAN_ACTIONS_ENABLED", "true");
    const d = await setup({
      contentPlan: async () => PLAN,
      roadmap: async () => roadmap,
      generate: vi.fn(async () => JSON.stringify({ picks: [{ n: 2, because: "It fills Get cited.", uses: ["2.2"] }, { n: 3, because: "Nobody answers it yet.", uses: [] }, { n: 1, because: "It fills Get cited first.", uses: ["1.2"] }] })),
    });
    const r = await pickNextUp(A, { by: "person", deadlineMs: Date.now() + 60_000 }, d);
    if (!r.ok) throw new Error("no picks");
    expect(r.doc.picks.map((p) => [p.questionId, p.because])).toEqual([
      ["q_rrrrrr01", "It fills Get cited first."],
      ["q_rrrrrr02", "It fills Get cited."],
      ["q_ffffff01", "Nobody answers it yet."],
    ]);
    expect(r.doc.passedOver).toEqual([]);
  });

  it("offers a combine once, and never fills one in by code", async () => {
    const combine = cand("combine:q_aaaaaa01", { slot: { ...slotOf("slt_aaaaaa01"), action: "combine", kind: "combine" }, combine: { pages: [{ title: "A", url: null, planId: "plan1", workspaceId: "ws1" }, { title: "B", url: null, planId: "plan2", workspaceId: "ws1" }] } });
    let prompt = "";
    const d = await setup({ contentPlan: async () => PLAN, roadmap: async () => [combine, roadmapCand(1)], generate: vi.fn(async (p: string) => ((prompt = p), JSON.stringify({ picks: [] }))) });
    const r = await pickNextUp(A, { by: "person", deadlineMs: Date.now() + 60_000 }, d);
    expect(prompt).toContain('1. PLAN COMBINE "Question combine:q_aaaaaa01?" (two live articles)');
    expect(prompt).toContain("keeps one and folds the other in");
    expect(r.ok && r.doc.picks.map((p) => p.questionId)).toEqual(["q_rrrrrr01", "q_ffffff01", "q_ffffff02"]);
  });
});

describe("the autopilot and a combine pick", () => {
  const runOf = (mode: string) => ({ id: "run_aaaaaaaaaaaaaaaaaaaaaaaa", mode, question: null }) as unknown as AutopilotRun;
  const pick = (over: Partial<NextUpPick>): NextUpPick => ({ questionId: "q_aaaaaa03", question: "Question?", subjectId: "sub_aaaaaa01", subjectName: "Tracking", because: "Why now.", chips: [], from: "gemini", ...over });

  it("never drafts it: it waits for a person, and the run takes the next pick", async () => {
    const db = new FakeFirestore();
    await forTenant(A, db).nextUp.create("nu_ten_A", {
      picks: [pick({ questionId: "combine:q_aaaaaa01", kind: "combine", combine: { pages: [] } }), pick({ questionId: "q_aaaaaa03" })],
      notOnMap: [],
      missing: [],
      candidates: 2,
      at: NOW.toISOString(),
      by: "person",
    } as never);
    const r = await pickStep(SYSTEM, runOf("draft"), { deadlineMs: Date.now() + 60_000 }, { db, now: () => NOW, loadTenant: async () => null } as never);
    expect(r).toMatchObject({ step: "find", question: { questionId: "q_aaaaaa03" } });
    expect((await readNextUp(A, { db }))?.picks.map((p) => p.questionId)).toEqual(["combine:q_aaaaaa01"]);
  });

  it("a person can say Not now to it, kept on the Learned list in its own words", async () => {
    const db = new FakeFirestore();
    await forTenant(A, db).nextUp.create("nu_ten_A", { picks: [pick({ questionId: "combine:q_aaaaaa01", kind: "combine" })], notOnMap: [], missing: [], candidates: 1, at: NOW.toISOString(), by: "person" } as never);
    const r = await skipPick(A, { questionId: "combine:q_aaaaaa01", question: "AI visibility tracking, explained" }, { db });
    expect(r.status).toBe(200);
    const entry = { id: "l1", tenantId: "ten_A", kind: "skipped_pick" as const, text: "AI visibility tracking, explained", reason: "", questionId: "combine:q_aaaaaa01", from: "person" as const, at: "", by: null };
    expect(learnedLine(entry)).toBe('Skipped combining the live articles that answer: "AI visibility tracking, explained"');
    expect(learnedLine({ ...entry, questionId: "q_aaaaaa01" })).toBe('Skipped as a next article: "AI visibility tracking, explained"');
  });
});

describe("the writer and a slot", () => {
  it("briefs an article written for a slot with the slot's other questions, only with the switch on", async () => {
    const db = await seeded();
    const made = await saveMadePlan(A, PLAN, { db });
    await approvePlan(A, { baseRev: made.ok ? made.value.rev : 0 }, { db });
    expect(await slotQuestionsFor(A, "q_aaaaaa01", { db })).toEqual(["What does AI visibility tracking mean?"]);
    expect(await slotQuestionsFor(A, "q_aaaaaa03", { db })).toEqual([]);
    vi.stubEnv("CONTENT_STRATEGY_NEXT_UP_ENABLED", "false");
    expect(await slotQuestionsFor(A, "q_aaaaaa01", { db })).toEqual([]);
  });
});
