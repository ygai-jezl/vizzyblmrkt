import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { readDraft } from "../keep";
import { angleDraftIdOf, declineAngle, keepAngle, pairUsedAngle } from "./angle";

// A suggested angle in the Create wizard: a no on Suggest another, kept or edited on Create (Work task 56). Made up Hearth Bakery.

const TENANT = "ten_A";
const T = "2026-12-22T10:00:00.000Z";
const person: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
let clock = 0;
const deps = (db: FakeFirestore) => ({ db, now: () => new Date(Date.parse(T) + clock++ * 60_000) });
const ANGLE = "Bread that keeps a week starts with a slow starter.";
/** The plan Create makes from it. */
const PLAN = { id: "wfp_bread", about: "How do I keep bread fresh?" };

async function suggest(db: FakeFirestore, ctx = person) {
  const made = (await learnedFor(ctx, "content_angle")).stamp as LoopStamp;
  return keepAngle(ctx, { workspaceId: "ws_1", spark: ANGLE, made }, deps(db));
}
const counts = (db: FakeFirestore) => (sumWeek(db, TENANT, loopWeekOf(new Date())) as { c?: Record<string, Record<string, { v0: { none: Record<string, number> } }>> }).c?.content_angle?.content_angle?.v0.none;

beforeEach(() => {
  clock = 0;
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a suggested angle", () => {
  it("is kept with an id, and Suggest another keeps it as a no, counted declined once", async () => {
    const db = new FakeFirestore();
    const id = (await suggest(db))!;
    expect(angleDraftIdOf(id)).toBe(id);
    expect(await readDraft(person, id, { db })).toMatchObject({ kind: "content_angle", workspaceId: "ws_1", original: { parts: [{ key: "angle", kind: "angle", text: ANGLE }] } });
    expect(await declineAngle(person, id, deps(db))).toBe(true);
    expect((await readDraft(person, id, { db }))!.pairs[0]).toMatchObject({ trigger: "suggest_another", declined: true, final: { parts: [] } });
    expect(await declineAngle(person, id, deps(db))).toBe(false);
    expect(counts(db)).toEqual({ declined: 1 });
  });

  it("is counted kept when Create uses it as written, and edited when it was changed", async () => {
    const db = new FakeFirestore();
    const kept = (await suggest(db))!;
    const edited = (await suggest(db))!;
    expect(await pairUsedAngle(person, { id: kept, spark: `  ${ANGLE} `, plan: PLAN }, deps(db))).toBe(true);
    expect(await pairUsedAngle(person, { id: edited, spark: "Bread that keeps a week starts with a cold, slow starter.", plan: PLAN }, deps(db))).toBe(true);
    expect((await readDraft(person, kept, { db }))!.pairs[0]).toMatchObject({ trigger: "create", measures: { keptAsMade: true } });
    expect((await readDraft(person, edited, { db }))!.pairs[0]).toMatchObject({ trigger: "create", measures: { changed: 1, keptAsMade: false } });
    expect(counts(db)).toEqual({ kept: 1, edited: 1 });
  });

  it("stays as offered when the wizard is left, and ignores an id from another brand or of another shape", async () => {
    const db = new FakeFirestore();
    const id = (await suggest(db))!;
    expect((await readDraft(person, id, { db }))!.pairs).toEqual([]);
    expect(await pairUsedAngle({ ...person, tenantId: "ten_other" }, { id, spark: ANGLE, plan: PLAN }, deps(db))).toBe(false);
    expect((await readDraft(person, id, { db }))!.pairs).toEqual([]);
    expect(angleDraftIdOf("ad_lj_something")).toBeNull();
    expect(angleDraftIdOf(42)).toBeNull();
    expect(counts(db)).toBeUndefined();
  });

  it("keeps the question and the angle it replaced by id, and the question's words, the plan and the time once Create uses it, only with PICKS_KEPT_ENABLED on", async () => {
    const db = new FakeFirestore();
    const made = (await learnedFor(person, "content_angle")).stamp as LoopStamp;
    const ask = { questionId: "q_1", subjectId: "sub_1", after: "ad_an_0123456789abcdef0123" };
    const keep = async () => (await keepAngle(person, { workspaceId: "ws_1", spark: ANGLE, made, ask }, deps(db)))!;
    const record = async (id: string) => (await readDraft(person, id, { db }))!;
    const before = await keep();
    await pairUsedAngle(person, { id: before, spark: ANGLE, plan: PLAN }, deps(db));
    for (const k of ["angle", "pairedAt", "planId"]) expect(await record(before)).not.toHaveProperty(k);
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const id = await keep();
    expect((await record(id)).angle).toEqual(ask);
    await pairUsedAngle(person, { id, spark: ANGLE, plan: PLAN }, deps(db));
    const used = await record(id);
    expect(used).toMatchObject({ angle: { ...ask, question: PLAN.about }, planId: PLAN.id, pairedAt: used.pairs[0]!.final.at });
    // Suggest another ends no chain, and what the one turned down was for stays an id.
    const passed = await keep();
    await declineAngle(person, passed, deps(db));
    expect((await record(passed)).angle).toEqual(ask);
    for (const k of ["pairedAt", "planId"]) expect(await record(passed)).not.toHaveProperty(k);
  });

  it("keeps nothing and gives no id with the switch off", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    const db = new FakeFirestore();
    expect(await suggest(db)).toBeNull();
    expect(db.dump("ai_drafts")).toEqual([]);
  });
});
