import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Delete a brand's views (Work task 81). BigQuery is made up: rows by dataset, and what each query
// asked, so nothing leaves this machine.
const bq = vi.hoisted(() => ({
  views: {} as Record<string, string[]>,
  asked: [] as Array<{ query: string; params: Record<string, string>; location: string }>,
  fails: null as null | Error,
  keeps: false,
  noClient: false,
}));
vi.mock("@google-cloud/bigquery", () => ({
  BigQuery: class {
    constructor() {
      if (bq.noClient) throw new Error("no credentials");
    }
    async query(q: { query: string; params: Record<string, string>; location: string }) {
      bq.asked.push(q);
      if (bq.fails) throw bq.fails;
      const table = /`([^`]+)`/.exec(q.query)![1]!;
      const rows = bq.views[table] ?? [];
      // A statement that names no brand is about everybody's.
      const its = (id: string) => !q.query.endsWith(" WHERE tenant_id = @tenant_id") || id === q.params.tenant_id;
      if (q.query.startsWith("SELECT COUNT(*) AS views FROM")) return [[{ views: rows.filter(its).length }]];
      if (!q.query.startsWith("DELETE FROM")) throw new Error(`unexpected: ${q.query}`);
      if (!bq.keeps) bq.views[table] = rows.filter((id) => !its(id));
      return [[]];
    }
  },
}));

const { brandViewsStore } = await import("./brandViews");

const EU = "demo-yougrow.waitlist_eu.widget_views";
const tidewell = { tenantId: "ten_tidewell", region: "eu" } as const;

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "demo-yougrow");
  vi.stubEnv("BQ_DATASET_EU", "waitlist_eu");
  vi.stubEnv("BQ_DATASET_US", "");
  // Whether the dashboard reads BigQuery makes no difference: views may have been kept before.
  vi.stubEnv("ANALYTICS_BQ_ENABLED", "false");
  Object.assign(bq, { views: { [EU]: ["ten_tidewell", "ten_harbour", "ten_tidewell", "ten_tidewell-two"] }, asked: [], fails: null, keeps: false, noClient: false });
});
afterEach(() => vi.unstubAllEnvs());

describe("the views of a brand's forms", () => {
  it("are counted, then deleted, in its own region's dataset, and nobody else's", async () => {
    expect(await brandViewsStore.count(tidewell)).toBe(2);
    await brandViewsStore.deleteAll(tidewell);
    expect(await brandViewsStore.count(tidewell)).toBe(0);
    expect(bq.views[EU]).toEqual(["ten_harbour", "ten_tidewell-two"]);
    expect(new Set(bq.asked.map((q) => q.location))).toEqual(new Set(["EU"]));
    // The brand is a bound value, never part of the statement.
    expect(bq.asked.filter((q) => q.query.includes("ten_"))).toEqual([]);
  });

  it("aren't touched by a DELETE when there are none", async () => {
    await brandViewsStore.deleteAll({ tenantId: "ten_new", region: "eu" });
    expect(bq.asked.map((q) => q.query.split(" ")[0])).toEqual(["SELECT"]);
  });

  it("are none where the table was never made", async () => {
    bq.fails = Object.assign(new Error("Not found: Table demo-yougrow:waitlist_eu.widget_views was not found in location EU"), { code: 404 });
    expect(await brandViewsStore.count(tidewell)).toBe(0);
    await brandViewsStore.deleteAll(tidewell);
  });

  it("are never said to be gone when BigQuery couldn't be asked, or some are left", async () => {
    for (const err of [new Error("Access Denied"), Object.assign(new Error("Not found: Dataset demo-yougrow:waitlist_eu"), { code: 404 })]) {
      bq.fails = err;
      await expect(brandViewsStore.count(tidewell)).rejects.toBe(err);
      await expect(brandViewsStore.deleteAll(tidewell)).rejects.toBe(err);
    }
    bq.fails = null;
    bq.keeps = true;
    await expect(brandViewsStore.deleteAll(tidewell)).rejects.toThrow("views_left");
  });

  it("need the region's dataset to be set, and a brand", async () => {
    expect(brandViewsStore.ready("eu")).toBe(true);
    expect(brandViewsStore.ready("us")).toBe(false);
    await expect(brandViewsStore.count({ tenantId: "ten_tidewell", region: "us" })).rejects.toThrow("views_not_configured");
    await expect(brandViewsStore.deleteAll({ tenantId: "", region: "eu" })).rejects.toThrow("views_need_a_brand");
    expect(bq.asked).toEqual([]);
  });

  it("are never taken for none when BigQuery can't be reached at all", async () => {
    vi.resetModules();
    bq.noClient = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { brandViewsStore: store } = await import("./brandViews");
    await expect(store.count(tidewell)).rejects.toThrow("bigquery_client_unavailable");
    await expect(store.deleteAll(tidewell)).rejects.toThrow("bigquery_client_unavailable");
  });
});
