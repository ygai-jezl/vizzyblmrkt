import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { countWidgetView } from "@/lib/metrics/dailyCounts";
import { pageKeyOf } from "@/lib/analytics/viewIngest";
import { MEANINGS, numberKeys } from "@/lib/metrics/meanings";
import { __resetPageOriginCache } from "./cors";
import { __resetSeenPages, connectPage, recordSeen } from "./launchPages";
import { pageDaysOf, pageResults, signupFacts } from "./pageResults";

// An idea's page numbers: visits from the day counts, sign-ups from the records, by page and source.

const CTX = { tenantId: "ten_fernhill", region: "us", source: "system" } as unknown as TenantContext;
const OTHER = { tenantId: "ten_other", region: "us", source: "system" } as unknown as TenantContext;
const NOW = Date.parse("2026-12-12T10:00:00Z");
const DAY = 86_400_000;
const PAGE = "https://fernhill.example/plants/";
const EMBED_PAGE = "https://fernhill.example/";
const OWN = ["https://fernhill.example", "https://journal.fernhill.example"];

let n = 0;
function signup(db: FakeFirestore, over: Record<string, unknown>, tenantId = "ten_fernhill") {
  n += 1;
  db.seed("signups", `su${n}`, { tenantId, campaignId: "spring", status: "verified_active", isSpam: false, createdAt: new Date(NOW - DAY).toISOString(), ...over });
}

/** The brand's own record, with the addresses it proved. */
const brand = (allowedOrigins: string[]) => ({ tenantName: "Fernhill", rootDomain: "fernhill.example", allowedOrigins, ownerId: "u1", region: "us", status: "active", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });

async function visits(db: FirestoreLike, count: number, page: string, source: string, at = NOW, ctx = CTX) {
  for (let i = 0; i < count; i += 1) await countWidgetView(ctx, "spring", { db, nowMs: at, shard: i % 3, page, source });
}

beforeEach(() => {
  __resetSeenPages();
  __resetPageOriginCache();
});
afterEach(() => vi.unstubAllEnvs());

describe("pageResults", () => {
  it("adds up visits and sign-ups for the idea, each page and each source", async () => {
    const fake = new FakeFirestore();
    fake.seed("campaigns", "spring", { tenantId: "ten_fernhill", waitlistName: "Spring" });
    const db = fake as unknown as FirestoreLike;
    await recordSeen(CTX, "spring", PAGE, { db, nowMs: NOW });
    await recordSeen(CTX, "spring", EMBED_PAGE, { db, nowMs: NOW });
    await visits(db, 6, "hosted", "search");
    await visits(db, 3, pageKeyOf(PAGE), "ai", NOW - 2 * DAY);
    await visits(db, 1, pageKeyOf(EMBED_PAGE), "direct");
    signup(fake, { referrerUrl: "https://www.google.com/" });
    signup(fake, { pageUrl: PAGE, referrerUrl: "https://chatgpt.com/" });
    signup(fake, { referrerUrl: EMBED_PAGE });
    const r = await pageResults(CTX, "spring", 7, { db, nowMs: NOW });
    expect(r).toMatchObject({ launch: "spring", period: "last 7 days", from: "2026-12-06", to: "2026-12-12" });
    expect(r.totals).toEqual({ pageVisits: 10, pageSignups: 3, pageSignupRate: 0.3 });
    expect(r.pages[0]).toEqual({ kind: "hosted", url: null, pageVisits: 6, pageSignups: 1, pageSignupRate: 0.1667 });
    expect(r.pages.slice(1)).toEqual([
      { kind: "page", url: PAGE, pageVisits: 3, pageSignups: 1, pageSignupRate: 0.3333 },
      { kind: "page", url: EMBED_PAGE, pageVisits: 1, pageSignups: 1, pageSignupRate: 1 },
    ]);
    const bySource = Object.fromEntries(r.sources.map((s) => [s.source, s]));
    expect(bySource.search).toEqual({ source: "search", pageVisits: 6, pageSignups: 1, pageSignupRate: 0.1667, pageSourceShare: 0.6 });
    expect(bySource.ai).toMatchObject({ pageVisits: 3, pageSignups: 1, pageSourceShare: 0.3 });
    expect(bySource.direct).toMatchObject({ pageVisits: 1, pageSignups: 1 });
    expect(r.sources.map((s) => s.source)).toEqual(["search", "ai", "social", "email", "direct", "other"]);
  });

  it("keeps to the days asked for, and files earlier visits and unlisted pages under other", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    await visits(db, 2, "hosted", "search", NOW - 10 * DAY);
    await visits(db, 2, "0123456789abcdef", "social");
    await countWidgetView(CTX, "spring", { db, nowMs: NOW, shard: 4 });
    const week = await pageResults(CTX, "spring", 7, { db, nowMs: NOW });
    expect(week.totals.pageVisits).toBe(3);
    expect(week.pages).toEqual([
      { kind: "hosted", url: null, pageVisits: 0, pageSignups: 0, pageSignupRate: null },
      { kind: "other", url: null, pageVisits: 3, pageSignups: 0, pageSignupRate: 0 },
    ]);
    expect(week.sources.find((s) => s.source === "other")?.pageVisits).toBe(1);
    expect((await pageResults(CTX, "spring", 30, { db, nowMs: NOW })).totals.pageVisits).toBe(5);
  });

  it("files the embed's sign-ups with its visits on a site with more pages than the list holds, never under the hosted page", async () => {
    const fake = new FakeFirestore();
    fake.seed("campaigns", "spring", { tenantId: "ten_fernhill", waitlistName: "Spring" });
    // Two verified sites of the brand's, and no page of the second on the list any more.
    fake.seed("tenants", "ten_fernhill", brand(OWN));
    const db = fake as unknown as FirestoreLike;
    await recordSeen(CTX, "spring", PAGE, { db, nowMs: NOW });
    await visits(db, 2, "hosted", "search");
    await visits(db, 4, "other", "direct");
    for (const page of ["https://fernhill.example/shop", "https://journal.fernhill.example/ferns"]) signup(fake, { referrerUrl: page });
    signup(fake, { referrerUrl: EMBED_PAGE });
    expect((await pageResults(CTX, "spring", 7, { db, nowMs: NOW })).pages).toEqual([
      // The one with the site and nothing more: they read a page there and went on to the hosted one.
      { kind: "hosted", url: null, pageVisits: 2, pageSignups: 1, pageSignupRate: 0.5 },
      { kind: "other", url: null, pageVisits: 4, pageSignups: 2, pageSignupRate: 0.5 },
    ]);
  });

  it("never takes a page of YouGrow's for one of the brand's, though the brand is served there", async () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.yougrow.test");
    const fake = new FakeFirestore();
    fake.seed("tenants", "ten_fernhill", brand([...OWN, "https://app.yougrow.test"]));
    signup(fake, { referrerUrl: "https://app.yougrow.test/waitlist/autumn" });
    expect((await pageResults(CTX, "spring", 7, { db: fake as unknown as FirestoreLike, nowMs: NOW })).pages).toEqual([{ kind: "hosted", url: null, pageVisits: 0, pageSignups: 1, pageSignupRate: null }]);
  });

  it("still counts everybody when the brand's record can't be read, without saying which page of its own they were on", async () => {
    const fake = new FakeFirestore();
    fake.seed("tenants", "ten_fernhill", brand(OWN));
    signup(fake, { referrerUrl: "https://fernhill.example/shop" });
    const db = failingFirestore(fake, { collections: ["tenants"] }) as unknown as FirestoreLike;
    expect((await pageResults(CTX, "spring", 7, { db, nowMs: NOW })).totals.pageSignups).toBe(1);
  });

  it("shows a connected page with no visits yet, and an idea with nothing as no rate", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await connectPage(CTX, "spring", PAGE, "not_seen", { db, nowMs: NOW });
    const r = await pageResults(CTX, "spring", 7, { db, nowMs: NOW });
    expect(r.totals).toEqual({ pageVisits: 0, pageSignups: 0, pageSignupRate: null });
    expect(r.pages).toEqual([
      { kind: "hosted", url: null, pageVisits: 0, pageSignups: 0, pageSignupRate: null },
      { kind: "page", url: PAGE, pageVisits: 0, pageSignups: 0, pageSignupRate: null },
    ]);
    expect(r.sources.every((s) => s.pageSourceShare === null)).toBe(true);
  });

  it("never counts another brand's visits or sign-ups", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    await visits(db, 2, "hosted", "search");
    await countWidgetView(OTHER, "spring", { db, nowMs: NOW, shard: 9, page: "hosted", source: "ai" }).catch(() => undefined);
    signup(fake, {}, "ten_other");
    const r = await pageResults(CTX, "spring", 7, { db, nowMs: NOW });
    expect(r.totals).toEqual({ pageVisits: 2, pageSignups: 0, pageSignupRate: 0 });
  });
});

describe("the hosted row's name", () => {
  const PUBLISH = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"];
  function seeded(liveVersion: number | null) {
    const fake = new FakeFirestore();
    fake.seed("campaigns", "spring", { tenantId: "ten_fernhill", waitlistName: "Spring" });
    fake.seed("site_pages", "spring", { tenantId: "ten_fernhill", campaignId: "spring", liveVersion, draftChanged: false });
    return fake as unknown as FirestoreLike;
  }

  it("names the idea's live page and its version once one is published", async () => {
    for (const n of PUBLISH) vi.stubEnv(n, "true");
    const r = await pageResults(CTX, "spring", 7, { db: seeded(3), nowMs: NOW, pages: [] });
    expect(r.pages[0]).toMatchObject({ kind: "hosted", name: "Your page, version 3" });
  });

  it("leaves it unnamed before a page is live, and with the switch off", async () => {
    for (const n of PUBLISH) vi.stubEnv(n, "true");
    expect((await pageResults(CTX, "spring", 7, { db: seeded(null), nowMs: NOW, pages: [] })).pages[0]?.name).toBeUndefined();
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    expect((await pageResults(CTX, "spring", 7, { db: seeded(3), nowMs: NOW, pages: [] })).pages[0]?.name).toBeUndefined();
  });

  it("never names it from another brand's page", async () => {
    for (const n of PUBLISH) vi.stubEnv(n, "true");
    const r = await pageResults(OTHER, "spring", 7, { db: seeded(3), nowMs: NOW, pages: [] });
    expect(r.pages[0]?.name).toBeUndefined();
  });
});

describe("signupFacts", () => {
  const listed = new Map([[pageKeyOf(EMBED_PAGE), EMBED_PAGE]]);
  it("leaves out spam, removed sign-ups and sign-ups from the brand's own form", () => {
    expect(signupFacts({ status: "verified_active", isSpam: true }, listed, OWN, null)).toBeNull();
    expect(signupFacts({ status: "deleted" }, listed, OWN, null)).toBeNull();
    expect(signupFacts({ status: "offboarded" }, listed, OWN, null)).toBeNull();
    expect(signupFacts({ status: "verified_active", joinedVia: "site" }, listed, OWN, null)).toBeNull();
  });

  it("files a sign-up under its page, an embed's under the listed page around it, and the rest under the hosted page", () => {
    expect(signupFacts({ status: "unverified", pageUrl: `${PAGE}?x=1`, referrerUrl: "https://t.co/x" }, listed, OWN, null)).toEqual({ page: pageKeyOf(PAGE), source: "social" });
    expect(signupFacts({ status: "unverified", referrerUrl: EMBED_PAGE, utm: { source: "newsletter" } }, listed, OWN, null)).toEqual({ page: pageKeyOf(EMBED_PAGE), source: "email" });
    expect(signupFacts({ status: "unverified", referrerUrl: "https://elsewhere.example/" }, listed, OWN, null)).toEqual({ page: "hosted", source: "other" });
    expect(signupFacts({ status: "unverified", referrerUrl: "https://app.example/admin" }, listed, OWN, "app.example")).toEqual({ page: "hosted", source: "direct" });
  });

  it("files one from another page of the brand's own under other, by its tags alone", () => {
    expect(signupFacts({ status: "unverified", referrerUrl: "https://journal.fernhill.example/ferns" }, listed, OWN, null)).toEqual({ page: "other", source: "direct" });
    expect(signupFacts({ status: "unverified", referrerUrl: "https://fernhill.example/journal/ferns", utm: { source: "linkedin" } }, listed, OWN, null)).toEqual({ page: "other", source: "social" });
    // Another site's page, as X's links and older sign-ups say one, sent them to the hosted page.
    expect(signupFacts({ status: "unverified", referrerUrl: "https://t.co/AbC123" }, listed, OWN, null)).toEqual({ page: "hosted", source: "social" });
    expect(signupFacts({ status: "unverified", referrerUrl: "https://elsewhere.example/a/post" }, listed, OWN, null)).toEqual({ page: "hosted", source: "other" });
  });
});

describe("pageDaysOf", () => {
  it("is 30 only when asked for 30, else 7", () => {
    expect(pageDaysOf("30")).toBe(30);
    expect(pageDaysOf(30)).toBe(30);
    expect(pageDaysOf("90")).toBe(7);
    expect(pageDaysOf(undefined)).toBe(7);
  });
});

describe("meanings", () => {
  it("explain every number the results give", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await visits(db, 1, "hosted", "search");
    const r = await pageResults(CTX, "spring", 7, { db, nowMs: NOW });
    for (const k of numberKeys(r)) expect(Object.keys(MEANINGS), `no meaning for "${k}"`).toContain(k);
  });
});
