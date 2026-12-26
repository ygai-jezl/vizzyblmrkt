import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { healthyAt } from "@/lib/connectors/health";
import { parseManifest, type ConnectorManifest } from "@/lib/connectors/manifest";
import { testMcpManifest } from "@/lib/connectors/testing/mcpServer";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { availableMeasures, measureReader, resetMeasureCache, type AvailableMeasure, type AvailableState } from "@/lib/metrics/measureReader";
import { bandOf, measureOf, typedOnlyMeasure, type MeasureKey } from "@/lib/metrics/measures";
import type { KindCoverage } from "@/lib/metrics/outcomes";
import { createDataConnection } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { freshCollect, type ConnectionGrant } from "@/lib/types/dataConnection";
import { DECK_SOURCES, EVIDENCE_ITEMS, EVIDENCE_KEYS, EVIDENCE_VERSION, EVIDENCE_WANTS, MENU_MAX, evidenceLabel, kindOf, meetsMonths, menuOf, reachesMonths, resolveEvidence, type BusinessKind, type EvidenceRow } from "./evidence";
import { AMOUNT_NEED, MISSING_SECTION, OUTLINES } from "./outlines";
import { ACME, NOW, block } from "./testing/fixtures";
import { OUTLINE_IDS, RAISE_DOC_LIMITS, type OutlineId } from "./types";
import { MISSING_WORDS } from "./words";

afterEach(() => {
  vi.unstubAllEnvs();
  resetMeasureCache();
});

// ----- Rows as availableMeasures gives them ------------------------------------------------------------

const STRIPE = { connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe", siteOnly: false };

/** One row of what the brand holds: a figure when held, else why not, with a tool's coverage. */
function row(key: MeasureKey, state: AvailableState, over: { value?: number; base?: number; subject?: { id: string; name: string }; why?: AvailableMeasure["value"]["why"]; coverage?: KindCoverage<MeasureKey> } = {}): AvailableMeasure {
  const value = state === "held" ? (over.value ?? 100) : null;
  return {
    key,
    state,
    value: {
      key,
      value,
      grain: "total",
      band: bandOf(over.base ?? value),
      period: null,
      source: { kind: "own" },
      asOf: NOW.toISOString(),
      ...(over.base !== undefined ? { base: over.base } : {}),
      ...(over.subject ? { subject: over.subject } : {}),
      ...(over.why ? { why: over.why } : {}),
    },
    ...(over.coverage ? { coverage: over.coverage } : {}),
  };
}
const notConnected = (key: MeasureKey, could = [STRIPE]): AvailableMeasure => row(key, "not_connected", { coverage: { kind: key, state: "not_connected", could } });
const notShared = (key: MeasureKey, connector: string, connectionId: string): AvailableMeasure =>
  row(key, "not_shared", { coverage: { kind: key, state: "not_shared", connectionId, connectorId: connector.toLowerCase().replace(/\s+/g, "-"), connector, href: `/admin/account/connections/connected?c=${connectionId}` } });
const typedOnly = (keys: MeasureKey[]) => keys.map((k) => row(k, "typed_only", { why: "typed_only" }));

/**
 * Acme, seed: the profile says app; its product is connected, sends last_active_at and keeps the
 * default 14 day clock; invites are on; Search Console is shared and Google Analytics connected but
 * not shared; Stripe is offered but not connected.
 */
const ACME_SEED: AvailableMeasure[] = [
  row("waitlistSignups", "held", { value: 1180 }),
  row("signupGrowth", "held", { value: 24, base: 520 }),
  row("launchSignups", "held", { value: 312, subject: { id: "camp_beta", name: "Acme beta" } }),
  row("waitlistPeople", "held", { value: 980 }),
  row("reachablePeople", "held", { value: 870 }),
  row("siteSignups", "held", { value: 96 }),
  row("activeProductUsers", "held", { value: 188, subject: { id: "pc_acme", name: "Acme app" } }),
  row("activationRate", "held", { value: 41, base: 312, subject: { id: "pc_acme", name: "Acme app" } }),
  row("inviteSignupRate", "held", { value: 38, base: 50 }),
  notShared("ga4Sessions", "Google Analytics", "dcn_ga"),
  row("cfVisits", "not_connected", { coverage: { kind: "cfVisits", state: "not_connected", could: [] } }),
  row("searchClicks", "held", { value: 2140, coverage: { kind: "searchClicks", state: "measured", connectionId: "dcn_gsc", connectorId: "gsc", connector: "Search Console", measure: "searchClicks", siteOnly: false, alsoConnected: [] } }),
  notShared("ga4KeyEvents", "Google Analytics", "dcn_ga"),
  notConnected("mrr"),
  notConnected("monthlyRevenue"),
  notConnected("payingCustomers"),
  // ARR: this copy offers no tool that gives it, so it can only be typed.
  notConnected("arr", []),
  ...typedOnly(["retainedShare", "grossMargin", "netBurn", "runwayMonths", "netProfit12m", "debtRepayments", "cashFlowForecast", "salesForecast"]),
];

/**
 * Fernhill Plants, lender pack: the profile says shop; a sign-up form on its own site; Cloudflare
 * connected but not shared; no product; card payments through Stripe, connected and shared.
 */
const STRIPE_SHARED: KindCoverage<MeasureKey> = { kind: "monthlyRevenue", state: "measured", connectionId: "dcn_stripe", connectorId: "stripe", connector: "Stripe", measure: "monthlyRevenue", siteOnly: false, alsoConnected: [] };
const FERNHILL_LENDER: AvailableMeasure[] = [
  row("waitlistSignups", "held", { value: 1180 }),
  row("signupGrowth", "held", { value: 12, base: 400 }),
  row("waitlistPeople", "held", { value: 1240 }),
  row("reachablePeople", "held", { value: 1100 }),
  row("siteSignups", "held", { value: 1240 }),
  row("activeProductUsers", "not_set_up", { why: "no_product" }),
  row("activationRate", "not_set_up", { why: "no_product" }),
  row("inviteSignupRate", "off", { why: "off" }),
  row("ga4Sessions", "not_connected", { coverage: { kind: "ga4Sessions", state: "not_connected", could: [] } }),
  notShared("cfVisits", "Cloudflare", "dcn_cf"),
  row("searchClicks", "not_connected", { coverage: { kind: "searchClicks", state: "not_connected", could: [] } }),
  row("monthlyRevenue", "readable", { coverage: STRIPE_SHARED }),
  row("mrr", "readable", { coverage: { ...STRIPE_SHARED, kind: "mrr", measure: "mrr" } }),
  row("payingCustomers", "readable", { coverage: { ...STRIPE_SHARED, kind: "payingCustomers", measure: "payingCustomers" } }),
  // ARR: this copy offers no tool that gives it, so it can only be typed.
  notConnected("arr", []),
  ...typedOnly(["retainedShare", "grossMargin", "netBurn", "runwayMonths", "netProfit12m", "debtRepayments", "cashFlowForecast", "salesForecast"]),
];

const states = (rows: EvidenceRow[], section: string) => rows.filter((r) => r.section === section).map((r) => [r.key, r.state, r.priority]);

describe("what investors and lenders look for", () => {
  it("names only slides its outline has, items that exist, and typed last in every item", () => {
    expect(EVIDENCE_VERSION).toBe(1);
    for (const id of OUTLINE_IDS) {
      for (const [section, wants] of Object.entries(EVIDENCE_WANTS[id])) {
        expect(OUTLINES[id].sections, `${id} ${section}`).toContain(section);
        for (const w of wants!) expect(EVIDENCE_KEYS).toContain(w.item);
      }
    }
    for (const item of Object.values(EVIDENCE_ITEMS)) {
      // Typed, when there, is a number's last way in, and a typed only number comes after any YouGrow reads.
      for (const k of item.measures) {
        const from = measureOf(k).from;
        const typed = from.findIndex((f) => "typed" in f);
        if (typed >= 0) expect(typed, k).toBe(from.length - 1);
      }
      const firstTyped = item.measures.findIndex((k) => typedOnlyMeasure(measureOf(k)));
      if (firstTyped >= 0) expect(item.measures.slice(firstTyped).every((k) => typedOnlyMeasure(measureOf(k))), item.key).toBe(true);
    }
  });

  it("expects at most three numbers a slide, and keeps every slide within 4 Needs", () => {
    const kinds: BusinessKind[] = ["app", "shop", "service", "any"];
    for (const id of OUTLINE_IDS) {
      for (const kind of kinds) {
        for (const section of OUTLINES[id].sections) {
          const wants = (EVIDENCE_WANTS[id][section] ?? []).filter((w) => !w.for || w.for.includes(kind));
          const expected = wants.filter((w) => w.expected === true || w.expected === "alone").length;
          expect(expected, `${id} ${kind} ${section}`).toBeLessThanOrEqual(3);
          // With the evidence on, the pack's text Needs for this slide: lender cover and use of funds, an ask's amount.
          const text = (id === "lender_loan" ? (["trading", "borrow", "ownMoney"] as const) : (["market", "raise", "competition", "site"] as const)).filter((k) => MISSING_SECTION[k] === section).length + (AMOUNT_NEED[section] && section !== "ask" && section !== "use_of_funds" ? 1 : 0);
          expect(expected + text, `${id} ${kind} ${section}`).toBeLessThanOrEqual(RAISE_DOC_LIMITS.needs);
        }
      }
    }
  });

  it("speaks in house style, in a lender's words on a lender pack", () => {
    const outlines: OutlineId[] = [...OUTLINE_IDS];
    for (const id of outlines) {
      for (const kind of ["app", "shop", "service", "any"] as const) {
        const ev = resolveEvidence({ outline: id, kind, measures: [] });
        for (const r of ev.rows) {
          for (const words of [r.label, r.ask]) {
            expect(dashesIn(words), words).toEqual([]);
            expect(aiTellsIn(words), words).toEqual([]);
            if (id === "lender_loan") expect(words).not.toMatch(/investor|equity|valuation|round|shares|users|sign-up chart/i);
          }
        }
      }
    }
    expect(evidenceLabel("monthly_revenue", "investor_seed", "shop")).toBe("Sales by month");
    expect(evidenceLabel("recurring_revenue", "investor_seed", "service")).toBe("Retainer income a month");
    expect(evidenceLabel("active_users", "investor_seed", "shop")).toBeNull();
    expect(evidenceLabel("active_users", "investor_seed", "app")).toBe("Active people");
    expect(evidenceLabel("demand", "lender_loan", "shop")).toBe("People who signed up to hear from you");
  });

  it("takes the kind of business from the profile, else a live product, never a repo", () => {
    expect(kindOf({ run: "shop", liveProduct: true })).toBe("shop");
    expect(kindOf({ run: "service", liveProduct: false })).toBe("service");
    expect(kindOf({ run: null, liveProduct: true })).toBe("app");
    expect(kindOf({ run: undefined, liveProduct: false })).toBe("any");
    // Anything else in the answer reads as unanswered.
    expect(kindOf({ run: "software", liveProduct: false })).toBe("any");
  });
});

describe("the worked examples", () => {
  it("Acme, seed: revenue to connect, retention and burn to type, active people, sign-ups, search and invites ready", () => {
    const ev = resolveEvidence({ outline: "investor_seed", kind: "app", measures: ACME_SEED });
    expect(states(ev.rows, "traction")).toEqual([
      ["recurring_revenue", "not_connected", "expected"],
      ["retention", "type_only", "expected"],
      ["monthly_revenue", "not_connected", "helps"],
      ["active_users", "held", "helps"],
      ["paying_customers", "not_connected", "helps"],
      ["demand", "held", "helps"],
    ]);
    const traction = ev.rows.filter((r) => r.section === "traction");
    expect(traction[0]).toMatchObject({ label: "Monthly recurring revenue", ask: "monthly recurring revenue", measure: "mrr", tools: [{ connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe" }] });
    expect(traction[1]!.ask).toBe("the share still using it after 3 months");
    expect(traction[3]!.offered.map((a) => [a.key, a.value.value, a.value.subject?.name])).toEqual([["activeProductUsers", 188, "Acme app"]]);
    expect(traction[5]).toMatchObject({ measure: "waitlistSignups" });
    expect(traction[5]!.offered.map((a) => a.key)).toEqual(["waitlistSignups", "signupGrowth", "launchSignups"]);
    expect(states(ev.rows, "product")).toEqual([
      ["activation", "held", "helps"],
      ["active_users", "held", "helps"],
    ]);
    expect(ev.rows.find((r) => r.key === "activation")!.offered[0]!.value).toMatchObject({ value: 41, base: 312 });
    expect(states(ev.rows, "go_to_market")).toEqual([
      ["visits", "not_shared", "helps"],
      ["search", "held", "helps"],
      ["conversion", "held", "helps"],
      ["audience", "held", "helps"],
    ]);
    expect(ev.rows.find((r) => r.key === "visits")!.connection).toEqual({ connectionId: "dcn_ga", connectorId: "google-analytics", connector: "Google Analytics", href: "/admin/account/connections/connected?c=dcn_ga" });
    expect(ev.rows.find((r) => r.key === "conversion")!.offered[0]!.value).toMatchObject({ value: 38, base: 50 });
    expect(states(ev.rows, "ask")).toEqual([["burn_runway", "type_only", "expected"]]);
    expect(ev.missing.map((r) => [r.section, r.key])).toEqual([
      ["traction", "recurring_revenue"],
      ["traction", "retention"],
      ["ask", "burn_runway"],
    ]);
    expect(ev.alsoHeld.map((a) => a.key)).toContain("siteSignups");
  });

  it("Fernhill Plants, lender pack: 12 months of sales to type though Stripe reads 3, the list ready, and nothing for investors", () => {
    const ev = resolveEvidence({ outline: "lender_loan", kind: "shop", measures: FERNHILL_LENDER });
    expect(states(ev.rows, "sales")).toEqual([
      // Stripe is connected and shared, but reads 3 months: lenders want 12.
      ["monthly_revenue", "type_only", "expected"],
      ["paying_customers", "held", "helps"],
      ["audience", "held", "helps"],
      ["visits", "not_shared", "helps"],
      ["search", "type_only", "helps"],
    ]);
    const sales = ev.rows.filter((r) => r.section === "sales");
    expect(sales[0]).toMatchObject({ label: "Sales by month", ask: "sales for each of the last 12 months", measure: "monthlyRevenue" });
    expect(sales[2]!.offered[0]!.value.value).toBe(1240);
    expect(sales[3]!.connection?.connector).toBe("Cloudflare");
    expect(states(ev.rows, "repayment")).toEqual([
      ["profit", "type_only", "expected"],
      ["debts", "type_only", "expected"],
      ["forecast", "type_only", "expected"],
    ]);
    expect(ev.missing.map((r) => r.ask)).toEqual(["sales for each of the last 12 months", "profit for the last 12 months", "loan repayments each month", "a cash flow forecast for the next 12 months"]);
    // The cover's and use of funds' Needs are words, from the pack.
    expect([MISSING_WORDS.trading, MISSING_WORDS.ownMoney]).toEqual(["when you started trading", "how much of your own money goes in"]);
    expect(ev.alsoHeld.map((a) => a.key)).toContain("waitlistSignups");
    expect(ev.rows.map((r) => r.label).join(" ")).not.toMatch(/investor|users|sign-ups/i);
  });

  it("counts a typed number as typed, and offers people signed up to a product only beside active people it can't count", () => {
    const withMrr = resolveEvidence({ outline: "investor_seed", kind: "app", measures: ACME_SEED, typed: ["mrr", "netBurn"] });
    expect(withMrr.rows.find((r) => r.key === "recurring_revenue")).toMatchObject({ state: "typed", measure: "mrr" });
    expect(withMrr.missing.map((r) => r.key)).toEqual(["retention"]);
    const noDate = ACME_SEED.filter((a) => a.key !== "activeProductUsers").concat([
      row("activeProductUsers", "not_set_up", { why: "no_activity_date", subject: { id: "pc_acme", name: "Acme app" } }),
      row("productUsers", "held", { value: 312, subject: { id: "pc_acme", name: "Acme app" } }),
    ]);
    const ev = resolveEvidence({ outline: "investor_seed", kind: "app", measures: noDate });
    const active = ev.rows.find((r) => r.section === "traction" && r.key === "active_users")!;
    expect(active).toMatchObject({ state: "not_set_up", why: "no_activity_date" });
    expect(active.offered.map((a) => a.key)).toEqual(["productUsers"]);
    expect(ev.alsoHeld.map((a) => a.key)).not.toContain("productUsers");
  });

  it("expects sign-ups on a pre-seed traction slide only when nothing else there is ready", () => {
    const signupsOnly = [row("waitlistSignups", "not_set_up", { why: "nothing" })];
    expect(resolveEvidence({ outline: "investor_pre_seed", kind: "any", measures: signupsOnly }).missing.map((r) => r.key)).toEqual(["demand"]);
    const withRevenue = [...signupsOnly, row("monthlyRevenue", "held", { value: 9200 })];
    const ev = resolveEvidence({ outline: "investor_pre_seed", kind: "any", measures: withRevenue });
    expect(ev.rows.find((r) => r.key === "demand")).toMatchObject({ priority: "helps", state: "not_set_up" });
    expect(ev.missing).toEqual([]);
  });

  it("gives the model a menu of held numbers, slide by slide, once each and at most 16", () => {
    const ev = resolveEvidence({ outline: "investor_seed", kind: "app", measures: ACME_SEED });
    const menu = menuOf(ev);
    expect(menu.length).toBeLessThanOrEqual(MENU_MAX);
    expect(menu.map((l) => [l.ref, l.key, l.section])).toEqual([
      ["N1", "activationRate", "product"],
      ["N2", "activeProductUsers", "product"],
      ["N3", "waitlistSignups", "traction"],
      ["N4", "signupGrowth", "traction"],
      ["N5", "launchSignups", "traction"],
      ["N6", "searchClicks", "go_to_market"],
      ["N7", "inviteSignupRate", "go_to_market"],
      ["N8", "waitlistPeople", "go_to_market"],
      ["N9", "reachablePeople", "go_to_market"],
      ["N10", "siteSignups", "go_to_market"],
    ]);
    expect(menu[1]).toMatchObject({ productId: "pc_acme", subject: "Acme app", band: "hundreds" });
    expect(menu[4]).toMatchObject({ launchId: "camp_beta", subject: "Acme beta" });
    expect(menu[5]).toMatchObject({ connectionId: "dcn_gsc", band: "thousands" });
    // Never a figure.
    expect(JSON.stringify(menu)).not.toMatch(/2140|1180|188\b/);
  });

  it("offers one tool a kind, so visits from two tools never count twice", () => {
    const measured = (key: MeasureKey, connectionId: string, connector: string, value: number) =>
      row(key, "held", { value, coverage: { kind: key, state: "measured", connectionId, connectorId: connector, connector, measure: key, siteOnly: false, alsoConnected: [] } });
    // Google Analytics and Cloudflare both shared: sessions first, as How it went picks.
    const both = [...ACME_SEED.filter((a) => a.key !== "ga4Sessions" && a.key !== "cfVisits"), measured("ga4Sessions", "dcn_ga", "Google Analytics", 1200), measured("cfVisits", "dcn_cf", "Cloudflare", 3400)];
    const ev = resolveEvidence({ outline: "investor_seed", kind: "app", measures: both });
    expect(ev.rows.find((r) => r.key === "visits")).toMatchObject({ state: "held", measure: "ga4Sessions" });
    expect(ev.rows.find((r) => r.key === "visits")!.offered.map((a) => a.key)).toEqual(["ga4Sessions"]);
    const visits = menuOf(ev).filter((l) => l.item === "visits");
    expect(visits.map((l) => [l.key, l.connectionId])).toEqual([["ga4Sessions", "dcn_ga"]]);
    expect(ev.alsoHeld.map((a) => a.key)).not.toContain("cfVisits");
    // Only Cloudflare held: it stands in.
    const cfOnly = resolveEvidence({ outline: "investor_seed", kind: "app", measures: [...ACME_SEED.filter((a) => a.key !== "cfVisits"), measured("cfVisits", "dcn_cf", "Cloudflare", 3400)] });
    expect(cfOnly.rows.find((r) => r.key === "visits")!.offered.map((a) => a.key)).toEqual(["cfVisits"]);
    // YouGrow's own numbers beside a tool's are all offered: invites and key actions both show conversion.
    const conversion = resolveEvidence({ outline: "investor_seed", kind: "app", measures: [...both, measured("ga4KeyEvents", "dcn_ga", "Google Analytics", 90)] });
    expect(conversion.rows.find((r) => r.key === "conversion")!.offered.map((a) => a.key)).toEqual(["inviteSignupRate", "ga4KeyEvents"]);
  });
});

describe("a new connector", () => {
  const made = parseManifest(testMcpManifest);
  const daily = made.produces.find((p) => p.stream === "daily")!;
  /** A made-up payments tool: it declares revenue and nothing else changes. */
  const pay: ConnectorManifest = { ...made, id: "acme-pay", name: "Acme Pay", uses: ["vizzy.read", "signals.revenue"], produces: [{ ...daily, stream: "revenue", measures: ["mrr", "payingCustomers", "monthlyRevenue"] }] };

  async function connect(db: FakeFirestore, grants: ConnectionGrant[]) {
    const at = "2026-11-01T10:00:00.000Z";
    await createDataConnection(
      ACME,
      { id: "dcn_ffffffffffffffffffff", connectorId: pay.id, method: "token_fields", label: "Acme", account: "acme.example", ownerUid: "usr_admin", grants, secrets: {}, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null, collect: freshCollect(at) },
      [{ kind: "connected", by: "usr_admin", at }],
      db,
    );
  }
  const revenue = async (db: FakeFirestore, catalog: ConnectorManifest[]) => {
    const live = vi.fn();
    const measures = await availableMeasures(measureReader(ACME, { db, now: () => NOW, catalog: () => catalog, live }));
    expect(live).not.toHaveBeenCalled();
    return resolveEvidence({ outline: "investor_seed", kind: "app", measures }).rows.find((r) => r.key === "recurring_revenue")!;
  };

  it("reaches every deck by declaring revenue: type only, then connect it, then ready once connected and shared", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    expect(DECK_SOURCES.recurring_revenue.sources.map((s) => [s.use, ...s.measures])).toEqual([["signals.revenue", "mrr"], ["signals.revenue", "arr"]]);
    expect(DECK_SOURCES.burn_runway.sources).toEqual([]);
    const db = new FakeFirestore();
    expect(await revenue(db, [])).toMatchObject({ state: "type_only", measure: "mrr" });
    expect(await revenue(db, [pay])).toMatchObject({ state: "not_connected", tools: [{ connectorId: "acme-pay", name: "Acme Pay", href: "/admin/account/connections/acme-pay" }] });
    await connect(db, [{ to: "members", can: "read" }]);
    expect(await revenue(db, [pay])).toMatchObject({ state: "not_shared", connection: { connectionId: "dcn_ffffffffffffffffffff", connector: "Acme Pay" } });
    const shared = new FakeFirestore();
    await connect(shared, PLANNING);
    const ready = await revenue(shared, [pay]);
    expect(ready).toMatchObject({ state: "held", measure: "mrr" });
    // No figure until a fill reads it: the tool is never called to open a deck.
    expect(ready.offered[0]).toMatchObject({ state: "readable", coverage: { state: "measured", connectionId: "dcn_ffffffffffffffffffff" } });
  });
});

describe("a lender's 12 months from a tool's month rows (CONNECTOR_MONTHS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("counts Stripe for 12 months of sales only with month rows on, and marks the menu line so", () => {
    expect(reachesMonths("monthlyRevenue", 12, false)).toBe(false);
    expect(reachesMonths("monthlyRevenue", 12, true)).toBe(true);
    expect(reachesMonths("monthlyRevenue", 3, false)).toBe(true);
    // A typed only number never reaches more months by a tool's rows.
    expect(reachesMonths("netProfit12m", 12, true)).toBe(false);
    // Off (the default), Fernhill types its 12 months, as before.
    expect(states(resolveEvidence({ outline: "lender_loan", kind: "shop", measures: FERNHILL_LENDER }).rows, "sales")[0]).toEqual(["monthly_revenue", "type_only", "expected"]);
    expect(menuOf(resolveEvidence({ outline: "lender_loan", kind: "shop", measures: FERNHILL_LENDER })).some((l) => l.monthRows)).toBe(false);
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
    const ev = resolveEvidence({ outline: "lender_loan", kind: "shop", measures: FERNHILL_LENDER });
    expect(states(ev.rows, "sales")[0]).toEqual(["monthly_revenue", "held", "expected"]);
    expect(ev.rows.find((r) => r.key === "monthly_revenue")!.offered.map((a) => a.key)).toEqual(["monthlyRevenue"]);
    const line = menuOf(ev).find((l) => l.key === "monthlyRevenue")!;
    expect(line).toMatchObject({ monthRows: true, connectionId: "dcn_stripe" });
    // Own records never get month rows.
    expect(menuOf(ev).find((l) => l.key === "waitlistSignups")?.monthRows).toBeUndefined();
  });
});

describe("a lender's 12 months Need, settled only by a number holding them (CONNECTOR_MONTHS_ENABLED)", () => {
  const sales = (over: Parameters<typeof block>[0] = {}) => block({ id: "mb_sales001", meaning: "monthlyRevenue", grain: "month", weeks: undefined, months: 12, unit: "money", currency: "GBP", ...over });

  it("waits for a number over all 12 months with month rows on, and off settles as it always has", () => {
    const meets = (over: Parameters<typeof block>[0], monthRows = true, evidence = "monthly_revenue") => meetsMonths("lender_loan", "sales", evidence, sales(over), monthRows);
    expect(meets({})).toBe(true);
    expect(meets({ grain: "total" })).toBe(true);
    expect(meets({ months: 3, grain: "total" })).toBe(false);
    expect(meets({ months: 6 })).toBe(false);
    // Inserted and not filled yet: no months known, so not yet.
    expect(meets({ months: undefined, asOf: "", value: null })).toBe(false);
    // Off, any number of the item settles it, as before.
    expect(meets({ months: 3, grain: "total" }, false)).toBe(true);
    // A typed number settles it as before: the person typed what they have.
    expect(meets({ meaning: "typed", about: "monthlyRevenue", months: undefined, source: { kind: "typed" } })).toBe(true);
    // Items and slides with no months wanted, as before.
    expect(meets({ months: 3 }, true, "paying_customers")).toBe(true);
    expect(meets({ months: 3 }, true, "not_an_item")).toBe(true);
    expect(meetsMonths("investor_seed", "traction", "monthly_revenue", sales({ months: 3 }), true)).toBe(true);
    expect(meetsMonths(undefined, "sales", "monthly_revenue", sales({ months: 3 }), true)).toBe(true);
  });
});

describe("who stays, where this copy has a subscriptions tool (ChartMogul)", () => {
  const CHARTMOGUL = { connectorId: "chartmogul", name: "ChartMogul", href: "/admin/account/connections/chartmogul", siteOnly: false };
  const KEYS = ["customerChurn", "netRevenueRetention"] as const;
  const measured = (key: MeasureKey, connector = "ChartMogul", connectionId = "dcn_chartmogul") =>
    row(key, "readable", { why: "not_kept", coverage: { kind: key, state: "measured", connectionId, connectorId: connector.toLowerCase(), connector, measure: key, siteOnly: false, alsoConnected: [] } });
  const retention = (rows: AvailableMeasure[], kind: BusinessKind = "app", typed: MeasureKey[] = []) =>
    resolveEvidence({ outline: "investor_seed", kind, measures: [...ACME_SEED, ...rows], typed }).rows.find((r) => r.key === "retention")!;

  it("asks for today's share, typed, where no tool here gives it, or months are read nowhere", () => {
    const today = { label: "Still using it after 3 months", ask: "the share still using it after 3 months", state: "type_only", measure: "retainedShare" };
    expect(retention([])).toMatchObject(today);
    expect(retention(KEYS.map((k) => notConnected(k, [])))).toMatchObject(today);
    // CONNECTOR_MONTHS_ENABLED off: no coverage at all.
    expect(retention(KEYS.map((k) => row(k, "off", { why: "off" })))).toMatchObject(today);
    expect(DECK_SOURCES.retention.sources.map((s) => [s.use, s.by, ...s.measures])).toEqual([["signals.revenue", "month", "customerChurn"], ["signals.revenue", "month", "netRevenueRetention"]]);
  });

  it("asks an app to connect one, saying who stays, and never a shop", () => {
    const offered = KEYS.map((k) => notConnected(k, [CHARTMOGUL]));
    const tools = [{ connectorId: "chartmogul", name: "ChartMogul", href: "/admin/account/connections/chartmogul" }];
    expect(retention(offered)).toMatchObject({ label: "People who stay", ask: "how many people stay", state: "not_connected", measure: "customerChurn", tools });
    const shop = retention(offered, "shop");
    expect(shop).toMatchObject({ label: "Customers who came back", ask: "the share of customers who came back", state: "type_only", measure: "retainedShare" });
    expect(shop).not.toHaveProperty("tools");
    // A typed share still answers it.
    expect(retention(offered, "app", ["retainedShare"])).toMatchObject({ state: "typed", measure: "retainedShare" });
    // Lenders aren't asked for it at all.
    expect(resolveEvidence({ outline: "lender_loan", kind: "app", measures: offered }).rows.map((r) => r.key)).not.toContain("retention");
  });

  it("shows both numbers once it is connected and shared, for a shop too, and says so when it isn't shared", () => {
    for (const [kind, label] of [["app", "People who stay"], ["shop", "Customers who stay"]] as const) {
      const r = retention(KEYS.map((k) => measured(k)), kind);
      expect(r, kind).toMatchObject({ label, state: "held", measure: "customerChurn" });
      expect(r.offered.map((a) => a.key)).toEqual([...KEYS]);
      expect(retention(KEYS.map((k) => notShared(k, "ChartMogul", "dcn_chartmogul")), kind), kind).toMatchObject({ label, state: "not_shared", connection: { connectionId: "dcn_chartmogul", connector: "ChartMogul" } });
    }
  });

  it("gives the model every number of the one tool that leads an item, and none of a second tool's", () => {
    const others = ACME_SEED.filter((a) => a.key !== "mrr" && a.key !== "arr");
    const ofLines = (measures: AvailableMeasure[], item: string) => menuOf(resolveEvidence({ outline: "investor_seed", kind: "app", measures })).filter((l) => l.item === item).map((l) => [l.key, l.connectionId]);
    const one = [...others, measured("mrr"), measured("arr"), ...KEYS.map((k) => measured(k))];
    expect(ofLines(one, "recurring_revenue")).toEqual([["mrr", "dcn_chartmogul"], ["arr", "dcn_chartmogul"]]);
    expect(ofLines(one, "retention")).toEqual([["customerChurn", "dcn_chartmogul"], ["netRevenueRetention", "dcn_chartmogul"]]);
    // Recurring revenue from one tool and ARR from another would count the same customers twice.
    const two = [...others, measured("mrr", "Stripe", "dcn_stripe"), measured("arr")];
    expect(ofLines(two, "recurring_revenue")).toEqual([["mrr", "dcn_stripe"]]);
    expect(resolveEvidence({ outline: "investor_seed", kind: "app", measures: two }).alsoHeld.map((a) => a.key)).not.toContain("arr");
  });
});
