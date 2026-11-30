import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { countEmbedding } from "@/lib/agents/embeddingTally";
import { TenantCollection } from "@/lib/tenant/repository";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { stubOf } from "./feeders";
import { indexSource } from "./indexer";
import { MemorySearchIndex } from "./memoryStore";
import { sweepBrand } from "./sweep";
import type { SearchKind, SearchSource } from "./types";

// Search vectors on the meter: a scheduled check (or a brand backfilled) is one batch, one write
// however many records it embeds; a record indexed after a save is a batch of its own.
const meterDb = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/plans/meter", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/plans/meter")>();
  return {
    ...real,
    embeddingBatch: (ctx: Parameters<typeof real.embeddingBatch>[0], purpose: Parameters<typeof real.embeddingBatch>[1], fn: () => Promise<unknown>) =>
      real.embeddingBatch(ctx, purpose, fn, { db: meterDb.db as FakeFirestore, now: () => new Date("2026-11-27T10:00:00.000Z") }),
  };
});
vi.mock("@/lib/tenant/searchIndex", () => ({
  searchStoreFor: () => {
    throw new Error("tests pass their own store");
  },
}));

const { usageThisMonth } = await import("@/lib/plans/meter");

const ctx = { tenantId: "ten_fernleaf", region: "us" as const, source: "system" as const };
/** An embedding that tells the open batch 10 tokens a text, one request a text, as brand search's does on Vertex. */
const counting = vi.fn(async (items: unknown[]) =>
  items.map(() => {
    countEmbedding("gemini-embedding-001", 10);
    return [1, 0, 0];
  }),
);
const src = (kind: SearchKind, ref: string, body: string): SearchSource => ({ kind, ref, title: ref, body });
const reader = (sources: SearchSource[], complete: SearchKind[]) => async () => ({ stubs: sources.map(stubOf), complete: new Set(complete) });

let writes: MockInstance<TenantCollection<{ tenantId: string; id: string }>["increment"]>;
beforeEach(() => {
  vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
  vi.stubEnv("USAGE_METER_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  meterDb.db = new FakeFirestore();
  writes = vi.spyOn(TenantCollection.prototype, "increment");
  counting.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("search vectors from the scheduled check", () => {
  it("writes one batch for a whole check, however many records it embeds", async () => {
    const store = new MemorySearchIndex().storeFor(ctx);
    const sources = [src("note", "n1", "Fans love citrus"), src("note", "n2", "Repot in spring"), src("note", "n3", "Water less in winter")];
    const c = await sweepBrand(ctx, {}, { store, embed: counting, read: reader(sources, ["note"]) });
    expect(c).toMatchObject({ changed: 3, indexed: 3 });
    expect(counting).toHaveBeenCalledTimes(3);
    expect(writes).toHaveBeenCalledTimes(1);
    expect((await usageThisMonth(ctx, { db: meterDb.db as FakeFirestore, now: () => new Date("2026-11-27T10:00:00.000Z") })).embedding_tokens).toMatchObject({
      total: 30,
      calls: 3,
      byPurpose: { search_index: 30 },
      byModel: { "gemini-embedding-001": 30 },
    });
    // A check with nothing new embeds nothing and writes nothing.
    await sweepBrand(ctx, {}, { store, embed: counting, read: reader(sources, ["note"]) });
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("counts a record indexed after a save as a batch of its own", async () => {
    const store = new MemorySearchIndex().storeFor(ctx);
    expect(await indexSource(ctx, src("note", "n1", "Fans love citrus"), { store, embed: counting, granted: true })).toBe("indexed");
    expect(writes).toHaveBeenCalledTimes(1);
  });
});
