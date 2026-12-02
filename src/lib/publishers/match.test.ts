import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import type { TenantContext } from "@/lib/tenant/types";
import type { SearchStore } from "@/lib/search/types";
import { SUBJECT_FAILS_TO_SET_ASIDE, SUBJECT_RETRY_AFTER_MS } from "@/lib/types/publisher";
import { patchBrandState, readBrandState } from "./brandState";
import { brandSubjects, embedInWaves, MAX_EMBEDDED_SUBJECTS, matchTitles, MATCH_FLOOR_MS, subjectsReady, WAVE, WAVE_MS, type MapSubject, type SubjectVectors } from "./match";

/**
 * Matching under a deadline: texts embedded in waves, every wave that finished kept. A title is
 * matched only once every subject not set aside has its vector, so no match is final against part
 * of the map; a subject that fails to embed on 3 separate runs is set aside. Each run below starts
 * from a fresh cache, as a scheduled run or a request does.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
let t: number;
let db: FakeFirestore;
const TOOK = 1_000;
/** One wave of up to WAVE texts takes TOOK on the clock; running points one way, the rest another. */
const meaning = async (items: Array<{ content: string; title?: string }>) => {
  t += TOOK;
  return items.map((it) => (/run/i.test(it.title ?? it.content) ? [1, 0] : [0, 1]));
};
const embed = vi.fn(meaning);
const subjects = (n: number): MapSubject[] => Array.from({ length: n }, (_, i) => ({ id: `sub_s${String(i).padStart(4, "0")}`, name: i % 2 ? `Recipes ${i}` : `Running ${i}`, questions: [] }));
/** A run of its own: a fresh cache, as a scheduled run or a request has. */
const runDeps = (loadSubjects: () => Promise<{ subjects: MapSubject[]; stored: Map<string, number[]> }>) => ({ db, embed, clock: () => t, cache: new Map<string, SubjectVectors>(), loadSubjects });

beforeEach(() => {
  t = 0;
  db = new FakeFirestore();
  embed.mockReset();
  embed.mockImplementation(meaning);
});
afterEach(() => vi.unstubAllEnvs());

describe("embedding in waves", () => {
  it("keeps every wave that finished, starts none without WAVE_MS left, and says which failed and which were never tried", async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ content: `Running ${i}` }));
    // Room for 2 waves, no more: a third would start with less than WAVE_MS left.
    const got = await embedInWaves("us", items, "RETRIEVAL_QUERY", 2 * TOOK + WAVE_MS - 1, { embed, clock: () => t });
    expect(embed).toHaveBeenCalledTimes(2);
    expect(got.filter((g) => typeof g === "object")).toHaveLength(2 * WAVE);
    expect(got.slice(2 * WAVE)).toEqual(["skipped", "skipped"]);
    // A wave that throws: its texts failed, the rest never tried.
    let n = 0;
    const throws = vi.fn(async (list: Array<{ content: string }>) => {
      if (n++ === 1) throw new Error("429");
      return list.map(() => [1, 0]);
    });
    const failed = await embedInWaves("us", items, "RETRIEVAL_QUERY", Date.now() + 60_000, { embed: throws as never });
    expect(failed.slice(WAVE, 2 * WAVE)).toEqual(["failed", "failed", "failed", "failed"]);
    expect(failed.slice(2 * WAVE)).toEqual(["skipped", "skipped"]);
    // A text that comes back empty in a wave that answered failed on its own.
    const empty = await embedInWaves("us", items.slice(0, 2), "RETRIEVAL_QUERY", Date.now() + 60_000, { embed: (async () => [[1, 0], null]) as never });
    expect(empty).toEqual([{ vector: [1, 0] }, "failed"]);
    // A wave that never answers ends it, keeping what came before; a late wave is never a failure.
    let m = 0;
    const hangs = vi.fn(async (list: Array<{ content: string }>) => (m++ === 0 ? list.map(() => [1, 0]) : new Promise<never>(() => {})));
    const partial = await embedInWaves("us", items, "RETRIEVAL_QUERY", Date.now() + WAVE_MS + 50, { embed: hangs as never });
    expect(partial.slice(0, WAVE).every((g) => typeof g === "object")).toBe(true);
    expect(partial.slice(WAVE).every((g) => g === "skipped")).toBe(true);
  });
});

describe("matching titles", () => {
  it("leaves every title pending, embedding nothing, with no map or too little time", async () => {
    const none = await matchTitles(ctx, ["Running after 50"], 60_000, runDeps(async () => ({ subjects: [], stored: new Map() })));
    expect(none).toEqual([null]);
    const late = await matchTitles(ctx, ["Running after 50"], MATCH_FLOOR_MS - 1, runDeps(async () => ({ subjects: subjects(2), stored: new Map() })));
    expect(late).toEqual([null]);
    expect(embed).not.toHaveBeenCalled();
  });

  it("keeps every title pending while any subject is still to embed, and matches once all have vectors, across fresh runs", async () => {
    const all = subjects(18);
    // Ten have stored vectors; eight must be embedded, two waves.
    const stored = new Map(all.slice(0, 10).map((s) => [s.id, /run/i.test(s.name) ? [1, 0] : [0, 1]]));
    const load = vi.fn(async () => ({ subjects: all, stored }));
    // A run with time for one of the two waves: nothing is matched against part of the map.
    const first = await matchTitles(ctx, ["Hill runs", "Easy recipes"], MATCH_FLOOR_MS, runDeps(load));
    expect(first).toEqual([null, null]);
    expect(embed).toHaveBeenCalledTimes(1);
    // The next run (a fresh cache) has time: the eight are embedded, then the titles matched for good.
    t = 0;
    const second = await matchTitles(ctx, ["Hill runs", "Easy recipes"], 10 * TOOK + WAVE_MS, runDeps(load));
    expect(second[0]!.length).toBeGreaterThan(0);
    expect(second[1]!.length).toBeGreaterThan(0);
    expect(second[0]!.every((id) => /^sub_s\d+$/.test(id))).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("counts a subject that fails to embed once per run, sets it aside after 3 runs, then matches without it", async () => {
    const all = subjects(5);
    const stored = new Map(all.slice(0, 4).map((s) => [s.id, /run/i.test(s.name) ? [1, 0] : [0, 1]]));
    const load = async () => ({ subjects: all, stored });
    // The fifth subject comes back empty every time (a 429 on that one text).
    embed.mockImplementation(async (items) => {
      t += TOOK;
      return items.map((it) => (it.title === all[4]!.name ? null : /run/i.test(it.title ?? it.content) ? [1, 0] : [0, 1])) as never;
    });
    for (let run = 1; run <= SUBJECT_FAILS_TO_SET_ASIDE; run += 1) {
      t = 0;
      const deps = runDeps(load);
      expect(await matchTitles(ctx, ["Hill runs"], 10 * TOOK + WAVE_MS, deps)).toEqual(run < SUBJECT_FAILS_TO_SET_ASIDE ? [null] : [expect.any(Array)]);
      // Asked twice in one run: counted once.
      await matchTitles(ctx, ["Hill runs"], 10 * TOOK + WAVE_MS, deps);
      expect((await readBrandState(ctx, { db }))!.subjectFails[all[4]!.id]).toBe(run);
    }
    // Set aside: the next fresh run doesn't try it, and matches against the other four.
    t = 0;
    embed.mockClear();
    const deps = runDeps(load);
    const got = await matchTitles(ctx, ["Hill runs"], 10 * TOOK + WAVE_MS, deps);
    expect(got[0]!.length).toBeGreaterThan(0);
    expect(deps.cache.get("ten_A")!.setAside).toEqual([all[4]!.id]);
    expect(embed.mock.calls.every(([items]) => items.every((it: { title?: string }) => it.title !== all[4]!.name))).toBe(true);
  });

  it("tries a set aside subject again 7 days on, its count of failed runs started over", async () => {
    const all = subjects(5);
    const fifth = all[4]!;
    const stored = new Map(all.slice(0, 4).map((s) => [s.id, /run/i.test(s.name) ? [1, 0] : [0, 1]]));
    const load = async () => ({ subjects: all, stored });
    let broken = true;
    embed.mockImplementation(async (items) => {
      t += TOOK;
      return items.map((it) => (broken && it.title === fifth.name ? null : /run/i.test(it.title ?? it.content) ? [1, 0] : [0, 1])) as never;
    });
    const T0 = Date.parse("2026-12-01T00:00:00.000Z");
    const runAt = async (at: number) => {
      t = at;
      embed.mockClear();
      const deps = runDeps(load);
      const got = await matchTitles(ctx, ["Hill runs"], at + 10 * TOOK + WAVE_MS, deps);
      const tried = embed.mock.calls.some(([items]) => items.some((it: { title?: string }) => it.title === fifth.name));
      return { got, tried, state: (await readBrandState(ctx, { db }))! };
    };
    // Set aside on the third failed run, with the time kept.
    for (let run = 1; run <= SUBJECT_FAILS_TO_SET_ASIDE; run += 1) await runAt(T0 + run * 60_000);
    const aside = (await readBrandState(ctx, { db }))!;
    expect(aside.subjectFails[fifth.id]).toBe(SUBJECT_FAILS_TO_SET_ASIDE);
    const asideAt = Date.parse(aside.subjectSetAsideAt[fifth.id]!);
    expect(asideAt).toBeGreaterThanOrEqual(T0 + SUBJECT_FAILS_TO_SET_ASIDE * 60_000);
    // Six days on it is still aside: not tried, and titles are matched without it.
    const sixDays = await runAt(asideAt + SUBJECT_RETRY_AFTER_MS - 24 * 60 * 60 * 1000);
    expect(sixDays.tried).toBe(false);
    expect(sixDays.got[0]).toEqual(expect.any(Array));
    // Seven days on it is tried again from nothing: it fails once more, so it counts 1 and titles wait.
    const sevenDays = await runAt(asideAt + SUBJECT_RETRY_AFTER_MS);
    expect(sevenDays.tried).toBe(true);
    expect(sevenDays.got).toEqual([null]);
    expect(sevenDays.state.subjectFails[fifth.id]).toBe(1);
    expect(sevenDays.state.subjectSetAsideAt[fifth.id]).toBeUndefined();
    // Once it embeds, titles are matched against every subject and its record is gone.
    broken = false;
    const fixed = await runAt(asideAt + SUBJECT_RETRY_AFTER_MS + 60_000);
    expect(fixed.tried).toBe(true);
    expect(fixed.got[0]).toEqual(expect.any(Array));
    expect(fixed.state.subjectFails[fifth.id]).toBeUndefined();
  });

  it("clears a subject's record once it leaves the map, and keeps every record when the map can't be read", async () => {
    const all = subjects(2);
    await patchBrandState(ctx, { subjectFails: { sub_gone0001: SUBJECT_FAILS_TO_SET_ASIDE, [all[0]!.id]: 1 }, subjectSetAsideAt: { sub_gone0001: "2026-11-30T00:00:00.000Z" } }, { db });
    // The map can't be read: nothing is cleared.
    await subjectsReady(ctx, runDeps(async () => Promise.reject(new Error("unavailable"))));
    expect((await readBrandState(ctx, { db }))!.subjectFails).toEqual({ sub_gone0001: SUBJECT_FAILS_TO_SET_ASIDE, [all[0]!.id]: 1 });
    // Read: the subject no longer on the map loses its record; the one still on it keeps its count.
    await subjectsReady(ctx, runDeps(async () => ({ subjects: all, stored: new Map() })));
    const state = (await readBrandState(ctx, { db }))!;
    expect(state.subjectFails).toEqual({ [all[0]!.id]: 1 });
    expect(state.subjectSetAsideAt).toEqual({});
  });

  it("sets aside a moved map's subjects past MAX_EMBEDDED_SUBJECTS without a vector, until brand search keeps theirs", async () => {
    const all = subjects(MAX_EMBEDDED_SUBJECTS + 5);
    const deps = runDeps(async () => ({ subjects: all, stored: new Map() }));
    await matchTitles(ctx, ["Hill runs"], 100 * TOOK, deps);
    const have = deps.cache.get("ten_A")!;
    expect(have.setAside).toHaveLength(5);
    expect(have.vectors).toHaveLength(MAX_EMBEDDED_SUBJECTS);
    expect(have.missing).toHaveLength(0);
  });

  it("reads the brand's subjects once for a request, however many titles it matches", async () => {
    const load = vi.fn(async () => ({ subjects: subjects(4), stored: new Map() }));
    const deps = runDeps(load);
    await matchTitles(ctx, ["Hill runs"], 10 * TOOK + WAVE_MS, deps);
    await matchTitles(ctx, ["Easy recipes"], 20 * TOOK + WAVE_MS, deps);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("a moved map's subjects", () => {
  it("are its decided subjects, newest first, with their stored brand search vectors", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    db.seed("brand_maps", "bm_ten_A", { tenantId: "ten_A", rev: 1, identity: {}, subjects: [], names: [], moved: { at: "2026-11-01T00:00:00Z", arrayHash: "x", ids: [], suggestions: [] } });
    const store = brandMapRecords(ctx, db);
    await store.create("sub", "sub_old001", { name: "Running", status: "decided", createdAt: "2026-10-01T00:00:00Z" });
    await store.create("sub", "sub_new001", { name: "Knee pain", status: "decided", createdAt: "2026-11-20T00:00:00Z" });
    await store.create("sub", "sub_prop01", { name: "Proposed", status: "proposed", createdAt: "2026-11-21T00:00:00Z" });
    const vectorOf = vi.fn(async (key: string) => (key.endsWith("sub_old001") ? [1, 0] : null));
    const set = await brandSubjects(ctx, { db, search: { vectorOf } as unknown as SearchStore });
    expect(set.subjects.map((s) => s.id)).toEqual(["sub_new001", "sub_old001"]);
    expect([...set.stored.keys()]).toEqual(["sub_old001"]);
    expect(vectorOf).toHaveBeenCalledTimes(2);
  });
});
