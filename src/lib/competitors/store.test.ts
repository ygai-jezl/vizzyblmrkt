import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Removals from brand search are forced whatever the switches say (ADR-0025): an in-memory index stands in.
vi.mock("@/lib/tenant/searchIndex", async (original) => (await import("@/lib/search/testing/memorySearch")).withMemorySearch(await original<object>()));
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { readBrandMap, saveBrandMap } from "@/lib/brandMap/store";
import { COMPETITOR_LIMITS } from "@/lib/types/competitor";
import type { Tenant } from "@/lib/types/tenant";
import {
  addChange,
  competitorsWatchedLimit,
  addToBrandMap,
  datePosts,
  listPosts,
  newestFirst,
  savePosts,
  checkNow,
  listChanges,
  listCompetitors,
  markSeen,
  monitorCompetitor,
  onBrandMap,
  pageOnSite,
  removeCompetitor,
  retryCompetitor,
  unseenChanges,
  updateCompetitor,
  websiteOf,
  writeChunks,
} from "./store";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system", email: "admin@example.com" };
const other: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
let db: FakeFirestore;

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

const monitor = (website: string, name = "Acme Dental", context = ctx) => monitorCompetitor(context, { website, name }, { db });
const saveMap = (decided: Record<string, unknown>) => saveBrandMap(ctx, { baseRev: 0, decided }, { db });

describe("a website as typed", () => {
  it("becomes an https origin and its registrable domain", () => {
    expect(websiteOf("acme-dental.example/about")).toEqual({ ok: true, origin: "https://acme-dental.example", site: "acme-dental.example" });
    expect(websiteOf("http://www.acme-dental.example")).toEqual({ ok: true, origin: "https://www.acme-dental.example", site: "acme-dental.example" });
  });

  it("is refused when it isn't a public site", () => {
    expect(websiteOf("")).toEqual({ ok: false, error: "website_required" });
    expect(websiteOf("localhost")).toEqual({ ok: false, error: "website_invalid" });
    expect(websiteOf("https://10.0.0.1")).toEqual({ ok: false, error: "website_invalid" });
    expect(websiteOf("ftp://acme.example")).toEqual({ ok: false, error: "website_not_https" });
  });

  it("a page a person types must be on the competitor's site", () => {
    expect(pageOnSite("acme-dental.example/news", "acme-dental.example")).toBe("https://acme-dental.example/news");
    expect(pageOnSite("https://elsewhere.example/news", "acme-dental.example")).toBeNull();
  });
});

describe("Monitor", () => {
  it("watches a site once per brand, and at most ten", async () => {
    const first = await monitor("acme-dental.example");
    expect(first.ok && first.value.competitor.status).toBe("finding");
    expect(await monitor("https://www.acme-dental.example")).toMatchObject({ ok: false, status: 409, error: "already_watching" });
    // Another brand may watch the same site.
    expect((await monitor("acme-dental.example", "Acme Dental", other)).ok).toBe(true);
    for (let i = 1; i < COMPETITOR_LIMITS.MAX_PER_BRAND; i += 1) expect((await monitor(`rival-${i}.example`, `Rival ${i}`)).ok).toBe(true);
    expect(await monitor("one-too-many.example")).toMatchObject({ ok: false, status: 409, error: "too_many" });
  });

  it("tells two competitors on one platform apart, and knows one kept before it could", async () => {
    const first = await monitor("acme-dental.squarespace.com");
    expect(first.ok && first.value.competitor.site).toBe("acme-dental.squarespace.com");
    // Kept as it was before Squarespace was on the list: the whole platform as its site.
    await forTenant(ctx, db).competitors.update(first.ok ? first.value.competitor.id : "", { site: "squarespace.com" });
    expect(await monitor("https://www.acme-dental.squarespace.com/about")).toMatchObject({ ok: false, status: 409, error: "already_watching", id: first.ok && first.value.competitor.id });
    expect((await monitor("brightsmile.squarespace.com", "Brightsmile")).ok).toBe(true);
    expect((await monitor("squarespace.com", "Squarespace")).ok).toBe(true);
  });

  it("adds the name to a saved brand map's alternatives, and moves its revision", async () => {
    await saveMap({ identity: { name: "Brightsmile" } });
    const r = await monitor("acme-dental.example");
    expect(r.ok && r.value.brandMap).toBe("added");
    const read = await readBrandMap(ctx, db);
    expect(read.state === "ok" && read.map.rev).toBe(2);
    expect(read.state === "ok" && read.map.names.map((n) => [n.name, n.kind])).toEqual([["Acme Dental", "alternative"]]);
    expect(r.ok && r.value.competitor.nameId).toBe(read.state === "ok" ? read.map.names[0]!.id : "");
    // A person who opened the map before gets the usual 409, not a lost name.
    const stale = await saveBrandMap(ctx, { baseRev: 1, decided: { identity: { name: "Brightsmile" } } }, { db });
    expect(stale).toMatchObject({ ok: false, status: 409, error: "map_changed" });
  });

  it("links a name already on the map, by any spelling, and never changes it", async () => {
    await saveMap({ identity: { name: "Brightsmile" }, names: [{ id: "n_acme01", name: "Acme Dental Group", kind: "alternative", aliases: ["Acme Dental"], sameAs: [] }] });
    const r = await monitor("acme-dental.example");
    expect(r.ok && r.value.brandMap).toBe("already");
    expect(r.ok && r.value.competitor.nameId).toBe("n_acme01");
    const read = await readBrandMap(ctx, db);
    expect(read.state === "ok" && read.map.rev).toBe(1);
  });

  it("files a suggestion on a map nobody has saved, so the map stays unsaved", async () => {
    const r = await monitor("acme-dental.example");
    expect(r.ok && r.value.brandMap).toBe("suggested");
    const read = await readBrandMap(ctx, db);
    expect(read.state === "ok" && read.map.rev).toBe(0);
    expect(read.state === "ok" && read.map.suggestions.map((s) => [s.from, s.change.type])).toEqual([["competitors", "add_name"]]);
  });

  it("is never stopped by the brand map: off, or a name it can't take", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "");
    const off = await monitor("acme-dental.example");
    expect(off.ok && off.value.brandMap).toBeNull();
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    await saveMap({ identity: { name: "Brightsmile", avoid: [{ term: "Smilecorp", useInstead: "" }] } });
    const clash = await monitor("smilecorp.example", "Smilecorp");
    expect(clash.ok && clash.value.brandMap).toBe("not_added");
    expect(clash.ok && clash.value.competitor.nameId).toBeNull();
    const own = await addToBrandMap(ctx, clash.ok ? clash.value.competitor.id : "", { db });
    expect(own).toMatchObject({ ok: false, status: 400, error: "invalid_map" });
  });

  it("says Monitoring by name, even after a stale save dropped the name", async () => {
    await saveMap({ identity: { name: "Brightsmile" } });
    const r = await monitor("acme-dental.example");
    if (!r.ok) throw new Error(r.error);
    expect([...(await onBrandMap(ctx, [r.value.competitor], { db }))]).toEqual([r.value.competitor.id]);
    // "Save mine anyway": the person's older copy, without the name, at the current revision.
    await saveBrandMap(ctx, { baseRev: 2, decided: { identity: { name: "Brightsmile" }, names: [] } }, { db });
    expect([...(await onBrandMap(ctx, [r.value.competitor], { db }))]).toEqual([]);
    expect((await addToBrandMap(ctx, r.value.competitor.id, { db })).ok).toBe(true);
    expect([...(await onBrandMap(ctx, [r.value.competitor], { db }))]).toEqual([r.value.competitor.id]);
  });
});

describe("a person's changes", () => {
  it("choose a news page or sitemap on their site, pause and resume, try again, check now", async () => {
    const r = await monitor("acme-dental.example");
    if (!r.ok) throw new Error(r.error);
    const id = r.value.competitor.id;
    expect(await updateCompetitor(ctx, id, { newsUrl: "https://elsewhere.example/news" }, { db })).toMatchObject({ ok: false, error: "not_on_their_site" });
    const news = await updateCompetitor(ctx, id, { newsUrl: "acme-dental.example/news" }, { db });
    expect(news.ok && news.value.news).toMatchObject({ url: "https://acme-dental.example/news", chosenBy: "manual" });
    const sitemap = await updateCompetitor(ctx, id, { sitemapUrl: "https://acme-dental.example/map.xml" }, { db });
    expect(sitemap.ok && sitemap.value.status).toBe("reading");
    expect(sitemap.ok && sitemap.value.read?.foundBy).toBe("manual");
    const paused = await updateCompetitor(ctx, id, { paused: true }, { db });
    expect(paused.ok && paused.value.status).toBe("paused");
    expect(await checkNow(ctx, id, { db })).toMatchObject({ ok: false, error: "not_watching" });
    const resumed = await updateCompetitor(ctx, id, { paused: false }, { db });
    expect(resumed.ok && resumed.value.status).toBe("watching");
    expect((await checkNow(ctx, id, { db })).ok).toBe(true);
    await forTenant(ctx, db).competitors.update(id, { status: "needs_you", problem: "no_sitemap", news: null, failures: 3 });
    const retried = await retryCompetitor(ctx, id, { db });
    expect(retried.ok && retried.value).toMatchObject({ status: "finding", stage: "plain", failures: 0, problem: null });
  });

  it("keep a group only when one is given: Monitor with the finder's, then a person's change or none", async () => {
    const plain = await monitor("acme-dental.example");
    if (!plain.ok) throw new Error(plain.error);
    // Made with no group (as every Monitor is while the strategy isn't joined): no group field at all.
    expect("group" in (await forTenant(ctx, db).competitors.getById(plain.value.competitor.id))!).toBe(false);
    const found = await monitorCompetitor(ctx, { website: "brightsmile.example", name: "Brightsmile", group: "big" }, { db });
    if (!found.ok) throw new Error(found.error);
    expect((await forTenant(ctx, db).competitors.getById(found.value.competitor.id))?.group).toBe("big");
    const grouped = await updateCompetitor(ctx, plain.value.competitor.id, { group: "one_job" }, { db });
    expect(grouped.ok && grouped.value.group).toBe("one_job");
    const ungrouped = await updateCompetitor(ctx, plain.value.competitor.id, { group: null }, { db });
    expect(ungrouped.ok && ungrouped.value.group).toBeNull();
    expect(await updateCompetitor(other, found.value.competitor.id, { group: "most" }, { db })).toMatchObject({ ok: false, status: 404 });
    expect((await forTenant(ctx, db).competitors.getById(found.value.competitor.id))?.group).toBe("big");
  });

  it("are refused for another brand's competitor", async () => {
    const r = await monitor("acme-dental.example");
    if (!r.ok) throw new Error(r.error);
    const id = r.value.competitor.id;
    expect(await updateCompetitor(other, id, { paused: true }, { db })).toMatchObject({ ok: false, status: 404 });
    expect(await removeCompetitor(other, id, { db })).toMatchObject({ ok: false, status: 404 });
    expect(await markSeen(other, id, { db })).toBe(0);
  });
});

describe("what changed", () => {
  const change = (competitorId: string, at: string) => ({
    competitorId,
    kind: "posts" as const,
    at,
    headline: `Posts at ${at}`,
    summary: "",
    topics: [],
    posts: [],
    added: { count: 1, sections: [] },
    removed: { count: 0, sections: [] },
    seenAt: null,
  });

  it("keeps the newest 60, lists unseen ones, and marks one competitor's seen", async () => {
    const a = await monitor("acme-dental.example");
    const b = await monitor("brightsmile.example", "Brightsmile");
    if (!a.ok || !b.ok) throw new Error("monitor");
    for (let i = 0; i < COMPETITOR_LIMITS.MAX_CHANGES + 3; i += 1) await addChange(ctx, change(a.value.competitor.id, `2026-01-01T00:00:${String(i).padStart(2, "0")}Z`), { db });
    await addChange(ctx, change(b.value.competitor.id, "2026-11-01T00:00:00Z"), { db });
    const kept = await listChanges(ctx, a.value.competitor.id, { db });
    expect(kept).toHaveLength(COMPETITOR_LIMITS.MAX_CHANGES);
    expect(kept[0]!.at).toBe("2026-01-01T00:00:62Z");
    expect((await unseenChanges(ctx, { db }))[0]!.competitorId).toBe(b.value.competitor.id);
    expect(await unseenChanges(other, { db })).toEqual([]);
    expect(await markSeen(ctx, a.value.competitor.id, { db })).toBe(COMPETITOR_LIMITS.MAX_CHANGES);
    expect((await unseenChanges(ctx, { db })).map((c) => c.competitorId)).toEqual([b.value.competitor.id]);
  });

  it("stopping watching removes its pages, posts and changes, and leaves the brand map name", async () => {
    await saveMap({ identity: { name: "Brightsmile" } });
    const a = await monitor("acme-dental.example");
    if (!a.ok) throw new Error(a.error);
    const id = a.value.competitor.id;
    await writeChunks(ctx, id, 1, 0, [{ key: "/a", lastmod: null }], { db });
    await addChange(ctx, change(id, "2026-11-01T00:00:00Z"), { db });
    expect((await removeCompetitor(ctx, id, { db })).ok).toBe(true);
    expect(await forTenant(ctx, db).competitorPages.find({ where: [["competitorId", "==", id]] })).toEqual([]);
    expect(await listChanges(ctx, id, { db })).toEqual([]);
    const read = await readBrandMap(ctx, db);
    expect(read.state === "ok" && read.map.names.map((n) => n.name)).toEqual(["Acme Dental"]);
  });
});

describe("Monitor and the brand's watched limit (WATCH_LIMITS_ENABLED)", () => {
  const brandRecord = (orgPlan: string | undefined, featureLimits?: Record<string, number>) => ({ orgPlan, featureLimits, grantedFeatures: [] }) as unknown as Tenant;
  const watch = (website: string, tenant: Tenant | null, context = ctx) =>
    monitorCompetitor(context, { website, name: website.split(".")[0]! }, { db, loadTenant: async () => tenant });
  const fill = async (n: number, tenant: Tenant | null, context = ctx, prefix = "rival") => {
    for (let i = 0; i < n; i += 1) expect((await watch(`${prefix}-${i}.example`, tenant, context)).ok, `${prefix} ${i}`).toBe(true);
  };

  beforeEach(() => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
  });

  it("with the switch off, lets every plan watch 10 and refuses the 11th exactly as before", async () => {
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    await fill(COMPETITOR_LIMITS.MAX_PER_BRAND, brandRecord("free"));
    const r = await watch("one-too-many.example", brandRecord("free"));
    expect(r).toEqual({ ok: false, status: 409, error: "too_many" });
  });

  it("refuses past the plan's number with the limit, and where it comes from", async () => {
    await fill(1, brandRecord("free"));
    expect(await watch("second.example", brandRecord("free"))).toEqual({ ok: false, status: 409, error: "too_many", limit: 1, from: "plan" });
    // Pro watches 3.
    await fill(2, brandRecord("pro"), ctx, "pro");
    expect(await watch("fourth.example", brandRecord("pro"))).toEqual({ ok: false, status: 409, error: "too_many", limit: 3, from: "plan" });
    // A site already watched is still that, first.
    expect(await watch("rival-0.example", brandRecord("pro"))).toMatchObject({ ok: false, status: 409, error: "already_watching" });
  });

  it("lets the brand's own number win, never past the most any brand may watch", async () => {
    await fill(2, brandRecord("free", { competitors_watched: 2 }));
    expect(await watch("third.example", brandRecord("free", { competitors_watched: 2 }))).toEqual({ ok: false, status: 409, error: "too_many", limit: 2, from: "brand" });
    const big = brandRecord("ultra", { competitors_watched: 25 });
    await fill(8, big, ctx, "more");
    expect(await watch("eleventh.example", big)).toEqual({ ok: false, status: 409, error: "too_many", limit: 10, from: "brand" });
    // Its own number holds with the switch off too.
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    expect(await watch("eleventh.example", brandRecord(undefined, { competitors_watched: 4 }))).toEqual({ ok: false, status: 409, error: "too_many", limit: 4, from: "brand" });
  });

  it("keeps the hard ceiling of 10 on Ultra, and on a plan with no limit", async () => {
    await fill(COMPETITOR_LIMITS.MAX_PER_BRAND, brandRecord("ultra"));
    expect(await watch("eleventh.example", brandRecord("ultra"))).toEqual({ ok: false, status: 409, error: "too_many", limit: 10, from: "plan" });
    expect(await watch("eleventh.example", brandRecord("enterprise"))).toEqual({ ok: false, status: 409, error: "too_many" });
  });

  it("keeps every competitor of a brand already over its limit, and lets it add again once under", async () => {
    await fill(3, brandRecord("ultra"));
    // The organisation moved to Free: nothing is removed, and nothing new is added.
    const free = brandRecord("free");
    expect(await watch("new.example", free)).toEqual({ ok: false, status: 409, error: "too_many", limit: 1, from: "plan" });
    const kept = await listCompetitors(ctx, { db });
    expect(kept).toHaveLength(3);
    expect(kept.every((c) => c.status === "finding")).toBe(true);
    // Down to one is still at the limit; down to none is under it.
    expect((await removeCompetitor(ctx, kept[0]!.id, { db })).ok).toBe(true);
    expect((await removeCompetitor(ctx, kept[1]!.id, { db })).ok).toBe(true);
    expect(await watch("new.example", free)).toMatchObject({ ok: false, error: "too_many" });
    expect((await removeCompetitor(ctx, kept[2]!.id, { db })).ok).toBe(true);
    expect((await watch("new.example", free)).ok).toBe(true);
  });

  it("counts only this brand's competitors, and leaves another brand's limit and list alone", async () => {
    await fill(1, brandRecord("free"));
    // Another brand on Pro still watches its own three, the same sites included.
    await fill(1, brandRecord("pro"), other);
    expect((await watch("rival-0.example", brandRecord("pro"), other)).ok).toBe(false);
    await fill(2, brandRecord("pro"), other, "theirs");
    expect(await watch("fourth.example", brandRecord("pro"), other)).toMatchObject({ error: "too_many", limit: 3 });
    expect(await listCompetitors(ctx, { db })).toHaveLength(1);
    expect(await listCompetitors(other, { db })).toHaveLength(3);
  });

  it("reads the brand record from the database by default, and answers as for no record when the read fails", async () => {
    db.seed("tenants", "ten_A", {
      tenantName: "Brightsmile",
      rootDomain: "brightsmile.example.com",
      status: "active",
      region: "us",
      allowedOrigins: [],
      ownerId: "usr_owner",
      orgPlan: "pro",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });
    expect(await competitorsWatchedLimit(ctx, { db })).toEqual({ limit: 3, from: "plan" });
    expect(await competitorsWatchedLimit(other, { db })).toEqual({ limit: 10, from: "default" });
    expect(await competitorsWatchedLimit(ctx, { db, loadTenant: async () => Promise.reject(new Error("down")) })).toEqual({ limit: 10, from: "default" });
  });
});

describe("posts without dates", () => {
  const post = (url: string, over: { publishedAt?: string | null; rank?: number | null; firstSeenAt?: string } = {}) => ({
    url,
    title: "",
    description: "",
    publishedAt: over.publishedAt ?? null,
    firstSeenAt: over.firstSeenAt ?? "2026-11-17T12:00:00.000Z",
    baseline: true,
    ...(over.rank !== undefined ? { rank: over.rank } : {}),
  });

  it("orders dated posts newest first, then by place on the page, then by when we saw them", () => {
    const list = [
      post("https://rival.test/blog/undated-low", { rank: 9 }),
      post("https://rival.test/blog/old", { publishedAt: "2025-07-01" }),
      post("https://rival.test/blog/undated-top", { rank: 0 }),
      post("https://rival.test/blog/new", { publishedAt: "2026-11-13" }),
      post("https://rival.test/blog/unranked-recent", { firstSeenAt: "2026-11-18T00:00:00.000Z" }),
      post("https://rival.test/blog/unranked"),
    ];
    expect([...list].sort(newestFirst).map((p) => p.url.split("/").pop())).toEqual(["new", "old", "undated-top", "undated-low", "unranked-recent", "unranked"]);
  });

  it("fills in the date and place of stored posts that have none, and leaves dated ones and other brands alone", async () => {
    await savePosts(ctx, "cmp_rival0001", [post("https://rival.test/blog/a"), post("https://rival.test/blog/b", { publishedAt: "2026-01-01" }), post("https://rival.test/blog/c")], { db });
    await savePosts(other, "cmp_theirs001", [post("https://rival.test/blog/a")], { db });
    const n = await datePosts(
      ctx,
      "cmp_rival0001",
      [
        { url: "https://rival.test/blog/a", publishedAt: "2026-11-13", rank: 1 },
        { url: "https://rival.test/blog/b", publishedAt: "2026-11-12", rank: 2 },
        { url: "https://rival.test/blog/c", publishedAt: null, rank: 3 },
        { url: "https://rival.test/blog/not-stored", publishedAt: "2026-11-18", rank: 0 },
      ],
      { db },
    );
    expect(n).toBe(2);
    const byUrl = new Map((await listPosts(ctx, "cmp_rival0001", { db })).map((p) => [p.url.split("/").pop(), p]));
    expect(byUrl.get("a")).toMatchObject({ publishedAt: "2026-11-13", rank: 1 });
    expect(byUrl.get("b")).toMatchObject({ publishedAt: "2026-01-01" });
    expect(byUrl.get("c")).toMatchObject({ publishedAt: null, rank: 3 });
    expect(byUrl.has("not-stored")).toBe(false);
    // Another brand's posts can't be reached through this brand.
    expect(await datePosts(ctx, "cmp_theirs001", [{ url: "https://rival.test/blog/a", publishedAt: "2026-11-13", rank: 1 }], { db })).toBe(0);
    expect((await listPosts(other, "cmp_theirs001", { db }))[0]).toMatchObject({ publishedAt: null });
  });
});
