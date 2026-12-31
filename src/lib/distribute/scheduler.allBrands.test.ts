import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * One run over every brand, as Cloud Scheduler starts it, through the real drain with the platform and
 * the scorer stubbed: every brand's due posts go out before any brand learns from its earlier ones, so
 * no brand's post goes out late for another's.
 */

const run = vi.hoisted(() => ({ db: null as unknown, did: [] as string[], left: [] as number[] }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => run.db }));
vi.mock("@/lib/social/tokenRefresh", () => ({ ensureFreshAccessToken: vi.fn(async () => "tok") }));
vi.mock("@/lib/social/x/client", () => ({
  publishToX: vi.fn(async ({ parts }: { parts: string[] }) => {
    run.did.push(`${parts[0]} goes out`);
    return { ok: true, remoteId: "x_1", url: "https://x.test/i/status/x_1" };
  }),
  fetchXPublicMetrics: vi.fn(async () => ({ ok: false, reason: "unused" })),
}));
vi.mock("./feedback/reconcile", () => ({
  LEARNING_MS: 60_000,
  reconcileTenantRewards: vi.fn(async (ctx: { tenantId: string }, _db: unknown, time: { left: number }) => {
    run.did.push(`${ctx.tenantId} learns`);
    run.left.push(time.left);
    time.left -= 20_000;
    if (ctx.tenantId === "ten_kiln") throw new Error("its posts can't be read");
    return 1;
  }),
}));
vi.mock("./learnFromPostEdit", () => ({ learnFromPublishedPost: vi.fn(async () => "learned") }));

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Tenant } from "@/lib/types/tenant";
import { processScheduledPostsForAllTenants, schedulePost } from "./scheduler";

const COLLECTION = "campaign_scheduled_posts";
let db: FakeFirestore;
beforeEach(() => {
  vi.stubEnv("DISTRIBUTE_SOCIAL_ENABLED", "true");
  db = new FakeFirestore();
  run.db = db;
  run.did.length = 0;
  run.left.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A post of the brand's that is due now. */
async function due(tenantId: string, words: string) {
  const { post } = await schedulePost(
    { tenantId, region: "us", source: "system" },
    { workspaceId: "ws_1", contentPlanId: "plan_1", nodeId: words, channel: "x", body: words, scheduledBy: "uid_sam", scheduledAt: "2999-01-01T00:00:00.000Z", made: { unstamped: "person_wrote" } },
    db,
  );
  db.seed(COLLECTION, post.id, { ...(db.raw(COLLECTION, post.id) as object), scheduledAt: "2020-01-01T00:00:00.000Z" });
}

describe("one run over every brand", () => {
  it("sends every brand's posts first, then learns from them all in one minute between them", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const brands = ["ten_hearth", "ten_kiln", "ten_lumen"];
    for (const id of brands) await due(id, id.replace("ten_", ""));
    const result = await processScheduledPostsForAllTenants(100, { listTenants: async () => brands.map((id) => ({ id, region: "us" }) as Tenant) });
    expect(result).toMatchObject({ tenants: 3, processed: 3, done: 3, failed: 0 });
    // One brand that can't learn just now doesn't stop the ones after it.
    expect(run.did).toEqual(["hearth goes out", "kiln goes out", "lumen goes out", "ten_hearth learns", "ten_kiln learns", "ten_lumen learns"]);
    expect(run.left).toEqual([60_000, 40_000, 20_000]);
  });
});
