import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { RefreshRecord } from "@/lib/types/articleRefresh";
import { BlogArticleMetaSchema } from "@/lib/types/contentPlan";
import type { Tenant } from "@/lib/types/tenant";
import { FRESHNESS_WATCH, PAGE_BEHIND_SAID, PAGE_DATE_BEHIND_SAID, sweepBrand } from "./freshnessWatch";
import { sampleHub, samplePlan } from "./testing/samplePlan";

/** What each daily look sees of a refreshed article's live page (BLOG_REFRESH_ENABLED), kept for the refresh's result. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const tenant = { id: "ten_A", region: "us", status: "active" } as unknown as Tenant;
const APPLIED = "2026-11-20T10:00:00.000Z";
const OLD_COPY =
  "# How do buyers find a baker?\n\nMost people who want bread nearby ask a friend first. In 2023, 38% of buyers asked an AI assistant before they chose a bakery. They compare opening hours, prices and photos, and then they walk in to see for themselves.";
const NEW_COPY = OLD_COPY.replace("In 2023, 38% of buyers asked an AI assistant before they chose a bakery.", "In 2026, 61% of shoppers in four countries asked an AI assistant before they chose a bakery.");
const textOf = (copy: string) => `Home Shop About ${copy.replace("# ", "")} Copyright Example Bakery`;

type Page = { published: string | null; modified: string | null; text?: string } | null;

function article(db: FakeFirestore, id = "plan_1") {
  const url = `https://bakery.example/blog/${id}`;
  const hub = sampleHub({
    body: NEW_COPY,
    status: "approved",
    blog: {
      ...BlogArticleMetaSchema.parse({}),
      live: { url, at: "2026-10-01T08:00:00.000Z", by: "check", titleMatched: true },
      dates: { published: { at: "2026-10-01", source: "page" }, updated: { at: APPLIED, source: "change" } },
    },
  });
  db.seed("workspaces/ws1/content_plans", id, samplePlan({ id, strategy: { objective: "brand_visibility", hubUrl: url } }, hub));
  db.seed("article_versions", `av_${id}`, { tenantId: "ten_A", planId: id, workspaceId: "ws1", next: 2, versions: [{ n: 1, at: "2026-11-20T09:59:59.000Z", reason: "apply", byUid: "u1", body: OLD_COPY, metaTitle: "", metaDescription: "", slug: "", checkedAt: null, updated: null }], updatedAt: APPLIED });
  db.seed("refresh_records", `rr_${id}`, {
    tenantId: "ten_A",
    reviewId: id,
    planId: id,
    workspaceId: "ws1",
    month: "2026-11",
    startedAt: "2026-11-20T09:00:00.000Z",
    by: "person",
    observation: { clockDays: 30, arm: "test", state: "due", reasons: [], dueAt: null, waitedDays: 0, liveUrl: url },
    proposal: null,
    decision: { outcome: "applied", accepted: 1, real: true, at: "2026-11-20T10:00:01.000Z", byUid: "u1" },
    cost: null,
    outcome: null,
  });
}

function world() {
  const db = new FakeFirestore();
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Blog", createdAt: "2026-01-01T00:00:00.000Z" });
  article(db);
  return db;
}

const look = (db: FirestoreLike, day: string, page: Page | ((url: string) => Page)) =>
  sweepBrand(A, tenant, {
    db,
    now: () => new Date(`${day}T06:00:00.000Z`),
    rand: () => 0,
    losingPages: async () => new Map(),
    reachPages: async () => new Map(),
    openQuestions: async () => new Map(),
    checkLink: async () => "ok",
    pageDates: async (url) => (typeof page === "function" ? page(url) : page),
  });
const seenOf = (db: FakeFirestore, id = "plan_1") => (db.raw("refresh_records", `rr_${id}`) as unknown as RefreshRecord).page;
const blogOf = async (db: FakeFirestore) => (await getContentPlan(A, "ws1", "plan_1", db))!.graph.nodes[0]!.blog!;
const behind = async (db: FakeFirestore) => (await blogOf(db)).freshness!.reasons.filter((r) => r.kind === "page_behind").map((r) => r.detail);

beforeEach(() => {
  for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED", "BLOG_REFRESH_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("when a refreshed article's live page changes", () => {
  it("keeps the last day it showed the old copy and the first day it showed the new, by its own date", async () => {
    const db = world();
    const old = { published: "2026-10-01", modified: "2026-10-05", text: textOf(OLD_COPY) };
    await look(db, "2026-11-21", old);
    expect(seenOf(db)).toEqual({ oldOn: "2026-11-21", newOn: null });
    expect(await behind(db)).toEqual([PAGE_BEHIND_SAID]);
    await look(db, "2026-11-22", old);
    await look(db, "2026-12-03", { published: "2026-10-01", modified: "2026-12-02" });
    expect(seenOf(db)).toEqual({ oldOn: "2026-11-22", newOn: "2026-12-03" });
    expect(await behind(db)).toEqual([]);
    expect((await blogOf(db)).dates!.updated).toEqual({ at: "2026-12-02", source: "page" });
    // Written once: a later look never moves it.
    await look(db, "2026-12-04", { published: "2026-10-01", modified: "2026-12-04" });
    expect(seenOf(db)).toEqual({ oldOn: "2026-11-22", newOn: "2026-12-03" });
  });

  it("goes by the words that were applied when the page has no date of its own", async () => {
    const db = world();
    await look(db, "2026-11-21", { published: null, modified: null, text: textOf(OLD_COPY) });
    expect(seenOf(db)).toEqual({ oldOn: "2026-11-21", newOn: null });
    expect(await behind(db)).toEqual([PAGE_BEHIND_SAID]);
    await look(db, "2026-11-22", { published: null, modified: null, text: textOf(NEW_COPY) });
    expect(seenOf(db)).toEqual({ oldOn: "2026-11-21", newOn: "2026-11-22" });
    // The update is up, so nothing says to republish it.
    expect(await behind(db)).toEqual([]);
    await look(db, "2026-11-23", { published: null, modified: null, text: textOf(NEW_COPY) });
    expect(seenOf(db)).toEqual({ oldOn: "2026-11-21", newOn: "2026-11-22" });
  });

  it("counts new words under an old date as shown, and asks only for the date", async () => {
    const db = world();
    await look(db, "2026-11-21", { published: "2026-10-01", modified: "2026-10-05", text: textOf(NEW_COPY) });
    expect(seenOf(db)).toEqual({ oldOn: null, newOn: "2026-11-21" });
    expect(await behind(db)).toEqual([PAGE_DATE_BEHIND_SAID]);
  });

  it("says nothing either way when the page has no date and its text can't be told", async () => {
    const db = world();
    await look(db, "2026-11-21", { published: null, modified: null, text: "Loading" });
    await look(db, "2026-11-22", { published: null, modified: null });
    await look(db, "2026-11-23", null);
    expect(seenOf(db)).toBeUndefined();
  });

  it("looks again the next day when what it saw couldn't be kept", async () => {
    const db = world();
    const shown = { published: "2026-10-01", modified: "2026-12-02" };
    await look(failingFirestore(db, { collections: ["refresh_records"] }), "2026-12-03", shown);
    expect(seenOf(db)).toBeUndefined();
    // Its date still stands as the refresh's own, so the page is read again.
    expect((await blogOf(db)).dates!.updated).toEqual({ at: APPLIED, source: "change" });
    await look(db, "2026-12-04", shown);
    expect(seenOf(db)).toEqual({ oldOn: null, newOn: "2026-12-04" });
  });

  it("gives every refreshed article its turn when there are more than a look reads, though most can't be read", async () => {
    const db = world();
    const all = Array.from({ length: FRESHNESS_WATCH.PAGE_BEHIND_PER_DAY * 2 + 3 }, (_, i) => `plan_${i + 1}`);
    for (const id of all.slice(1)) article(db, id);
    const read: string[] = [];
    const down = (url: string) => {
      read.push(url.split("/").pop()!);
      return null;
    };
    const days: string[][] = [];
    for (const day of ["2026-11-21", "2026-11-22", "2026-11-23"]) {
      await look(db, day, down);
      days.push(read.splice(0));
    }
    for (const d of days) expect(d).toHaveLength(FRESHNESS_WATCH.PAGE_BEHIND_PER_DAY);
    expect(new Set(days.flat())).toEqual(new Set(all));
  });

  it("goes on saying a page is behind on the days it isn't read, and when it can't be", async () => {
    const db = world();
    const all = Array.from({ length: FRESHNESS_WATCH.PAGE_BEHIND_PER_DAY + 2 }, (_, i) => `plan_${i + 1}`);
    for (const id of all.slice(1)) article(db, id);
    const old = { published: "2026-10-01", modified: "2026-10-05", text: textOf(OLD_COPY) };
    const said = (doc: Awaited<ReturnType<typeof look>>) => doc.due.filter((d) => d.reasons.some((r) => r.kind === "page_behind")).map((d) => d.planId);
    await look(db, "2026-11-21", old);
    expect(new Set(said(await look(db, "2026-11-22", old)))).toEqual(new Set(all));
    for (const day of ["2026-11-23", "2026-11-24"]) expect(new Set(said(await look(db, day, null)))).toEqual(new Set(all));
    // Once it shows the update there is nothing more to say.
    for (const day of ["2026-11-25", "2026-11-26"]) await look(db, day, { published: "2026-10-01", modified: "2026-11-25" });
    expect(said(await look(db, "2026-11-27", null))).toEqual([]);
  });
});
