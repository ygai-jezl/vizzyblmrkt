import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { countEmbedding } from "@/lib/agents/embeddingTally";
import { TenantCollection } from "@/lib/tenant/repository";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { embeddingBatch, usageThisMonth } from "./meter";

// Search vectors (USAGE_METER_ENABLED): embedding requests are counted once per batch, never one
// write a request, since one meter doc takes about one write a second.
const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOV = () => new Date("2026-11-27T10:00:00.000Z");

/** What embeddings.ts tells the open batch for one request of `n` texts at `each` tokens. */
const request = (n: number, each = 10, model = "gemini-embedding-001") => {
  countEmbedding(model, n * each);
};

let writes: MockInstance<TenantCollection<{ tenantId: string; id: string }>["increment"]>;
beforeEach(() => {
  vi.stubEnv("USAGE_METER_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  writes = vi.spyOn(TenantCollection.prototype, "increment");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("search vectors on the meter", () => {
  it("writes a batch of many requests once, by purpose and model", async () => {
    const db = new FakeFirestore();
    const out = await embeddingBatch(
      A,
      "search_index",
      async () => {
        for (let i = 0; i < 40; i += 1) request(1, 25);
        request(2, 50, "text-embedding-005");
        return "done";
      },
      { db, now: NOV },
    );
    expect(out).toBe("done");
    expect(writes).toHaveBeenCalledTimes(1);
    // Zeros aren't written (no lost calls here).
    expect((await usageThisMonth(A, { db, now: NOV })).embedding_tokens).toEqual({
      total: 1100,
      calls: 41,
      byPurpose: { search_index: 1100 },
      byModel: { "gemini-embedding-001": 1000, "text-embedding-005": 100 },
    });
  });

  it("joins a batch open around it for the same brand, so only the outer one writes", async () => {
    const db = new FakeFirestore();
    await embeddingBatch(
      A,
      "search_index",
      async () => {
        request(1);
        // A record indexed inside the check, and a lookup it makes: both part of the check's batch.
        await embeddingBatch(A, "search_index", async () => request(3), { db, now: NOV });
        await embeddingBatch(A, "search_lookup", async () => request(1), { db, now: NOV });
      },
      { db, now: NOV },
    );
    expect(writes).toHaveBeenCalledTimes(1);
    expect((await usageThisMonth(A, { db, now: NOV })).embedding_tokens).toMatchObject({ total: 50, calls: 3, byPurpose: { search_index: 50 } });
  });

  it("with LOOPS_ENABLED on, gives the batch's requests as its calls by purpose, in the same write", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = new FakeFirestore();
    await embeddingBatch(
      A,
      "search_index",
      async () => {
        for (let i = 0; i < 3; i += 1) request(1);
      },
      { db, now: NOV },
    );
    expect(writes).toHaveBeenCalledTimes(1);
    expect((await usageThisMonth(A, { db, now: NOV })).embedding_tokens).toMatchObject({ calls: 3, callsByPurpose: { search_index: 3 } });
  });

  it("keeps brands apart: another brand's batch inside writes on its own", async () => {
    const db = new FakeFirestore();
    await embeddingBatch(
      A,
      "search_lookup",
      async () => {
        request(1);
        await embeddingBatch(B, "search_lookup", async () => request(2), { db, now: NOV });
      },
      { db, now: NOV },
    );
    expect(writes).toHaveBeenCalledTimes(2);
    expect((await usageThisMonth(A, { db, now: NOV })).embedding_tokens).toMatchObject({ total: 10, calls: 1 });
    expect((await usageThisMonth(B, { db, now: NOV })).embedding_tokens).toMatchObject({ total: 20, calls: 1 });
  });

  it("writes what a batch spent when it throws, failed requests as lost", async () => {
    const db = new FakeFirestore();
    await expect(
      embeddingBatch(
        A,
        "search_lookup",
        async () => {
          request(1);
          countEmbedding("gemini-embedding-001", 0, { lost: true });
          throw new Error("down");
        },
        { db, now: NOV },
      ),
    ).rejects.toThrow("down");
    expect((await usageThisMonth(A, { db, now: NOV })).embedding_tokens).toEqual({
      total: 10,
      calls: 2,
      lostCalls: 1,
      byPurpose: { search_lookup: 10 },
      byModel: { "gemini-embedding-001": 10 },
    });
  });

  it("keeps the month's split by purpose and model when a batch of failed requests comes after", async () => {
    const db = new FakeFirestore();
    await embeddingBatch(A, "search_index", async () => request(4, 25), { db, now: NOV });
    // A lookup whose one request failed (or a key that reports no tokens): 0 tokens, one lost call.
    await embeddingBatch(A, "search_lookup", async () => countEmbedding("gemini-embedding-001", 0, { lost: true }), { db, now: NOV });
    expect((await usageThisMonth(A, { db, now: NOV })).embedding_tokens).toEqual({
      total: 100,
      calls: 2,
      lostCalls: 1,
      byPurpose: { search_index: 100 },
      byModel: { "gemini-embedding-001": 100 },
    });
  });

  it("writes nothing for a batch that made no request, outside any batch, or with the meter off", async () => {
    const db = new FakeFirestore();
    await embeddingBatch(A, "search_index", async () => undefined, { db, now: NOV });
    // Outside a batch there is no brand to count it for.
    request(5);
    vi.stubEnv("USAGE_METER_ENABLED", "");
    expect(await embeddingBatch(A, "search_index", async () => (request(5), 7), { db, now: NOV })).toBe(7);
    expect(writes).not.toHaveBeenCalled();
    expect((await usageThisMonth(A, { db, now: NOV })).embedding_tokens).toBeUndefined();
  });

  it("counts a request told after its batch was written in a batch of its own", async () => {
    const db = new FakeFirestore();
    let late: Promise<void> = Promise.resolve();
    await embeddingBatch(
      A,
      "search_index",
      async () => {
        request(1);
        // Work left running past the batch's end (a background index): it opens its own.
        late = new Promise<void>((resolve) => setTimeout(resolve, 5)).then(() => embeddingBatch(A, "search_index", async () => request(2), { db, now: NOV }));
      },
      { db, now: NOV },
    );
    await late;
    expect(writes).toHaveBeenCalledTimes(2);
    expect((await usageThisMonth(A, { db, now: NOV })).embedding_tokens).toMatchObject({ total: 30, calls: 2 });
  });

  it("never fails the work when the meter can't write", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = { collection: () => { throw new Error("down"); }, runTransaction: () => { throw new Error("down"); } } as never;
    await expect(embeddingBatch(A, "search_index", async () => (request(1), "ok"), { db: broken, now: NOV })).resolves.toBe("ok");
  });
});
