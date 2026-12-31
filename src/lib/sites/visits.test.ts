import { beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

const recordWidgetView = vi.fn(async () => true);
vi.mock("@/lib/analytics/bigquery", () => ({ recordWidgetView: (...a: unknown[]) => recordWidgetView(...(a as [])) }));

import { describeVisit, ingestVisit, VISITS_PER_LAUNCH_PER_MINUTE } from "./visits";
import { __resetSeenPages, launchPageId, NEW_SEEN_PER_HOUR } from "./launchPages";
import { fixedWindowExceeded, pageKeyOf } from "@/lib/analytics/viewIngest";

// Counting a visit once, for the hosted page, the parts and the embed.

const CTX = { tenantId: "ten_fernhill", region: "us", source: "public" } as unknown as TenantContext;
const NOW = Date.parse("2026-12-12T10:00:00Z");
const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131 Safari/537.36";
const EDGE_HEADERS = new Headers({ "user-agent": "Google" });
const PAGE = "https://fernhill.example/plants/";

async function day(db: FirestoreLike, campaignId: string) {
  const rows = await forTenant({ ...CTX, source: "system" }, db).widgetViewDays.find({ where: [["campaignId", "==", campaignId]] });
  return rows;
}

beforeEach(() => {
  recordWidgetView.mockClear();
  __resetSeenPages();
});

describe("describeVisit", () => {
  it("keeps a page's address and where its visitor came from", () => {
    const v = describeVisit({ kind: "page", input: { page: `${PAGE}?email=a@example.com`, ref: "https://chatgpt.com/" } });
    expect(v).toEqual({ page: pageKeyOf(PAGE), pageUrl: PAGE, source: "ai" });
  });

  it("files the hosted page under hosted, and a link within YouGrow as direct", () => {
    const v = describeVisit({ kind: "hosted", input: { page: "https://app.example/waitlist/spring", ref: "https://app.example/" } });
    expect(v).toEqual({ page: "hosted", pageUrl: null, source: "direct" });
    expect(describeVisit({ kind: "hosted", input: { ref: "https://www.linkedin.com/feed/" } }).source).toBe("social");
  });

  it("reads an embed's page from its referrer, and its source from its tags alone", () => {
    const v = describeVisit({ kind: "embed", input: { ref: PAGE, utm: { source: "newsletter" } } });
    expect(v).toEqual({ page: pageKeyOf(PAGE), pageUrl: PAGE, source: "email" });
    expect(describeVisit({ kind: "embed", input: { ref: "https://www.google.com/" } }).source).toBe("direct");
    expect(describeVisit({ kind: "embed", input: {} })).toEqual({ page: "embed", pageUrl: null, source: "direct" });
  });
});

describe("ingestVisit", () => {
  const VERIFIED = async () => ["https://fernhill.example"];
  const world = () => {
    const db = new FakeFirestore();
    db.seed("campaigns", "spring", { tenantId: "ten_fernhill", waitlistName: "Spring" });
    return db as unknown as FirestoreLike;
  };

  it("counts a browser's visit once with its source, and keeps its BigQuery row without the query", async () => {
    const db = world();
    const out = await ingestVisit(
      CTX,
      "spring",
      { kind: "page", input: { ua: CHROME, page: `${PAGE}?email=a@example.com`, ref: "https://www.google.com/" }, headers: EDGE_HEADERS },
      { bq: true, db, nowMs: NOW, pageOrigins: VERIFIED },
    );
    expect(out).toMatchObject({ counted: true, pageUrl: PAGE, source: "search" });
    const rows = await day(db, "spring");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ views: 1, sources: { search: 1 } });
    expect(recordWidgetView).toHaveBeenCalledTimes(1);
    const row = (recordWidgetView.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(row).toMatchObject({ tenant_id: "ten_fernhill", campaign_id: "spring", page_url: PAGE, page_kind: "page", source: "search", is_bot: false });
    expect(JSON.stringify(row)).not.toContain("email=");
  });

  const visitsByPage = async (db: FirestoreLike) => {
    const pages: Record<string, number> = {};
    for (const r of await day(db, "spring")) for (const [k, n] of Object.entries(r.pages ?? {})) pages[k] = (pages[k] ?? 0) + n;
    return pages;
  };

  it("counts a page by itself from its first visit, which puts it on the list", async () => {
    const db = world();
    const visit = { kind: "page" as const, input: { ua: CHROME, page: PAGE }, headers: EDGE_HEADERS };
    expect(await ingestVisit(CTX, "spring", visit, { bq: false, db, nowMs: NOW, pageOrigins: VERIFIED })).toMatchObject({ page: pageKeyOf(PAGE) });
    await ingestVisit(CTX, "spring", visit, { bq: false, db, nowMs: NOW + 61_000, pageOrigins: VERIFIED });
    expect(await visitsByPage(db)).toEqual({ [pageKeyOf(PAGE)]: 2 });
  });

  it("counts a page the list has no room for yet under other", async () => {
    const db = world();
    // More new pages in an hour than a list takes: made-up ones can't crowd real ones off the card.
    for (let i = 0; i <= NEW_SEEN_PER_HOUR; i += 1) {
      await ingestVisit(CTX, "spring", { kind: "embed", input: { ua: CHROME, ref: `https://fernhill.example/journal/${i}` }, headers: EDGE_HEADERS }, { bq: false, db, nowMs: NOW + i, pageOrigins: VERIFIED });
    }
    const pages = await visitsByPage(db);
    expect(pages.other).toBe(1);
    expect(Object.keys(pages)).toHaveLength(NEW_SEEN_PER_HOUR + 1);
  });

  it("keeps only the origin of a page off the brand's verified domains, and never lists it", async () => {
    const db = world();
    const out = await ingestVisit(CTX, "spring", { kind: "embed", input: { ua: CHROME, ref: "https://elsewhere.example/u/jane-doe" }, headers: EDGE_HEADERS }, { bq: true, db, nowMs: NOW, pageOrigins: VERIFIED });
    expect(out).toMatchObject({ counted: true, pageUrl: "https://elsewhere.example/", page: "other" });
    const row = (recordWidgetView.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(row.page_url).toBe("https://elsewhere.example/");
    expect(await forTenant({ ...CTX, source: "system" }, db).launchPages.find({ where: [["campaignId", "==", "spring"]] })).toHaveLength(0);
  });

  it("counts a bot nowhere, by the browser's own user agent", async () => {
    const db = world();
    const out = await ingestVisit(CTX, "spring", { kind: "hosted", input: { ua: "HeadlessChrome/131" }, headers: EDGE_HEADERS }, { bq: true, db, nowMs: NOW });
    expect(out.counted).toBe(false);
    expect(await day(db, "spring")).toHaveLength(0);
    expect(recordWidgetView).not.toHaveBeenCalled();
  });

  it("keeps an unknown agent's row in BigQuery, flagged, but never counts it on the card", async () => {
    const db = world();
    const out = await ingestVisit(CTX, "spring", { kind: "hosted", input: { ua: "weird/1" }, headers: EDGE_HEADERS }, { bq: true, db, nowMs: NOW });
    expect(out.counted).toBe(false);
    expect(await day(db, "spring")).toHaveLength(0);
    const row = (recordWidgetView.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(row).toMatchObject({ is_bot: true, page_kind: "hosted" });
  });

  it("leaves BigQuery alone when it's off", async () => {
    const db = world();
    const out = await ingestVisit(CTX, "spring", { kind: "hosted", input: { ua: CHROME }, headers: EDGE_HEADERS }, { bq: false, db, nowMs: NOW });
    expect(out.counted).toBe(true);
    expect(recordWidgetView).not.toHaveBeenCalled();
    expect((await day(db, "spring"))[0]).toMatchObject({ pages: { hosted: 1 }, sources: { direct: 1 } });
  });

  it("stops counting a launch past its ceiling a minute, whatever address the visits claim", async () => {
    const db = world();
    const at = NOW + 10 * 60_000;
    for (let i = 0; i < VISITS_PER_LAUNCH_PER_MINUTE; i += 1) fixedWindowExceeded(`visit_launch:ten_fernhill:capped`, at, VISITS_PER_LAUNCH_PER_MINUTE);
    const out = await ingestVisit(CTX, "capped", { kind: "hosted", input: { ua: CHROME }, headers: EDGE_HEADERS }, { bq: true, db, nowMs: at });
    expect(out.counted).toBe(false);
    expect(recordWidgetView).not.toHaveBeenCalled();
  });
});

describe("a page's first visit puts it on Your pages", () => {
  const world = () => {
    const db = new FakeFirestore();
    db.seed("campaigns", "spring", { tenantId: "ten_fernhill", waitlistName: "Spring" });
    return db as unknown as FirestoreLike;
  };

  it("only for a page on one of the brand's verified domains", async () => {
    const db = world();
    const pageOrigins = async () => ["https://fernhill.example"];
    await ingestVisit(CTX, "spring", { kind: "page", input: { ua: CHROME, page: PAGE }, headers: EDGE_HEADERS }, { bq: false, db, nowMs: NOW, pageOrigins });
    await ingestVisit(CTX, "spring", { kind: "embed", input: { ua: CHROME, ref: "https://elsewhere.example/x" }, headers: EDGE_HEADERS }, { bq: false, db, nowMs: NOW, pageOrigins });
    await ingestVisit(CTX, "spring", { kind: "hosted", input: { ua: CHROME }, headers: EDGE_HEADERS }, { bq: false, db, nowMs: NOW, pageOrigins });
    const pages = await forTenant({ ...CTX, source: "system" }, db).launchPages.find({ where: [["campaignId", "==", "spring"]] });
    expect(pages.map((p) => p.id)).toEqual([launchPageId("spring", PAGE)]);
  });

  it("never for a visit that wasn't counted", async () => {
    const db = world();
    await ingestVisit(CTX, "spring", { kind: "page", input: { ua: "weird/1", page: PAGE }, headers: EDGE_HEADERS }, { bq: false, db, nowMs: NOW, pageOrigins: async () => ["https://fernhill.example"] });
    expect(await forTenant({ ...CTX, source: "system" }, db).launchPages.find({ where: [["campaignId", "==", "spring"]] })).toHaveLength(0);
  });
});
