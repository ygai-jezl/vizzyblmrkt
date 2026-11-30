import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BrandMapPageFactsSchema, type BrandMapPageFacts } from "@/lib/types/brandMapPage";
import { nextUpDocId, type NextUpDoc, type NextUpPick } from "@/lib/types/autopilot";
import { removePlanPage, removeWorkspacePages, syncPlanPage, writePageRow } from "@/lib/content/blog/pageActions";
import { samplePlan } from "@/lib/content/blog/testing/samplePlan";
import { learnedFor } from "@/lib/loops/read";
import { countMade, loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { dropPick, pickWritten, rowQuestionIds, withDone } from "./done";
import { usedPick } from "./pick";
import { keepNextUpTrue } from "./chips";
import { BrandMapDecidedSchema } from "@/lib/types/brandMap";
import { saveBrandMap } from "@/lib/brandMap/store";

/** Next up keeps up: a pick whose question gets an article moves to Done lately. A made-up physio clinic. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "u2", role: "admin" };
const NOW = new Date("2026-11-28T20:24:00.000Z");
const now = () => NOW;
const SWITCHES = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BRAND_MAP_NEXT_UP_ENABLED", "NEXT_UP_KEEP_UP_ENABLED", "CREATE_ARTICLE_AUTOPILOT_ENABLED"];

/** The same questions on a saved map, for what reads it. */
const KNEES = BrandMapDecidedSchema.parse({
  identity: { name: "Acme Physio" },
  subjects: [
    {
      id: "sub_knees001",
      name: "Knees",
      questions: [1, 2, 3].map((n) => ({ id: `q_knee000${n}`, text: `Why does my knee click ${n}?`, intent: "other" })),
    },
  ],
});

const pick = (n: number, over: Partial<NextUpPick> = {}): NextUpPick => ({
  questionId: `q_knee000${n}`,
  question: `Why does my knee click ${n}?`,
  subjectId: "sub_knees001",
  subjectName: "Knees",
  because: "Asked often.",
  chips: [],
  from: "gemini",
  ...over,
});

async function seedNextUp(db: FakeFirestore, picks: NextUpPick[], extra: Partial<NextUpDoc> = {}, ctx: TenantContext = A) {
  await forTenant(ctx, db).nextUp.create(nextUpDocId(ctx.tenantId), { picks, notOnMap: [], missing: [], candidates: 5, at: "2026-11-27T01:38:00.000Z", by: "schedule", ...extra } as never);
}
const stored = (db: FakeFirestore, ctx: TenantContext = A) => forTenant(ctx, db).nextUp.getById(nextUpDocId(ctx.tenantId));

const row = (over: Record<string, unknown> = {}): BrandMapPageFacts =>
  BrandMapPageFactsSchema.parse({ kind: "article", workspaceId: "ws1", planId: "plan_1", title: "Knee clicks", primaryQuestion: "Why does my knee click 1?", primaryRef: "q_knee0001", state: "planned", ...over });

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a pick whose question gets an article", () => {
  it("moves to Done lately as writing for a planned, drafted or approved article, and live once it is live", async () => {
    for (const state of ["planned", "draft", "approved"] as const) {
      const db = new FakeFirestore();
      await seedNextUp(db, [pick(1), pick(2)]);
      expect(await writePageRow(A, "p_plan_1", row({ state }), { db, now })).toBe(true);
      const doc = await stored(db);
      expect(doc!.picks.map((p) => p.questionId)).toEqual(["q_knee0002"]);
      expect(doc!.done).toEqual([{ questionId: "q_knee0001", question: "Why does my knee click 1?", planId: "plan_1", workspaceId: "ws1", state: "writing", url: null, at: NOW.toISOString(), writtenAt: NOW.toISOString() }]);
      expect(doc!.refillAt).toBeUndefined();
    }
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1)]);
    await writePageRow(A, "p_plan_1", row({ state: "draft" }), { db, now });
    // Found live, later: the entry is found by its question and says live, with the address.
    const later = () => new Date("2026-11-28T20:35:00.000Z");
    await writePageRow(A, "p_plan_1", row({ state: "live", url: "https://physio.example/blog/knee-click", liveAt: "2026-11-28T20:35:00.000Z" }), { db, now: later });
    expect((await stored(db))!.done).toEqual([
      { questionId: "q_knee0001", question: "Why does my knee click 1?", planId: "plan_1", workspaceId: "ws1", state: "live", url: "https://physio.example/blog/knee-click", at: NOW.toISOString(), writtenAt: NOW.toISOString(), liveAt: "2026-11-28T20:35:00.000Z" },
    ]);
  });

  it("matches a section's question too, and says new picks are due when the last one leaves", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1), pick(2)]);
    await writePageRow(A, "p_plan_1", row({ questions: [{ text: "Why does my knee click 2?", ref: "q_knee0002" }] }), { db, now });
    const doc = await stored(db);
    expect(doc!.picks).toEqual([]);
    expect(doc!.done!.map((d) => d.questionId).sort()).toEqual(["q_knee0001", "q_knee0002"]);
    expect(doc!.refillAt).toBe(NOW.toISOString());
  });

  it("reaches it from an article's save (syncPlanPage), with its plan and programme", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1, { questionId: "q_aaaaaaaa" })]);
    expect(await syncPlanPage(A, { workspaceId: "ws1", planId: "plan_1", plan: samplePlan() }, { db, now })).toBe("written");
    expect((await stored(db))!.done![0]).toMatchObject({ questionId: "q_aaaaaaaa", planId: "plan_1", workspaceId: "ws1", state: "writing" });
  });

  it("leaves site rows, a backfill, refresh and combine picks, and a row about none of them alone", async () => {
    const db = new FakeFirestore();
    const picks = [pick(1), pick(9, { questionId: "refresh:plan_1", kind: "refresh", planId: "plan_1", workspaceId: "ws1" }), pick(8, { questionId: "combine:q_knee0001", kind: "combine" })];
    await seedNextUp(db, picks);
    await writePageRow(A, "s_site1", row({ kind: "site", planId: null, workspaceId: null, url: "https://physio.example/knees", state: "live" }), { db, now });
    await writePageRow(A, "p_plan_1", row(), { db, now, recount: false });
    await writePageRow(A, "p_plan_2", row({ planId: "plan_2", primaryRef: "q_other001" }), { db, now });
    expect(await pickWritten(A, row({ primaryRef: "refresh:plan_1" }), { db, now })).toBe(false);
    const doc = await stored(db);
    expect(doc!.picks).toEqual(picks);
    expect(doc!.done).toBeUndefined();
    expect(db.writeCountFor("next_up", nextUpDocId("ten_A"))).toBe(1);
  });

  it("never moves a live entry back for another article, but another article live first takes it over", () => {
    const cur = { picks: [], done: [{ questionId: "q_knee0001", question: "Q?", planId: "plan_1", workspaceId: "ws1", state: "live" as const, url: "https://physio.example/a", at: "x" }] };
    expect(withDone(cur, [{ questionId: "q_knee0001", state: "writing", planId: "plan_2", workspaceId: "ws1" }], "y")).toBeNull();
    const writing = { picks: [], done: [{ ...cur.done[0]!, state: "writing" as const, url: null }] };
    expect(withDone(writing, [{ questionId: "q_knee0001", state: "live", planId: "plan_2", workspaceId: "ws2", url: "https://physio.example/b" }], "y")!.done[0]).toMatchObject({ planId: "plan_2", workspaceId: "ws2", state: "live", url: "https://physio.example/b", at: "x" });
    expect(rowQuestionIds({ primaryRef: "q_a", questions: [{ text: "x", ref: "q_b" }, { text: "y", ref: null }, { text: "z", ref: "q_a" }] })).toEqual(["q_a", "q_b"]);
  });

  it("keeps the ten newest under Done lately", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1)], { done: Array.from({ length: 10 }, (_, i) => ({ questionId: `q_old0000${i}`, question: `Old ${i}?`, planId: null, workspaceId: null, state: "live", url: null, at: "2026-11-01T00:00:00.000Z" })) });
    await writePageRow(A, "p_plan_1", row(), { db, now });
    const done = (await stored(db))!.done!;
    expect(done).toHaveLength(10);
    expect(done[0]!.questionId).toBe("q_knee0001");
    expect(done.at(-1)!.questionId).toBe("q_old00008");
  });

  it("counts kept once, whether a person used the pick first or not (learning loops)", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = new FakeFirestore();
    const { stamp } = await learnedFor(A, "next_up", { promptId: "next_up.pick" });
    await seedNextUp(db, [pick(1, { made: stamp }), pick(2, { made: stamp })]);
    await countMade(A, "next_up", stamp, { type: "next_up", db });
    await countMade(A, "next_up", stamp, { type: "next_up", db });
    // Write it on the first (usedPick, then its row); the second is written by the row alone.
    expect(await usedPick(A, "q_knee0001", { db })).toBe(true);
    await writePageRow(A, "p_plan_1", row(), { db, now });
    await writePageRow(A, "p_plan_2", row({ planId: "plan_2", primaryRef: "q_knee0002" }), { db, now });
    await writePageRow(A, "p_plan_2", row({ planId: "plan_2", primaryRef: "q_knee0002", state: "live", url: "https://physio.example/b", liveAt: NOW.toISOString() }), { db, now });
    const week = sumWeek(db, A.tenantId, loopWeekOf(new Date())) as { c: Record<string, Record<string, unknown>> };
    expect(week.c.next_up!.next_up).toEqual({ v0: { none: { made: 2, kept: 2 } } });
  });

  it("leaves another brand's Next up alone", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1)]);
    await seedNextUp(db, [pick(1)], {}, B);
    await writePageRow(A, "p_plan_1", row(), { db, now });
    expect((await stored(db))!.picks).toEqual([]);
    expect((await stored(db, B))!.picks.map((p) => p.questionId)).toEqual(["q_knee0001"]);
    expect((await stored(db, B))!.done).toBeUndefined();
  });

  it("with the switch off, keeps the pick on the list as before and reads nothing", async () => {
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "false");
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1)]);
    const reads = db.collectionCalls("next_up");
    await writePageRow(A, "p_plan_1", row(), { db, now });
    expect(db.collectionCalls("next_up")).toBe(reads);
    expect((await stored(db))!.picks.map((p) => p.questionId)).toEqual(["q_knee0001"]);
    // It needs the pages too.
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_PAGES_ENABLED", "false");
    expect(await pickWritten(A, row(), { db, now })).toBe(false);
  });
});

describe("a deleted article", () => {
  const entry = (n: number, planId: string, workspaceId = "ws1") => ({ questionId: `q_knee000${n}`, question: `Why does my knee click ${n}?`, planId, workspaceId, state: "writing" as const, url: null, at: "2026-11-28T20:24:00.000Z" });

  it("leaves Done lately, since its question is open again; a deleted programme takes its articles with it", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [], { done: [entry(1, "plan_1"), entry(2, "plan_2"), entry(3, "plan_3", "ws2")] });
    await seedNextUp(db, [], { done: [entry(1, "plan_1")] }, B);
    await writePageRow(A, "p_plan_1", row(), { db, now });
    expect(await removePlanPage(A, "plan_1", { db })).toBe(true);
    expect((await stored(db))!.done!.map((d) => d.planId)).toEqual(["plan_2", "plan_3"]);
    await removeWorkspacePages(A, "ws2", { db });
    expect((await stored(db))!.done!.map((d) => d.planId)).toEqual(["plan_2"]);
    // Another brand's entry for the same plan id stays.
    expect((await stored(db, B))!.done!.map((d) => d.planId)).toEqual(["plan_1"]);
  });

  it("gives way to a new article on its question when its own row is gone", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [], { done: [entry(1, "plan_old")] });
    // plan_old's row was deleted while the hooks were off; plan_new now answers the question.
    await writePageRow(A, "p_plan_new", row({ planId: "plan_new" }), { db, now });
    expect((await stored(db))!.done).toEqual([{ ...entry(1, "plan_new"), at: NOW.toISOString(), writtenAt: NOW.toISOString() }]);
    // While the other article is still there, a draft of a second one leaves the entry alone.
    const kept = new FakeFirestore();
    await seedNextUp(kept, [], { done: [entry(1, "plan_old")] });
    await writePageRow(A, "p_plan_old", row({ planId: "plan_old" }), { db: kept, now });
    await writePageRow(A, "p_plan_new", row({ planId: "plan_new" }), { db: kept, now });
    expect((await stored(kept))!.done![0]!.planId).toBe("plan_old");
  });

  it("also takes off an entry found answered on read once its question is open again", async () => {
    const db = new FakeFirestore();
    await saveBrandMap(A, { baseRev: 0, decided: KNEES }, { db, nowMs: NOW.getTime() });
    // Found answered on read: no article named. Another entry's question is still answered by its own article.
    const found = { ...entry(1, "plan_x"), planId: null, workspaceId: null, state: "live" as const };
    await seedNextUp(db, [], { done: [found, entry(2, "plan_2")] });
    await writePageRow(A, "p_plan_1", row(), { db, now });
    await writePageRow(A, "p_plan_2", row({ planId: "plan_2", primaryRef: "q_knee0002", primaryQuestion: "Why does my knee click 2?" }), { db, now });
    await removePlanPage(A, "plan_1", { db });
    expect((await stored(db))!.done!.map((d) => d.questionId)).toEqual(["q_knee0002"]);
  });

  it("with the switch off, leaves Done lately as it is", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [], { done: [entry(1, "plan_1")] });
    await writePageRow(A, "p_plan_1", row(), { db, now });
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "false");
    await removePlanPage(A, "plan_1", { db });
    expect((await stored(db))!.done).toHaveLength(1);
  });
});

describe("an entry found answered on read", () => {
  const found = { questionId: "q_knee0001", question: "Why does my knee click 1?", planId: null, workspaceId: null, state: "live" as const, url: null, at: "2026-11-29T09:00:00.000Z" };

  it("stays live when another article only plans its question, and takes an article only from a live row", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [], { done: [found] });
    await writePageRow(A, "p_plan_9", row({ planId: "plan_9", primaryRef: "q_other001", questions: [{ text: "Why does my knee click 1?", ref: "q_knee0001" }] }), { db, now });
    expect((await stored(db))!.done).toEqual([found]);
    await writePageRow(A, "p_plan_9", row({ planId: "plan_9", primaryRef: "q_other001", questions: [{ text: "Why does my knee click 1?", ref: "q_knee0001" }], state: "live", url: "https://physio.example/b", liveAt: NOW.toISOString() }), { db, now });
    expect((await stored(db))!.done).toEqual([{ ...found, planId: "plan_9", workspaceId: "ws1", url: "https://physio.example/b", liveAt: NOW.toISOString() }]);
  });

  it("goes back to writing only for its own article", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1)]);
    const live = { state: "live", url: "https://physio.example/a", liveAt: NOW.toISOString() };
    await writePageRow(A, "p_plan_1", row(live), { db, now });
    await writePageRow(A, "p_plan_2", row({ planId: "plan_2" }), { db, now });
    expect((await stored(db))!.done![0]).toMatchObject({ planId: "plan_1", state: "live" });
    // Its own live mark was taken off.
    await writePageRow(A, "p_plan_1", row({ state: "approved" }), { db, now });
    expect((await stored(db))!.done![0]).toMatchObject({ planId: "plan_1", state: "writing" });
  });

  it("counts nothing for the learning loops: only a row written for the pick counts it kept", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = new FakeFirestore();
    await saveBrandMap(A, { baseRev: 0, decided: KNEES }, { db, nowMs: NOW.getTime() });
    const { stamp } = await learnedFor(A, "next_up", { promptId: "next_up.pick" });
    await seedNextUp(db, [pick(1, { made: stamp })]);
    await countMade(A, "next_up", stamp, { type: "next_up", db });
    // The article was saved while the switch was off, so only the read finds it.
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "false");
    await writePageRow(A, "p_plan_1", row(), { db, now });
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "true");
    const doc = await keepNextUpTrue(A, await stored(db), { db, now, theirs: async () => null });
    expect(doc!.done).toEqual([expect.objectContaining({ questionId: "q_knee0001", planId: "plan_1" })]);
    expect(doc!.done![0]).not.toHaveProperty("writtenAt");
    const week = sumWeek(db, A.tenantId, loopWeekOf(new Date())) as { c: Record<string, Record<string, unknown>> };
    expect(week.c.next_up!.next_up).toEqual({ v0: { none: { made: 1 } } });
  });
});

describe("a pick the autopilot takes (dropPick kept)", () => {
  it("isn't said to be done until its article exists: it waits unseen, then the article's row moves it to Done lately", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1), pick(2)]);
    await dropPick(A, "q_knee0001", "kept", { db, now });
    // A Suggest run, a Draft run stopped at its monthly limit, a failed run: nothing is written yet.
    let doc = await stored(db);
    expect(doc!.picks.map((p) => p.questionId)).toEqual(["q_knee0002"]);
    expect(doc!.done).toBeUndefined();
    expect(doc!.taken).toEqual([{ questionId: "q_knee0001", question: "Why does my knee click 1?", at: NOW.toISOString() }]);
    // Days later the article is made (the Draft run, or a person from Ready to write).
    const later = () => new Date("2026-12-01T09:00:00.000Z");
    await writePageRow(A, "p_ap_1", row({ planId: "ap_1", state: "draft" }), { db, now: later });
    doc = await stored(db);
    expect(doc!.done).toEqual([{ questionId: "q_knee0001", question: "Why does my knee click 1?", planId: "ap_1", workspaceId: "ws1", state: "writing", url: null, at: "2026-12-01T09:00:00.000Z", writtenAt: "2026-12-01T09:00:00.000Z" }]);
    expect(doc!.taken).toEqual([]);
  });

  it("keeps the ten newest taken picks, and a refresh pick is never one", async () => {
    const db = new FakeFirestore();
    const many = Array.from({ length: 11 }, (_, i) => pick(i, { questionId: `q_take00${String(i).padStart(2, "0")}` }));
    await seedNextUp(db, [...many, pick(9, { questionId: "refresh:plan_1", kind: "refresh", planId: "plan_1", workspaceId: "ws1" })]);
    for (const p of many) await dropPick(A, p.questionId, "kept", { db, now });
    await dropPick(A, "refresh:plan_1", "kept", { db, now });
    const taken = (await stored(db))!.taken!;
    expect(taken).toHaveLength(10);
    expect(taken[0]!.questionId).toBe("q_take0010");
    expect(taken.map((t) => t.questionId)).not.toContain("refresh:plan_1");
  });

  it("Not now keeps no done entry; the last pick leaving says new picks are due, only where the autopilot lane gives them", async () => {
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1)]);
    await dropPick(A, "q_knee0001", "declined", { db, now });
    const doc = await stored(db);
    expect(doc!.done).toBeUndefined();
    expect(doc!.refillAt).toBe(NOW.toISOString());
    vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "false");
    const without = new FakeFirestore();
    await seedNextUp(without, [pick(1)]);
    await writePageRow(A, "p_plan_1", row(), { db: without, now });
    expect(await stored(without)).toMatchObject({ picks: [], done: [{ questionId: "q_knee0001" }] });
    expect(await stored(without)).not.toHaveProperty("refillAt");
  });

  it("with the switch off, only takes the pick off, as before", async () => {
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "");
    const db = new FakeFirestore();
    await seedNextUp(db, [pick(1)]);
    await dropPick(A, "q_knee0001", "kept", { db, now });
    const doc = await stored(db);
    expect(doc!.picks).toEqual([]);
    for (const k of ["done", "taken", "refillAt"]) expect(doc).not.toHaveProperty(k);
  });
});
