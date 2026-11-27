import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FieldValue } from "firebase-admin/firestore";
import type { JobEnv } from "./config";

// A scrape job's embedding tokens go on the app's usage meter as Search vectors, once per job
// (never once a request), whether it ends well or not, and only with the app's meter on.
const embedSpy = vi.hoisted(() => ({ fail: false, perChunk: 7 }));
vi.mock("./embed", async (importOriginal) => {
  const real = await importOriginal<typeof import("./embed")>();
  return {
    ...real,
    async embedDocuments(items: Array<{ content: string }>, _p: string, _r: string, spend: import("./embed").EmbedSpend) {
      // One request per call, as a small batch is.
      if (embedSpy.fail) {
        spend.calls += 1;
        spend.lostCalls += 1;
        throw new Error("embeddings_400: bad");
      }
      spend.calls += 1;
      spend.tokens += items.length * embedSpy.perChunk;
      return items.map(() => Array.from({ length: real.EMBEDDING_DIM }, () => 0));
    },
  };
});
vi.mock("./sources/web", () => ({
  crawlAndCollect: async () => ({
    pagesProcessed: 1,
    pages: [{ url: "https://example.com/pricing", title: "Pricing", markdown: "Plans and prices.", links: [] }],
  }),
}));
// A few hundred chunks, so the job embeds in several requests.
vi.mock("./chunk", () => ({
  chunkSource: () => Array.from({ length: 250 }, (_, i) => ({ content: `Chunk ${i}`, title: "Pricing", path: "/pricing", heading: null, tokenCount: 2, chunkIndex: i })),
}));
vi.mock("./ticket", () => ({ updateTicket: async () => undefined }));

/** A regional database fake: chunk writes go nowhere, meter writes are kept. */
const meterWrites: Array<{ id: string; data: Record<string, unknown>; opts: unknown }> = [];
function fakeDb() {
  const coll = (name: string): unknown => ({
    doc: (id: string) => ({
      id,
      collection: (sub: string) => coll(sub),
      async set(data: Record<string, unknown>, opts: unknown) {
        if (name === "usage_meters") meterWrites.push({ id, data, opts });
      },
    }),
    where: () => ({ select: () => ({ get: async () => ({ docs: [] }) }), get: async () => ({ docs: [] }) }),
  });
  return {
    collection: coll,
    batch: () => ({ set: () => undefined, delete: () => undefined, commit: async () => undefined }),
  };
}
vi.mock("./firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("./firestore")>()), getDb: () => fakeDb() }));

const { run } = await import("./pipeline");

const env = (over: Partial<JobEnv> = {}): JobEnv => ({
  ticketId: "tkt_1",
  tenantId: "ten_A",
  ownerKind: "workspace",
  ownerId: "ws_1",
  region: "eu",
  source: "website",
  sourceUri: "https://example.com/pricing",
  ref: null,
  includeGlobs: null,
  topic: null,
  tags: [],
  project: "p",
  maxPages: 20,
  usageMeter: true,
  ...over,
});

beforeEach(() => {
  meterWrites.length = 0;
  embedSpy.fail = false;
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("a scrape job's embedding tokens on the meter", () => {
  it("writes the job's tokens once, as Search vectors by knowledge, in the app's doc shape", async () => {
    await run(env());
    expect(meterWrites).toHaveLength(1);
    const w = meterWrites[0]!;
    expect(w.id).toMatch(/^um_ten_A_\d{4}-\d{2}$/);
    expect(w.opts).toEqual({ merge: true });
    // 250 chunks, embedded 100 at a time: 3 requests, 7 tokens a chunk.
    expect((w.data.meters as Record<string, unknown>).embedding_tokens).toEqual({
      total: FieldValue.increment(1750),
      calls: FieldValue.increment(3),
      lostCalls: FieldValue.increment(0),
      byPurpose: { knowledge: FieldValue.increment(1750) },
      byModel: { "text-embedding-005": FieldValue.increment(1750) },
    });
    expect(w.data.tenantId).toBe("ten_A");
  });

  it("still writes what a failed job spent", async () => {
    embedSpy.fail = true;
    await expect(run(env())).rejects.toThrow("embeddings_400");
    expect(meterWrites).toHaveLength(1);
    expect((meterWrites[0]!.data.meters as Record<string, Record<string, unknown>>).embedding_tokens!.lostCalls).toEqual(FieldValue.increment(1));
  });

  it("writes nothing when the app didn't turn the meter on", async () => {
    await run(env({ usageMeter: false }));
    expect(meterWrites).toHaveLength(0);
  });
});
