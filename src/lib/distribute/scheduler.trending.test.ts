import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Trending topics for active brands only (decision 37): with AI credits on, the publish drain's
 * trending refresh runs only for a brand a person opened in the last 14 days (lastAdminVisitAt).
 * Off, it runs for every brand with a name or a domain, as before.
 */

const trending = vi.hoisted(() => ({ refresh: vi.fn(async () => 3) }));
vi.mock("@/lib/agents/trending", () => ({ isTrendingTopicsEnabled: () => true, refreshTrendingTopics: trending.refresh }));
vi.mock("./feedback/reconcile", () => ({ reconcileTenantRewards: vi.fn(async () => 0) }));

import { processScheduledPosts } from "./scheduler";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

const ctx: TenantContext = { tenantId: "ten_hearth", region: "us", source: "system" };
const DAY = 86_400_000;

function world(lastAdminVisitAt?: string) {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_hearth", {
    tenantName: "Hearth Bakery",
    rootDomain: "hearth.example.com",
    status: "active",
    region: "us",
    allowedOrigins: [],
    ownerId: "usr_owner",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    ...(lastAdminVisitAt ? { lastAdminVisitAt } : {}),
  });
  return db;
}

beforeEach(() => trending.refresh.mockClear());
afterEach(() => vi.unstubAllEnvs());

describe("trending topics in the publish drain", () => {
  it("refreshes every brand while AI credits are off, opened lately or not", async () => {
    await processScheduledPosts(ctx, 25, world());
    expect(trending.refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes only a brand opened in the last 14 days with AI credits on", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    await processScheduledPosts(ctx, 25, world());
    await processScheduledPosts(ctx, 25, world(new Date(Date.now() - 20 * DAY).toISOString()));
    expect(trending.refresh).not.toHaveBeenCalled();
    await processScheduledPosts(ctx, 25, world(new Date(Date.now() - 3 * DAY).toISOString()));
    expect(trending.refresh).toHaveBeenCalledTimes(1);
  });
});
