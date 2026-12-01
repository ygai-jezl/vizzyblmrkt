import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { nextUpDocId, type NextUpPick } from "@/lib/types/autopilot";
import { MEANINGS, numberKeys } from "@/lib/metrics/meanings";
import { agentNextUp, KEEP_UP_NOTE, ON_QUESTION_NOTE } from "./agentApi";
import { BrandMapDecidedSchema } from "@/lib/types/brandMap";
import { BrandMapPageFactsSchema } from "@/lib/types/brandMapPage";
import { saveBrandMap } from "@/lib/brandMap/store";
import { learnedFor } from "@/lib/loops/read";

/** Vizzy's get_next_up with Next up keeping up: the numbers as checked, Done lately and new picks on the way. A made-up physio clinic. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "agent" };
const SWITCHES = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BRAND_MAP_NEXT_UP_ENABLED", "NEXT_UP_KEEP_UP_ENABLED"];

const DECIDED = BrandMapDecidedSchema.parse({
  identity: { name: "Acme Physio" },
  subjects: [
    {
      id: "sub_knees001",
      name: "Knees",
      questions: [
        { id: "q_knee0001", text: "Why does my knee hurt on stairs?", intent: "other" },
        { id: "q_knee0002", text: "Is running bad for my knees?", intent: "other" },
        { id: "q_knee0003", text: "Why does my knee click when I squat?", intent: "other" },
      ],
    },
  ],
});

const pick: NextUpPick = {
  questionId: "q_knee0003",
  question: "Why does my knee click when I squat?",
  subjectId: "sub_knees001",
  subjectName: "Knees",
  because: "Nobody answers it yet.",
  chips: [{ kind: "map", label: "Brand map", text: "14 of 87 answered, last article 2 days ago" }],
  from: "gemini",
  numbers: { answered: 14, total: 87, lastArticleAt: "2026-11-28T20:35:00.000Z", theirArticles: 4, since: "2026-09-01" },
};

async function setup(extra: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  await forTenant(A, db).nextUp.create(nextUpDocId("ten_A"), {
    picks: [pick],
    notOnMap: [],
    missing: [],
    candidates: 5,
    at: "2026-11-27T01:38:00.000Z",
    by: "schedule",
    // Checked a moment ago, so it is read as stored.
    checkedAt: new Date(Date.now() - 60_000).toISOString(),
    done: [
      { questionId: "q_knee0001", question: "Why does my knee hurt on stairs?", planId: "plan_1", workspaceId: "ws1", state: "live", url: "https://physio.example/blog/stairs", at: "2026-11-28T20:24:00.000Z", liveAt: "2026-11-28T20:35:00.000Z" },
      { questionId: "q_knee0002", question: "Is running bad for my knees?", planId: null, workspaceId: null, state: "writing", url: null, at: "2026-11-29T09:00:00.000Z" },
    ],
    refillAt: null,
    ...extra,
  } as never);
  return db;
}

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("get_next_up with Next up keeping up", () => {
  it("gives each pick's numbers, when they were checked, Done lately, and every number's meaning", async () => {
    const db = await setup();
    const r = await agentNextUp(A, { db, canUse: async () => true });
    const body = r.body as Record<string, unknown> & { picks: Array<Record<string, unknown>>; done: unknown[]; meanings: Record<string, unknown> };
    expect(body.picks[0]!.numbers).toEqual({ subjectQuestionsAnswered: 14, subjectQuestions: 87, lastArticleAt: "2026-11-28T20:35:00.000Z", subjectTheirArticles: 4, since: "2026-09-01" });
    expect(body.picks[0]!.chips).toEqual(["Brand map: 14 of 87 answered, last article 2 days ago"]);
    expect(body.done).toEqual([
      { questionId: "q_knee0001", question: "Why does my knee hurt on stairs?", state: "live", url: "https://physio.example/blog/stairs", since: "2026-11-28T20:24:00.000Z", writtenAt: null, liveAt: "2026-11-28T20:35:00.000Z", article: { planId: "plan_1", workspaceId: "ws1" } },
      { questionId: "q_knee0002", question: "Is running bad for my knees?", state: "writing", url: null, since: "2026-11-29T09:00:00.000Z", writtenAt: null, liveAt: null, article: null },
    ]);
    expect(body.newPicksSoon).toBe(false);
    expect(body.note).toContain(KEEP_UP_NOTE.trim());
    const keys = [...numberKeys(body)];
    expect(keys.sort()).toEqual(["subjectQuestions", "subjectQuestionsAnswered", "subjectTheirArticles"]);
    for (const k of keys) expect(k in MEANINGS && k in body.meanings).toBe(true);
  });

  it("stays read only: works the numbers out again in memory, and saves, retires and counts nothing", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = new FakeFirestore();
    await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: Date.now() });
    // Written since the pick: a draft answers the second pick's question.
    const facts = BrandMapPageFactsSchema.parse({ kind: "article", workspaceId: "ws1", planId: "plan_2", title: "Running", primaryRef: "q_knee0002", subjectId: "sub_knees001", state: "draft" });
    db.seed("brand_map_pages", "p_plan_2", { ...facts, tenantId: "ten_A", fingerprint: "f", updatedAt: "" } as never);
    const { stamp } = await learnedFor(A, "next_up", { promptId: "next_up.pick" });
    const second = { ...pick, questionId: "q_knee0002", question: "Is running bad for my knees?", made: stamp };
    await forTenant(A, db).nextUp.create(nextUpDocId("ten_A"), { picks: [pick, second], notOnMap: [], missing: [], candidates: 5, at: "2026-11-27T01:38:00.000Z", by: "schedule", checkedAt: "2026-11-27T01:38:00.000Z" } as never);
    const before = await forTenant(A, db).nextUp.getById(nextUpDocId("ten_A"));
    const body = (await agentNextUp(A, { db, canUse: async () => true })).body as { picks: Array<{ questionId: string; numbers: unknown }>; done: Array<{ questionId: string; state: string }>; checkedAt: string };
    expect(body.picks.map((p) => p.questionId)).toEqual(["q_knee0003"]);
    expect(body.picks[0]!.numbers).toMatchObject({ subjectQuestionsAnswered: 0, subjectQuestions: 3 });
    expect(body.done).toEqual([expect.objectContaining({ questionId: "q_knee0002", state: "writing" })]);
    expect(body.checkedAt).not.toBe("2026-11-27T01:38:00.000Z");
    expect(await forTenant(A, db).nextUp.getById(nextUpDocId("ten_A"))).toEqual(before);
    expect(db.writeCountFor("next_up", nextUpDocId("ten_A"))).toBe(1);
    expect(db.collectionCalls("loop_days")).toBe(0);
  });

  it("never tells Vizzy a pick a run took is done before its article exists", async () => {
    const db = await setup({ done: [], taken: [{ questionId: "q_knee0004", question: "Can I squat after knee surgery?", at: "2026-11-29T09:00:00.000Z" }] });
    const body = (await agentNextUp(A, { db, canUse: async () => true })).body as Record<string, unknown>;
    expect(body.done).toEqual([]);
    expect(JSON.stringify(body)).not.toContain("q_knee0004");
  });

  it("says new picks are on the way only when the stored list emptied and the autopilot lane will refill it", async () => {
    vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "true");
    const db = await setup({ picks: [], refillAt: "2026-11-30T09:00:00.000Z" });
    expect((await agentNextUp(A, { db, canUse: async () => true })).body).toMatchObject({ picks: [], newPicksSoon: true });
    vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "false");
    expect((await agentNextUp(A, { db, canUse: async () => true })).body).toMatchObject({ newPicksSoon: false });
  });

  it("never says new picks are on the way for a list emptied only in its own read", async () => {
    vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "true");
    const db = new FakeFirestore();
    await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: Date.now() });
    const facts = BrandMapPageFactsSchema.parse({ kind: "article", workspaceId: "ws1", planId: "plan_3", title: "Clicks", primaryRef: "q_knee0003", subjectId: "sub_knees001", state: "draft" });
    db.seed("brand_map_pages", "p_plan_3", { ...facts, tenantId: "ten_A", fingerprint: "f", updatedAt: "" } as never);
    await forTenant(A, db).nextUp.create(nextUpDocId("ten_A"), { picks: [pick], notOnMap: [], missing: [], candidates: 5, at: "2026-11-27T01:38:00.000Z", by: "schedule", checkedAt: "2026-11-27T01:38:00.000Z" } as never);
    const body = (await agentNextUp(A, { db, canUse: async () => true })).body as Record<string, unknown>;
    expect(body).toMatchObject({ picks: [], newPicksSoon: false });
  });

  it("with the switch off, answers as before", async () => {
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "false");
    const db = await setup();
    const body = (await agentNextUp(A, { db, canUse: async () => true })).body as Record<string, unknown> & { picks: Array<Record<string, unknown>> };
    expect(body.picks[0]).not.toHaveProperty("numbers");
    for (const k of ["checkedAt", "done", "newPicksSoon", "meanings"]) expect(body).not.toHaveProperty(k);
    expect(body.note).not.toContain(KEEP_UP_NOTE.trim());
  });
});

describe("get_next_up and their articles on a pick's own question (COMPETITOR_COVERAGE_ENABLED)", () => {
  it("gives the count as of the pick, with the newest's day and its meaning", async () => {
    const them = { kind: "them" as const, label: "Them", text: "4 articles answer this, newest 12 Nov" };
    const db = await setup({ picks: [{ ...pick, chips: [...pick.chips, them], theirOnQuestion: { articles: 4, newestAt: "2026-11-12" } }] });
    const body = (await agentNextUp(A, { db, canUse: async () => true })).body as Record<string, unknown> & { picks: Array<Record<string, unknown>>; meanings: Record<string, unknown> };
    expect(body.picks[0]!.theirOnQuestion).toEqual({ questionTheirArticles: 4, newestAt: "2026-11-12" });
    expect(body.picks[0]!.chips).toContain("Them: 4 articles answer this, newest 12 Nov");
    expect(body.note).toContain(ON_QUESTION_NOTE.trim());
    expect(body.meanings).toHaveProperty("questionTheirArticles");
    // A pick chosen without it says nothing of it.
    const before = (await agentNextUp(A, { db: await setup(), canUse: async () => true })).body as { picks: Array<Record<string, unknown>>; note: string };
    expect(before.picks[0]).not.toHaveProperty("theirOnQuestion");
    expect(before.note).not.toContain("theirOnQuestion");
  });
});
