import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubOf } from "./feeders";
import { indexSource, indexSources } from "./indexer";
import { MemorySearchIndex } from "./memoryStore";
import { FAMILY_RESUMES, FAMILY_TURNS, isFamilyTurn, isSweepTick, runSearchSweeps, sweepBrand } from "./sweep";
import type { SearchKind, SearchSource, SearchStore } from "./types";

vi.mock("@/lib/tenant/searchIndex", () => ({
  searchStoreFor: () => {
    throw new Error("tests pass their own store");
  },
}));

const ctx = { tenantId: "ten_fernleaf", region: "us" as const, source: "system" as const };
const unitEmbed = vi.fn(async (items: unknown[]) => items.map(() => [1, 0, 0]));
const src = (kind: SearchKind, ref: string, body: string): SearchSource => ({ kind, ref, title: ref, body });
const reader = (sources: SearchSource[], complete: SearchKind[]) => async () => ({ stubs: sources.map(stubOf), complete: new Set(complete) });

describe("sweepBrand", () => {
  beforeEach(() => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_KIND_IDEA_BOARD_ENABLED", "true");
    unitEmbed.mockClear();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("indexes new records, skips unchanged ones and re-indexes changed ones", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    const first = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader([src("idea_board", "i1", "Repot in spring"), src("note", "n1", "Fans love citrus")], ["idea_board", "note"]) });
    expect(first).toMatchObject({ records: 2, changed: 2, indexed: 2, removed: 0 });
    const again = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader([src("idea_board", "i1", "Repot in spring"), src("note", "n1", "Fans love citrus")], ["idea_board", "note"]) });
    expect(again).toMatchObject({ changed: 0, indexed: 0 });
    expect(unitEmbed).toHaveBeenCalledTimes(2);
    const changed = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader([src("idea_board", "i1", "Repot in autumn"), src("note", "n1", "Fans love citrus")], ["idea_board", "note"]) });
    expect(changed).toMatchObject({ changed: 1, indexed: 1 });
    expect((await store.words("autumn", { limit: 5 })).length).toBe(1);
  });

  // What one record holds in the store, under the name it is stored as.
  const raw = (index: MemorySearchIndex) => ({
    manifests: [...(index.manifests.get(ctx.tenantId)?.values() ?? [])].map((m) => `${m.kind} ${m.sourceKey}`),
    chunks: [...(index.chunks.get(ctx.tenantId)?.values() ?? [])].map((c) => `${c.kind} ${c.sourceKey}`),
  });
  // An Idea Board item stored with two chunks under `name`.
  const seedIdea = async (store: SearchStore, name: "idea" | "idea_board") => {
    const sourceKey = `${name}:i1`;
    const stored = (n: number) => ({ tenantId: ctx.tenantId, kind: name, ref: "i1", sourceKey, chunk: n, title: "i1", text: `Repot in spring ${n}`, url: "", lang: "en", updatedAt: "2026-11-20T10:00:00.000Z", embedding: [1, 0, 0] });
    await store.putSource({ sourceKey, kind: name, ref: "i1", hash: "h", chunks: 2, embedded: true, indexedAt: "2026-11-20T10:00:00.000Z", version: "v0" }, [stored(0), stored(1)], 0);
  };
  const ideaRead = () => reader([src("idea_board", "i1", "Repot in spring")], ["idea_board"]);

  it("moves an Idea Board item stored as idea to idea_board when the switch is on", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    await seedIdea(store, "idea");
    // Before the check it is found, as idea_board.
    expect((await store.words("repot", { limit: 5, kinds: ["idea_board"] })).map((h) => h.kind)).toEqual(["idea_board", "idea_board"]);

    const c = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: ideaRead() });
    expect(c).toMatchObject({ removed: 1, indexed: 1 });
    expect(await store.getManifest("idea:i1")).toBeNull();
    expect(raw(index)).toEqual({ manifests: ["idea_board idea_board:i1"], chunks: ["idea_board idea_board:i1"] });
    expect(await store.getManifest("idea_board:i1")).toMatchObject({ kind: "idea_board", ref: "i1" });
    // The next check finds nothing to do.
    expect(await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: ideaRead() })).toMatchObject({ changed: 0, removed: 0 });
  });

  it("keeps writing idea while the switch is off, and leaves an item stored as idea alone", async () => {
    vi.stubEnv("SEARCH_KIND_IDEA_BOARD_ENABLED", "false");
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    const first = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: ideaRead() });
    expect(first).toMatchObject({ indexed: 1, removed: 0 });
    expect(raw(index)).toEqual({ manifests: ["idea idea:i1"], chunks: ["idea idea:i1"] });
    expect(await store.getManifest("idea:i1")).toMatchObject({ kind: "idea_board" });
    expect((await store.words("repot", { limit: 5, kinds: ["idea_board"] })).map((h) => h.kind)).toEqual(["idea_board"]);

    const again = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: ideaRead() });
    expect(again).toMatchObject({ changed: 0, removed: 0, indexed: 0 });
    expect(unitEmbed).toHaveBeenCalledTimes(1);
  });

  it("rolls back: with the switch off again, an idea_board entry is removed, chunks too, and indexed again as idea", async () => {
    vi.stubEnv("SEARCH_KIND_IDEA_BOARD_ENABLED", "false");
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    await seedIdea(store, "idea_board");
    expect((await store.words("repot", { limit: 5, kinds: ["idea_board"] })).length).toBe(2);

    const c = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: ideaRead() });
    expect(c).toMatchObject({ removed: 1, indexed: 1 });
    expect(await store.getManifest("idea_board:i1")).toBeNull();
    expect(raw(index)).toEqual({ manifests: ["idea idea:i1"], chunks: ["idea idea:i1"] });
  });

  it("removes what is gone, but only for kinds read in full", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader([src("idea_board", "i1", "a"), src("note", "n1", "b")], ["idea_board", "note"]) });
    // The note read failed (not complete) and the idea is gone.
    const c = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader([], ["idea_board"]) });
    expect(c.removed).toBe(1);
    expect(await store.getManifest("idea_board:i1")).toBeNull();
    expect(await store.getManifest("note:n1")).not.toBeNull();
  });

  it("says which kinds it couldn't read, so a backfill counts them as failures", async () => {
    const store = new MemorySearchIndex().storeFor(ctx);
    const read = async () => ({ stubs: [stubOf(src("idea_board", "i1", "a"))], complete: new Set<SearchKind>(["idea_board"]), failed: new Set<SearchKind>(["subject", "note"]) });
    expect(await sweepBrand(ctx, {}, { store, embed: unitEmbed, read })).toMatchObject({ indexed: 1, failed: 0, unread: ["note", "subject"] });
    expect((await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader([], ["idea_board"]) })).unread).toEqual([]);
  });

  describe("a save written through while it reads the brand (ADR-0025)", () => {
    // A subject the sweep reads as it was, proposed and with its old name.
    const before: SearchSource = { kind: "subject", ref: "sub_1", title: "Repotting figs", body: "Repotting figs", status: "proposed" };
    // A save a second after the check began, as write-through stamps it.
    const later = () => new Date(Date.now() + 1000);
    let index: MemorySearchIndex;
    async function setup() {
      index = new MemorySearchIndex();
      const store = index.storeFor(ctx);
      await indexSource(ctx, before, { store, embed: unitEmbed, granted: true });
      return store;
    }
    const textOf = (ref: string) => [...(index.chunks.get(ctx.tenantId)?.values() ?? [])].filter((c) => c.ref === ref).map((c) => c.text);
    const saving = (store: SearchStore, saved: SearchSource | null, stubs = [before]) => async () => {
      const read = stubs.map(stubOf);
      if (saved) await indexSource(ctx, saved, { store, embed: unitEmbed, granted: true, now: later });
      return { stubs: read, complete: new Set<SearchKind>(["subject"]) };
    };

    it("keeps a rename saved since the read began, never the text it read", async () => {
      const store = await setup();
      const renamed = { ...before, title: "Repotting fiddle leaf figs", body: "Repotting fiddle leaf figs" };
      const c = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: saving(store, renamed) });
      expect(c).toMatchObject({ changed: 1, indexed: 0, unchanged: 1 });
      expect(textOf("sub_1")).toEqual(["Repotting fiddle leaf figs"]);
    });

    it("keeps a status saved since the read began, never the status it read", async () => {
      const store = await setup();
      const c = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: saving(store, { ...before, status: "decided" }) });
      expect(c).toMatchObject({ changed: 1, unchanged: 1 });
      expect((await store.getManifest("subject:sub_1"))?.status).toBe("decided");
      expect((await store.meaning([1, 0, 0], { limit: 5 })).map((h) => h.status)).toEqual(["decided"]);
    });

    it("never removes a record saved since the read began, nor puts back one removed since the listing", async () => {
      const store = await setup();
      // A new subject saved while the check read the map: not in what it read, and not gone.
      const fresh: SearchSource = { kind: "subject", ref: "sub_2", title: "Pet safe plants", body: "Pet safe plants", status: "proposed" };
      await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: saving(store, fresh) });
      expect(await store.getManifest("subject:sub_2")).not.toBeNull();
      // sub_1 removed (forced) after the check listed the index: its stale read doesn't bring it back.
      const removing: SearchStore = {
        ...store,
        listManifests: async () => {
          const listed = await store.listManifests();
          await store.removeSource("subject:sub_1");
          return listed;
        },
      };
      const c = await sweepBrand(ctx, {}, { store: removing, embed: unitEmbed, read: reader([before, fresh], ["subject"]) });
      expect(c.indexed).toBe(0);
      expect(await store.getManifest("subject:sub_1")).toBeNull();
    });

    it("never removes as gone a record written through after it listed the index (4 Dec addendum)", async () => {
      const store = await setup();
      // An article read again and written through after the listing: the read missed it.
      const writing: SearchStore = {
        ...store,
        listManifests: async () => {
          const listed = await store.listManifests();
          await indexSource(ctx, { ...before, title: "Repotting figs, read again", body: "Repotting figs, read again" }, { store, embed: unitEmbed, granted: true, now: later });
          return listed;
        },
      };
      const c = await sweepBrand(ctx, {}, { store: writing, embed: unitEmbed, read: reader([], ["subject"]) });
      expect(c.removed).toBe(0);
      expect(textOf("sub_1")).toEqual(["Repotting figs, read again"]);
      // Next time it is gone for real, and goes.
      expect((await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader([], ["subject"]), clock: () => Date.now() + 5000 })).removed).toBe(1);
    });

    it("on a family turn, never puts back a record removed while it read the brand", async () => {
      vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
      const store = await setup();
      // A note's subject removed (forced, at once) after the map was read and before the listing.
      const read = async () => {
        const stubs = [stubOf({ ...before, title: "Repotting figs again", body: "Repotting figs again" })];
        await store.removeSource("subject:sub_1");
        return { stubs, complete: new Set<SearchKind>(["subject"]) };
      };
      const c = await sweepBrand(ctx, { familyNow: true }, { store, embed: unitEmbed, read });
      expect(c).toMatchObject({ indexed: 0, unchanged: 1 });
      expect(await store.getManifest("subject:sub_1")).toBeNull();
      // Off its turn nothing of the family is read, and the check lists the index once.
      const list = vi.spyOn(store, "listManifests");
      await sweepBrand(ctx, { familyNow: false }, { store, embed: unitEmbed, read: reader([], []) });
      expect(list).toHaveBeenCalledTimes(1);
    });
  });

  it("finds a record written through since the last check unchanged, its status saved on its own too (4 Dec addendum)", async () => {
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    const store = new MemorySearchIndex().storeFor(ctx);
    const proposed: SearchSource = { kind: "subject", ref: "sub_1", title: "Repotting figs", body: "Repotting figs", status: "proposed" };
    await indexSources(ctx, [proposed], { store, embed: unitEmbed });
    expect(await sweepBrand(ctx, { familyNow: true }, { store, embed: unitEmbed, read: reader([proposed], ["subject"]) })).toMatchObject({ changed: 0 });
    const decided = { ...proposed, status: "decided" as const };
    await indexSources(ctx, [decided], { store, embed: unitEmbed });
    const put = vi.spyOn(store, "stampManifest");
    expect(await sweepBrand(ctx, { familyNow: true }, { store, embed: unitEmbed, read: reader([decided], ["subject"]) })).toMatchObject({ changed: 0, indexed: 0 });
    expect(put).not.toHaveBeenCalled();
    expect(unitEmbed).toHaveBeenCalledTimes(1);
  });

  it("tries text kept without vectors again only after a while", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    const noVectors = vi.fn(async (items: unknown[]) => items.map(() => null));
    const read = reader([src("idea_board", "i1", "a")], ["idea_board"]);
    const t0 = Date.parse("2026-11-17T10:00:00Z");
    await sweepBrand(ctx, {}, { store, embed: noVectors, read, clock: () => t0 });
    const soon = await sweepBrand(ctx, {}, { store, embed: noVectors, read, clock: () => Date.now() + 60_000 });
    expect(soon.changed).toBe(0);
    const later = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read, clock: () => Date.now() + 7 * 3600_000 });
    expect(later).toMatchObject({ changed: 1, indexed: 1 });
    expect((await store.getManifest("idea_board:i1"))?.embedded).toBe(true);
  });

  it("changes nothing on a dry run", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    const c = await sweepBrand(ctx, { dryRun: true }, { store, embed: unitEmbed, read: reader([src("idea_board", "i1", "a")], ["idea_board"]) });
    expect(c).toMatchObject({ records: 1, changed: 1, indexed: 0 });
    expect(unitEmbed).not.toHaveBeenCalled();
    expect(await store.listManifests()).toEqual([]);
  });

  it("says on a dry run why each changed record would be indexed (4 Dec addendum)", async () => {
    const store = new MemorySearchIndex().storeFor(ctx);
    const sub = (ref: string, body: string, status: "proposed" | "decided" = "proposed"): SearchSource => ({ kind: "subject", ref, title: ref, body, status });
    const t0 = Date.parse("2026-12-04T09:00:00Z");
    const now = () => new Date(t0);
    await indexSources(ctx, [sub("same", "a"), sub("text", "old words"), sub("status", "c"), sub("version", "d"), sub("gone", "e")], { store, embed: unitEmbed, now, granted: true });
    await indexSources(ctx, [sub("novec", "f")], { store, embed: async (items: unknown[]) => items.map(() => null), now, granted: true });
    // An entry written before write-through kept versions.
    const { version: _v, ...old } = (await store.getManifest("subject:version"))!;
    await store.putManifest(old);
    const read = async () => ({
      stubs: [
        ...[sub("same", "a"), sub("text", "new words"), sub("status", "c", "decided"), sub("version", "d"), sub("novec", "f"), sub("new", "g")].map(stubOf),
        { ...stubOf(sub("gone", "e changed")), load: async () => null },
      ],
      complete: new Set<SearchKind>(["subject"]),
    });
    unitEmbed.mockClear();
    const dry = await sweepBrand(ctx, { dryRun: true }, { store, embed: unitEmbed, read, clock: () => t0 + 7 * 3600_000 });
    expect(dry.changed).toBe(6);
    expect(dry.why).toEqual({ no_entry: 1, text: 1, status: 1, version: 1, no_vectors: 1, other: 1 });
    expect(dry.estimate).toBeUndefined();
    expect(unitEmbed).not.toHaveBeenCalled();
  });

  it("stops at the deadline and carries on next time", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    let now = 0;
    const embed = vi.fn(async (items: unknown[]) => {
      now += 1000;
      return items.map(() => [1, 0, 0]);
    });
    const read = reader([src("idea_board", "a", "x"), src("idea_board", "b", "y"), src("idea_board", "c", "z")], ["idea_board"]);
    const first = await sweepBrand(ctx, { deadlineMs: 1500 }, { store, embed, read, clock: () => now });
    expect(first.partial).toBe(true);
    expect(first.indexed).toBe(2);
    const second = await sweepBrand(ctx, { deadlineMs: 99_999 }, { store, embed, read, clock: () => now });
    expect(second).toMatchObject({ changed: 1, indexed: 1, partial: false });
  });
});

describe("runSearchSweeps", () => {
  afterEach(() => vi.unstubAllEnvs());
  const tenant = (id: string, grantedFeatures: string[] = []) => ({ id, region: "us", grantedFeatures }) as never;

  it("does nothing while off, or between sweep ticks", async () => {
    const listTenants = vi.fn(async () => [tenant("ten_a")]);
    expect((await runSearchSweeps({ deadlineMs: 1e12 }, { listTenants, clock: () => 0 })).scanned).toBe(false);
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    expect(isSweepTick(120_000)).toBe(false);
    expect((await runSearchSweeps({ deadlineMs: 1e12 }, { listTenants, clock: () => 120_000 })).scanned).toBe(false);
    expect(listTenants).not.toHaveBeenCalled();
  });

  it("checks only brands granted search when the deployment keeps it for some", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "brand_search");
    const index = new MemorySearchIndex();
    const read = vi.fn(async (_ctx: { tenantId: string }) => ({ stubs: [], complete: new Set<SearchKind>() }));
    const r = await runSearchSweeps(
      { deadlineMs: 1e12 },
      { listTenants: async () => [tenant("ten_a", ["brand_search"]), tenant("ten_b")], clock: () => 0, read, store: index.storeFor({ tenantId: "ten_a" }) },
    );
    expect(r).toMatchObject({ scanned: true, swept: 1 });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[0]).toMatchObject({ tenantId: "ten_a" });
  });
});

describe("the brand map family's turn (ADR-0025)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const tenant = (id: string, grantedFeatures: string[] = []) => ({ id, region: "us", grantedFeatures }) as never;
  const CHECK_MS = 600_000;

  it("comes once in 36 checks (about 6 hours) for each brand, at a check picked from its id", () => {
    for (const id of ["ten_a", "ten_b", "ten_fernleaf"]) {
      const turns = Array.from({ length: FAMILY_TURNS * 2 }, (_, i) => isFamilyTurn(id, i * CHECK_MS)).filter(Boolean);
      expect(turns).toHaveLength(2);
    }
    const slots = new Set(["ten_a", "ten_b", "ten_c", "ten_d", "ten_e", "ten_f"].map((id) => Array.from({ length: FAMILY_TURNS }, (_, i) => i).find((i) => isFamilyTurn(id, i * CHECK_MS))));
    expect(slots.size).toBeGreaterThan(1);
  });

  it("checks every brand with the family switch on: brands without search only on their turn, for the family only", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "brand_search");
    const index = new MemorySearchIndex();
    const read = vi.fn(async (_ctx: { tenantId: string }, _opts: unknown) => ({ stubs: [], complete: new Set<SearchKind>() }));
    const tenants = [tenant("ten_granted", ["brand_search"]), tenant("ten_plain")];
    const turnOf = (id: string) => Array.from({ length: FAMILY_TURNS }, (_, i) => i * CHECK_MS).find((t) => isFamilyTurn(id, t))!;
    const sweep = (at: number) => runSearchSweeps({ deadlineMs: 1e15 }, { listTenants: async () => tenants, clock: () => at, read, store: index.storeFor({ tenantId: "x" }) });

    // On ten_plain's turn: both are checked, ten_plain for the family only, and first.
    const plainTurn = turnOf("ten_plain");
    expect(await sweep(plainTurn)).toMatchObject({ scanned: true, swept: 2 });
    expect(read.mock.calls.map(([c, o]) => [c.tenantId, o])).toEqual([
      ["ten_plain", { familyOnly: true, familyNow: true, kinds: undefined, peopleNow: true }],
      ["ten_granted", { familyOnly: false, familyNow: isFamilyTurn("ten_granted", plainTurn), kinds: undefined, peopleNow: isFamilyTurn("ten_granted", plainTurn) }],
    ]);

    // Off its turn: only the granted brand, which leaves the family for its own turn.
    read.mockClear();
    const off = Array.from({ length: FAMILY_TURNS }, (_, i) => i * CHECK_MS).find((t) => !isFamilyTurn("ten_plain", t) && !isFamilyTurn("ten_granted", t))!;
    expect(await sweep(off)).toMatchObject({ swept: 1 });
    expect(read.mock.calls.map(([c, o]) => [c.tenantId, o])).toEqual([["ten_granted", { familyOnly: false, familyNow: false, kinds: undefined, peopleNow: false }]]);

    // With the family switch off, as before: granted brands only, everything read.
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "false");
    read.mockClear();
    expect(await sweep(plainTurn)).toMatchObject({ swept: 1 });
    expect(read.mock.calls[0]?.[0]).toMatchObject({ tenantId: "ten_granted" });
  });

  it("reads people kinds (voice chats) on the brand's own turn only, whatever the family switch says (ADR-0032)", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    const index = new MemorySearchIndex();
    const read = vi.fn(async (_ctx: { tenantId: string }, _opts: unknown) => ({ stubs: [], complete: new Set<SearchKind>() }));
    const tenants = [tenant("ten_granted", ["brand_search"])];
    const at = (turn: boolean) => Array.from({ length: FAMILY_TURNS }, (_, i) => i * CHECK_MS).find((t) => isFamilyTurn("ten_granted", t) === turn)!;
    for (const turn of [true, false]) {
      read.mockClear();
      await runSearchSweeps({ deadlineMs: 1e15 }, { listTenants: async () => tenants, clock: () => at(turn), read, store: index.storeFor({ tenantId: "x" }) });
      expect(read.mock.calls[0]?.[1]).toMatchObject({ familyNow: false, peopleNow: turn });
    }
  });

  it("indexes a brand without search for the family only, and leaves kinds not read alone", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    await store.putSource({ sourceKey: "article:old", kind: "article", ref: "old", hash: "h", chunks: 0, embedded: true, indexedAt: "" }, [], 0);
    const family: SearchSource[] = [
      { kind: "subject", ref: "sub_1", title: "Repotting figs", body: "Repotting figs", status: "decided" },
      { kind: "situation", ref: "sit_1", title: "Outgrown pot", body: "Outgrown pot", status: "proposed" },
    ];
    const c = await sweepBrand(ctx, { familyOnly: true, familyNow: true }, { store, embed: unitEmbed, read: reader(family, ["subject", "situation"]) });
    expect(c).toMatchObject({ indexed: 2, failed: 0, removed: 0 });
    expect(await store.getManifest("article:old")).not.toBeNull();
    expect((await store.getManifest("situation:sit_1"))?.status).toBe("proposed");
  });

  it("estimates what --apply would embed on a dry run, and what would only get its status", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    const note = { kind: "note" as const, ref: "bn_1", title: "We repot in spring", body: "We repot in spring" };
    await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader([note], ["note"]) });
    unitEmbed.mockClear();
    const sources = [{ ...note, status: "kept" as const }, { kind: "subject" as const, ref: "sub_1", title: "Figs", body: "Figs", status: "decided" as const }];
    const dry = await sweepBrand(ctx, { dryRun: true, estimate: true }, { store, embed: unitEmbed, read: reader(sources, ["note", "subject"]) });
    expect(dry.estimate).toEqual({ chunks: 1, chars: 8, statusOnly: 1 });
    expect(unitEmbed).not.toHaveBeenCalled();
    // An indexed note with no status gets "kept" on the next check, with no embedding.
    const real = await sweepBrand(ctx, {}, { store, embed: unitEmbed, read: reader(sources, ["note", "subject"]) });
    expect(real).toMatchObject({ indexed: 1, unchanged: 1 });
    expect(unitEmbed).toHaveBeenCalledTimes(1);
    expect((await store.getManifest("note:bn_1"))?.status).toBe("kept");
  });
});


describe("a family turn that runs out of time (4 Dec addendum)", () => {
  beforeEach(() => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "brand_search");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const CHECK_MS = 600_000;
  const tenant = (id: string, grantedFeatures: string[] = []) => ({ id, region: "us", grantedFeatures }) as never;
  const tenants = [tenant("ten_granted", ["brand_search"]), tenant("ten_plain")];
  const listTenants = async () => tenants;
  const turnFor = (id: string) => (t: number) => isFamilyTurn(id, t);
  // Checks after now: the indexer stamps entries with the real time, and an entry stamped after a
  // check began reading is left alone by it. A whole number of 6 hour cycles, so slots don't move.
  const BASE = Date.parse("2030-01-01T00:00:00.000Z");
  // ten_plain's turn, with the two checks after it nobody's turn.
  const plainTurn = Array.from({ length: FAMILY_TURNS }, (_, i) => BASE + i * CHECK_MS).find(
    (t) => turnFor("ten_plain")(t) && [t, t + CHECK_MS, t + 2 * CHECK_MS].every((x) => !turnFor("ten_granted")(x)) && !turnFor("ten_plain")(t + CHECK_MS) && !turnFor("ten_plain")(t + 2 * CHECK_MS),
  )!;
  const subjects = (n: number, tag = "") => Array.from({ length: n }, (_, i): SearchSource => ({ kind: "subject", ref: `sub_${i}`, title: `Subject ${i}${tag}`, body: `Subject ${i}${tag}`, status: "decided" }));

  /** A check at `startedMs` with 30 s, where each embedding takes 15 s. */
  function setup(
    read: (ctx: { tenantId: string }, opts: { familyNow?: boolean }) => Promise<{ stubs: ReturnType<typeof stubOf>[]; complete: Set<SearchKind> }>,
    wrap: (store: SearchStore) => SearchStore = (store) => store,
    tenantList: () => Promise<never[]> = listTenants,
  ) {
    const index = new MemorySearchIndex();
    let now = 0;
    const embed = vi.fn(async (items: unknown[]) => {
      now += 15_000;
      return items.map(() => [1, 0, 0]);
    });
    const reads = vi.fn(read);
    const check = (startedMs: number, budget = 30_000) => {
      now = startedMs;
      return runSearchSweeps({ deadlineMs: startedMs + budget, startedMs }, { listTenants: tenantList, clock: () => now, read: reads, embed, storeFor: (ctx) => wrap(index.storeFor(ctx)) });
    };
    const familyReads = () => reads.mock.calls.filter(([c, o]) => c.tenantId === "ten_plain" && o.familyNow).length;
    return { index, check, reads, familyReads, tick: (ms: number) => (now += ms) };
  }
  const plainRead = (stubs: () => SearchSource[]) => async (c: { tenantId: string }, o: { familyNow?: boolean }) => ({
    stubs: c.tenantId === "ten_plain" && o.familyNow ? stubs().map(stubOf) : [],
    complete: new Set<SearchKind>(o.familyNow ? ["subject"] : []),
  });

  it("carries the brand's partial check and its records left in the result, and logs a WARNING with counts only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { check } = setup(plainRead(() => subjects(3)));
    const r = await check(plainTurn);
    expect(r).toMatchObject({ scanned: true, swept: 1, indexed: 2, notReached: 1 });
    expect(r.unfinished).toEqual([{ tenantId: "ten_plain", family: true, reached: true, partial: true, left: 1, leftKinds: ["subject"], unread: [], familyNext: true }]);
    const lines = warn.mock.calls.map(([line]) => String(line)).filter((l) => l.includes("SEARCH_FAMILY_PARTIAL"));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ severity: "WARNING", code: "SEARCH_FAMILY_PARTIAL", partial: 1, notBegun: 0, left: 1, carriedOn: 1, leftToTurn: 0 });
    expect(lines[0]).not.toContain("ten_");
    expect(lines[0]).not.toContain("Subject");
  });

  it("says which kinds a brand's check couldn't read", async () => {
    const { check } = setup(async (c) => ({ stubs: [], complete: new Set<SearchKind>(), ...(c.tenantId === "ten_granted" ? { failed: new Set<SearchKind>(["note"]) } : {}) }));
    const r = await check(plainTurn + CHECK_MS);
    expect(r.unfinished).toEqual([{ tenantId: "ten_granted", family: false, reached: true, partial: false, left: 0, leftKinds: [], unread: ["note"], familyNext: false }]);
  });

  it("reads the family again at the brand's next check, after the other brands, and stops once it is done", async () => {
    const { index, check, reads, familyReads } = setup(plainRead(() => subjects(3)));
    await check(plainTurn);
    expect(await index.storeFor({ tenantId: "ten_plain" }).familyResume()).toMatchObject({ resumes: 1 });
    reads.mockClear();
    const next = await check(plainTurn + CHECK_MS);
    expect(reads.mock.calls.map(([c]) => c.tenantId)).toEqual(["ten_granted", "ten_plain"]);
    expect(reads.mock.calls[1]).toEqual([expect.objectContaining({ tenantId: "ten_plain" }), expect.objectContaining({ familyOnly: true, familyNow: true })]);
    expect(next).toMatchObject({ indexed: 1, unfinished: [] });
    expect(await index.storeFor({ tenantId: "ten_plain" }).familyResume()).toBeNull();
    reads.mockClear();
    await check(plainTurn + 2 * CHECK_MS);
    expect(familyReads()).toBe(0);
  });

  it("carries on a family turn time ran out before it began", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { check, familyReads } = setup(plainRead(() => subjects(1)));
    const r = await check(plainTurn, 5_000);
    expect(r).toMatchObject({ swept: 0, notReached: 2 });
    expect(r.unfinished).toEqual([{ tenantId: "ten_plain", family: true, reached: false, partial: true, left: 0, leftKinds: [], unread: [], familyNext: true }]);
    expect(JSON.parse(warn.mock.calls.map(([l]) => String(l)).find((l) => l.includes("SEARCH_FAMILY_PARTIAL"))!)).toMatchObject({ partial: 0, notBegun: 1, carriedOn: 1 });
    await check(plainTurn + CHECK_MS);
    expect(familyReads()).toBe(1);
  });

  it(`leaves a brand whose family never fits a check to its own turn after ${FAMILY_RESUMES} checks`, async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let n = 0;
    // Every read finds every subject changed, so no check ever finishes.
    const { index, check, familyReads } = setup(plainRead(() => subjects(3, ` v${(n += 1)}`)));
    const results = [];
    for (let i = 0; i <= FAMILY_RESUMES + 1; i++) results.push(await check(plainTurn + i * CHECK_MS));
    expect(familyReads()).toBe(1 + FAMILY_RESUMES);
    expect(results.map((r) => r.unfinished[0]?.familyNext ?? null)).toEqual([...Array.from({ length: FAMILY_RESUMES }, () => true), false, null]);
    expect(await index.storeFor({ tenantId: "ten_plain" }).familyResume()).toBeNull();
  });

  it("never lets a note it can't read or keep stop the check", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const index = new MemorySearchIndex();
    const broken = (ctx: { tenantId: string }): SearchStore => ({
      ...index.storeFor(ctx),
      familyResume: () => {
        throw new Error("search_index_bad_tenant");
      },
      setFamilyResume: async () => {
        throw new Error("unavailable");
      },
    });
    const read = plainRead(() => subjects(1));
    const r = await runSearchSweeps({ deadlineMs: plainTurn + 5_000, startedMs: plainTurn }, { listTenants, clock: () => plainTurn, read, storeFor: broken });
    expect(r.unfinished).toEqual([{ tenantId: "ten_plain", family: true, reached: false, partial: true, left: 0, leftKinds: [], unread: [], familyNext: false }]);
  });

  it("carries a turn on only when records of the family were left, not other kinds (review)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // ten_granted's turn, with the check after it nobody's.
    const grantedTurn = Array.from({ length: FAMILY_TURNS }, (_, i) => BASE + i * CHECK_MS).find(
      (t) => turnFor("ten_granted")(t) && !turnFor("ten_plain")(t) && !turnFor("ten_granted")(t + CHECK_MS) && !turnFor("ten_plain")(t + CHECK_MS),
    )!;
    const images = [1, 2, 3].map((i): SearchSource => ({ kind: "image", ref: `img_${i}`, title: `Image ${i}`, body: `A fig in a pot, ${i}` }));
    const grantedRead = (family: (now: boolean) => SearchSource[]) => async (c: { tenantId: string }, o: { familyNow?: boolean }) => ({
      stubs: c.tenantId === "ten_granted" ? family(Boolean(o.familyNow)).map(stubOf) : [],
      complete: new Set<SearchKind>(["image", ...(o.familyNow ? (["subject"] as const) : [])]),
    });
    // The family first: it is done, and only images are left when time runs out.
    const done = setup(grantedRead((now) => [...(now ? subjects(1) : []), ...images]));
    const r = await done.check(grantedTurn);
    expect(r.unfinished).toEqual([{ tenantId: "ten_granted", family: true, reached: true, partial: true, left: 2, leftKinds: ["image"], unread: [], familyNext: false }]);
    expect(await done.index.storeFor({ tenantId: "ten_granted" }).familyResume()).toBeNull();
    expect(warn.mock.calls.filter(([l]) => String(l).includes("SEARCH_FAMILY_PARTIAL"))).toHaveLength(0);
    // Images first: a subject is left too, so the family is carried on.
    const left = setup(grantedRead((now) => [...images, ...(now ? subjects(1) : [])]));
    const again = await left.check(grantedTurn);
    expect(again.unfinished).toEqual([{ tenantId: "ten_granted", family: true, reached: true, partial: true, left: 2, leftKinds: ["image", "subject"], unread: [], familyNext: true }]);
    expect(await left.index.storeFor({ tenantId: "ten_granted" }).familyResume()).toMatchObject({ resumes: 1 });
  });

  it("takes a note older than its carries could be as none, so one that can't be taken away still stops (review)", async () => {
    // Taking a note away fails; keeping one works.
    const stuck = (store: SearchStore): SearchStore => ({
      ...store,
      setFamilyResume: async (r) => {
        if (r === null) throw new Error("unavailable");
        return store.setFamilyResume(r);
      },
    });
    const { index, check, familyReads } = setup(plainRead(() => []), stuck);
    await index.storeFor({ tenantId: "ten_plain" }).setFamilyResume({ resumes: 1, at: new Date(plainTurn).toISOString() });
    for (let i = 1; i <= 12; i++) await check(plainTurn + i * CHECK_MS);
    // Within (FAMILY_RESUMES + 1) checks of when it was kept, then never again.
    expect(familyReads()).toBe(FAMILY_RESUMES + 1);
    // A note kept two hours ago, or with no time, is none.
    for (const at of [new Date(plainTurn - 2 * 3600_000).toISOString(), ""]) {
      const old = setup(plainRead(() => []));
      await old.index.storeFor({ tenantId: "ten_plain" }).setFamilyResume({ resumes: 1, at });
      await old.check(plainTurn + CHECK_MS);
      expect(old.familyReads()).toBe(0);
    }
  });

  it("never lets a carried turn take another brand's check: it runs after them, with the time left (review)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const two = [tenant("ten_slow", ["brand_search"]), tenant("ten_other", ["brand_search"])];
    const slowTurn = Array.from({ length: FAMILY_TURNS }, (_, i) => BASE + i * CHECK_MS).find(
      (t) => isFamilyTurn("ten_slow", t) && Array.from({ length: FAMILY_RESUMES + 2 }, (_, k) => t + k * CHECK_MS).every((x) => !isFamilyTurn("ten_other", x)),
    )!;
    let n = 0;
    // ten_slow's family never fits a check; ten_other has one changed record every check.
    const read = async (c: { tenantId: string }, o: { familyNow?: boolean }) => {
      n += 1;
      const stubs: SearchSource[] =
        c.tenantId === "ten_slow" ? (o.familyNow ? subjects(3, ` v${n}`) : []) : [{ kind: "image", ref: "img_1", title: "Fig", body: `A fig in a pot, ${n}` }];
      return { stubs: stubs.map(stubOf), complete: new Set<SearchKind>(["image", ...(o.familyNow ? (["subject"] as const) : [])]) };
    };
    const { check, reads } = setup(read, undefined, async () => two as never[]);
    // Its own turn goes first, as before: once in FAMILY_TURNS checks it may take the check.
    const own = await check(slowTurn);
    expect(reads.mock.calls[0]?.[0].tenantId).toBe("ten_slow");
    expect(own.unfinished[0]).toMatchObject({ tenantId: "ten_slow", familyNext: true });
    for (let i = 1; i <= FAMILY_RESUMES; i++) {
      reads.mockClear();
      const r = await check(slowTurn + i * CHECK_MS);
      // Every carried check reaches ten_other first, and ten_slow gets the time left.
      expect(reads.mock.calls.map(([c, o]) => `${c.tenantId}${o.familyNow ? " family" : ""}`)).toEqual(["ten_other", "ten_slow family"]);
      expect(r.notReached).toBe(0);
    }
  });

  it("carries on one brand's turn a check, taking turns, never two at once (review)", async () => {
    const three = [tenant("ten_a"), tenant("ten_b"), tenant("ten_granted", ["brand_search"])];
    // A check that is none of the three's own turn, nor the next one.
    const quiet = Array.from({ length: FAMILY_TURNS }, (_, i) => BASE + i * CHECK_MS).find((t) =>
      ["ten_a", "ten_b", "ten_granted"].every((id) => !isFamilyTurn(id, t) && !isFamilyTurn(id, t + CHECK_MS)),
    )!;
    const { index, check, reads } = setup(async () => ({ stubs: [], complete: new Set<SearchKind>() }), undefined, async () => three as never[]);
    for (const id of ["ten_a", "ten_b"]) await index.storeFor({ tenantId: id }).setFamilyResume({ resumes: 1, at: new Date(quiet).toISOString() });
    const carried = () => reads.mock.calls.filter(([, o]) => o.familyNow).map(([c]) => c.tenantId);
    await check(quiet);
    const first = carried();
    expect(first).toHaveLength(1);
    reads.mockClear();
    await check(quiet + CHECK_MS);
    const second = carried();
    expect(second).toHaveLength(1);
    expect(new Set([...first, ...second])).toEqual(new Set(["ten_a", "ten_b"]));
  });

  it("reads brands' notes for a few seconds at most, so many brands can't take the check's time (review)", async () => {
    const many = [tenant("ten_granted", ["brand_search"]), ...Array.from({ length: 60 }, (_, i) => tenant(`ten_n${i}`))];
    let tick: (ms: number) => void = () => undefined;
    const reads = vi.fn();
    // Each note read takes a second, as a read in a far region might.
    const slow = (store: SearchStore): SearchStore => ({
      ...store,
      familyResume: async () => {
        reads();
        tick(1_000);
        return null;
      },
    });
    const s = setup(async () => ({ stubs: [], complete: new Set<SearchKind>() }), slow, async () => many as never[]);
    tick = s.tick;
    const r = await s.check(plainTurn + CHECK_MS);
    expect(reads.mock.calls.length).toBeLessThan(10);
    expect(r.swept).toBeGreaterThanOrEqual(1);
    expect(s.reads.mock.calls.map(([c]) => c.tenantId)).toContain("ten_granted");
  });

  it("drops the note of a carried on check that fails, so a brand that keeps failing waits for its turn", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { index, check, familyReads } = setup(async () => {
      throw new Error("unavailable");
    });
    await index.storeFor({ tenantId: "ten_plain" }).setFamilyResume({ resumes: 2, at: new Date(plainTurn).toISOString() });
    const r = await check(plainTurn + CHECK_MS);
    expect(r.failed).toBeGreaterThan(0);
    expect(familyReads()).toBe(1);
    expect(await index.storeFor({ tenantId: "ten_plain" }).familyResume()).toBeNull();
    await check(plainTurn + 2 * CHECK_MS);
    expect(familyReads()).toBe(1);
  });

  it("judges the check and the family turn when the tick began, not when the search job starts", async () => {
    const { check, reads } = setup(plainRead(() => []));
    const store = new MemorySearchIndex();
    // The journeys before it took 130 s: the job starts in a 2 minute slot that isn't a check.
    const late = plainTurn + 130_000;
    expect(isSweepTick(late)).toBe(false);
    expect((await runSearchSweeps({ deadlineMs: late + 30_000 }, { listTenants, clock: () => late, read: reads, storeFor: (ctx) => store.storeFor(ctx) })).scanned).toBe(false);
    reads.mockClear();
    expect((await check(plainTurn)).scanned).toBe(true);
    const late2 = await runSearchSweeps({ deadlineMs: late + 30_000, startedMs: plainTurn }, { listTenants, clock: () => late, read: reads, storeFor: (ctx) => store.storeFor(ctx) });
    expect(late2.scanned).toBe(true);
    expect(reads.mock.calls.filter(([c, o]) => c.tenantId === "ten_plain" && o.familyNow)).toHaveLength(2);
  });
});
