import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "./types";
import { findNearestPostVectors } from "./postVectors";

// The fake Firestore has no findNearest, so this stands in for the one query: `answer` is what it gives.
const store = vi.hoisted(() => ({ answer: async (): Promise<unknown> => ({ docs: [] }), asked: [] as unknown[] }));
vi.mock("./firestore", async (orig) => ({
  ...(await orig<typeof import("./firestore")>()),
  getDb: () => {
    const query = {
      where: (...filter: unknown[]) => (store.asked.push(filter), query),
      findNearest: (opts: { limit: number }) => (store.asked.push(opts.limit), { get: () => store.answer() }),
    };
    return { collection: () => query };
  },
}));

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const row = (id: string, distance: number, over: Record<string, unknown> = {}) => ({
  id,
  data: () => ({ tenantId: "ten_A", channel: "linkedin", u: 2, day: "2026-12-01", above: true, clusterId: "first", _distance: distance, ...over }),
});
beforeEach(() => {
  store.asked.length = 0;
});

describe("a post's nearest neighbours", () => {
  it("are the brand's own on its channel, nearest first, and never the post itself", async () => {
    store.answer = async () => ({ docs: [row("me", 0), row("theirs", 0.01, { tenantId: "ten_B" }), row("elsewhere", 0.02, { channel: "x" }), row("near", 0.05), row("far", 0.4), row("further", 0.5)] });
    const near = await findNearestPostVectors(A, "linkedin", [1, 0], 2, "me");
    expect(near.map((n) => n.id)).toEqual(["near", "far"]);
    expect(near[0]).toMatchObject({ clusterId: "first", day: "2026-12-01", sim: expect.closeTo(0.95, 6) });
    // Asked of this brand and channel, with room for the post itself.
    expect(store.asked).toEqual([["tenantId", "==", "ten_A"], ["channel", "==", "linkedin"], 3]);
  });

  it("that can't be read are never none: it would be taken for the first of its kind", async () => {
    store.answer = async () => {
      throw new Error("FAILED_PRECONDITION: no index");
    };
    await expect(findNearestPostVectors(A, "linkedin", [1, 0], 2)).rejects.toThrow("no index");
  });
});
