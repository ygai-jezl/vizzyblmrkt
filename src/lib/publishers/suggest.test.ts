import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { createDataConnection, type TenantContext } from "@/lib/tenant";
import type { LiveAnswer } from "@/lib/connectors/live";
import { parseManifest } from "@/lib/connectors/manifest";
import { vizzyblManifest } from "@/lib/connectors/manifests/vizzybl";
import { healthyAt } from "@/lib/connectors/health";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { freshCollect, type ConnectionGrant } from "@/lib/types/dataConnection";
import type { Tenant } from "@/lib/types/tenant";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { isPlatform } from "./platforms";
import { dismissSuggestion, readPressSignals, saveSuggestions } from "./pressSignals";
import { watchPublisher } from "./store";
import {
  aiAnswerSites,
  computeSuggestions,
  EMPTY_RETRY_MS,
  googleSites,
  homeAddress,
  inSuggestTurn,
  notCompetitorSites,
  rankSuggestions,
  readSourcesKey,
  shortRunPlan,
  sourcesChanged,
  sourcesKeyOf,
  sourcesWorthReading,
  strategyCompetitorSites,
  SUGGEST_EVERY_MS,
  SUGGEST_MIN_LEFT_MS,
  suggestInSpareTime,
  suggestionsDue,
  type SuggestDeps,
} from "./suggest";
import { isScanTick, runPublisherChecks } from "./tick";

/**
 * Suggested publishers: each source alone and together, every site left out, ranked AI answers
 * first, then Google, then Not a competitor; the brand strategy and the competitor lists only read;
 * AI answers read only from connections that feed planning; weekly, one brand a tick at most, sooner
 * when the brand's sources change and daily while none are found. Every site and number is made up.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = Date.parse("2026-12-02T12:00:00.000Z");
const DAY = 86_400_000;
const TICK = 120_000;
const brand = (id: string, extra: Partial<Tenant> = {}) => ({ id, region: "us", ...extra }) as Tenant;

type Hit = { url: string; domain?: string };
const lookup = (questionId: string, top: Hit[], cites: Hit[] = [], country = "US") => ({
  about: { query: `question ${questionId}`, questionId, subjectId: null },
  market: { country, language: "en" },
  results: {
    top: top.map((h, i) => ({ position: i + 1, domain: h.domain ?? new URL(h.url).hostname, url: h.url, title: "A page" })),
    paa: [],
    alsoSearched: [],
    related: [],
    aiOverview: cites.length ? { cites: cites.map((h) => ({ domain: h.domain ?? new URL(h.url).hostname, url: h.url, title: "A page" })) } : null,
  },
});
/** Another site's cited page: the connector leaves its page key empty (only the connection's own pages keep one). */
const page = (url: string, aiCitations: number) => ({ keys: { page: null, url, domain: new URL(url).hostname }, m: { aiCitations, aiCitationShare: 0.1 } });

describe("each source alone", () => {
  it("Google: sites seen for at least 3 questions, each question once, top 10 and AI Overview apart", () => {
    const desk = (p: string) => ({ url: `https://www.health-desk.example/${p}` });
    const sites = googleSites([
      lookup("q1", [desk("a"), { url: "https://two.example/a" }]),
      // The same question in another market counts once.
      lookup("q1", [desk("a2")], [], "GB"),
      lookup("q2", [{ url: "https://two.example/b" }], [{ url: "https://news.health-desk.example/b" }]),
      lookup("q3", [], [desk("c")]),
      lookup("q4", [{ url: "https://three.example/x" }]),
      lookup("q5", [{ url: "https://three.example/y" }]),
      lookup("q6", [{ url: "https://three.example/z" }]),
      { about: { query: "", questionId: null, subjectId: null }, results: null },
    ] as never);
    expect([...sites.keys()].sort()).toEqual(["health-desk.example", "three.example"]);
    expect(sites.get("health-desk.example")).toMatchObject({ questions: 3, top: 1, overview: 2 });
    expect(sites.get("three.example")).toMatchObject({ questions: 3, top: 3, overview: 0 });
    // Fewer than 3 questions: left out.
    expect(sites.has("two.example")).toBe(false);
  });

  it("AI answers: citations added up per site across pages and connections; a live read's own pages skipped", () => {
    const sites = aiAnswerSites([
      { from: "live", rows: [page("https://www.physio-today.example/a", 4), page("https://physio-today.example/b", 5), page("https://quiet.example/a", 0)] },
      {
        from: "live",
        rows: [
          page("https://blog.physio-today.example/c", 2),
          // The connection's own page: the connector keeps its page key (an address on the account's site).
          { keys: { page: "https://acme-physio.example/pricing", url: "https://acme-physio.example/pricing", domain: "acme-physio.example" }, m: { aiCitations: 8 } },
        ],
      },
      // A collected read keeps every row's page and host (byUse collectedRows): read by its host, never skipped for its page.
      { from: "collected", rows: [{ keys: { page: "/running/knees", host: "news.run-times.example" }, m: { aiCitations: 3 } }] },
    ]);
    expect([...sites.keys()]).toEqual(["physio-today.example", "run-times.example"]);
    expect(sites.get("physio-today.example")!.citations).toBe(11);
    expect(sites.get("run-times.example")!.hosts).toEqual(new Map([["news.run-times.example", 3]]));
    // A collected row on the brand's own site is left out with its other own sites, not by its page key.
    const own = aiAnswerSites([{ from: "collected", rows: [{ keys: { page: "/pricing", host: "www.acme-physio.example" }, m: { aiCitations: 5 } }] }]);
    expect(rankSuggestions({ ai: own, google: new Map(), notCompetitors: new Map(), leftOut: new Set(["acme-physio.example"]) })).toEqual([]);
  });

  it("Not a competitor: the sites marked, by registrable domain; one with no site can't be watched", () => {
    const sites = notCompetitorSites([
      { name: "Move Better Blog", site: "https://www.move-better.example/blog" },
      { name: "No Site", site: null },
      { name: "Move Better again", site: "move-better.example" },
    ]);
    expect([...sites]).toEqual([["move-better.example", { name: "Move Better Blog", hosts: new Map([["www.move-better.example", 1]]) }]]);
  });
});

describe("merging and ranking", () => {
  const none = new Map();
  const google = (questions: number, top = questions, overview = 0) => ({ questions, top, overview, hosts: new Map() });

  it("merges each site's evidence, ranks AI answers first, then Google questions, then Not a competitor, and keeps 10", () => {
    const ranked = rankSuggestions({
      ai: new Map([
        ["physio-today.example", { citations: 9, hosts: new Map([["www.physio-today.example", 9]]) }],
        ["run-times.example", { citations: 2, hosts: new Map([["run-times.example", 2]]) }],
      ]),
      google: new Map([
        ["run-times.example", google(7, 7, 3)],
        ["health-desk.example", google(12)],
      ]),
      notCompetitors: new Map([
        ["move-better.example", { name: "Move Better Blog", hosts: new Map([["www.move-better.example", 1]]) }],
        ["health-desk.example", { name: "The Health Desk", hosts: new Map() }],
      ]),
      leftOut: new Set(),
    });
    expect(ranked.map((s) => s.site)).toEqual(["physio-today.example", "run-times.example", "health-desk.example", "move-better.example"]);
    expect(ranked[1]).toMatchObject({
      name: "Run Times",
      address: "https://run-times.example",
      evidence: [
        { kind: "ai_answers", count: 2, text: "AI answers cite it 2 times for your monitored prompts" },
        { kind: "google", count: 7, text: "In Google's top 10 for 7 of your questions" },
        { kind: "google", count: 3, text: "Cited in Google's AI Overview for 3 of your questions" },
      ],
    });
    // A person's own name for it wins, and its evidence says they marked it.
    expect(ranked[2]).toMatchObject({ name: "The Health Desk", evidence: [{ kind: "google", count: 12 }, { kind: "not_competitor", text: "You marked it Not a competitor" }] });
    expect(ranked[3]).toMatchObject({ name: "Move Better Blog", address: "https://www.move-better.example" });
    for (const s of ranked) for (const e of s.evidence) expect([...dashesIn(e.text), ...aiTellsIn(e.text)]).toEqual([]);
    const many = rankSuggestions({ ai: new Map(Array.from({ length: 14 }, (_, i) => [`site${i}.example`, { citations: i + 1, hosts: new Map() }])), google: none, notCompetitors: none, leftOut: new Set() });
    expect(many).toHaveLength(10);
    expect(many[0]!.site).toBe("site13.example");
    expect(rankSuggestions({ ai: new Map([["physio-today.example", { citations: 1, hosts: new Map() }]]), google: none, notCompetitors: none, leftOut: new Set() })[0]!.evidence[0]!.text).toBe(
      "AI answers cite it 1 time for your monitored prompts",
    );
  });

  it("leaves out platforms and the sites given, whatever the evidence", () => {
    for (const site of ["wikipedia.org", "youtube.com", "reddit.com", "quora.com", "linkedin.com", "amazon.co.uk", "github.com", "google.de", "trustpilot.com", "apple.com"]) expect(isPlatform(site), site).toBe(true);
    for (const site of ["health-desk.example", "author.substack.com", "author.medium.com"]) expect(isPlatform(site), site).toBe(false);
    // Cited pages on a platform's subdomains or country sites are the platform, by registrable domain.
    const ai = aiAnswerSites([
      {
        from: "live",
        rows: ["https://en.wikipedia.org/wiki/Knee", "https://www.amazon.co.uk/dp/1", "https://m.youtube.com/watch", "https://www.reddit.com/r/running", "https://gone.example/a", "https://news.physio-today.example/a"].map((u) => page(u, 50)),
      },
    ]);
    expect([...ai.keys()]).toEqual(["wikipedia.org", "amazon.co.uk", "youtube.com", "reddit.com", "gone.example", "physio-today.example"]);
    expect(rankSuggestions({ ai, google: none, notCompetitors: none, leftOut: new Set(["gone.example"]) }).map((s) => s.site)).toEqual(["physio-today.example"]);
  });

  it("watches the site itself or its www host when seen, else the host seen most", () => {
    expect(homeAddress("health-desk.example", new Map([["news.health-desk.example", 9], ["www.health-desk.example", 1]]))).toBe("https://www.health-desk.example");
    expect(homeAddress("health-desk.example", new Map([["news.health-desk.example", 9], ["live.health-desk.example", 2]]))).toBe("https://news.health-desk.example");
    expect(homeAddress("health-desk.example", new Map())).toBe("https://health-desk.example");
  });
});

// ---- Worked out for a brand, end to end on the fake database ------------------------------------

const vizzybl = parseManifest(vizzyblManifest);
const manifestOf = (id: string) => (id === vizzybl.id ? vizzybl : null);

async function seedConnection(db: FakeFirestore, ctx: TenantContext, id: string, grants: ConnectionGrant[]) {
  const at = "2026-11-01T10:00:00.000Z";
  await createDataConnection(
    ctx,
    {
      id,
      connectorId: vizzybl.id,
      method: "token_fields",
      label: "Vizzybl",
      account: "acme-physio.example",
      ownerUid: "usr_admin",
      grants,
      secrets: {},
      health: healthyAt(new Date(at)),
      pausedAt: null,
      pausedBy: null,
      status: "connected",
      createdAt: at,
      updatedAt: at,
      disconnectedAt: null,
      collect: freshCollect(at),
    } as never,
    [{ kind: "connected", by: "usr_admin", at }],
    db,
  );
}

const answer = (rows: LiveAnswer["rows"]): LiveAnswer => ({
  connectorId: vizzybl.id,
  connector: vizzybl.name,
  stream: "cited_pages",
  by: "page",
  period: { from: "2026-11-04", to: "2026-12-01", timeZone: "UTC", finalThrough: "2026-12-01", words: "4 Nov to 1 Dec 2026, UTC" },
  rows,
  totals: null,
  more: false,
  meanings: {},
  notes: [],
  asOf: new Date(NOW).toISOString(),
});
/** A cited page as the connector reads it: its page key only on the connection's own site (acme-physio.example). */
const citedRow = (url: string, count: number) => ({ page: new URL(url).hostname.endsWith("acme-physio.example") ? url : null, url, domain: new URL(url).hostname, aiCitations: count, aiCitationShare: 0.05 });

const COMPETITOR_LISTS = ["competitors", "competitor_pages", "competitor_posts", "competitor_changes", "competitor_articles"];

let db: FakeFirestore;
let live: ReturnType<typeof vi.fn>;
let deps: SuggestDeps;

function seedBrand(ctx: TenantContext) {
  const t = ctx.tenantId;
  // Google: three questions each for the desk and the brand's own blog, two for the forum.
  const desk = { url: "https://www.health-desk.example/knees" };
  const own = { url: "https://blog.acme-physio.example/knees" };
  const rival = { url: "https://heel-clinic.example/knees" };
  const wiki = { url: "https://en.wikipedia.org/wiki/Knee" };
  ["q1", "q2", "q3"].forEach((q, i) =>
    db.seed("brand_signals", `sig_${t}_${q}`, { tenantId: t, status: "ready", readyAt: "2026-11-20T00:00:00.000Z", lookupMonth: "2026-11", judged: { big: "x".repeat(100) }, ...lookup(q, [desk, own, rival, wiki], i === 0 ? [{ url: "https://stride-notes.example/a" }] : []) }),
  );
  db.seed("brand_signals", `sig_${t}_q4`, { tenantId: t, status: "posted", lookupMonth: "2026-12", ...lookup("q4", [desk]) });
  // Not a competitor, on the brand strategy.
  db.seed("brand_strategy", `bst_${t}`, { tenantId: t, rev: 4, finder: { notCompetitors: [{ name: "Move Better Blog", site: "move-better.example" }, { name: "Heel Clinic", site: "heel-clinic.example" }], fullRuns: [], monitoredFinds: [] } });
  // A competitor it watches.
  db.seed("competitors", `cmp_${t}_heel`, { tenantId: t, name: "Heel Clinic", website: "https://www.heel-clinic.example", site: "heel-clinic.example", status: "watching" });
}

beforeEach(() => {
  db = new FakeFirestore();
  live = vi.fn(async (_ctx: TenantContext, _actor: unknown, _id: string) => ({
    ok: true as const,
    status: 200 as const,
    value: answer([
      citedRow("https://www.physio-today.example/a", 6),
      citedRow("https://physio-today.example/b", 3),
      // A platform, the brand's own site, a publisher it watches and a site it dismissed.
      citedRow("https://www.youtube.com/watch", 40),
      citedRow("https://acme-physio.example/pricing", 8),
      citedRow("https://stride-notes.example/knees", 4),
      citedRow("https://gone.example/a", 5),
    ]),
  }));
  deps = { db, now: () => new Date(NOW), clock: () => NOW, ownHosts: ["acme-physio.example"], use: { manifestOf, live: live as never } };
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
  vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("working out a brand's suggestions", () => {
  it("joins the three sources, leaves out its own site, competitors, publishers, dismissed sites and platforms, and keeps them", async () => {
    seedBrand(A);
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    await watchPublisher(A, { address: "https://stride-notes.example/" }, { db, loadTenant: async () => null });
    await dismissSuggestion(A, "gone.example", { db, now: () => new Date(NOW) });
    const before = { strategy: db.raw("brand_strategy", "bst_ten_A"), competitors: db.dump("competitors") };
    const calls = Object.fromEntries(COMPETITOR_LISTS.map((l) => [l, db.collectionCalls(l)]));

    const kept = await computeSuggestions(A, brand("ten_A", { rootDomain: "acme-physio.example" } as Partial<Tenant>), deps);
    expect(kept.map((s) => s.site)).toEqual(["physio-today.example", "health-desk.example", "move-better.example"]);
    expect(kept[0]).toMatchObject({ name: "Physio Today", address: "https://www.physio-today.example", evidence: [{ kind: "ai_answers", count: 9 }] });
    expect(kept[1]).toMatchObject({ address: "https://www.health-desk.example", evidence: [{ kind: "google", count: 3, text: "In Google's top 10 for 3 of your questions" }] });
    expect(kept[2]).toMatchObject({ name: "Move Better Blog", evidence: [{ kind: "not_competitor", count: 1 }] });
    expect(await readPressSignals(A, { db })).toMatchObject({ computedAt: new Date(NOW).toISOString(), suggestions: kept, dismissed: [{ site: "gone.example" }] });

    // The AI answers read went out as the publisher_suggest job, by page, for the last 28 days.
    expect(live).toHaveBeenCalledTimes(1);
    expect(live.mock.calls[0]![1]).toEqual({ kind: "job", job: "publisher_suggest" });
    expect(live.mock.calls[0]![3]).toEqual({ stream: "cited_pages", period: "last_28_days", by: "page", limit: 100 });
    // The brand strategy was read once and never written: its revision and record are as they were.
    expect(db.collectionCalls("brand_strategy")).toBe(1);
    expect(db.writeCountFor("brand_strategy", "bst_ten_A")).toBe(0);
    expect(db.raw("brand_strategy", "bst_ten_A")).toEqual(before.strategy);
    // The competitors list was read for its sites only, never written; no other competitor list was touched.
    expect(db.collectionCalls("competitors") - calls.competitors!).toBe(1);
    expect(db.dump("competitors")).toEqual(before.competitors);
    expect(db.writeCountFor("competitors", "cmp_ten_A_heel")).toBe(0);
    for (const l of COMPETITOR_LISTS.slice(1)) expect(db.collectionCalls(l), l).toBe(0);
  });

  it("leaves out a competitor on a platform by its own address there, and nobody else's", async () => {
    // Kept before the platform was on the list, with the whole platform as its site.
    db.seed("competitors", "cmp_ten_A_old", { tenantId: "ten_A", name: "Knee Notes", website: "https://knee-notes.squarespace.com", site: "squarespace.com", status: "watching" });
    const urls = ["https://knee-notes.squarespace.com/a", "https://stride-weekly.squarespace.com/a"].map((url) => ({ url }));
    ["q1", "q2", "q3"].forEach((q) => db.seed("brand_signals", `sig_ten_A_${q}`, { tenantId: "ten_A", status: "ready", readyAt: "2026-11-20T00:00:00.000Z", lookupMonth: "2026-11", ...lookup(q, urls) }));
    expect((await computeSuggestions(A, brand("ten_A"), deps)).map((s) => s.site)).toEqual(["stride-weekly.squarespace.com"]);
  });

  it("leaves out competitors a person kept on the strategy, never a finder suggestion nobody kept", async () => {
    const at = "2026-11-01T00:00:00.000Z";
    const rival = (name: string, site: string | null, from: "finder" | "watched" | "person" = "finder", ticked = false) => ({ name, site, from, ticked });
    const strategy = {
      tenantId: "ten_A",
      rev: 2,
      draft: {
        at,
        competitorGroups: [
          // The finder listed a big publisher nobody kept: still a publisher to suggest.
          { kind: "big", competitors: [rival("Health Weekly", "www.health-weekly.example")] },
          { kind: "most", competitors: [rival("Rival Finds", "www.rival-finds.example", "finder", true), rival("Move Better", "move-better.example", "finder", true), rival("A spreadsheet", null, "person")] },
        ],
      },
      approved: { at, competitorGroups: [{ kind: "big", competitors: [rival("Big Rival", "https://big-rival.example/", "person"), rival("Old Finder Pick", "old-pick.example")] }], ungrouped: [rival("Old Rival", "old-rival.example", "watched")] },
      finder: { notCompetitors: [{ name: "Move Better Blog", site: "move-better.example" }], monitoredFinds: [{ name: "Monitored", site: "monitored.example" }], fullRuns: [] },
    };
    db.seed("brand_strategy", "bst_ten_A", strategy);
    // Each of them shows up in Google's top 10 for 3 questions.
    const sites = ["health-weekly.example", "rival-finds.example", "big-rival.example", "old-pick.example", "old-rival.example", "monitored.example", "move-better.example"];
    ["q1", "q2", "q3"].forEach((q) => db.seed("brand_signals", `sig_ten_A_${q}`, { tenantId: "ten_A", status: "ready", readyAt: "2026-11-20T00:00:00.000Z", lookupMonth: "2026-11", ...lookup(q, sites.map((x) => ({ url: `https://${x}/a` }))) }));
    const parsed = (await import("@/lib/brandStrategy/store")).parseBrandStrategy({ id: "bst_ten_A", ...strategy });
    expect(parsed?.draft).not.toBeNull();
    // Kept: ticked, added by a person, watched, or pressed Monitor on; Not a competitor wins over a tick.
    expect(strategyCompetitorSites(parsed).sort()).toEqual(["big-rival.example", "monitored.example", "old-rival.example", "rival-finds.example"]);
    expect(strategyCompetitorSites(null)).toEqual([]);
    const kept = await computeSuggestions(A, brand("ten_A"), deps);
    // Same Google count: the one marked Not a competitor comes first, then by site.
    expect(kept.map((s) => s.site)).toEqual(["move-better.example", "health-weekly.example", "old-pick.example"]);
    expect(db.writeCountFor("brand_strategy", "bst_ten_A")).toBe(0);
  });

  it("finds the brand's own sites itself: its brand map site, its origins, its root and its verified sending domains", async () => {
    db.seed("brand_maps", "bm_ten_A", { tenantId: "ten_A", rev: 1, identity: { name: "Acme Physio", site: "https://www.acme-physio.example" }, subjects: [], names: [] });
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    const others = ["https://blog.acme-physio.example/a", "https://app.acme-portal.example/b", "https://mail.acme-news.example/c", "https://acme-root.example/d", "https://pending-mail.example/e", "https://www.physio-today.example/f"];
    // Cited as another site's pages (no page key), so only the brand's own sites leave them out.
    live.mockImplementation(async () => ({ ok: true as const, status: 200 as const, value: answer(others.map((u) => ({ ...citedRow(u, 5), page: null }))) }));
    const tenant = brand("ten_A", {
      rootDomain: "acme-root.example",
      allowedOrigins: ["https://app.acme-portal.example"],
      emailSenderConfig: { domains: [{ domain: "acme-news.example", status: "verified" }, { domain: "pending-mail.example", status: "pending" }] },
    } as unknown as Partial<Tenant>);
    const kept = await computeSuggestions(A, tenant, { ...deps, ownHosts: undefined });
    // A sending domain still being verified proves nothing yet, so it may be suggested.
    expect(kept.map((s) => s.site)).toEqual(["pending-mail.example", "physio-today.example"]);
    expect(db.collectionCalls("brand_maps")).toBeGreaterThan(0);
  });

  it("takes a .co.uk site through the whole run: found, named, watched at its home address, then left out", async () => {
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    live.mockImplementation(async () => ({ ok: true as const, status: 200 as const, value: answer([citedRow("https://news.example.co.uk/running/knees", 4)]) }));
    ["q1", "q2", "q3"].forEach((q) => db.seed("brand_signals", `sig_ten_A_${q}`, { tenantId: "ten_A", status: "ready", readyAt: "2026-11-20T00:00:00.000Z", lookupMonth: "2026-11", ...lookup(q, [{ url: `https://www.example.co.uk/${q}` }]) }));
    const kept = await computeSuggestions(A, brand("ten_A"), deps);
    expect(kept).toEqual([
      {
        site: "example.co.uk",
        name: "Example",
        address: "https://www.example.co.uk",
        evidence: [
          { kind: "ai_answers", count: 4, text: "AI answers cite it 4 times for your monitored prompts" },
          { kind: "google", count: 3, text: "In Google's top 10 for 3 of your questions" },
        ],
        score: 4_003_000,
      },
    ]);
    const { suggestionsForScreen } = await import("./pressSignals");
    expect((await suggestionsForScreen(A, { db })).map((s) => s.site)).toEqual(["example.co.uk"]);
    // Watch, as the tab does, with its address and name: it leaves the list at once, and next week too.
    const watched = await watchPublisher(A, { address: kept[0]!.address, name: kept[0]!.name }, { db, loadTenant: async () => null });
    expect(watched).toMatchObject({ ok: true, value: { site: "example.co.uk", address: "https://www.example.co.uk/" } });
    expect(await suggestionsForScreen(A, { db })).toEqual([]);
    expect(await computeSuggestions(A, brand("ten_A"), { ...deps, now: () => new Date(NOW + 7 * DAY) })).toEqual([]);
  });

  it("works with no AI answers tool connected: the other sources still suggest", async () => {
    seedBrand(A);
    const kept = await computeSuggestions(A, brand("ten_A"), deps);
    expect(live).not.toHaveBeenCalled();
    // The brand's blog (a subdomain of its own site), its competitor and the encyclopedia are left out.
    expect(kept.map((s) => s.site)).toEqual(["health-desk.example", "move-better.example"]);
  });

  it("carries AI answers evidence only while the last full run is under 3 weeks old, and retries daily 3 times, then weekly", async () => {
    seedBrand(A);
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    await computeSuggestions(A, brand("ten_A"), deps);
    live.mockImplementation(async () => ({ ok: false as const, status: 502 as const, error: "network" }));
    const run = async (days: number) => {
      const ms = NOW + days * DAY;
      const kept = await computeSuggestions(A, brand("ten_A"), { ...deps, now: () => new Date(ms), clock: () => ms });
      const r = (await readPressSignals(A, { db }))!;
      return { sites: kept.map((s) => s.site), computedAt: r.computedAt, retryIn: r.retryAt ? (Date.parse(r.retryAt) - ms) / DAY : null, retries: r.retries };
    };
    const first = new Date(NOW).toISOString();
    const withAi = ["physio-today.example", "gone.example", "stride-notes.example", "health-desk.example", "move-better.example"];
    // A week on it fails: carried, and tried again daily three times.
    expect(await run(7)).toEqual({ sites: withAi, computedAt: first, retryIn: 1, retries: 1 });
    expect(await run(8)).toEqual({ sites: withAi, computedAt: first, retryIn: 1, retries: 2 });
    expect(await run(9)).toEqual({ sites: withAi, computedAt: first, retryIn: 1, retries: 3 });
    // Three retries failed in a row: weekly from now on, still carried while under 3 weeks.
    expect(await run(10)).toEqual({ sites: withAi, computedAt: first, retryIn: 7, retries: 4 });
    expect(await run(17)).toEqual({ sites: withAi, computedAt: first, retryIn: 7, retries: 5 });
    // 3 weeks on: nothing stale is shown, and the week is saved in full from the other sources.
    expect(await run(24)).toEqual({ sites: ["health-desk.example", "move-better.example"], computedAt: new Date(NOW + 24 * DAY).toISOString(), retryIn: null, retries: 0 });
    // The next week's failure has no AI answers evidence left to carry.
    expect((await run(31)).sites).toEqual(["health-desk.example", "move-better.example"]);
    expect(shortRunPlan(null, NOW)).toEqual({ carry: false, retryInMs: DAY });
    expect(shortRunPlan({ computedAt: new Date(NOW + DAY).toISOString() }, NOW)).toEqual({ carry: false, retryInMs: null });
  });

  it("keeps last week's suggestions and retries in a day when the brand strategy can't be read", async () => {
    seedBrand(A);
    await computeSuggestions(A, brand("ten_A"), deps);
    const before = (await readPressSignals(A, { db }))!;
    const later = NOW + 7 * DAY;
    const kept = await computeSuggestions(A, brand("ten_A"), { ...deps, db: failingFirestore(db, { collections: ["brand_strategy"] }), now: () => new Date(later), clock: () => later });
    expect(kept).toEqual(before.suggestions);
    expect(await readPressSignals(A, { db })).toMatchObject({ suggestions: before.suggestions, computedAt: before.computedAt, retryAt: new Date(later + DAY).toISOString(), retries: 1 });
    expect(db.writeCountFor("brand_strategy", "bst_ten_A")).toBe(0);
  });

  it("reads AI answers only from connections both members and Vizzy may read", async () => {
    await seedConnection(db, A, "dcn_mmmmmmmmmmmmmmmmmmmm", [{ to: "members", can: "read" }]);
    await seedConnection(db, A, "dcn_vvvvvvvvvvvvvvvvvvvv", [{ to: "agent:vizzy", can: "read" }]);
    expect(await computeSuggestions(A, brand("ten_A"), deps)).toEqual([]);
    expect(live).not.toHaveBeenCalled();
    await seedConnection(db, A, "dcn_pppppppppppppppppppp", PLANNING);
    const kept = await computeSuggestions(A, brand("ten_A"), deps);
    expect(live.mock.calls.map((c) => c[2])).toEqual(["dcn_pppppppppppppppppppp"]);
    expect(kept.map((s) => s.site)).toEqual(["physio-today.example", "gone.example", "stride-notes.example"]);
  });

  it("gives up the AI answers read when the time runs out, and keeps what the other sources found", async () => {
    seedBrand(A);
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    const slow = vi.fn(() => new Promise(() => undefined));
    const kept = await computeSuggestions(A, brand("ten_A"), { ...deps, use: { manifestOf, live: slow as never }, clock: () => Date.now(), deadlineMs: Date.now() + 2_050 });
    expect(slow).toHaveBeenCalled();
    expect(kept.map((s) => s.site)).toEqual(["health-desk.example", "move-better.example"]);
    // Saved as a retry a day on, not a full week.
    expect(await readPressSignals(A, { db })).toMatchObject({ computedAt: null, retryAt: new Date(NOW + DAY).toISOString() });
    // With no time left at all, the read isn't even started.
    const unstarted = vi.fn();
    await computeSuggestions(A, brand("ten_A"), { ...deps, use: { manifestOf, live: unstarted as never }, deadlineMs: NOW + 1_000 });
    expect(unstarted).not.toHaveBeenCalled();
  });

  it("a failed AI answers read keeps last week's AI evidence and retries in a day; no tool connected is a full week", async () => {
    seedBrand(A);
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    await computeSuggestions(A, brand("ten_A"), deps);
    expect((await readPressSignals(A, { db }))!.suggestions[0]).toMatchObject({ site: "physio-today.example", evidence: [{ kind: "ai_answers", count: 9 }] });
    // A week on, the connection fails: its sites keep last week's AI answers evidence and rank.
    const later = NOW + 7 * DAY;
    live.mockImplementation(async () => ({ ok: false as const, status: 409 as const, error: "token_refused" }));
    const kept = await computeSuggestions(A, brand("ten_A"), { ...deps, now: () => new Date(later), clock: () => later });
    expect(kept[0]).toMatchObject({ site: "physio-today.example", address: "https://www.physio-today.example", evidence: [{ kind: "ai_answers", count: 9, text: "AI answers cite it 9 times for your monitored prompts" }] });
    const record = (await readPressSignals(A, { db }))!;
    expect(record).toMatchObject({ computedAt: new Date(NOW).toISOString(), retryAt: new Date(later + DAY).toISOString() });
    expect(suggestionsDue(record, later + DAY - 60_000)).toBe(false);
    expect(suggestionsDue(record, later + DAY)).toBe(true);
    // Read again a day later: a full week, the retry cleared.
    live.mockImplementation(async () => ({ ok: true as const, status: 200 as const, value: answer([citedRow("https://www.physio-today.example/a", 2)]) }));
    await computeSuggestions(A, brand("ten_A"), { ...deps, now: () => new Date(later + DAY), clock: () => later + DAY });
    const full = (await readPressSignals(A, { db }))!;
    expect(full).toMatchObject({ computedAt: new Date(later + DAY).toISOString(), retryAt: null });
    expect(full.suggestions[0]).toMatchObject({ site: "physio-today.example", evidence: [{ kind: "ai_answers", count: 2 }] });
    // Another brand with no AI answers tool connected: a full week straight away.
    seedBrand(B);
    await computeSuggestions(B, brand("ten_B"), deps);
    expect(await readPressSignals(B, { db })).toMatchObject({ computedAt: new Date(NOW).toISOString(), retryAt: null });
  });

  it("never reads or writes another brand's records", async () => {
    seedBrand(B);
    await seedConnection(db, B, "dcn_bbbbbbbbbbbbbbbbbbbb", PLANNING);
    expect(await computeSuggestions(A, brand("ten_A"), deps)).toEqual([]);
    expect(live).not.toHaveBeenCalled();
    expect(db.raw("press_signals", "ps_ten_B")).toBeUndefined();
    expect(db.raw("press_signals", "ps_ten_A")).toMatchObject({ tenantId: "ten_A", suggestions: [] });
  });
});

describe("weekly, in the publishers job's spare time", () => {
  /** A time in the brand's own turn, a whole tick from the start of one. */
  const turnOf = (id: string) => {
    for (let i = 0; i < 15; i++) if (inSuggestTurn(id, NOW + i * TICK)) return NOW + i * TICK;
    throw new Error("no turn");
  };

  it("gives each brand one turn every 15 ticks, never the scan tick", () => {
    const scan = Math.floor(NOW / (15 * TICK)) * 15 * TICK;
    expect(isScanTick(scan)).toBe(true);
    const ids = Array.from({ length: 300 }, (_, i) => `ten_brand${i}`);
    const turns = new Set<number>();
    for (const id of ids) {
      const mine = Array.from({ length: 15 }, (_, i) => i).filter((i) => inSuggestTurn(id, scan + i * TICK));
      expect(mine, id).toHaveLength(1);
      expect(isScanTick(scan + mine[0]! * TICK), id).toBe(false);
      turns.add(mine[0]!);
    }
    // Spread over all 14 other ticks.
    expect([...turns].sort((a, b) => a - b)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
  });

  it("is due with none worked out, or a week after the last time", () => {
    expect(suggestionsDue(null, NOW)).toBe(true);
    expect(suggestionsDue({ computedAt: null }, NOW)).toBe(true);
    expect(suggestionsDue({ computedAt: new Date(NOW - 6 * DAY).toISOString() }, NOW)).toBe(false);
    expect(suggestionsDue({ computedAt: new Date(NOW - 7 * DAY).toISOString() }, NOW)).toBe(true);
    // A time in the future is a wrong clock: due.
    expect(suggestionsDue({ computedAt: new Date(NOW + DAY).toISOString() }, NOW)).toBe(true);
    // A retry waits for its time, unless that is more than a week away.
    const old = new Date(NOW - 8 * DAY).toISOString();
    expect(suggestionsDue({ computedAt: old, retryAt: new Date(NOW + DAY / 2).toISOString() }, NOW)).toBe(false);
    expect(suggestionsDue({ computedAt: old, retryAt: new Date(NOW).toISOString() }, NOW)).toBe(true);
    expect(suggestionsDue({ computedAt: old, retryAt: new Date(NOW + 3 * DAY).toISOString() }, NOW)).toBe(false);
    expect(suggestionsDue({ computedAt: old, retryAt: new Date(NOW + 8 * DAY).toISOString() }, NOW)).toBe(true);
  });

  it("looks at each brand in its own turn, works out one brand a tick at most, and waits a week", async () => {
    // Two brands sharing a turn: find one for ten_A, then a second brand id in the same turn.
    const at = turnOf("ten_A");
    const other = Array.from({ length: 200 }, (_, i) => `ten_x${i}`).find((id) => inSuggestTurn(id, at))!;
    const ctxOther: TenantContext = { tenantId: other, region: "us", source: "system" };
    seedBrand(A);
    seedBrand(ctxOther);
    const tenants = [brand("ten_A"), brand(other)];
    const tickDeps = { ...deps, clock: () => at, now: () => new Date(at) };
    const first = await suggestInSpareTime(tenants, at + 40_000, tickDeps);
    expect(first).toEqual({ looked: 1, suggested: 1, failed: 0 });
    expect(db.raw("press_signals", "ps_ten_A")).toBeDefined();
    expect(db.raw("press_signals", `ps_${other}`)).toBeUndefined();
    // The next look in the same turn finds ten_A done and works out the other.
    expect(await suggestInSpareTime(tenants, at + 40_000, tickDeps)).toEqual({ looked: 2, suggested: 1, failed: 0 });
    expect(db.raw("press_signals", `ps_${other}`)).toBeDefined();
    // Both done: a look costs one small read each, and nothing more for a week.
    expect(await suggestInSpareTime(tenants, at + 40_000, tickDeps)).toEqual({ looked: 2, suggested: 0, failed: 0 });
    // Out of their turn: not even looked at.
    expect(await suggestInSpareTime(tenants, at + TICK + 40_000, { ...tickDeps, clock: () => at + TICK })).toEqual({ looked: 0, suggested: 0, failed: 0 });
    // A week on, in its turn again, it is worked out again.
    const week = at + 7 * DAY;
    expect(inSuggestTurn("ten_A", week)).toBe(true);
    expect(await suggestInSpareTime([brand("ten_A")], week + 40_000, { ...tickDeps, clock: () => week, now: () => new Date(week) })).toEqual({ looked: 1, suggested: 1, failed: 0 });
  });

  it("notes a run that failed, backs off a day, and goes on to the next brand in the turn", async () => {
    const at = turnOf("ten_A");
    const other = Array.from({ length: 200 }, (_, i) => `ten_x${i}`).find((id) => inSuggestTurn(id, at))!;
    seedBrand(A);
    seedBrand({ tenantId: other, region: "us", source: "system" });
    // ten_A's Google lookups can't be read; every other read works.
    const flaky = failingFirestore(db, { collections: ["brand_signals"], tenants: ["ten_A"] });
    const tenants = [brand("ten_A"), brand(other)];
    const tickDeps = (ms: number, on = flaky) => ({ ...deps, db: on, clock: () => ms, now: () => new Date(ms) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await suggestInSpareTime(tenants, at + 40_000, tickDeps(at))).toEqual({ looked: 2, suggested: 1, failed: 1 });
    expect(db.raw("press_signals", "ps_ten_A")).toMatchObject({ attemptedAt: new Date(at).toISOString(), computedAt: null });
    expect(db.raw("press_signals", `ps_${other}`)).toMatchObject({ computedAt: new Date(at).toISOString() });
    // Its next turn, 30 minutes on: ten_A waits out its day, the other is done for the week.
    const next = at + 15 * TICK;
    expect(await suggestInSpareTime(tenants, next + 40_000, tickDeps(next))).toEqual({ looked: 2, suggested: 0, failed: 0 });
    // A day on, working again: worked out, and the failure cleared.
    const day = at + DAY;
    expect(inSuggestTurn("ten_A", day)).toBe(true);
    expect(await suggestInSpareTime(tenants, day + 40_000, tickDeps(day, db))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    expect(db.raw("press_signals", "ps_ten_A")).toMatchObject({ attemptedAt: null, computedAt: new Date(day).toISOString() });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("ten_A suggestions failed"));
    warn.mockRestore();
  });

  it("starts nothing with too little time left", async () => {
    const at = turnOf("ten_A");
    seedBrand(A);
    expect(await suggestInSpareTime([brand("ten_A")], at + 10_000, { ...deps, clock: () => at })).toEqual({ looked: 0, suggested: 0, failed: 0 });
    expect(db.collectionCalls("press_signals")).toBe(0);
  });

  it("runs in the publishers job only with its switch on, for brands that may use Publishers", async () => {
    const at = turnOf("ten_A");
    seedBrand(A);
    const tick = { db, clock: () => at, now: () => new Date(at), listTenants: async () => [brand("ten_A")], loadSubjects: async () => ({ subjects: [], stored: new Map() }), memory: () => ({ heapUsed: 0 }), suggest: { ownHosts: ["acme-physio.example"], use: { manifestOf, live: live as never } } };
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "");
    expect(await runPublisherChecks({ deadlineMs: at + 40_000 }, tick)).toMatchObject({ suggested: 0 });
    for (const list of ["press_signals", "brand_signals", "brand_strategy", "competitors", "data_connections"]) expect(db.collectionCalls(list), list).toBe(0);
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "true");
    expect(await runPublisherChecks({ deadlineMs: at + 40_000 }, tick)).toMatchObject({ suggested: 1 });
    expect((await readPressSignals(A, { db }))!.suggestions.map((s) => s.site)).toEqual(["health-desk.example", "move-better.example"]);
    // With publisher reads on too, the run carries both: the reads beside, the suggestions in spare time.
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    db = new FakeFirestore();
    seedBrand(A);
    const both = await runPublisherChecks({ deadlineMs: at + 40_000 }, { ...tick, db });
    expect(both).toMatchObject({ suggested: 1, suggestFailed: 0 });
    expect(both.articles).toBeDefined();
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "");
    // A brand without the feature is never looked at.
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers");
    db = new FakeFirestore();
    seedBrand(A);
    expect(await runPublisherChecks({ deadlineMs: at + 40_000 }, { ...tick, db })).toMatchObject({ suggested: 0 });
    expect(db.collectionCalls("press_signals")).toBe(0);
  });
});

describe("sooner when the sources change, and daily while none are found", () => {
  const iso = (ms: number) => new Date(ms).toISOString();
  const found = [{ site: "health-desk.example", name: "Health Desk", address: "https://www.health-desk.example", evidence: [{ kind: "google" as const, count: 3, text: "In Google's top 10 for 3 of your questions" }], score: 3000 }];
  const turnOf = (id: string) => {
    for (let i = 0; i < 15; i++) if (inSuggestTurn(id, NOW + i * TICK)) return NOW + i * TICK;
    throw new Error("no turn");
  };
  const tickAt = (ms: number, over: Partial<SuggestDeps> = {}): SuggestDeps => ({ ...deps, clock: () => ms, now: () => new Date(ms), ...over });
  /** Another brand id in ten_A's turn. */
  const otherIn = (at: number) => Array.from({ length: 200 }, (_, i) => `ten_x${i}`).find((id) => inSuggestTurn(id, at))!;
  const ctxOf = (tenantId: string): TenantContext => ({ tenantId, region: "us", source: "system" });
  /** A person marks a site Not a competitor on the brand's strategy (the strategy's own write; the job only reads it). */
  const markNotCompetitor = (tenantId: string, name: string, site: string) => {
    const raw = db.raw("brand_strategy", `bst_${tenantId}`)!;
    const finder = raw.finder as { notCompetitors: unknown[] };
    db.seed("brand_strategy", `bst_${tenantId}`, { ...raw, rev: (raw.rev as number) + 1, finder: { ...finder, notCompetitors: [...finder.notCompetitors, { name, site }] } });
  };
  const failLive = async () => ({ ok: false as const, status: 502 as const, error: "network" });

  it("is due when the stored key differs, never by key on a record without one, and a retry's wait or a failed run's day still wins", () => {
    const fresh = { computedAt: iso(NOW - 2 * DAY), suggestions: found, sourcesKey: "aaaaaaaaaaaaaaaa" };
    expect(suggestionsDue(fresh, NOW)).toBe(false);
    expect(suggestionsDue(fresh, NOW, "aaaaaaaaaaaaaaaa")).toBe(false);
    expect(suggestionsDue(fresh, NOW, "bbbbbbbbbbbbbbbb")).toBe(true);
    // Saved before the key was kept: never taken as changed; its next run keeps one.
    expect(suggestionsDue({ ...fresh, sourcesKey: null }, NOW, "bbbbbbbbbbbbbbbb")).toBe(false);
    expect(suggestionsDue({ computedAt: fresh.computedAt, suggestions: found }, NOW, "bbbbbbbbbbbbbbbb")).toBe(false);
    expect(sourcesChanged(fresh, undefined)).toBe(false);
    expect(sourcesChanged(null, "bbbbbbbbbbbbbbbb")).toBe(false);
    // A retry waiting for its time, and the day after a run that failed, win over a change.
    expect(suggestionsDue({ ...fresh, retryAt: iso(NOW + DAY / 2) }, NOW, "bbbbbbbbbbbbbbbb")).toBe(false);
    expect(suggestionsDue({ ...fresh, attemptedAt: iso(NOW - DAY / 2) }, NOW, "bbbbbbbbbbbbbbbb")).toBe(false);
    expect(suggestionsDue({ ...fresh, attemptedAt: iso(NOW - DAY) }, NOW, "bbbbbbbbbbbbbbbb")).toBe(true);
  });

  it("works a full run that found none out again a day on, one that found some a week on, and the waits still win", () => {
    const none = (ago: number) => ({ computedAt: iso(NOW - ago), suggestions: [] });
    expect(EMPTY_RETRY_MS).toBe(DAY);
    expect(suggestionsDue(none(DAY - 60_000), NOW)).toBe(false);
    expect(suggestionsDue(none(DAY), NOW)).toBe(true);
    expect(suggestionsDue({ computedAt: iso(NOW - DAY), suggestions: found }, NOW)).toBe(false);
    expect(suggestionsDue({ computedAt: iso(NOW - 6 * DAY), suggestions: found }, NOW)).toBe(false);
    expect(suggestionsDue({ computedAt: iso(NOW - SUGGEST_EVERY_MS), suggestions: found }, NOW)).toBe(true);
    expect(suggestionsDue({ ...none(2 * DAY), retryAt: iso(NOW + DAY / 2) }, NOW)).toBe(false);
    expect(suggestionsDue({ ...none(2 * DAY), attemptedAt: iso(NOW - DAY / 2) }, NOW)).toBe(false);
    // A short run started mid-week keeps its retry: due once its time comes.
    const short = { computedAt: iso(NOW - 2 * DAY), suggestions: found, retryAt: iso(NOW) };
    expect(suggestionsDue(short, NOW - 60_000)).toBe(false);
    expect(suggestionsDue(short, NOW)).toBe(true);
  });

  it("reads the sources only for a record with a key that nothing else decides", () => {
    const fresh = { computedAt: iso(NOW - 2 * DAY), suggestions: found, sourcesKey: "aaaaaaaaaaaaaaaa" };
    expect(sourcesWorthReading(fresh, NOW)).toBe(true);
    expect(sourcesWorthReading({ ...fresh, sourcesKey: null }, NOW)).toBe(false);
    expect(sourcesWorthReading(null, NOW)).toBe(false);
    // Due by its times already, or held: not read.
    expect(sourcesWorthReading({ ...fresh, computedAt: iso(NOW - SUGGEST_EVERY_MS) }, NOW)).toBe(false);
    expect(sourcesWorthReading({ ...fresh, suggestions: [] }, NOW)).toBe(false);
    expect(sourcesWorthReading({ ...fresh, retryAt: iso(NOW + DAY / 2) }, NOW)).toBe(false);
    expect(sourcesWorthReading({ ...fresh, attemptedAt: iso(NOW - 60_000) }, NOW)).toBe(false);
  });

  it("keys the connections and the Not a competitor sites, in any order, by registrable domain", () => {
    const nc = (name: string, site: string | null) => ({ name, site });
    const key = sourcesKeyOf(["dcn_b", "dcn_a"], [nc("Move Better", "https://www.move-better.example/blog"), nc("Health Desk", "health-desk.example")]);
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    // Order, repeats, names, subdomains and a mark with no site don't change it.
    expect(sourcesKeyOf(["dcn_a", "dcn_b", "dcn_a"], [nc("The Health Desk", "https://news.health-desk.example"), nc("Move", "move-better.example"), nc("No site", null)])).toBe(key);
    expect(sourcesKeyOf(["dcn_a"], [nc("Move Better", "move-better.example"), nc("Health Desk", "health-desk.example")])).not.toBe(key);
    expect(sourcesKeyOf(["dcn_a", "dcn_b"], [nc("Move Better", "move-better.example")])).not.toBe(key);
    expect(sourcesKeyOf([], [])).not.toBe(sourcesKeyOf(["dcn_a"], []));
  });

  it("keeps the key with every save, full or short, as a turn reads it, and leaves it when the strategy can't be read", async () => {
    seedBrand(A);
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    const marked = [
      { name: "Move Better Blog", site: "move-better.example" },
      { name: "Heel Clinic", site: "heel-clinic.example" },
    ];
    await computeSuggestions(A, brand("ten_A"), deps);
    const full = (await readPressSignals(A, { db }))!;
    expect(full.sourcesKey).toBe(sourcesKeyOf(["dcn_aaaaaaaaaaaaaaaaaaaa"], marked));
    expect(await readSourcesKey(A, deps)).toBe(full.sourcesKey);
    // A week on a second connection feeds planning and AI answers fail: the short run keeps the key as read.
    await seedConnection(db, A, "dcn_bbbbbbbbbbbbbbbbbbbb", PLANNING);
    live.mockImplementation(failLive);
    const later = NOW + 7 * DAY;
    await computeSuggestions(A, brand("ten_A"), tickAt(later));
    const both = sourcesKeyOf(["dcn_aaaaaaaaaaaaaaaaaaaa", "dcn_bbbbbbbbbbbbbbbbbbbb"], marked);
    expect(await readPressSignals(A, { db })).toMatchObject({ computedAt: full.computedAt, retries: 1, sourcesKey: both });
    // The strategy can't be read: nothing is saved but the retry, and the key stays.
    markNotCompetitor("ten_A", "Knee Weekly", "knee-weekly.example");
    await computeSuggestions(A, brand("ten_A"), tickAt(later + DAY, { db: failingFirestore(db, { collections: ["brand_strategy"] }) }));
    expect(await readPressSignals(A, { db })).toMatchObject({ retries: 2, sourcesKey: both });
  });

  it("works a brand out on its next turn once a connection feeds planning, not while nothing changed, and leaves another brand alone", async () => {
    const at = turnOf("ten_A");
    const other = otherIn(at);
    seedBrand(A);
    seedBrand(ctxOf(other));
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", [{ to: "members", can: "read" }]);
    await seedConnection(db, ctxOf(other), "dcn_oooooooooooooooooooo", [{ to: "members", can: "read" }]);
    const tenants = [brand("ten_A"), brand(other)];
    expect(await suggestInSpareTime(tenants, at + 40_000, tickAt(at))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    expect(await suggestInSpareTime(tenants, at + 40_000, tickAt(at))).toEqual({ looked: 2, suggested: 1, failed: 0 });
    expect(live).not.toHaveBeenCalled();
    const first = (await readPressSignals(A, { db }))!;
    expect(first.sourcesKey).toMatch(/^[0-9a-f]{16}$/);

    // Their next turn, nothing changed: each costs its record, its connections and its strategy, and nothing is worked out.
    const next = at + 15 * TICK;
    const calls = () => ({ connections: db.collectionCalls("data_connections"), strategy: db.collectionCalls("brand_strategy") });
    const before = calls();
    expect(await suggestInSpareTime(tenants, next + 40_000, tickAt(next))).toEqual({ looked: 2, suggested: 0, failed: 0 });
    expect(calls()).toEqual({ connections: before.connections + 2, strategy: before.strategy + 2 });

    // Mid-week an admin lets Vizzy read ten_A's connection too, so it feeds planning: its next turn works it out.
    db.seed("data_connections", "dcn_aaaaaaaaaaaaaaaaaaaa", { ...db.raw("data_connections", "dcn_aaaaaaaaaaaaaaaaaaaa")!, grants: PLANNING });
    const kept = { strategy: db.raw("brand_strategy", "bst_ten_A"), connection: db.raw("data_connections", "dcn_aaaaaaaaaaaaaaaaaaaa"), other: db.raw("press_signals", `ps_${other}`) };
    const third = next + 15 * TICK;
    expect(await suggestInSpareTime(tenants, third + 40_000, tickAt(third))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    const after = (await readPressSignals(A, { db }))!;
    expect(after.computedAt).toBe(iso(third));
    expect(after.sourcesKey).not.toBe(first.sourcesKey);
    expect(after.suggestions[0]).toMatchObject({ site: "physio-today.example", evidence: [{ kind: "ai_answers", count: 9 }] });
    expect(live.mock.calls.map((c) => c[2])).toEqual(["dcn_aaaaaaaaaaaaaaaaaaaa"]);
    // The other brand, read the same way, has nothing changed and is left as it was.
    expect(await suggestInSpareTime(tenants, third + 40_000, tickAt(third))).toEqual({ looked: 2, suggested: 0, failed: 0 });
    expect(db.raw("press_signals", `ps_${other}`)).toEqual(kept.other);
    // The strategy and the connection were only read.
    expect(db.raw("brand_strategy", "bst_ten_A")).toEqual(kept.strategy);
    expect(db.raw("data_connections", "dcn_aaaaaaaaaaaaaaaaaaaa")).toEqual(kept.connection);
  });

  it("works a brand out on its next turn once it marks a site Not a competitor, one brand a tick at most", async () => {
    const at = turnOf("ten_A");
    const other = otherIn(at);
    seedBrand(A);
    seedBrand(ctxOf(other));
    const tenants = [brand("ten_A"), brand(other)];
    await suggestInSpareTime(tenants, at + 40_000, tickAt(at));
    await suggestInSpareTime(tenants, at + 40_000, tickAt(at));
    const sites = async (tenantId: string) => (await readPressSignals(ctxOf(tenantId), { db }))!.suggestions.map((s) => s.site);
    expect(await sites("ten_A")).toEqual(["health-desk.example", "move-better.example"]);
    // Both mark the same site Not a competitor mid-week.
    markNotCompetitor("ten_A", "Knee Weekly", "https://www.knee-weekly.example");
    markNotCompetitor(other, "Knee Weekly", "https://www.knee-weekly.example");
    const next = at + 2 * DAY;
    expect(inSuggestTurn("ten_A", next)).toBe(true);
    expect(await suggestInSpareTime(tenants, next + 40_000, tickAt(next))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    expect(await sites("ten_A")).toEqual(["health-desk.example", "knee-weekly.example", "move-better.example"]);
    expect(await sites(other)).not.toContain("knee-weekly.example");
    // The other brand's comes with the next look, and then nothing more.
    expect(await suggestInSpareTime(tenants, next + 40_000, tickAt(next))).toEqual({ looked: 2, suggested: 1, failed: 0 });
    expect(await sites(other)).toContain("knee-weekly.example");
    expect(await suggestInSpareTime(tenants, next + 40_000, tickAt(next))).toEqual({ looked: 2, suggested: 0, failed: 0 });
  });

  it("skips a brand whose sources can't be read this turn, with a warning, never noted as failed, and goes on", async () => {
    const at = turnOf("ten_A");
    const other = otherIn(at);
    seedBrand(A);
    seedBrand(ctxOf(other));
    const tenants = [brand("ten_A"), brand(other)];
    await suggestInSpareTime(tenants, at + 40_000, tickAt(at));
    await suggestInSpareTime(tenants, at + 40_000, tickAt(at));
    markNotCompetitor(other, "Knee Weekly", "knee-weekly.example");
    const before = db.raw("press_signals", "ps_ten_A");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const next = at + 15 * TICK;
    // ten_A's connections can't be read; the other brand's can.
    const flaky = failingFirestore(db, { collections: ["data_connections"], tenants: ["ten_A"] });
    expect(await suggestInSpareTime(tenants, next + 40_000, tickAt(next, { db: flaky }))).toEqual({ looked: 2, suggested: 1, failed: 0 });
    expect(db.raw("press_signals", "ps_ten_A")).toEqual(before);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("ten_A suggestion sources not read"));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("suggestions failed"));
    // Its next turn, readable again and nothing changed: no failure to wait out, nothing worked out.
    const later = next + 15 * TICK;
    expect(await suggestInSpareTime(tenants, later + 40_000, tickAt(later))).toEqual({ looked: 2, suggested: 0, failed: 0 });
    warn.mockRestore();
  });

  it("starts no run when reading the sources left too little time", async () => {
    const at = turnOf("ten_A");
    seedBrand(A);
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    await suggestInSpareTime([brand("ten_A")], at + 40_000, tickAt(at));
    markNotCompetitor("ten_A", "Knee Weekly", "knee-weekly.example");
    const before = db.raw("press_signals", "ps_ten_A");
    // The clock moves on while the connections are read (each is looked up by its tool's manifest).
    let ms = at + 15 * TICK;
    const deadline = ms + SUGGEST_MIN_LEFT_MS + 5_000;
    const slowManifests = (id: string) => {
      ms += 10_000;
      return manifestOf(id);
    };
    const slow = { ...deps, use: { manifestOf: slowManifests, live: live as never }, clock: () => ms, now: () => new Date(ms) };
    expect(await suggestInSpareTime([brand("ten_A")], deadline, slow)).toEqual({ looked: 1, suggested: 0, failed: 0 });
    expect(db.raw("press_signals", "ps_ten_A")).toEqual(before);
    // With time enough, the same change is worked out.
    const roomy = at + 30 * TICK;
    expect(await suggestInSpareTime([brand("ten_A")], roomy + 40_000, tickAt(roomy))).toEqual({ looked: 1, suggested: 1, failed: 0 });
  });

  it("works a brand whose first run found none out again a day later, then weekly once it finds some", async () => {
    const at = turnOf("ten_A");
    expect(await suggestInSpareTime([brand("ten_A")], at + 40_000, tickAt(at))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    expect(await readPressSignals(A, { db })).toMatchObject({ suggestions: [], computedAt: iso(at) });
    // Its other turns that day: nothing.
    for (const ms of [at + 15 * TICK, at + DAY - 15 * TICK]) expect(await suggestInSpareTime([brand("ten_A")], ms + 40_000, tickAt(ms)), iso(ms)).toEqual({ looked: 1, suggested: 0, failed: 0 });
    // A day on it looks again, and now finds some (its questions were looked up, sites marked).
    seedBrand(A);
    const day = at + DAY;
    expect(await suggestInSpareTime([brand("ten_A")], day + 40_000, tickAt(day))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    expect((await readPressSignals(A, { db }))!.suggestions.map((s) => s.site)).toEqual(["health-desk.example", "move-better.example"]);
    // With some found, a day is no reason any more: a week.
    const twoDays = at + 2 * DAY;
    expect(await suggestInSpareTime([brand("ten_A")], twoDays + 40_000, tickAt(twoDays))).toEqual({ looked: 1, suggested: 0, failed: 0 });
    const week = day + 7 * DAY;
    expect(await suggestInSpareTime([brand("ten_A")], week + 40_000, tickAt(week))).toEqual({ looked: 1, suggested: 1, failed: 0 });
  });

  it("keeps the retry of a short run a change started mid-week", async () => {
    const at = turnOf("ten_A");
    seedBrand(A);
    await suggestInSpareTime([brand("ten_A")], at + 40_000, tickAt(at));
    // Two days on it connects AI answers, and the first read fails.
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    live.mockImplementation(failLive);
    const next = at + 2 * DAY;
    expect(await suggestInSpareTime([brand("ten_A")], next + 40_000, tickAt(next))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    const short = (await readPressSignals(A, { db }))!;
    expect(short).toMatchObject({ computedAt: iso(at), retryAt: iso(next + DAY), retries: 1 });
    expect(short.sourcesKey).toBe(await readSourcesKey(A, deps));
    // Its turns before the retry's time: nothing, and no sources read.
    const waiting = next + DAY - 15 * TICK;
    const calls = db.collectionCalls("data_connections");
    expect(await suggestInSpareTime([brand("ten_A")], waiting + 40_000, tickAt(waiting))).toEqual({ looked: 1, suggested: 0, failed: 0 });
    expect(db.collectionCalls("data_connections")).toBe(calls);
    // At the retry's time it is read in full.
    live.mockImplementation(async () => ({ ok: true as const, status: 200 as const, value: answer([citedRow("https://www.physio-today.example/a", 6)]) }));
    const retry = next + DAY;
    expect(await suggestInSpareTime([brand("ten_A")], retry + 40_000, tickAt(retry))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    expect(await readPressSignals(A, { db })).toMatchObject({ computedAt: iso(retry), retryAt: null, retries: 0, suggestions: [{ site: "physio-today.example" }, {}, {}] });
  });

  it("reads no sources for a record saved before the key was kept, then keeps one from its next run", async () => {
    const at = turnOf("ten_A");
    seedBrand(A);
    await seedConnection(db, A, "dcn_aaaaaaaaaaaaaaaaaaaa", PLANNING);
    db.seed("press_signals", "ps_ten_A", { tenantId: "ten_A", suggestions: found, dismissed: [], computedAt: iso(at - 2 * DAY), retries: 0, updatedAt: iso(at - 2 * DAY) });
    const calls = { connections: db.collectionCalls("data_connections"), strategy: db.collectionCalls("brand_strategy") };
    expect(await suggestInSpareTime([brand("ten_A")], at + 40_000, tickAt(at))).toEqual({ looked: 1, suggested: 0, failed: 0 });
    expect({ connections: db.collectionCalls("data_connections"), strategy: db.collectionCalls("brand_strategy") }).toEqual(calls);
    // Its weekly run keeps a key, and from then on a change is noticed.
    const week = at + 5 * DAY;
    expect(await suggestInSpareTime([brand("ten_A")], week + 40_000, tickAt(week))).toEqual({ looked: 1, suggested: 1, failed: 0 });
    expect((await readPressSignals(A, { db }))!.sourcesKey).toBe(await readSourcesKey(A, deps));
  });
});

describe("saving keeps a dismissed site out even when it is dismissed while the week is worked out", () => {
  it("drops it inside the write", async () => {
    await dismissSuggestion(A, "health-desk.example", { db, now: () => new Date(NOW) });
    const kept = await saveSuggestions(A, [{ site: "health-desk.example", name: "Health Desk", address: "https://health-desk.example", evidence: [{ kind: "google", count: 3, text: "x" }], score: 3000 }], { db });
    expect(kept).toEqual([]);
  });
});
