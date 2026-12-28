import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Insights' own address: ?number=change opens the question about the one number (BRAND_RESULT_ENABLED). */
const redirect = vi.hoisted(() => vi.fn((to: string) => { throw new Error(`redirect ${to}`); }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/nav/flags", async (orig) => ({ ...(await orig<typeof import("@/lib/nav/flags")>()), isInsightsHubEnabled: () => true }));
vi.mock("@/components/admin/insights/InsightsOverviewSection", () => ({ InsightsOverviewSection: () => null }));

const { default: AnalyticsPage } = await import("./page");
const { InsightsOverviewSection } = await import("@/components/admin/insights/InsightsOverviewSection");

const page = (query: { campaign?: string; number?: string }) => AnalyticsPage({ searchParams: Promise.resolve(query) });

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("the Insights page", () => {
  it("opens the question only when its address asks to change the number", async () => {
    for (const [query, changing] of [[{}, false], [{ number: "change" }, true], [{ number: "other" }, false]] as const) {
      const shown = await page(query);
      expect([shown!.type, shown!.props]).toEqual([InsightsOverviewSection, { changingNumber: changing }]);
    }
  });

  it("still sends an old launch link to that launch", async () => {
    await expect(page({ campaign: "cmp_1", number: "change" })).rejects.toThrow("redirect /admin/analytics/launches?campaign=cmp_1");
  });
});
