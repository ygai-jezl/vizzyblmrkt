import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";

/** Where signups came from, from BigQuery: what is asked of it, and what is made of its answer. */

const bq = vi.hoisted(() => ({ asked: [] as { query: string; params: unknown }[], rows: [] as object[] }));
vi.mock("@google-cloud/bigquery", () => ({
  BigQuery: class {
    async query(asked: { query: string; params: unknown }) {
      bq.asked.push(asked);
      return [bq.rows];
    }
  },
}));

const { computeBqSignupSources } = await import("./bigquery");
const ctx: TenantContext = { tenantId: "ten_kiln", region: "us", source: "system" };
const opts = { days: 30, caseSql: "CASE WHEN TRUE THEN 'linkedin' END", contentKeys: ["linkedin", "newsletter"] };

beforeEach(() => {
  vi.stubEnv("ANALYTICS_BQ_ENABLED", "true");
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "demo-yougrow");
  vi.stubEnv("BQ_DATASET_US", "growth_us");
  bq.asked = [];
  bq.rows = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("signups by source, without link codes", () => {
  it("asks exactly what it always has", async () => {
    bq.rows = [{ src: "linkedin", campaign: "spring-classes", count: "3" }, { src: "direct", campaign: null, count: 9 }];
    expect(await computeBqSignupSources(ctx, opts)).toEqual({
      classes: [{ value: "direct", count: 9 }, { value: "linkedin", count: 3 }],
      contentCampaigns: [{ value: "spring-classes", count: 3 }],
    });
    expect(bq.asked).toEqual([
      expect.objectContaining({
        params: { tenant_id: "ten_kiln" },
        query: `
    SELECT src, IF(src IN ('linkedin', 'newsletter'), utm_campaign, NULL) AS campaign, COUNT(*) AS count
    FROM (
      SELECT CASE WHEN TRUE THEN 'linkedin' END AS src, utm_campaign
      FROM \`demo-yougrow.growth_us.signups_latest\`
      WHERE tenant_id = @tenant_id
        AND created_at >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)
        AND status IN ('verified_active', 'unverified', 'offboarded')
    )
    GROUP BY src, campaign
  `,
      }),
    ]);
  });
});

describe("signups by source, with link codes (LINK_TAGS_ENABLED)", () => {
  it("also counts them by the code YouGrow put on the link, else by utm_campaign", async () => {
    bq.rows = [
      { src: "linkedin", campaign: "spring-classes", link: "yg-7k2m9qab", count: "3" },
      { src: "linkedin", campaign: "spring-classes", link: null, count: 1 },
      { src: "newsletter", campaign: "spring-classes", link: "yg-c4d5e6f7", count: 2 },
      { src: "direct", campaign: null, link: null, count: 9 },
    ];
    expect(await computeBqSignupSources(ctx, { ...opts, linkCodes: true })).toEqual({
      classes: [{ value: "direct", count: 9 }, { value: "linkedin", count: 4 }, { value: "newsletter", count: 2 }],
      contentCampaigns: [{ value: "spring-classes", count: 6 }],
      links: [{ value: "yg-7k2m9qab", count: 3 }, { value: "yg-c4d5e6f7", count: 2 }, { value: "spring-classes", count: 1 }],
    });
  });

  it("takes only a whole code of ours from utm_content", async () => {
    await computeBqSignupSources(ctx, { ...opts, linkCodes: true });
    const { query } = bq.asked[0]!;
    expect(query).toContain("GROUP BY src, campaign, link");
    const [, pattern] = query.match(/IF\(src IN \('linkedin', 'newsletter'\) AND REGEXP_CONTAINS\(IFNULL\(utm_content, ''\), r'([^']+)'\), utm_content, NULL\) AS link, /)!;
    const taken = ["yg-7k2m9qab", "YG-7K2M9QAB", "yg-7k2m9q", "yg-7k2m9qab-2", "blue-button", ""].filter((v) => new RegExp(pattern!).test(v));
    expect(taken).toEqual(["yg-7k2m9qab"]);
  });
});
