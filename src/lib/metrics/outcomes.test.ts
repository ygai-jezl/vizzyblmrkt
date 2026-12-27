import { describe, expect, it } from "vitest";
import { allConnectors } from "@/lib/connectors/catalog";
import { parseManifest, type ConnectorManifestInput } from "@/lib/connectors/manifest";
import { testMcpManifest } from "@/lib/connectors/testing/mcpServer";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { ConnectionGrant } from "@/lib/types/dataConnection";
import { MEANINGS, type MeaningKey } from "./meanings";
import { OUTCOME_KINDS, OUTCOME_WORDS, OUTCOMES, connectHref, coverageFor, givesSource, outcomeCoverage, type CoverageConnection, type CoverageTable, type KindCoverage } from "./outcomes";

// The kinds of result and what measures each, from every connector this build knows. Connections
// are made up; no provider is called.
const CATALOG = allConnectors();
const SHARED: ConnectionGrant[] = [
  { to: "members", can: "read" },
  { to: "agent:vizzy", can: "read" },
];
let n = 0;
const conn = (connectorId: string, over: Partial<CoverageConnection> = {}): CoverageConnection => ({
  id: `dcn_${String(++n).padStart(20, "a")}`,
  connectorId,
  status: "connected",
  account: "example.com",
  grants: SHARED,
  createdAt: `2026-10-0${Math.min(9, n)}T10:00:00.000Z`,
  health: { state: "ok" },
  ...over,
});
const of = (list: KindCoverage[], kind: string) => list.find((c) => c.kind === kind)!;

describe("the kinds of result", () => {
  it("names numbers that exist, and each kind has at least one connector in this build that can give it", () => {
    for (const kind of OUTCOME_KINDS) {
      const o = OUTCOMES[kind];
      for (const s of o.sources) for (const k of s.measures) expect(Object.keys(MEANINGS), k).toContain(k);
      expect(o.sources.some((s) => CATALOG.some((m) => givesSource(m, s))), kind).toBe(true);
    }
  });

  it("measures visits by an article's own sessions first, and Cloudflare's whole site visits only as a site total", () => {
    expect(OUTCOMES.visits.sources.map((s) => [s.measures[0], s.siteOnly])).toEqual([
      ["ga4Sessions", false],
      ["cfVisits", true],
    ]);
  });

  it("keeps its words to house style", () => {
    const lines = [
      ...OUTCOME_KINDS.flatMap((k) => [OUTCOMES[k].label, OUTCOMES[k].column, OUTCOMES[k].tells, OUTCOMES[k].noun]),
      OUTCOME_WORDS.lead,
      OUTCOME_WORDS.builtInOnly,
      ...outcomeCoverage([], CATALOG).map((c) => (c.state === "measured" ? OUTCOME_WORDS.measured(c) : OUTCOME_WORDS.missing(c))),
    ];
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("outcomeCoverage", () => {
  it("with no connections, says for each kind what this build could connect, each linked to its Connect page", () => {
    const c = outcomeCoverage([], CATALOG);
    expect(c.map((x) => [x.kind, x.state])).toEqual(OUTCOME_KINDS.map((k) => [k, "not_connected"]));
    expect(of(c, "search")).toEqual({ kind: "search", state: "not_connected", could: [{ connectorId: "search-console", name: "Google Search Console", href: "/admin/account/connections/search-console", siteOnly: false }] });
    expect(of(c, "visits")).toMatchObject({
      could: [
        { connectorId: "google-analytics", siteOnly: false },
        { connectorId: "cloudflare", siteOnly: true, href: connectHref("cloudflare") },
      ],
    });
    expect(OUTCOME_WORDS.missing(of(c, "key_actions") as Exclude<KindCoverage, { state: "measured" }>)).toBe("Connect Google Analytics 4 to see which focus situations bring sign-ups.");
    expect(OUTCOME_WORDS.missing(of(c, "visits") as Exclude<KindCoverage, { state: "measured" }>)).toBe("Connect Google Analytics 4 to see which focus situations bring visits.");
  });

  it("offers only the connectors this build offers", () => {
    const c = outcomeCoverage([], CATALOG.filter((m) => m.id === "cloudflare"));
    expect(of(c, "visits")).toMatchObject({ state: "not_connected", could: [{ connectorId: "cloudflare", siteOnly: true }] });
    expect(OUTCOME_WORDS.missing(of(c, "visits") as Exclude<KindCoverage, { state: "measured" }>)).toBe("Connect Cloudflare to see visits for your whole site.");
    expect(of(c, "search")).toEqual({ kind: "search", state: "not_connected", could: [] });
    expect(OUTCOME_WORDS.missing(of(c, "search") as Exclude<KindCoverage, { state: "measured" }>)).toBe("Nothing in this copy of YouGrow measures clicks from search yet.");
    // A connection to a connector that isn't offered counts for nothing.
    expect(of(outcomeCoverage([conn("search-console")], CATALOG.filter((m) => m.id === "cloudflare")), "search").state).toBe("not_connected");
  });

  it("with one connection, measures what it gives and nothing else", () => {
    const sc = conn("search-console");
    const c = outcomeCoverage([sc], CATALOG);
    expect(of(c, "search")).toEqual({ kind: "search", state: "measured", connectionId: sc.id, connectorId: "search-console", connector: "Google Search Console", measure: "searchClicks", siteOnly: false, alsoConnected: [] });
    expect(of(c, "visits").state).toBe("not_connected");
    expect(OUTCOME_WORDS.measured(of(c, "search") as Extract<KindCoverage, { state: "measured" }>)).toBe("Found in search (Google Search Console)");
  });

  it("with several for one kind, takes the first by order of meanings, then the one matching the most article pages, and lists the rest", () => {
    const cf = conn("cloudflare", { createdAt: "2026-01-01T00:00:00.000Z" });
    const ga1 = conn("google-analytics", { createdAt: "2026-02-01T00:00:00.000Z" });
    const ga2 = conn("google-analytics", { createdAt: "2026-03-01T00:00:00.000Z" });
    // Sessions come before Cloudflare's visits, however old the Cloudflare connection is.
    const first = of(outcomeCoverage([cf, ga1, ga2], CATALOG), "visits");
    expect(first).toMatchObject({ state: "measured", connectionId: ga1.id, measure: "ga4Sessions", siteOnly: false });
    expect(first.state === "measured" && first.alsoConnected.map((x) => x.connectionId)).toEqual([ga2.id, cf.id]);
    // The newer property matched more of the brand's articles: it is the one read.
    const busier = of(outcomeCoverage([cf, ga1, ga2], CATALOG, { matched: { [ga1.id]: 2, [ga2.id]: 9 } }), "visits");
    expect(busier).toMatchObject({ connectionId: ga2.id });
    // Only Cloudflare: a site total.
    const site = of(outcomeCoverage([cf], CATALOG), "visits");
    expect(site).toMatchObject({ state: "measured", connectionId: cf.id, measure: "cfVisits", siteOnly: true });
    expect(OUTCOME_WORDS.measured(site as Extract<KindCoverage, { state: "measured" }>)).toBe("Visits (Cloudflare, whole site only)");
    // Key actions come only from Analytics.
    expect(of(outcomeCoverage([cf], CATALOG), "key_actions").state).toBe("not_connected");
  });

  it("says when a connection isn't shared with the team and Vizzy, linking to it", () => {
    const ga = conn("google-analytics", { grants: [{ to: "members", can: "read" }] });
    const c = of(outcomeCoverage([ga], CATALOG), "key_actions");
    expect(c).toEqual({ kind: "key_actions", state: "not_shared", connectionId: ga.id, connectorId: "google-analytics", connector: "Google Analytics 4", href: `/admin/account/connections/connected?c=${ga.id}` });
    expect(OUTCOME_WORDS.missing(c as Exclude<KindCoverage, { state: "measured" }>)).toBe("Share Google Analytics 4 with your team and Vizzy to see which focus situations bring sign-ups.");
    // A shared Cloudflare still measures visits, for the whole site.
    expect(of(outcomeCoverage([ga, conn("cloudflare")], CATALOG), "visits")).toMatchObject({ state: "measured", connectorId: "cloudflare" });
  });

  it("says when the read failed or the connection is broken, and falls to the next source that works", () => {
    const vz = conn("vizzybl");
    const failed = of(outcomeCoverage([vz], CATALOG, { failed: [vz.id] }), "ai_answers");
    expect(failed).toMatchObject({ state: "failed", connectionId: vz.id, connector: "Vizzybl", href: `/admin/account/connections/connected?c=${vz.id}` });
    expect(of(outcomeCoverage([{ ...vz, health: { state: "broken" } }], CATALOG), "ai_answers").state).toBe("failed");
    const ga = conn("google-analytics");
    const cf = conn("cloudflare");
    expect(of(outcomeCoverage([ga, cf], CATALOG, { failed: [ga.id] }), "visits")).toMatchObject({ state: "measured", connectionId: cf.id, siteOnly: true });
  });

  it("leaves out connections that aren't connected or have no account yet", () => {
    const c = outcomeCoverage([conn("search-console", { status: "disconnected" }), conn("search-console", { account: "" })], CATALOG);
    expect(of(c, "search").state).toBe("not_connected");
  });
});

describe("coverageFor, the same coverage for any table of kinds", () => {
  /** A made-up payments tool that declares revenue: no deck or coverage code names it. */
  const payments = parseManifest({
    ...(testMcpManifest as unknown as ConnectorManifestInput),
    id: "acme-payments",
    name: "Acme Payments",
    switch: "CONNECTOR_ACME_PAYMENTS_ENABLED",
    category: "shop",
    produces: [
      {
        stream: "revenue",
        description: "Made-up revenue a day.",
        shape: "numbers",
        keys: ["day", "currency"],
        measures: ["mrr", "payingCustomers", "monthlyRevenue"],
        joins: { day: "day" },
        lagDays: 0,
        timeZone: "UTC",
        personal: false,
        liveBy: ["day"],
        mcp: { tool: "revenue", fill: { startDate: "from", endDate: "to" }, rows: "data", keys: { day: "date", currency: "currency" }, measures: { mrr: "mrr", payingCustomers: "customers", monthlyRevenue: "revenue" }, currency: "currency" },
      },
    ],
    uses: ["vizzy.read", "signals.revenue"],
    hooks: { live: "mcp.live" },
  });
  const REVENUE = {
    recurring_revenue: { sources: [{ use: "signals.revenue", measures: ["mrr", "payingCustomers"], by: "day", siteOnly: false }] },
    visits: OUTCOMES.visits,
  } as const satisfies CoverageTable<string>;

  it("gives How it went's coverage for OUTCOMES, kind by kind in OUTCOME_KINDS order", () => {
    expect(Object.keys(OUTCOMES)).toEqual([...OUTCOME_KINDS]);
    const ga = conn("google-analytics", { grants: [{ to: "members", can: "read" }] });
    const sc = conn("search-console");
    const cf = conn("cloudflare");
    const ga2 = conn("google-analytics", { health: { state: "broken" } });
    for (const opts of [{}, { failed: [sc.id] }, { matched: { [sc.id]: 3 } }]) {
      for (const list of [[], [sc], [ga, cf], [ga, sc, cf, ga2]]) {
        const c = coverageFor(OUTCOMES, list, CATALOG, opts);
        expect(c).toEqual(outcomeCoverage(list, CATALOG, opts));
        expect(c.map((x) => x.kind)).toEqual([...OUTCOME_KINDS]);
      }
    }
  });

  it("reads a table's own kinds, in its key order", () => {
    const c = coverageFor(REVENUE, [conn("cloudflare")], CATALOG);
    expect(c.map((x) => [x.kind, x.state])).toEqual([
      ["recurring_revenue", "not_connected"],
      ["visits", "measured"],
    ]);
    // ChartMogul gives both numbers in one read; Stripe gives each in a read of its own, so it isn't named.
    expect(c[0]).toEqual({ kind: "recurring_revenue", state: "not_connected", could: [{ connectorId: "chartmogul", name: "ChartMogul", href: connectHref("chartmogul"), siteOnly: false }] });
  });

  it("takes a connection whose calls work before one that is paused or failing, and that one when it is the only one", () => {
    const catalog = [payments];
    const old = conn("acme-payments", { createdAt: "2026-01-01T00:00:00.000Z" });
    const newer = conn("acme-payments", { createdAt: "2026-02-01T00:00:00.000Z" });
    const picked = (list: CoverageConnection[], prefer?: string) => {
      const c = coverageFor(REVENUE, list, catalog, prefer ? { prefer: { recurring_revenue: prefer } } : {})[0]!;
      return c.state === "measured" ? c.connectionId : c.state;
    };
    expect(picked([old, newer])).toBe(old.id);
    expect(picked([{ ...old, working: false }, newer])).toBe(newer.id);
    expect(picked([{ ...old, working: false }])).toBe(old.id);
    // The one a number is already shown from stays, while it works.
    expect(picked([old, newer], newer.id)).toBe(newer.id);
    expect(picked([old, { ...newer, working: false }], newer.id)).toBe(old.id);
    // Never one that isn't shared, nor one that isn't there.
    expect(picked([old, { ...newer, grants: [{ to: "members", can: "read" }] }], newer.id)).toBe(old.id);
    expect(picked([old, newer], "dcn_gonegonegonegonegone")).toBe(old.id);
  });

  it("lets a connector that declares a kind of data plug in, with no change to the table", () => {
    const catalog = [...CATALOG.filter((m) => m.id !== "chartmogul"), payments];
    expect(coverageFor(REVENUE, [], catalog)[0]).toEqual({
      kind: "recurring_revenue",
      state: "not_connected",
      could: [{ connectorId: "acme-payments", name: "Acme Payments", href: connectHref("acme-payments"), siteOnly: false }],
    });
    const closed = conn("acme-payments", { grants: [{ to: "agent:vizzy", can: "read" }] });
    expect(coverageFor(REVENUE, [closed], catalog)[0]).toMatchObject({ state: "not_shared", connectionId: closed.id, connector: "Acme Payments" });
    const open = conn("acme-payments");
    expect(coverageFor(REVENUE, [open], catalog)[0]).toMatchObject({ state: "measured", connectionId: open.id, measure: "mrr", siteOnly: false });
    // How it went's kinds never read revenue.
    expect(outcomeCoverage([open], catalog).every((x) => x.state === "not_connected")).toBe(true);
  });

  describe("two tools that give the same number", () => {
    const one = (measure: MeaningKey, by: "day" | "month" = "day") => ({ sources: [{ use: "signals.revenue" as const, measures: [measure], by, siteOnly: false }] });
    /** A kind for each number, as a deck's numbers are read: Stripe has a read for each, ChartMogul one for them all. */
    const NUMBERS = {
      mrr: one("mrr"),
      monthlyRevenue: one("monthlyRevenue"),
      payingCustomers: one("payingCustomers"),
      arr: one("arr"),
      customerChurn: one("customerChurn", "month"),
      netRevenueRetention: one("netRevenueRetention", "month"),
    } as const satisfies CoverageTable<string>;
    const early = { createdAt: "2026-10-01T10:00:00.000Z" };
    const late = { createdAt: "2026-10-02T10:00:00.000Z" };
    const picks = (list: CoverageConnection[]) => coverageFor(NUMBERS, list, CATALOG).map((c) => [c.kind, c.state === "measured" ? c.connectionId : c.state]);

    it("take the one whose single read gives the most of them, whichever was connected first, and list the other", () => {
      for (const [forStripe, forChartMogul] of [[early, late], [late, early]]) {
        const stripe = conn("stripe", forStripe);
        const chartmogul = conn("chartmogul", forChartMogul);
        expect(picks([stripe, chartmogul])).toEqual([
          ["mrr", chartmogul.id],
          // Only Stripe gives payments.
          ["monthlyRevenue", stripe.id],
          ["payingCustomers", chartmogul.id],
          ["arr", chartmogul.id],
          ["customerChurn", chartmogul.id],
          ["netRevenueRetention", chartmogul.id],
        ]);
        expect(coverageFor(NUMBERS, [stripe, chartmogul], CATALOG)[0]).toMatchObject({ connector: "ChartMogul", alsoConnected: [{ connectionId: stripe.id, connector: "Stripe" }] });
      }
    });

    it("take what there is when only one is connected or shared", () => {
      const stripe = conn("stripe", early);
      const closed = conn("chartmogul", { ...late, grants: [{ to: "members", can: "read" }] });
      expect(picks([stripe])).toEqual([["mrr", stripe.id], ["monthlyRevenue", stripe.id], ["payingCustomers", stripe.id], ["arr", "not_connected"], ["customerChurn", "not_connected"], ["netRevenueRetention", "not_connected"]]);
      expect(picks([stripe, closed])).toEqual([["mrr", stripe.id], ["monthlyRevenue", stripe.id], ["payingCustomers", stripe.id], ["arr", "not_shared"], ["customerChurn", "not_shared"], ["netRevenueRetention", "not_shared"]]);
    });

    it("take the oldest of two connections of one tool", () => {
      const second = conn("chartmogul", late);
      const first = conn("chartmogul", early);
      expect(picks([second, first]).filter(([kind]) => kind !== "monthlyRevenue").every(([, id]) => id === first.id)).toBe(true);
    });

    it("leave How it went's picks as they were: the oldest tool giving a kind's first source", () => {
      for (const a of CATALOG) {
        for (const b of CATALOG) {
          const first = conn(a.id, early);
          const second = conn(b.id, late);
          for (const c of outcomeCoverage([second, first], CATALOG)) {
            if (c.state !== "measured") continue;
            const source = OUTCOMES[c.kind].sources.find((s) => givesSource(a, s) || givesSource(b, s))!;
            expect(c.connectionId, `${a.id} then ${b.id}: ${c.kind}`).toBe(givesSource(a, source) ? first.id : second.id);
          }
        }
      }
    });
  });
});
