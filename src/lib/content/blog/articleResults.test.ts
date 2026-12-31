import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eraseConnectionData } from "@/lib/connectors/erase";
import { addDays } from "@/lib/connectors/period";
import { LAST_DAY, seedSearchConsole, writeDays } from "@/lib/connectors/testing/signals";
import { changeDataConnection, forTenant } from "@/lib/tenant";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { deleteContentPlan } from "@/lib/tenant/workspaceContent";
import type { ArticleResult } from "@/lib/types/articleResult";
import { freshCollect } from "@/lib/types/dataConnection";
import type { FreshnessPage } from "@/lib/types/freshness";
import type { SnapshotRow } from "@/lib/types/metricSnapshot";
import { planningConnections } from "@/lib/connectors/signals/review";
import { addArticleResults, ARTICLE_RESULTS } from "./articleResults";
import { measureOutcomes } from "./refreshOutcome";
import { samplePlan } from "./testing/samplePlan";

vi.mock("@/lib/tenant/searchIndex", () => ({
  searchStoreFor: () => {
    throw new Error("tests pass their own index");
  },
}));

const index = new MemorySearchIndex();
const erasing = { by: "usr_admin", searchIndex: (ctx: { tenantId: string }) => index.storeFor(ctx) };

const F: TenantContext = { tenantId: "ten_fern", region: "us", source: "system" };
const CONN = `dcn_${"a".repeat(20)}`;
const OTHER = `dcn_${"b".repeat(20)}`;
const NOW = new Date("2026-11-23T09:00:00.000Z");
const now = () => NOW;

const row = (path: string, clicks: number, impressions: number, position: number, host = "fernhill.example"): SnapshotRow => ({ key: path, host, m: { searchClicks: clicks, searchImpressions: impressions, searchPosition: position } });
const page = (name: string, since: string, updatedOn: string | null = null): FreshnessPage => ({ key: `fernhill.example/care/${name}`, planId: `plan_${name}`, workspaceId: "ws_care", since, updatedOn });

function brand(db: FakeFirestore, pages: FreshnessPage[], cameFrom?: string) {
  db.seed("freshness_watch", `fw_${F.tenantId}`, { tenantId: F.tenantId, pages, due: [], counts: { fresh: 0, soon: 0, due: 0 }, byClock: {}, nextAt: "", updatedAt: "" });
  for (const p of pages) {
    db.seed("workspaces", p.workspaceId, { tenantId: F.tenantId, name: "Plant care" });
    db.seed(`workspaces/${p.workspaceId}/content_plans`, p.planId, { ...samplePlan({ id: p.planId, tenantId: F.tenantId, workspaceId: p.workspaceId }), ...(cameFrom ? { cameFrom } : {}) });
  }
}

const refreshed = (planId: string, reviewId: string, newOn: string) => ({
  tenantId: F.tenantId,
  reviewId,
  planId,
  workspaceId: "ws_care",
  startedAt: `${newOn}T08:00:00.000Z`,
  observation: { clockDays: 20, arm: "test", state: "due", reasons: [], dueAt: null, waitedDays: 0, liveUrl: "https://fernhill.example/care/fig" },
  decision: { outcome: "applied", accepted: 2, real: true, at: `${newOn}T10:00:00.000Z`, byUid: "u_1" },
  page: { oldOn: null, newOn },
  outcome: null,
});

const result = (db: FakeFirestore, id: string) => db.raw("article_results", id) as unknown as ArticleResult | undefined;

beforeEach(() => vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("what an article got from Google", () => {
  it("adds up each part once its last day is final, from the day after it went live, and a second run writes nothing", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    // 2 clicks and 40 impressions a day at position 8, on two hosts from 25 Oct; another page beside it.
    await writeDays(F, db, CONN, "page", 90, (day) => [row("/care/fig", 2, 40, 8), ...(day >= "2026-10-25" ? [row("/care/fig", 1, 10, 3, "www.fernhill.example")] : []), row("/care/fern", 50, 900, 2)]);
    brand(db, [page("fig", "2026-08-30")], "next_up");
    expect(await addArticleResults(F, { db, now })).toBe(1);
    expect(result(db, "ares_plan_fig_live")).toEqual({
      tenantId: F.tenantId,
      planId: "plan_fig",
      workspaceId: "ws_care",
      began: "live",
      startDay: "2026-08-30",
      cameFrom: "next_up",
      connectionId: CONN,
      gen: 0,
      changedOn: null,
      // 31 Aug to 27 Sep.
      d28: { clicks: 56, impressions: 1120, position: 8, days: 28, daysCut: 0 },
      // 28 Sep to 25 Oct: its last day has the second host too.
      d56: { clicks: 57, impressions: 1130, position: 8, days: 28, daysCut: 0 },
      // 26 Oct to 28 Nov isn't over.
      d90: null,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    const before = JSON.stringify(result(db, "ares_plan_fig_live"));
    expect(await addArticleResults(F, { db, now: () => new Date("2026-11-23T20:00:00.000Z") })).toBe(0);
    expect(JSON.stringify(result(db, "ares_plan_fig_live"))).toBe(before);
  });

  it("adds a later part to what is kept, and leaves the first ones as they were when their days are gone", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    brand(db, [page("fig", "2026-08-30")]);
    await addArticleResults(F, { db, now });
    const last = "2026-12-05";
    await changeDataConnection(F, CONN, (cur) => ({ patch: { collect: { ...cur.collect!, lastDay: last, finalThrough: last } }, activity: [] }), db);
    await writeDays(F, db, CONN, "page", 15, () => [row("/care/fig", 5, 50, 4)], { last });
    expect(await addArticleResults(F, { db, now: () => new Date("2026-12-08T09:00:00.000Z") })).toBe(1);
    const r = result(db, "ares_plan_fig_live")!;
    expect(r.d28).toMatchObject({ clicks: 56, days: 28 });
    // 26 Oct to 28 Nov: 26 days at 2 clicks, then 8 at 5.
    expect(r.d90).toMatchObject({ clicks: 26 * 2 + 8 * 5, days: 34 });
    expect(r.cameFrom).toBeNull();
  });

  it("says how many days it had, and which left the page out, and never counts either as zero", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    // The page is left out on 10 days whose rows were cut, and had no showing on the days after.
    const cut = new Set(Array.from({ length: 10 }, (_, i) => addDays("2026-09-01", i)));
    await writeDays(F, db, CONN, "page", 90, (day) => (day <= "2026-08-31" ? [row("/care/fig", 3, 30, 5)] : [row("/care/fern", 9, 90, 1)]), { cut, floor: { searchClicks: 1, searchImpressions: 1 } });
    // Live so long ago that only the last 7 days of its first part are still kept.
    brand(db, [page("fig", "2026-08-01"), page("gone", "2026-05-01")]);
    expect(await addArticleResults(F, { db, now })).toBe(1);
    const r = result(db, "ares_plan_fig_live")!;
    // 23 to 29 August.
    expect(r.d28).toEqual({ clicks: 21, impressions: 210, position: 5, days: 7, daysCut: 0 });
    // 30 August to 26 September: two days shown, ten cut, sixteen with no showing.
    expect(r.d56).toEqual({ clicks: 6, impressions: 60, position: 5, days: 28, daysCut: 10 });
    expect(result(db, "ares_plan_gone_live")).toBeUndefined();
  });

  it("says not known, not zero, when every day it had was cut before its page", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    const all = new Set(Array.from({ length: 90 }, (_, i) => addDays(LAST_DAY, -i)));
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fern", 9, 90, 1)], { cut: all, floor: { searchClicks: 1, searchImpressions: 1 } });
    brand(db, [page("fig", "2026-08-30")]);
    await addArticleResults(F, { db, now });
    expect(result(db, "ares_plan_fig_live")!.d28).toEqual({ clicks: null, impressions: null, position: null, days: 28, daysCut: 28 });
  });

  it("says not known when no day it read has the page, and zero once a later part finds it", async () => {
    const db = new FakeFirestore();
    // The property reads one address of the site, and the article is at another.
    await seedSearchConsole(F, db, CONN, { account: "https://fernhill.example/" });
    await writeDays(F, db, CONN, "page", 90, (day) => [row("/care/fern", 9, 90, 1), ...(day >= "2026-10-20" ? [row("/care/moss", 1, 10, 5)] : [])]);
    brand(db, [page("fig", "2026-08-30"), page("moss", "2026-08-30")]);
    await addArticleResults(F, { db, now });
    const nothing = { clicks: null, impressions: null, position: null, days: 28, daysCut: 0 };
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ d28: nothing, d56: nothing });
    // Google showed this one to nobody in its first 28 days, which is a real zero.
    expect(result(db, "ares_plan_moss_live")).toMatchObject({ d28: { clicks: 0, impressions: 0, position: null, days: 28 }, d56: { clicks: 6, days: 28 } });
  });

  it("finds a page Search Console names with a slash at its end, and asks no property for another part of the site", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN, { account: "https://fernhill.example/shop/" });
    await writeDays(F, db, CONN, "page", 90, () => [row("/shop/pots", 5, 50, 3)]);
    brand(db, [page("fig", "2026-08-30")]);
    expect(await addArticleResults(F, { db, now })).toBe(0);
    await seedSearchConsole(F, db, OTHER);
    await writeDays(F, db, OTHER, "page", 90, () => [row("/care/fig/", 2, 40, 8)]);
    expect(await addArticleResults(F, { db, now })).toBe(1);
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ connectionId: OTHER, d28: { clicks: 56, days: 28 } });
  });

  it("starts again from the day the page showed a refresh, and says when the first one's page changed", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    await writeDays(F, db, CONN, "page", 90, (day) => [row("/care/fig", day > "2026-10-10" ? 7 : 2, 40, 8)]);
    brand(db, [page("fig", "2026-08-30", "2026-10-10")]);
    db.seed("refresh_records", "rr_rv1", refreshed("plan_fig", "rv1", "2026-10-10"));
    expect(await addArticleResults(F, { db, now })).toBe(2);
    expect(result(db, "ares_plan_fig_rv1")).toMatchObject({ began: "refresh", startDay: "2026-10-10", changedOn: null, d28: { clicks: 196, days: 28 }, d56: null, d90: null });
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ began: "live", changedOn: "2026-10-10" });
    // Changed by hand later: the first change stays, and the refresh's own result says so.
    db.seed("freshness_watch", `fw_${F.tenantId}`, { tenantId: F.tenantId, pages: [page("fig", "2026-08-30", "2026-11-19")], due: [], counts: {}, byClock: {}, nextAt: "", updatedAt: "" });
    expect(await addArticleResults(F, { db, now })).toBe(1);
    expect(result(db, "ares_plan_fig_live")!.changedOn).toBe("2026-10-10");
    expect(result(db, "ares_plan_fig_rv1")!.changedOn).toBe("2026-11-19");
  });

  it("goes on with a refresh's later parts after another one, though only a live check saw its page change", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    vi.stubEnv("BLOG_REFRESH_ENABLED", "true");
    brand(db, [page("fig", "2026-05-01", "2026-09-02")]);
    db.seed("refresh_records", "rr_rv1", { ...refreshed("plan_fig", "rv1", "2026-09-01"), page: null });
    // The look the day after keeps the day, as runFreshness does before it adds anything up.
    await measureOutcomes(F, { db, now: () => new Date("2026-09-03T06:00:00.000Z") });
    db.seed("refresh_records", "rr_rv2", refreshed("plan_fig", "rv2", "2026-09-22"));
    await addArticleResults(F, { db, now });
    expect(result(db, "ares_plan_fig_rv1")).toMatchObject({ startDay: "2026-09-02", changedOn: "2026-09-22", d28: { clicks: 56 }, d56: { clicks: 56 } });
    expect(result(db, "ares_plan_fig_rv2")).toMatchObject({ startDay: "2026-09-22", d28: { clicks: 56 } });
  });

  it("stays one connection's while that one can't be read, though another reads the page too", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    brand(db, [page("fig", "2026-08-30")]);
    await addArticleResults(F, { db, now });
    const before = JSON.stringify(result(db, "ares_plan_fig_live"));
    await seedSearchConsole(F, db, OTHER, { account: "https://fernhill.example/" });
    await writeDays(F, db, OTHER, "page", 90, () => [row("/care/fig", 7, 70, 2)]);
    const all = await planningConnections(F, { db });
    // Not shared with planning for a day, or a part whose read failed.
    expect(await addArticleResults(F, { db, now, connections: async () => [all.get(OTHER)!] })).toBe(0);
    expect(JSON.stringify(result(db, "ares_plan_fig_live"))).toBe(before);
    // One that reads the whole site comes first for a new article.
    for (const id of [CONN, OTHER]) await writeDays(F, db, id, "page", 90, () => [row("/care/fig", 2, 40, 8), row("/care/moss", 1, 10, 5)]);
    brand(db, [page("fig", "2026-08-30"), page("moss", "2026-08-30")]);
    await addArticleResults(F, { db, now, connections: async () => [all.get(OTHER)!, all.get(CONN)!] });
    expect(result(db, "ares_plan_moss_live")!.connectionId).toBe(CONN);
  });

  it("takes the connection that has the page, when the one that reads the whole site was paused long ago", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN, { collect: { ...freshCollect(null, 0), lastDay: "2026-08-25", finalThrough: "2026-08-25", backfilledTo: "2026-05-28", filled: true } });
    await seedSearchConsole(F, db, OTHER, { account: "https://fernhill.example/" });
    await writeDays(F, db, OTHER, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    brand(db, [page("fig", "2026-09-10")]);
    expect(await addArticleResults(F, { db, now })).toBe(1);
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ connectionId: OTHER, d28: { clicks: 56, days: 28 } });
  });

  it("isn't one connection's that never saw its page while another that reads it has the page, or is still to come", async () => {
    const db = new FakeFirestore();
    // Google lists the site's pages with no www, so the property for www has none of them.
    await seedSearchConsole(F, db, CONN, { account: "https://www.fernhill.example/" });
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fern", 9, 90, 1, "www.fernhill.example")]);
    const filling = { ...freshCollect(null, 0), lastDay: LAST_DAY, finalThrough: LAST_DAY, backfilledTo: "2026-11-01", filled: false };
    await seedSearchConsole(F, db, OTHER, { account: "https://fernhill.example/", collect: filling });
    brand(db, [page("fig", "2026-09-10")]);
    expect(await addArticleResults(F, { db, now })).toBe(0);
    expect(result(db, "ares_plan_fig_live")).toBeUndefined();
    await writeDays(F, db, OTHER, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    await changeDataConnection(F, OTHER, () => ({ patch: { collect: { ...filling, backfilledTo: addDays(LAST_DAY, -89), filled: true } }, activity: [] }), db);
    expect(await addArticleResults(F, { db, now })).toBe(1);
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ connectionId: OTHER, d28: { clicks: 56, days: 28 } });
  });

  it("waits for whichever connection first has its page, and goes on with that one", async () => {
    const db = new FakeFirestore();
    // Nobody saw it in its first 28 days, by either of the site's two addresses.
    await seedSearchConsole(F, db, CONN, { account: "https://www.fernhill.example/" });
    await seedSearchConsole(F, db, OTHER, { account: "https://fernhill.example/" });
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fern", 9, 90, 1, "www.fernhill.example")]);
    await writeDays(F, db, OTHER, "page", 90, (day) => (day > "2026-10-10" ? [row("/care/fig", 5, 50, 4)] : [row("/care/fern", 1, 9, 9)]));
    brand(db, [page("fig", "2026-09-05")]);
    const upTo = async (last: string) => {
      for (const id of [CONN, OTHER]) await changeDataConnection(F, id, (cur) => ({ patch: { collect: { ...cur.collect!, lastDay: last, finalThrough: last } }, activity: [] }), db);
    };
    await upTo("2026-10-05");
    expect(await addArticleResults(F, { db, now })).toBe(0);
    await upTo(LAST_DAY);
    expect(await addArticleResults(F, { db, now })).toBe(1);
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ connectionId: OTHER, d28: { clicks: 0, days: 28 }, d56: { clicks: 105, days: 28 } });
  });

  it("isn't held up by others that wait, however many and however long", async () => {
    const db = new FakeFirestore();
    // One stopped long ago and still offers days for every old article; the other's days for them have gone.
    const stopped = "2026-08-25";
    await seedSearchConsole(F, db, CONN, { collect: { ...freshCollect(null, 0), lastDay: stopped, finalThrough: stopped, backfilledTo: addDays(stopped, -89), filled: true } });
    await seedSearchConsole(F, db, OTHER, { account: "https://fernhill.example/" });
    await writeDays(F, db, OTHER, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    const old = Array.from({ length: ARTICLE_RESULTS.PARTS_PER_LOOK + 5 }, (_, i) => page(`old${i}`, "2026-05-20"));
    brand(db, [...old, page("fig", "2026-09-10")]);
    expect(await addArticleResults(F, { db, now })).toBe(1);
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ connectionId: OTHER, d28: { clicks: 56 } });
  });

  it("isn't held up by a connection that never collected a day, and says not known when none has the page", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN, { account: "http://fernhill.example/", collect: freshCollect(null, 0) });
    await seedSearchConsole(F, db, OTHER, { account: "https://fernhill.example/" });
    await writeDays(F, db, OTHER, "page", 90, () => [row("/care/fern", 9, 90, 1)]);
    brand(db, [page("fig", "2026-09-10")]);
    expect(await addArticleResults(F, { db, now })).toBe(1);
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ connectionId: OTHER, d28: { clicks: null, days: 28 } });
  });

  it("waits while the 90 days are still being filled in, and for a page no connection reads", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN, { collect: { ...freshCollect(null, 0), lastDay: LAST_DAY, finalThrough: LAST_DAY, backfilledTo: "2026-09-10", filled: false } });
    await writeDays(F, db, CONN, "page", 72, () => [row("/care/fig", 2, 40, 8)]);
    brand(db, [page("fig", "2026-08-30"), { ...page("else", "2026-08-30"), key: "another.example/care/fig" }]);
    await addArticleResults(F, { db, now });
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ d28: null, d56: { clicks: 56, days: 28 } });
    expect(result(db, "ares_plan_else_live")).toBeUndefined();
  });

  it("does nothing while its switch is off, and writes nothing when the connections don't answer", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    brand(db, [page("fig", "2026-08-30")]);
    await expect(addArticleResults(F, { db: failingFirestore(db, { collections: ["data_connections"] }), now })).rejects.toThrow();
    expect(result(db, "ares_plan_fig_live")).toBeUndefined();
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "1");
    expect(await addArticleResults(F, { db, now })).toBe(0);
    expect(result(db, "ares_plan_fig_live")).toBeUndefined();
  });

  it("writes nothing past its deadline, and the next look goes on", async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    brand(db, [page("fig", "2026-08-30")]);
    expect(await addArticleResults(F, { db, now, deadlineMs: Date.now() - 1 })).toBe(0);
    expect(result(db, "ares_plan_fig_live")).toBeUndefined();
    expect(await addArticleResults(F, { db, now, deadlineMs: Date.now() + 60_000 })).toBe(1);
  });
});

describe("an article's results go with what they came from", () => {
  const seeded = async () => {
    const db = new FakeFirestore();
    await seedSearchConsole(F, db, CONN);
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fig", 2, 40, 8)]);
    brand(db, [page("fig", "2026-08-30")]);
    return db;
  };
  const kept = { workspaceId: "ws_care", planId: "plan_x", began: "live", startDay: "2026-08-30", cameFrom: null, changedOn: null, d28: null, d56: null, d90: null };

  it("Disconnect and Change property delete the connection's, and leave the rest", async () => {
    const db = await seeded();
    await addArticleResults(F, { db, now });
    db.seed("article_results", "ares_new_site", { ...kept, tenantId: F.tenantId, connectionId: CONN, gen: 1 });
    db.seed("article_results", "ares_other", { ...kept, tenantId: F.tenantId, connectionId: OTHER, gen: 0 });
    db.seed("article_results", "ares_theirs", { ...kept, tenantId: "ten_B", connectionId: CONN, gen: 0 });
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "");
    await eraseConnectionData(F, CONN, [0], { ...erasing, db, now: NOW });
    expect(result(db, "ares_plan_fig_live")).toBeUndefined();
    expect(result(db, "ares_new_site")).toBeDefined();
    await eraseConnectionData(F, CONN, "all", { ...erasing, db, now: NOW });
    expect(result(db, "ares_new_site")).toBeUndefined();
    expect(result(db, "ares_other")).toBeDefined();
    expect(result(db, "ares_theirs")).toBeDefined();
  });

  /** A store where `then` runs just before the first result is written, or just after: an erase that passes meanwhile. */
  const overtaken = (db: FakeFirestore, then: () => Promise<unknown>, when: "before" | "after" = "before"): FirestoreLike => {
    let ran = false;
    return new Proxy(db, {
      get(target, key) {
        if (key === "runTransaction") {
          return async (fn: unknown) => {
            const write = () => (target.runTransaction as (f: unknown) => Promise<unknown>).call(target, fn);
            if (ran) return write();
            ran = true;
            if (when === "before") await then();
            const r = await write();
            if (when === "after") await then();
            return r;
          };
        }
        const v = Reflect.get(target, key, target) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    }) as unknown as FirestoreLike;
  };

  it("takes them away again when a Disconnect passed while they were being added up", async () => {
    const db = await seeded();
    const during = overtaken(db, async () => {
      await changeDataConnection(F, CONN, () => ({ patch: { status: "disconnected" }, activity: [] }), db);
      await eraseConnectionData(F, CONN, "all", { ...erasing, db, now: NOW });
    });
    await addArticleResults(F, { db: during, now });
    expect(result(db, "ares_plan_fig_live")).toBeUndefined();
  });

  it("takes them away at the next look when nothing could say whether a Disconnect had passed, and only then", async () => {
    const db = await seeded();
    db.seed("article_results", "ares_plan_old_live", { ...kept, tenantId: F.tenantId, connectionId: CONN, gen: 0, d28: { clicks: 900, impressions: 9000, position: 2, days: 28, daysCut: 0 } });
    // Once something is written, neither the watch nor the connection can be read.
    let wrote = false;
    const down = failingFirestore(db, { collections: ["freshness_watch", "data_connections"] });
    const flaky = new Proxy(db, {
      get(target, key) {
        if (key === "runTransaction") return async (fn: unknown) => {
          const r = await (target.runTransaction as (f: unknown) => Promise<unknown>).call(target, fn);
          wrote = true;
          return r;
        };
        const from = wrote ? down : target;
        const v = Reflect.get(from, key) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(from) : v;
      },
    }) as unknown as FirestoreLike;
    expect(await addArticleResults(F, { db: flaky, now })).toBe(1);
    expect(result(db, "ares_plan_old_live")!.d28!.clicks).toBe(900);
    expect(result(db, "ares_plan_fig_live")).toBeDefined();
    // It had: its record says so, and nothing it gave stays.
    await changeDataConnection(F, CONN, () => ({ patch: { status: "disconnected" }, activity: [] }), db);
    expect(await addArticleResults(F, { db, now })).toBe(0);
    expect(db.dump("article_results")).toEqual([]);
  });

  it("keeps them when it was another connection that ended", async () => {
    const db = await seeded();
    await seedSearchConsole(F, db, OTHER, { account: "sc-domain:other.example" });
    const during = overtaken(db, () => eraseConnectionData(F, OTHER, "all", { ...erasing, db, now: NOW }));
    await addArticleResults(F, { db: during, now });
    expect(result(db, "ares_plan_fig_live")).toMatchObject({ d28: { clicks: 56 } });
  });

  it("go with the article", async () => {
    const db = await seeded();
    await addArticleResults(F, { db, now });
    db.seed("article_results", "ares_other", { ...kept, tenantId: F.tenantId, connectionId: CONN, gen: 0 });
    await deleteContentPlan(F, "ws_care", "plan_fig", db);
    expect(result(db, "ares_plan_fig_live")).toBeUndefined();
    expect(result(db, "ares_other")).toBeDefined();
  });

  it("stay gone when the article is deleted while they are being added up", async () => {
    const fresh = await seeded();
    await addArticleResults(F, { db: overtaken(fresh, () => deleteContentPlan(F, "ws_care", "plan_fig", fresh)), now });
    expect(fresh.dump("article_results")).toEqual([]);
    const db = await seeded();
    const days = (last: string) => changeDataConnection(F, CONN, (cur) => ({ patch: { collect: { ...cur.collect!, lastDay: last, finalThrough: last, backfilledTo: addDays(last, -89) } }, activity: [] }), db);
    await days("2026-10-01");
    expect(await addArticleResults(F, { db, now })).toBe(1);
    await days(LAST_DAY);
    await addArticleResults(F, { db: overtaken(db, () => deleteContentPlan(F, "ws_care", "plan_fig", db)), now });
    expect(db.dump("article_results")).toEqual([]);
  });

  it("don't stop the other articles' when one goes, results and all, just as its own are written", async () => {
    const db = await seeded();
    await writeDays(F, db, CONN, "page", 90, () => [row("/care/fig", 2, 40, 8), row("/care/moss", 3, 30, 5)]);
    brand(db, [page("fig", "2026-08-30"), page("moss", "2026-08-31")]);
    expect(await addArticleResults(F, { db: overtaken(db, () => deleteContentPlan(F, "ws_care", "plan_fig", db), "after"), now })).toBe(1);
    expect(db.dump("article_results").map((r) => r.planId)).toEqual(["plan_moss"]);
  });

  it("stay gone when the whole programme is deleted while they are being added up", async () => {
    const db = await seeded();
    await addArticleResults(F, { db: overtaken(db, () => forTenant(F, db).workspaces.delete("ws_care")), now });
    // Its articles are left behind, so they say nothing.
    expect(db.raw("workspaces/ws_care/content_plans", "plan_fig")).toBeDefined();
    expect(db.dump("article_results")).toEqual([]);
  });
});
