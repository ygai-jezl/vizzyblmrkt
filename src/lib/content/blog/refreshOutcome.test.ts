import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { RefreshRecord } from "@/lib/types/articleRefresh";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { MetricSnapshot } from "@/lib/types/metricSnapshot";
import { accountCovers, accountReads } from "./freshnessPages";
import { liftOf, measureOutcomes } from "./refreshOutcome";
import { clockReadout, readoutLine } from "./refreshReadout";
import { costCents } from "./refreshRecords";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const NOW = new Date("2026-12-30T12:00:00.000Z");
const PAGE = "https://www.acme.example/blog/visibility";

const record = (over: Partial<RefreshRecord> & { reviewId: string }): RefreshRecord => ({
  id: `rr_${over.reviewId}`,
  tenantId: "ten_A",
  planId: "plan_1",
  workspaceId: "ws1",
  month: "2026-11",
  startedAt: "2026-11-25T09:00:00.000Z",
  by: "person",
  observation: { clockDays: 30, arm: "test", state: "due", reasons: [], dueAt: null, waitedDays: 3, liveUrl: PAGE },
  proposal: { count: 4, kinds: { newer_figure: 1 }, at: "2026-11-25T09:10:00.000Z" },
  decision: { outcome: "applied", accepted: 2, real: true, at: "2026-11-25T10:00:00.000Z", byUid: "u1" },
  cost: { searches: 10, tokens: 40_000, cents: costCents({ searches: 10, tokens: 40_000 }) },
  // Its live page showed the change the day it was applied.
  page: { oldOn: null, newOn: "2026-11-25" },
  outcome: null,
  ...over,
});

/** A record as the fake store takes it. */
const rec = (over: Partial<RefreshRecord> & { reviewId: string }) => record(over) as unknown as Record<string, unknown>;

/** Every one of its 90 days collected, up to three days ago. */
const collect = { gen: 1, lastDay: "2026-12-27", backfilledTo: "2026-09-29", filled: true };
const conn = { id: "dcn_1", account: "sc-domain:acme.example", collect } as unknown as DataConnection;

/** 56 days of page rows: our page gets 10 clicks a day before and 15 after; the other page 20 then 22. */
function days(from: string, to: string, each: (doc: MetricSnapshot) => void) {
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const after = day > "2026-11-25";
    each({
      day,
      rows: [
        { key: "/blog/visibility", host: "www.acme.example", m: { searchClicks: after ? 15 : 10, searchImpressions: 100, searchPosition: after ? 6 : 8 } },
        { key: "/blog/pricing", host: "www.acme.example", m: { searchClicks: after ? 22 : 20, searchImpressions: 200, searchPosition: 4 } },
      ],
    } as unknown as MetricSnapshot);
  }
}

beforeEach(() => {
  for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED", "BLOG_REFRESH_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("what came of a refresh", () => {
  it("knows which property reads a host", () => {
    expect(accountCovers("sc-domain:acme.example", "www.acme.example")).toBe(true);
    expect(accountCovers("sc-domain:acme.example", "blog.acme.example")).toBe(true);
    expect(accountCovers("https://www.acme.example/", "acme.example")).toBe(true);
    expect(accountCovers("https://shop.acme.example/", "acme.example")).toBe(false);
    expect(accountCovers("sc-domain:other.example", "acme.example")).toBe(false);
  });

  it("knows a property for one part of a site reads only the pages under it", () => {
    expect(accountReads("https://acme.example/shop/", "acme.example/shop/pots")).toBe(true);
    expect(accountReads("https://acme.example/shop/", "acme.example/blog/pots")).toBe(false);
    expect(accountReads("https://acme.example/", "acme.example/blog/pots")).toBe(true);
    expect(accountReads("sc-domain:acme.example", "www.acme.example/blog/pots")).toBe(true);
    expect(accountReads("https://shop.acme.example/", "acme.example/blog/pots")).toBe(false);
  });

  it("sets clicks after against before beside the articles left alone", () => {
    expect(liftOf(280, 420, 560, 616)).toBeCloseTo(0.364, 3);
    expect(liftOf(0, 10, 100, 100)).toBeNull();
    expect(liftOf(10, 10, 0, 5)).toBeNull();
  });

  it("measures refreshes 28 days on, once, from the kept page rows, with the control", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due" }));
    db.seed("refresh_records", "rr_rv_soon", rec({ reviewId: "rv_soon", decision: { outcome: "applied", accepted: 1, real: true, at: "2026-12-20T10:00:00.000Z", byUid: null } }));
    db.seed("refresh_records", "rr_rv_links", rec({ reviewId: "rv_links", decision: { outcome: "applied", accepted: 1, real: false, at: "2026-11-01T10:00:00.000Z", byUid: null } }));
    db.seed("freshness_watch", "fw_ten_A", {
      tenantId: "ten_A",
      pages: [
        { key: "acme.example/blog/visibility", planId: "plan_1", workspaceId: "ws1", since: "2026-06-01", updatedOn: null },
        { key: "acme.example/blog/pricing", planId: "plan_2", workspaceId: "ws1", since: "2026-06-01", updatedOn: null },
      ],
    });
    const deps = { db, now: () => NOW, connections: async () => [conn], dayDocs: async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) => days(from, to, each) };
    expect(await measureOutcomes(ctx, deps)).toBe(1);
    const out = (db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome!;
    expect(out).toMatchObject({ searchConsole: true, before: { clicks: 280, impressions: 2800, position: 8 }, after: { clicks: 420, impressions: 2800, position: 6 }, control: { before: 560, after: 616, pages: 1 } });
    expect(out.lift).toBeCloseTo(0.364, 3);
    // Not yet 28 days on, or links only: left alone. Measured once.
    expect((db.raw("refresh_records", "rr_rv_soon") as unknown as RefreshRecord).outcome).toBeNull();
    expect((db.raw("refresh_records", "rr_rv_links") as unknown as RefreshRecord).outcome).toBeNull();
    expect(await measureOutcomes(ctx, deps)).toBe(0);
  });

  it("counts beside a refresh only articles that were live the whole time", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due" }));
    const page = (path: string, planId: string, since: string | undefined, updatedOn: string | null = null) => ({ key: `acme.example/blog/${path}`, planId, workspaceId: "ws1", ...(since ? { since } : {}), updatedOn });
    db.seed("freshness_watch", "fw_ten_A", {
      tenantId: "ten_A",
      pages: [
        page("visibility", "plan_1", "2026-06-01"),
        page("pricing", "plan_2", "2026-06-01"),
        // Went live between the two halves: its first clicks would make the refresh look worse.
        page("new", "plan_3", "2026-11-20"),
        // Changed by hand in those weeks, so it wasn't left alone.
        page("edited", "plan_4", "2026-06-01", "2026-12-01"),
        // Not known since when: left out until the next look says.
        page("unknown", "plan_5", undefined),
      ],
    });
    const dayDocs = async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) =>
      days(from, to, (doc) =>
        each({
          ...doc,
          rows: [
            ...doc.rows.map((r) => (r.key === "/blog/pricing" ? { ...r, m: { searchClicks: 20, searchImpressions: 200 } } : r)),
            ...["new", "edited", "unknown"].flatMap((p) => (doc.day! > "2026-11-25" ? [{ key: `/blog/${p}`, host: "www.acme.example", m: { searchClicks: 30, searchImpressions: 300 } }] : [])),
          ],
        }),
      );
    expect(await measureOutcomes(ctx, { db, now: () => NOW, connections: async () => [conn], dayDocs })).toBe(1);
    const out = (db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome!;
    expect(out.control).toEqual({ before: 560, after: 560, pages: 1 });
    expect(out.lift).toBe(0.5);
  });

  describe("counts from when the live page changed", () => {
    const dayDocs = async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) => days(from, to, each);
    const deps = (db: FakeFirestore, now = NOW) => ({ db, now: () => now, connections: async () => [conn], dayDocs });
    const applied = (at: string) => ({ outcome: "applied" as const, accepted: 2, real: true, at, byUid: "u1" });
    const outcomeOf = (db: FakeFirestore, id: string) => (db.raw("refresh_records", id) as unknown as RefreshRecord).outcome;

    it("not from when it was applied: a page updated two weeks later is measured from that day", async () => {
      const db = new FakeFirestore();
      db.seed("refresh_records", "rr_rv_late", rec({ reviewId: "rv_late", decision: applied("2026-11-11T10:00:00.000Z"), page: { oldOn: "2026-11-23", newOn: "2026-11-25" } }));
      // 28 days on from Apply its page has shown the change for under three weeks.
      expect(await measureOutcomes(ctx, deps(db, new Date("2026-12-12T12:00:00.000Z")))).toBe(0);
      expect(outcomeOf(db, "rr_rv_late")).toBeNull();
      expect(await measureOutcomes(ctx, deps(db))).toBe(1);
      // 26 October to 22 November before, 26 November to 23 December after, nothing from the three days between.
      expect(outcomeOf(db, "rr_rv_late")).toMatchObject({ before: { clicks: 280, impressions: 2800 }, after: { clicks: 420, impressions: 2800 } });
    });

    it("gives a page that never showed the change no result, however long it takes", async () => {
      const db = new FakeFirestore();
      db.seed("refresh_records", "rr_rv_never", rec({ reviewId: "rv_never", page: { oldOn: "2026-12-29", newOn: null } }));
      db.seed("refresh_records", "rr_rv_unread", rec({ reviewId: "rv_unread", planId: "plan_2", page: undefined }));
      expect(await measureOutcomes(ctx, deps(db))).toBe(0);
      expect(await measureOutcomes(ctx, deps(db, new Date("2027-04-01T12:00:00.000Z")))).toBe(0);
      expect(outcomeOf(db, "rr_rv_never")).toBeNull();
      expect(outcomeOf(db, "rr_rv_unread")).toBeNull();
    });

    it("takes the page's own date when a live check saw the change before a look did", async () => {
      const db = new FakeFirestore();
      db.seed("refresh_records", "rr_rv_checked", rec({ reviewId: "rv_checked", decision: applied("2026-11-20T10:00:00.000Z"), page: undefined }));
      const pages = (updatedOn: string | null) => ({ tenantId: "ten_A", pages: [{ key: "acme.example/blog/visibility", planId: "plan_1", workspaceId: "ws1", since: "2026-06-01", updatedOn }] });
      // An update from before the refresh isn't the refresh.
      db.seed("freshness_watch", "fw_ten_A", pages("2026-09-02"));
      expect(await measureOutcomes(ctx, deps(db))).toBe(0);
      db.seed("freshness_watch", "fw_ten_A", pages("2026-11-25"));
      expect(await measureOutcomes(ctx, deps(db))).toBe(1);
      expect(outcomeOf(db, "rr_rv_checked")).toMatchObject({ before: { clicks: 280 }, after: { clicks: 420 } });
    });

    it("keeps that day once it is known, long before the 28 days are over: a later edit or refresh doesn't move it", async () => {
      const db = new FakeFirestore();
      const pages = (updatedOn: string) => db.seed("freshness_watch", "fw_ten_A", { tenantId: "ten_A", pages: [{ key: "acme.example/blog/visibility", planId: "plan_1", workspaceId: "ws1", since: "2026-06-01", updatedOn }] });
      db.seed("refresh_records", "rr_rv_checked", rec({ reviewId: "rv_checked", decision: applied("2026-11-20T10:00:00.000Z"), page: undefined }));
      pages("2026-11-25");
      expect(await measureOutcomes(ctx, deps(db, new Date("2026-11-26T06:00:00.000Z")))).toBe(0);
      const pageOf = () => (db.raw("refresh_records", "rr_rv_checked") as unknown as RefreshRecord).page;
      expect(pageOf()).toEqual({ oldOn: null, newOn: "2026-11-25" });
      pages("2026-12-20");
      db.seed("refresh_records", "rr_rv_next", rec({ reviewId: "rv_next", decision: applied("2026-12-19T10:00:00.000Z"), page: undefined }));
      expect(await measureOutcomes(ctx, deps(db))).toBe(1);
      expect(pageOf()).toEqual({ oldOn: null, newOn: "2026-11-25" });
      expect(outcomeOf(db, "rr_rv_checked")).toMatchObject({ before: { clicks: 280 } });
    });

    it("gives none to a refresh another one replaced before its page showed it", async () => {
      const db = new FakeFirestore();
      db.seed("freshness_watch", "fw_ten_A", { tenantId: "ten_A", pages: [{ key: "acme.example/blog/visibility", planId: "plan_1", workspaceId: "ws1", since: "2026-06-01", updatedOn: "2026-11-25" }] });
      db.seed("refresh_records", "rr_rv_first", rec({ reviewId: "rv_first", decision: applied("2026-11-18T10:00:00.000Z"), page: { oldOn: "2026-11-24", newOn: null } }));
      db.seed("refresh_records", "rr_rv_second", rec({ reviewId: "rv_second", decision: applied("2026-11-24T10:00:00.000Z") }));
      expect(await measureOutcomes(ctx, deps(db))).toBe(1);
      expect(outcomeOf(db, "rr_rv_first")).toBeNull();
      expect(outcomeOf(db, "rr_rv_second")).toMatchObject({ after: { clicks: 420 } });
    });
  });

  it("gives none to a refresh Restore undid before its page showed it, though the page's date moves later", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due", page: { oldOn: "2026-11-25", newOn: null }, undone: true }));
    db.seed("freshness_watch", "fw_ten_A", { tenantId: "ten_A", pages: [{ key: "acme.example/blog/visibility", planId: "plan_1", workspaceId: "ws1", since: "2026-01-01", updatedOn: "2026-11-28" }], due: [] });
    expect(await measureOutcomes(ctx, { db, now: () => NOW, connections: async () => [conn], dayDocs: async (_c, _k, from, to, each) => days(from, to, each) })).toBe(0);
    expect(db.raw("refresh_records", "rr_rv_due")).toMatchObject({ page: { oldOn: "2026-11-25", newOn: null }, outcome: null });
  });

  it("measures a result stored the old way again, once, while its days are kept, and lets go of one whose days are gone", async () => {
    const db = new FakeFirestore();
    const old = { searchConsole: true, before: { clicks: 100, impressions: 1000, position: 9 }, after: { clicks: 90, impressions: 1000, position: 9 }, control: { before: 50, after: 90, pages: 2 }, lift: -0.5, measuredAt: "2026-12-26T06:00:00.000Z" };
    db.seed("refresh_records", "rr_rv_kept", rec({ reviewId: "rv_kept", outcome: old }));
    db.seed("refresh_records", "rr_rv_none", rec({ reviewId: "rv_none", planId: "plan_4", outcome: { ...old, searchConsole: false, before: null, after: null, control: null, lift: null } }));
    db.seed("refresh_records", "rr_rv_gone", rec({ reviewId: "rv_gone", planId: "plan_3", decision: { outcome: "applied", accepted: 2, real: true, at: "2026-10-10T10:00:00.000Z", byUid: "u1" }, page: { oldOn: null, newOn: "2026-10-10" }, outcome: old }));
    const read = vi.fn(async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) => days(from, to, each));
    const deps = { db, now: () => NOW, connections: async () => [conn], dayDocs: read };
    const outcomeOf = (id: string) => (db.raw("refresh_records", id) as unknown as RefreshRecord).outcome;
    // Until then it counts for nothing.
    expect(clockReadout([db.raw("refresh_records", "rr_rv_kept") as unknown as RefreshRecord]).clocks.find((c) => c.clockDays === 30)).toMatchObject({ refreshes: 1, withResults: 0 });
    expect(await measureOutcomes(ctx, deps)).toBe(3);
    expect(outcomeOf("rr_rv_kept")).toMatchObject({ way: 2, before: { clicks: 280 }, after: { clicks: 420 } });
    expect(outcomeOf("rr_rv_none")).toMatchObject({ way: 2, searchConsole: true, before: { clicks: 280 } });
    expect(outcomeOf("rr_rv_gone")).toMatchObject({ way: 2, searchConsole: false, before: null, lift: null });
    expect(read).toHaveBeenCalledTimes(2);
    expect(await measureOutcomes(ctx, deps)).toBe(0);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("says which connection its clicks came from, and keeps none read while they were being erased", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due" }));
    db.seed("freshness_watch", "fw_ten_A", { tenantId: "ten_A", pages: [], searchConsoleClears: 1 });
    const outcome = () => (db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome;
    const erased = async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) => {
      days(from, to, each);
      // Someone presses Disconnect while its rows are read.
      db.seed("freshness_watch", "fw_ten_A", { tenantId: "ten_A", pages: [], searchConsoleClears: 2 });
    };
    expect(await measureOutcomes(ctx, { db, now: () => NOW, connections: async () => [conn], dayDocs: erased })).toBe(0);
    expect(outcome()).toBeNull();
    const dayDocs = async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) => days(from, to, each);
    expect(await measureOutcomes(ctx, { db, now: () => NOW, connections: async () => [conn], dayDocs })).toBe(1);
    expect(outcome()?.from).toEqual({ connectionId: "dcn_1", gen: 1 });
  });

  it("tries again the next day when the connections can't be read, and gets a real result", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due" }));
    const dayDocs = async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) => days(from, to, each);
    // The brand's connections can't be read just now, which says nothing about whether it has any.
    expect(await measureOutcomes(ctx, { db: failingFirestore(db, { collections: ["data_connections"] }), now: () => NOW, dayDocs })).toBe(0);
    expect((db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome).toBeNull();
    expect(await measureOutcomes(ctx, { db, now: () => new Date(NOW.getTime() + 86_400_000), connections: async () => [conn], dayDocs })).toBe(1);
    expect((db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome).toMatchObject({ searchConsole: true, before: { clicks: 280 }, after: { clicks: 420 } });
  });

  it("stores nothing when the brand's other articles can't be read, rather than a result with nothing beside it", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due" }));
    const down = failingFirestore(db, { collections: ["freshness_watch"] });
    expect(await measureOutcomes(ctx, { db: down, now: () => NOW, connections: async () => [conn], dayDocs: async (_c, _k, from, to, each) => days(from, to, each) })).toBe(0);
    expect((db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome).toBeNull();
  });

  it("waits while its Search Console hasn't collected the last of the 28 days", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due" }));
    const at = (over: object) => ({ ...conn, collect: { ...collect, ...over } }) as unknown as DataConnection;
    const read = vi.fn(async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) => days(from, to, each));
    const measure = (over: object) => measureOutcomes(ctx, { db, now: () => NOW, connections: async () => [at(over)], dayDocs: read });
    expect(await measure({ lastDay: "2026-12-20" })).toBe(0);
    // Connected again, or to another site: none of its days are in, then only the newest.
    expect(await measure({ gen: 2, lastDay: null, backfilledTo: null, filled: false })).toBe(0);
    expect(await measure({ gen: 2, backfilledTo: "2026-10-29", filled: false })).toBe(0);
    expect(read).not.toHaveBeenCalled();
    expect((db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome).toBeNull();
    // 28 October is the first of the 28 days before.
    expect(await measure({ gen: 2, backfilledTo: "2026-10-28", filled: false })).toBe(1);
    expect((db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome).toMatchObject({ before: { clicks: 280 }, from: { gen: 2 } });
  });

  it("finds a page Search Console names with a slash at its end, and asks no property that doesn't read it", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due" }));
    const shop = { ...conn, id: "dcn_shop", account: "https://www.acme.example/shop/" } as unknown as DataConnection;
    const dayDocs = async (_c: TenantContext, _k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) =>
      days(from, to, (doc) => each({ ...doc, rows: doc.rows.map((r) => ({ ...r, key: `${r.key}/` })) }));
    expect(await measureOutcomes(ctx, { db, now: () => NOW, connections: async () => [shop], dayDocs })).toBe(0);
    expect(await measureOutcomes(ctx, { db, now: () => NOW, connections: async () => [shop, conn], dayDocs })).toBe(1);
    expect((db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome).toMatchObject({ before: { clicks: 280 }, after: { clicks: 420 }, from: { connectionId: "dcn_1" } });
  });

  it("takes the connection whose days are in and hold the page, and waits for one still to come rather than call it nothing", async () => {
    const other = (over: object) => ({ ...conn, id: "dcn_2", account: "https://www.acme.example/", collect: { ...collect, ...over } }) as unknown as DataConnection;
    const behind = { ...conn, collect: { ...collect, lastDay: "2026-09-25" } } as unknown as DataConnection;
    // The page is in the days of dcn_2 alone.
    const dayDocs = async (_c: TenantContext, k: DataConnection, from: string, to: string, each: (d: MetricSnapshot) => void) =>
      days(from, to, (doc) => each(k.id === "dcn_2" ? doc : { ...doc, rows: doc.rows.slice(1) }));
    const measured = async (connections: DataConnection[]) => {
      const db = new FakeFirestore();
      db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due" }));
      await measureOutcomes(ctx, { db, now: () => NOW, connections: async () => connections, dayDocs });
      return (db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome;
    };
    const theirs = { before: { clicks: 280 }, after: { clicks: 420 }, from: { connectionId: "dcn_2" } };
    expect(await measured([behind, other({})])).toMatchObject(theirs);
    expect(await measured([conn, other({})])).toMatchObject(theirs);
    expect(await measured([conn, other({ lastDay: "2026-12-01" })])).toBeNull();
    // One that never collected a day holds nothing up.
    expect(await measured([conn, other({ lastDay: null })])).toMatchObject({ before: { clicks: 0 }, lift: null, from: { connectionId: "dcn_1" } });
  });

  it("says there was no Search Console only once no property could still read the 28 days before", async () => {
    const db = new FakeFirestore();
    db.seed("refresh_records", "rr_rv_due", rec({ reviewId: "rv_due", observation: { ...record({ reviewId: "x" }).observation, liveUrl: "https://elsewhere.example/post" } }));
    const none = { db, connections: async () => [conn] };
    expect(await measureOutcomes(ctx, { ...none, now: () => NOW })).toBe(0);
    expect((db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome).toBeNull();
    expect(await measureOutcomes(ctx, { ...none, now: () => new Date("2027-01-27T12:00:00.000Z") })).toBe(1);
    expect((db.raw("refresh_records", "rr_rv_due") as unknown as RefreshRecord).outcome).toMatchObject({ searchConsole: false, lift: null });
  });
});

describe("which clock works", () => {
  const many = (clockDays: 20 | 30 | 45, lifts: number[], nothing = 0) => [
    ...lifts.map((lift, i) =>
      record({
        reviewId: `rv_${clockDays}_${i}`,
        observation: { ...record({ reviewId: "x" }).observation, clockDays },
        outcome: { searchConsole: true, before: { clicks: 100, impressions: 1000, position: 8 }, after: null, control: null, lift, measuredAt: NOW.toISOString(), way: 2 },
      }),
    ),
    ...Array.from({ length: nothing }, (_, i) =>
      record({ reviewId: `rv_${clockDays}_n${i}`, observation: { ...record({ reviewId: "x" }).observation, clockDays }, decision: { outcome: "nothing", accepted: 0, real: false, at: NOW.toISOString(), byUid: null } }),
    ),
  ];

  it("is too early until a clock has 8 results, and then shows a range", () => {
    const r = clockReadout([...many(30, [0.1, 0.2, 0.1, 0.15, 0.05, 0.12, 0.18, 0.1]), ...many(20, [0.04, 0.02])]);
    const thirty = r.clocks.find((c) => c.clockDays === 30)!;
    expect(thirty).toMatchObject({ refreshes: 8, withResults: 8, resultsNeeded: 0, acceptedAvg: 2, proposedAvg: 4 });
    expect(thirty.clickLift!.low).toBeLessThan(thirty.clickLift!.mean);
    expect(thirty.clickLift!.high).toBeGreaterThan(thirty.clickLift!.mean);
    expect(r.clocks.find((c) => c.clockDays === 20)).toMatchObject({ clickLift: null, resultsNeeded: 6 });
    expect(r.suggestion).toBeNull();
    expect(readoutLine(r)).toBe("Too early to suggest a clock: 20 days needs 6 more, 45 days needs 8 more refreshes with results.");
  });

  it("suggests the clock with the most clicks per dollar once all three have 8", () => {
    const r = clockReadout([...many(20, Array(8).fill(0.02)), ...many(30, Array(8).fill(0.12)), ...many(45, Array(8).fill(0.06))]);
    expect(r.suggestion?.clockDays).toBe(30);
    expect(readoutLine(r)).toMatch(/^30 days gains the most clicks for what reviews cost/);
  });

  it("calls a clock whose reviews mostly find nothing probably too short", () => {
    const r = clockReadout(many(20, [0.01, 0.02], 7));
    expect(r.tooShort).toEqual([20]);
    expect(readoutLine(r)).toBe("Most 20-day reviews find nothing to change, so that clock is probably too short.");
  });
});
