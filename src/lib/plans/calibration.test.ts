import { describe, expect, it } from "vitest";
import type { UsageMeterDoc } from "@/lib/types/usageMeter";
import { allowanceFullness, brandMonthCost, calibrateActions, CENTS_PER_CREDIT } from "./calibration";
import { MODEL_PRICES, pricesFor, PRICES_CHECKED_ON, SEARCH_PER_QUERY } from "./modelPrices";

const meterDoc = (month: string, meters: UsageMeterDoc["meters"], actions: Record<string, number>): Pick<UsageMeterDoc, "tenantId" | "month" | "meters" | "actions"> => ({
  tenantId: "ten_fern",
  month,
  meters,
  actions,
});

describe("Google's prices", () => {
  it("say when they were read, and double Flash text from 1 January 2027", () => {
    expect(PRICES_CHECKED_ON).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pricesFor("gemini-3.8-flash", "2026-12-01").tokens).toEqual({ input: 0.75, output: 3.75, cached: 0.075 });
    expect(pricesFor("gemini-3.8-flash", "2027-01-01").tokens).toEqual({ input: 1.5, output: 7.5, cached: 0.15 });
    // A model not listed is costed as the default text model.
    expect(pricesFor("gemini-9-unknown", "2027-02-01")).toEqual(pricesFor("gemini-3.8-flash", "2027-02-01"));
    for (const versions of Object.values(MODEL_PRICES)) expect([...versions].map((v) => v.from)).toEqual([...versions].map((v) => v.from).sort());
  });
});

describe("a brand's month, costed", () => {
  // 1M Flash tokens: 900k read (100k of them cached), 100k written; 10 searches; 2 detailed images.
  const month = meterDoc(
    "2027-01",
    {
      model_tokens: {
        total: 1_000_000,
        calls: 20,
        lostCalls: 0,
        byPurpose: { blog_write: 600_000, vizzy_chat: 300_000, trending: 100_000 },
        byModel: { "gemini-3.8-flash": 1_000_000 },
        byKind: { input: 900_000, output: 80_000, thinking: 20_000, cached: 100_000 },
      },
      web_searches: { total: 10, calls: 3, lostCalls: 0, byPurpose: { blog_research: 10 } },
      images: { total: 2, calls: 2, lostCalls: 0, byPurpose: { ebook_image: 2 }, byModel: { "gemini-3.1-flash-image": 2 } },
    },
    { blog_article: 2, vizzy_message: 10, image_detailed: 2 },
  );

  it("costs tokens by kind at the month's prices, then each resource by its unit", () => {
    const c = brandMonthCost(month);
    // 800k fresh input at $1.50, 100k cached at $0.15, 100k written (thinking too) at $7.50, per 1M.
    const tokens = 0.8 * 1.5 + 0.1 * 0.15 + 0.1 * 7.5;
    expect(c.byPurpose.blog_write).toBeCloseTo(tokens * 0.6, 6);
    expect(c.byPurpose.trending).toBeCloseTo(tokens * 0.1, 6);
    expect(c.byPurpose.blog_research).toBeCloseTo(10 * SEARCH_PER_QUERY, 6);
    expect(c.byPurpose.ebook_image).toBeCloseTo(2 * 0.067, 6);
    expect(c.total).toBeCloseTo(tokens + 10 * SEARCH_PER_QUERY + 0.134, 6);
    // Trending is free: overhead, never an action's cost.
    expect(c.overhead).toBeCloseTo(tokens * 0.1, 6);
    expect(c.unattributed).toBe(0);
    expect(c.byAction.blog_article).toBeCloseTo(tokens * 0.6 + 10 * SEARCH_PER_QUERY, 6);
    expect(c.byAction.vizzy_message).toBeCloseTo(tokens * 0.3, 6);
    expect(c.credits.total).toBe(2 * 35 + 10 * 4 + 2 * 8);
  });

  it("leaves a paid purpose with no action counted unattributed, and reads a month before the kinds as mostly reading", () => {
    const old = brandMonthCost(meterDoc("2026-11", { model_tokens: { total: 1_000_000, calls: 1, lostCalls: 0, byPurpose: { blog_write: 1_000_000 } } }, {}));
    expect(old.unattributed).toBeCloseTo(0.8 * 0.75 + 0.2 * 3.75, 6);
    expect(old.byAction).toEqual({});
  });

  it("gives each action its cost a credit, flagged outside a cent's band", () => {
    const rows = calibrateActions([brandMonthCost(month), brandMonthCost(month)]);
    const blog = rows.find((r) => r.action === "blog_article")!;
    expect(blog).toMatchObject({ label: "Blog article", count: 4, credits: 140 });
    expect(blog.perCredit).toBeCloseTo(blog.cost / 140, 9);
    expect(blog.flagged).toBe(blog.perCredit! < CENTS_PER_CREDIT.low || blog.perCredit! > CENTS_PER_CREDIT.high);
    expect(rows.find((r) => r.action === "image_detailed")).toMatchObject({ count: 4, credits: 32 });
  });

  it("says how full an allowance got", () => {
    expect(allowanceFullness(600, 1200)).toBe(0.5);
    expect(allowanceFullness(600, null)).toBeNull();
  });
});
