import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import type { TenantContext } from "@/lib/tenant/types";
import type { SearchStore } from "@/lib/search/types";
import { brandSubjects, embedInWaves, matchTitles, MATCH_FLOOR_MS, WAVE, WAVE_MS, type MapSubject, type SubjectVectors } from "./match";

/**
 * Matching under a deadline: texts embedded in waves, every wave that finished kept, the rest left
 * pending; a moved map's subjects from their stored vectors, the ones without embedded over as many
 * checks as it takes, with titles matched against the subjects that have vectors meanwhile.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
let t: number;
const TOOK = 1_000;
/** One wave of up to WAVE texts takes TOOK on the clock; running points one way, the rest another. */
const embed = vi.fn(async (items: Array<{ content: string; title?: string }>) => {
  t += TOOK;
  return items.map((it) => (/run/i.test(it.title ?? it.content) ? [1, 0] : [0, 1]));
});

beforeEach(() => {
  t = 0;
  embed.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("embedding in waves", () => {
  it("keeps every wave that finished, starts none without WAVE_MS left, and stops at one that runs late", async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ content: `Running ${i}` }));
    // Room for 2 waves, no more: a third would start with less than WAVE_MS left.
    const got = await embedInWaves("us", items, "RETRIEVAL_QUERY", 2 * TOOK + WAVE_MS - 1, { embed, clock: () => t });
    expect(embed).toHaveBeenCalledTimes(2);
    expect(got.filter(Boolean)).toHaveLength(2 * WAVE);
    expect(got.slice(2 * WAVE).every((v) => v === null)).toBe(true);
    // A wave that never answers ends it, keeping what came before.
    let n = 0;
    const hangs = vi.fn(async (list: Array<{ content: string }>) => (n++ === 0 ? list.map(() => [1, 0]) : new Promise<never>(() => {})));
    const partial = await embedInWaves("us", items, "RETRIEVAL_QUERY", Date.now() + WAVE_MS + 50, { embed: hangs as never });
    expect(partial.slice(0, WAVE).every(Boolean)).toBe(true);
    expect(partial.slice(WAVE).every((v) => v === null)).toBe(true);
  });
});

describe("matching titles", () => {
  const subjects = (n: number): MapSubject[] => Array.from({ length: n }, (_, i) => ({ id: `sub_s${String(i).padStart(4, "0")}`, name: i % 2 ? `Recipes ${i}` : `Running ${i}`, questions: [] }));

  it("leaves every title pending, embedding nothing, with no map or too little time", async () => {
    const none = await matchTitles(ctx, ["Running after 50"], 60_000, { embed, clock: () => t, loadSubjects: async () => ({ subjects: [], stored: new Map() }) });
    expect(none).toEqual([null]);
    const late = await matchTitles(ctx, ["Running after 50"], MATCH_FLOOR_MS - 1, { embed, clock: () => t, loadSubjects: async () => ({ subjects: subjects(2), stored: new Map() }) });
    expect(late).toEqual([null]);
    expect(embed).not.toHaveBeenCalled();
  });

  it("embeds a moved map's missing subjects over several checks, matching against those that have vectors meanwhile", async () => {
    const all = subjects(40);
    // Ten have stored vectors; thirty must be embedded, WAVE at a time.
    const stored = new Map(all.slice(0, 10).map((s) => [s.id, /run/i.test(s.name) ? [1, 0] : [0, 1]]));
    const cache = new Map<string, SubjectVectors>();
    const deps = { embed, clock: () => t, cache, loadSubjects: vi.fn(async () => ({ subjects: all, stored })) };
    // Time for 4 waves: half of it to the missing subjects (1 wave, 4 of 30), the rest to titles (3 waves).
    const titles = Array.from({ length: 14 }, (_, i) => (i % 2 ? `Easy recipes ${i}` : `Hill runs ${i}`));
    const first = await matchTitles(ctx, titles, 4 * TOOK + WAVE_MS - 1, deps);
    expect(cache.get("ten_A")!.vectors).toHaveLength(10 + WAVE);
    expect(cache.get("ten_A")!.missing).toHaveLength(30 - WAVE);
    // The first 3 waves of titles were matched against the 14 subjects with vectors; the last 2 wait.
    expect(first.slice(0, 3 * WAVE).every((s) => s !== null && s.length > 0)).toBe(true);
    expect(first.slice(3 * WAVE)).toEqual([null, null]);
    // The next check carries on with the subjects still missing, and reads the map no more.
    t = 0;
    for (let i = 0; i < 4; i += 1) {
      t = 0;
      await matchTitles(ctx, ["Running"], 10 * TOOK + WAVE_MS, deps);
    }
    expect(cache.get("ten_A")!.missing).toHaveLength(0);
    expect(cache.get("ten_A")!.vectors).toHaveLength(40);
    expect(deps.loadSubjects).toHaveBeenCalledTimes(1);
  });

  it("keeps titles pending while no subject has a vector yet", async () => {
    const cache = new Map<string, SubjectVectors>();
    // Time for one wave only: it goes to the subjects, so no title is matched (and none by a guess).
    const got = await matchTitles(ctx, ["Running after 50"], TOOK + WAVE_MS - 1, { embed, clock: () => t, cache, loadSubjects: async () => ({ subjects: subjects(8), stored: new Map() }) });
    expect(got).toEqual([null]);
    expect(cache.get("ten_A")!.vectors.length).toBe(WAVE);
  });
});

describe("a moved map's subjects", () => {
  it("are its decided subjects, newest first, with their stored brand search vectors", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    const db = new FakeFirestore();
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
