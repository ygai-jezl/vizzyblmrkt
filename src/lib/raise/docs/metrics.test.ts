import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { TenantCollection, createDataConnection } from "@/lib/tenant";
import { healthyAt } from "@/lib/connectors/health";
import type { LiveAnswer } from "@/lib/connectors/live";
import { parseManifest, type ConnectorManifest } from "@/lib/connectors/manifest";
import { testMcpManifest } from "@/lib/connectors/testing/mcpServer";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { resetMeasureCache } from "@/lib/metrics/measureReader";
import { freshCollect } from "@/lib/types/dataConnection";
import { BLOCK_SHORT, CHANGE_WARNINGS, MONEY_WORDS } from "./words";
import { agentInsightsSummary } from "@/lib/insights/agentApi";
import { deckCurrency, deckTools, fillBlock, metricReader, numberOptions, refreshBlocks, requestOf, sameRequest, sameTyped, typedBlock, type MetricDeps } from "./metrics";
import { ACME, FERNHILL, NOW, block, slide, weeksOf } from "./testing/fixtures";
import { CHARTMOGUL_CONNECTION, besideStripe, chartmogulCatalog, chartmogulLive, disconnected, madeUpChartMogul, seedChartMogul, type MadeUpChartMogul } from "@/lib/connectors/testing/chartmogul";
import { STRIPE_CONNECTION, seedStripe, stripeCatalog, stripeLive } from "@/lib/connectors/testing/stripeMonths";
import { buildSlide, outlineSlide, type ModelSlide } from "./draft";
import { outlineFor } from "./outlines";
import type { RaisePack } from "./pack";
import { rewritten, type TextCtx } from "./rewrite";
import type { Currency } from "./types";

const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sign-up blocks", () => {
  let db: FakeFirestore;
  beforeEach(() => {
    db = new FakeFirestore();
    // 9 sign-ups over the last 12 weeks, 1 outside them, and another brand's.
    for (const [i, d] of [1, 2, 3, 10, 11, 20, 40, 60, 80, 100].entries()) db.seed("signups", `s${i}`, { tenantId: "ten_acme", campaignId: "camp_spring", status: "verified_active", createdAt: ago(d) });
    db.seed("signups", "other", { tenantId: "ten_other", campaignId: "x", status: "verified_active", createdAt: ago(1) });
    // Removed sign-ups: one of this brand's, in the last week, and another brand's.
    db.seed("signups", "gone", { tenantId: "ten_acme", campaignId: "camp_spring", status: "deleted", createdAt: ago(2) });
    db.seed("signups", "other_gone", { tenantId: "ten_other", campaignId: "x", status: "deleted", createdAt: ago(2) });
  });

  it("read Insights' weeks and get_insights_summary's clock, with removed sign-ups left out", async () => {
    const reader = metricReader(ACME, { db, now: () => NOW });
    const total = await fillBlock(reader, { meaning: "waitlistSignups", grain: "total", weeks: 12 });
    const weekly = await fillBlock(reader, { meaning: "waitlistSignups", grain: "week", weeks: 12 });
    const summary = (await agentInsightsSummary(ACME, { lifecycle: false, invites: false, now: NOW }, db)).body as { signups: { weekly: Array<{ weekStart: string; signups: number }> } };
    // Insights still counts the removed one; the deck doesn't.
    expect(summary.signups.weekly.reduce((n, w) => n + w.signups, 0)).toBe(10);
    expect(total.block).toMatchObject({ meaning: "waitlistSignups", value: 9, display: "9", periodWords: "12 weeks to 26 Nov", source: { kind: "insights" }, asOf: NOW.toISOString() });
    const lessRemoved = summary.signups.weekly.map((w, i, all) => ({ ...w, signups: i === all.length - 1 ? w.signups - 1 : w.signups }));
    expect(weekly.block.series!.map((p) => ({ weekStart: p.start, signups: p.value }))).toEqual(lessRemoved);
    expect(weekly.block.name).toBe("Sign-ups a week");
    expect(total.need).toBeNull();
  });

  it("give a week whose removed count fails as no data, never a guess", async () => {
    const counted = vi.spyOn(TenantCollection.prototype, "count");
    counted.mockImplementation((async (where?: unknown) => {
      if (JSON.stringify(where).includes("deleted")) throw new Error("index building");
      return 3;
    }) as never);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const reader = metricReader(ACME, { db, now: () => NOW });
    const f = await fillBlock(reader, { meaning: "waitlistSignups", grain: "total" });
    expect(f.block.value).toBeNull();
    expect(f.need).toBe("a number that shows demand");
  });

  it("work growth out from the two halves of the weeks, only on a first half of at least 10", async () => {
    const reader = metricReader(ACME, { now: () => NOW, weekly: async () => weeksOf([1, 1, 1, 1, 1, 5, 2, 2, 2, 2, 2, 2]) });
    const g = await fillBlock(reader, { meaning: "signupGrowth", grain: "total" });
    expect(g.block).toMatchObject({ value: 20, unit: "percent", display: "+20%", name: "Sign-up growth" });
    const four = await fillBlock(reader, { meaning: "waitlistSignups", grain: "total", weeks: 4 });
    expect(four.block).toMatchObject({ value: 8, weeks: 4, periodWords: "4 weeks to 26 Nov" });
    // 2 then 10 would show "+400%": too small a base, so no growth at all.
    const tiny = metricReader(ACME, { now: () => NOW, weekly: async () => weeksOf([0, 0, 1, 0, 1, 0, 2, 2, 2, 2, 1, 1]) });
    expect((await fillBlock(tiny, { meaning: "signupGrowth", grain: "total" })).block.value).toBeNull();
    expect((await numberOptions(tiny)).growth.hasData).toBe(false);
    expect((await numberOptions(reader)).growth.hasData).toBe(true);
  });

  it("give null and a need with no sign-ups or a failed read, never 0", async () => {
    for (const weeks of [weeksOf(Array(12).fill(0)), weeksOf([...Array(11).fill(3), null]), []]) {
      const reader = metricReader(ACME, { now: () => NOW, weekly: async () => weeks });
      const f = await fillBlock(reader, { meaning: "waitlistSignups", grain: "week" });
      expect(f.block.value).toBeNull();
      expect(f.block.display).toBe("");
      expect(f.block.series).toBeUndefined();
      expect(f.need).toBe("a number that shows demand");
      expect((await fillBlock(reader, { meaning: "signupGrowth", grain: "total" })).block.value).toBeNull();
    }
    const zeroFirst = metricReader(ACME, { now: () => NOW, weekly: async () => weeksOf([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]) });
    expect((await fillBlock(zeroFirst, { meaning: "signupGrowth", grain: "total" })).block.value).toBeNull();
    expect(await numberOptions(zeroFirst)).toEqual({ waitlist: { weeks: 12, hasData: true, band: "under_10", trend: "too_few" }, growth: { hasData: false }, launches: null });
  });
});

describe("people on a launch", () => {
  let db: FakeFirestore;
  beforeEach(() => {
    db = new FakeFirestore();
    db.seed("campaigns", "camp_spring", { tenantId: "ten_acme", waitlistName: "Spring launch" });
    db.seed("contacts", "c1", { tenantId: "ten_acme", memberOf: ["all", "launch:camp_spring"] });
    db.seed("contacts", "c2", { tenantId: "ten_acme", memberOf: ["all", "launch:camp_spring"] });
    // An investor in People, on no launch: never counted.
    db.seed("contacts", "c3", { tenantId: "ten_acme", memberOf: ["all"] });
  });

  it("are off without the one People list", async () => {
    const reader = metricReader(ACME, { db, now: () => NOW });
    const f = await fillBlock(reader, { meaning: "launchSignups", grain: "total", launchId: "camp_spring" });
    expect(f.block.value).toBeNull();
    expect(f.warning).toMatch(/one People list/);
    expect((await numberOptions(reader)).launches).toBeNull();
  });

  it("count one launch's people, and nothing reads the People total", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    const counted = vi.spyOn(TenantCollection.prototype, "count");
    const reader = metricReader(ACME, { db, now: () => NOW });
    const f = await fillBlock(reader, { meaning: "launchSignups", grain: "total", launchId: "camp_spring" });
    // A count as of the day it was read, so the words never call it weekly or a total.
    expect(f.block).toMatchObject({ value: 2, name: "People on Spring launch", source: { kind: "audience" }, launchId: "camp_spring", periodWords: "as of 26 Nov" });
    expect((await numberOptions(reader)).launches).toEqual([{ id: "camp_spring", name: "Spring launch", band: "under_10" }]);
    for (const [where] of counted.mock.calls) expect(JSON.stringify(where)).not.toContain('"all"');
    expect((await fillBlock(reader, { meaning: "launchSignups", grain: "total", launchId: "camp_none" })).block.value).toBeNull();
  });
});

describe("typed blocks", () => {
  it("stamp who typed them and when, and say the same thing back", () => {
    const b = typedBlock({ name: "Monthly sales", value: 14200, unit: "money", per: "month", from: "your till" }, { typedBy: "usr_fern" }, NOW);
    expect(b).toMatchObject({ meaning: "typed", grain: "total", value: 14200, currency: "GBP", display: "£14,200 a month", source: { kind: "typed", from: "your till", typedBy: "usr_fern" }, asOf: NOW.toISOString() });
    expect(sameTyped(b, { name: "Monthly sales", value: 14200, unit: "money", per: "month", from: "your till" })).toBe(true);
    expect(sameTyped(b, { name: "Monthly sales", value: 14300, unit: "money", per: "month", from: "your till" })).toBe(false);
    const said = typedBlock({ name: "MRR", value: 6200, unit: "money", currency: "USD" }, { typedBy: "vizzy", saidInChat: true, quote: "our MRR is $6,200" }, NOW);
    expect(said.source).toEqual({ kind: "typed", typedBy: "vizzy", saidInChat: true, quote: "our MRR is $6,200" });
    const series = typedBlock({ name: "Sales", value: 3, unit: "count", series: [{ label: "Jan", value: 1 }, { label: "Feb", value: 2 }] }, { typedBy: "usr_fern" }, NOW);
    expect(series.grain).toBe("month");
  });
});

describe("refreshing numbers", () => {
  it("fills server blocks again, leaves typed ones, and lists only what moved", async () => {
    const old = block({ id: "mb_aaaaaaaa", value: 8, display: "8", asOf: "2026-11-01T00:00:00.000Z" });
    const typed = block({ id: "mb_tttttttt", meaning: "typed", value: 5, display: "5", source: { kind: "typed", typedBy: "usr_admin" } });
    const reader = metricReader(ACME, { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(1)) });
    const { slides, changed } = await refreshBlocks(reader, [slide({ blocks: [old, typed] })]);
    expect(changed).toEqual([{ slideN: 1, name: "sign-ups", from: "8", to: "12" }]);
    expect(slides[0]!.blocks[0]).toMatchObject({ id: "mb_aaaaaaaa", value: 12, asOf: NOW.toISOString() });
    expect(slides[0]!.blocks[1]).toBe(typed);
    const again = await refreshBlocks(reader, slides);
    expect(again.changed).toEqual([]);
    expect(sameRequest(old, { meaning: "waitlistSignups", grain: "total" })).toBe(true);
    expect(sameRequest(old, { meaning: "waitlistSignups", grain: "total", weeks: 4 })).toBe(false);
  });
});

describe("real numbers (RAISE_NUMBERS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const people = () => block({ id: "mb_people01", meaning: "waitlistPeople", name: "People on your list", value: 40, display: "40", weeks: undefined, noun: "people", periodWords: "as of 26 Nov", source: { kind: "audience" } });
  const visits = () =>
    block({ id: "mb_visits01", meaning: "ga4Sessions", name: "Visits to your website", value: 2140, display: "2,140", weeks: undefined, days: 28, noun: "visits", connectionId: "dcn_ga", periodWords: "28 days to 24 Nov", source: { kind: "connected", connector: "Google Analytics" } });

  it("fill again only S1's three while off, and any registry number with its window and connection while on", () => {
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    expect(requestOf(block())).toEqual({ id: "mb_aaaaaaaa", meaning: "waitlistSignups", grain: "total", weeks: 12 });
    expect(requestOf(people())).toBeNull();
    expect(requestOf(block({ grain: "month", months: 3, weeks: undefined }))).toBeNull();
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "true");
    expect(requestOf(people())).toEqual({ id: "mb_people01", meaning: "waitlistPeople", grain: "total" });
    expect(requestOf(visits())).toEqual({ id: "mb_visits01", meaning: "ga4Sessions", grain: "total", days: 28, connectionId: "dcn_ga" });
    // A request that leaves the window or connection out is the stored block's own.
    expect(sameRequest(visits(), { meaning: "ga4Sessions", grain: "total" })).toBe(true);
    expect(sameRequest(visits(), { meaning: "ga4Sessions", grain: "total", days: 90 })).toBe(false);
    expect(sameRequest(visits(), { meaning: "ga4Sessions", grain: "total", connectionId: "dcn_other" })).toBe(false);
  });

  it("keep a tool's figure, with a warning, when its connection can't be read on a refresh", async () => {
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "true");
    const reader = metricReader(ACME, { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(5)), launches: async () => null });
    const r = await refreshBlocks(reader, [slide({ blocks: [visits()] })]);
    expect(r.slides[0]!.blocks[0]).toEqual(visits());
    expect(r.changed).toEqual([]);
    expect(r.warnings).toEqual(["Google Analytics couldn't be read, so slide 1 keeps its 26 Nov figure."]);
  });

  it("say month reads are off, not that the tool couldn't be read, when a refresh after the switch goes off keeps a figure read by month", async () => {
    for (const k of ["RAISE_KIT_ENABLED", "RAISE_NUMBERS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_MONTHS_ENABLED"]) vi.stubEnv(k, "true");
    const db = new FakeFirestore();
    await seedStripe(FERNHILL, db);
    const LATER = new Date("2026-12-20T10:00:00Z");
    const on = metricReader(FERNHILL, { db, now: () => NOW, catalog: stripeCatalog, live: stripeLive({ now: NOW }) });
    // Sales by month and over 6 months, recurring revenue by month (each read from month rows), and 3 months of sales from days.
    const asks = [
      { meaning: "monthlyRevenue", grain: "month", months: 12 },
      { meaning: "monthlyRevenue", grain: "total", months: 6 },
      { meaning: "mrr", grain: "month", months: 12 },
      { meaning: "monthlyRevenue", grain: "total", months: 3 },
    ] as const;
    const blocks = await Promise.all(asks.map(async (a) => (await fillBlock(on, a)).block));
    expect(blocks.map((b) => b.value === null)).toEqual([false, false, false, false]);
    const deck = [slide({ blocks: [] }), slide({ blocks })];
    // Said once for the slide's three.
    const monthsOff = CHANGE_WARNINGS.keptMonthsOff(2, "26 Nov", true);
    expect(monthsOff).toBe("Reading by month is off here, so slide 2 keeps its 26 Nov figures.");
    // Rolled back: the three read by month keep their figures, saying why; three months read from days again.
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "false");
    const off = await refreshBlocks(metricReader(FERNHILL, { db, now: () => LATER, catalog: stripeCatalog, live: stripeLive({ now: LATER }) }), deck);
    expect(off.warnings).toEqual([monthsOff]);
    expect(off.slides[1]!.blocks.slice(0, 3)).toEqual(blocks.slice(0, 3));
    expect(off.changed.map((c) => [c.slideN, c.from])).toEqual([[2, blocks[3]!.display]]);
    // Stripe really unreadable keeps dev's words, off for the 3 months read from days, and on for every one.
    const down = vi.fn(async () => ({ ok: false as const, error: "unavailable" as const }));
    const offDown = await refreshBlocks(metricReader(FERNHILL, { db, now: () => LATER, catalog: stripeCatalog, live: down as never }), deck);
    expect(offDown.warnings).toEqual([monthsOff, "Stripe couldn't be read, so slide 2 keeps its 26 Nov figure."]);
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
    const onDown = await refreshBlocks(metricReader(FERNHILL, { db, now: () => LATER, catalog: stripeCatalog, live: down as never }), deck);
    expect(onDown.warnings).toEqual(["Stripe couldn't be read, so slide 2 keeps its 26 Nov figures."]);
  });

  it("name a level read by month for its last month, the figure it shows away from a chart, and a flow for its months", async () => {
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "true");
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
    const db = new FakeFirestore();
    await seedStripe(FERNHILL, db);
    const reader = metricReader(FERNHILL, { db, now: () => NOW, catalog: stripeCatalog, live: stripeLive({ now: NOW }) });
    const mrr = (await fillBlock(reader, { meaning: "mrr", grain: "month", months: 12 })).block;
    expect(mrr).toMatchObject({ value: 610, display: "£610", periodWords: "Oct 2026" });
    const customers = (await fillBlock(reader, { meaning: "payingCustomers", grain: "month", months: 12 })).block;
    expect(customers).toMatchObject({ value: 21, periodWords: "Oct 2026" });
    const sales = (await fillBlock(reader, { meaning: "monthlyRevenue", grain: "month", months: 12 })).block;
    expect(sales).toMatchObject({ value: 12 * 1000 + 100 * 66, periodWords: "12 months to Oct 2026" });
  });

  it("type what a number is, its month and none, and say so in its words", () => {
    const mrr = typedBlock({ name: "MRR", value: 6200, unit: "money", currency: "USD", about: "mrr", period: "2026-10", from: "Stripe" }, { typedBy: "usr_admin" }, NOW);
    expect(mrr).toMatchObject({ about: "mrr", period: "2026-10", periodWords: "Oct 2026", display: "$6,200", currency: "USD" });
    expect(mrr.noun).toBeUndefined();
    const profit = typedBlock({ name: "Profit", value: 41000, unit: "money", currency: "GBP", about: "netProfit12m", period: "2026-09" }, { typedBy: "usr_admin" }, NOW);
    expect(profit.periodWords).toBe("12 months to Sep 2026");
    const none = typedBlock({ name: "Loan repayments", value: 300, unit: "money", about: "debtRepayments", none: true }, { typedBy: "usr_admin" }, NOW);
    expect(none).toMatchObject({ value: 0, none: true, display: "None" });
    expect(none.currency).toBeUndefined();
    // none is for loan repayments only.
    expect(typedBlock({ name: "Burn", value: 300, unit: "money", about: "netBurn", none: true }, { typedBy: "usr_admin" }, NOW)).toMatchObject({ value: 300, display: "£300" });
    const months = typedBlock({ name: "Retention", value: 62, unit: "share", about: "retainedShare" }, { typedBy: "usr_admin" }, NOW);
    expect(months).toMatchObject({ display: "62%", noun: "people" });
    expect(sameTyped(mrr, { name: "MRR", value: 6200, unit: "money", currency: "USD", about: "mrr", period: "2026-10", from: "Stripe" })).toBe(true);
    expect(sameTyped(mrr, { name: "MRR", value: 6200, unit: "money", currency: "USD", about: "arr", period: "2026-10", from: "Stripe" })).toBe(false);
    expect(sameTyped(mrr, { name: "MRR", value: 6200, unit: "money", currency: "USD", about: "mrr", period: "2026-09", from: "Stripe" })).toBe(false);
  });

  it("give a month's amount typed with no month the last full month, in UTC, only with the switch on", () => {
    const by = { typedBy: "usr_admin" };
    const mrr = { name: "MRR", value: 6200, unit: "money" as const, currency: "GBP" as const, about: "mrr" as const };
    expect(typedBlock(mrr, by, NOW).period).toBeUndefined();
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "true");
    expect(typedBlock(mrr, by, NOW)).toMatchObject({ period: "2026-10", periodWords: "Oct 2026" });
    // Just after midnight on 1 Dec in UTC, the last full month is November.
    expect(typedBlock(mrr, by, new Date("2026-12-01T00:30:00.000Z")).period).toBe("2026-11");
    expect(typedBlock(mrr, by, new Date("2027-01-15T10:00:00.000Z")).period).toBe("2026-12");
    expect(typedBlock({ ...mrr, about: "netProfit12m", name: "Profit" }, by, NOW).periodWords).toBe("12 months to Oct 2026");
    // A month given stands; none, a count and a number that isn't a month's get none.
    expect(typedBlock({ ...mrr, period: "2026-08" }, by, NOW).period).toBe("2026-08");
    expect(typedBlock({ ...mrr, name: "Loan repayments", about: "debtRepayments", none: true }, by, NOW).period).toBeUndefined();
    expect(typedBlock({ name: "Runway", value: 14, unit: "count", about: "runwayMonths" }, by, NOW).period).toBeUndefined();
    expect(typedBlock({ name: "Raising", value: 250000, unit: "money", currency: "GBP" }, by, NOW).period).toBeUndefined();
  });

  it("say what a share is out of, so a percent of a small base never reads as more", async () => {
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "true");
    vi.stubEnv("INVITES_ENABLED", "true");
    const db = new FakeFirestore();
    for (let i = 0; i < 12; i++) db.seed("invites", `inv_${i}`, { tenantId: "ten_acme", invited: true, signedUp: i < 5 });
    const reader = metricReader(ACME, { db, now: () => NOW, weekly: async () => weeksOf(Array(12).fill(5)), launches: async () => null });
    const f = await fillBlock(reader, { meaning: "inviteSignupRate", grain: "total" });
    expect(f.block).toMatchObject({ value: 42, unit: "share", display: "42%", periodWords: "of 12 people invited, as of 26 Nov" });
  });

  it("take a deck's currency from its last amount", () => {
    expect(deckCurrency([slide({ blocks: [block()] })])).toBeNull();
    const usd = typedBlock({ name: "Raising", value: 250000, unit: "money", currency: "USD" }, { typedBy: "usr_admin" }, NOW);
    const eur = typedBlock({ name: "Burn", value: 18000, unit: "money", currency: "EUR" }, { typedBy: "usr_admin" }, NOW);
    expect(deckCurrency([slide({ blocks: [usd] }), slide({ blocks: [eur, block()] })])).toBe("EUR");
  });
});

describe("money from a tool (RAISE_NUMBERS_ENABLED)", () => {
  const made = parseManifest(testMcpManifest);
  const daily = made.produces.find((p) => p.stream === "daily")!;
  /** A made-up payments tool declaring revenue, its rows naming their currency. */
  const pay: ConnectorManifest = { ...made, id: "acme-pay", name: "Acme Pay", uses: ["vizzy.read", "signals.revenue"], produces: [{ ...daily, stream: "revenue", keys: ["day", "currency"], measures: ["mrr"] }] };
  const answer = (currency: string): LiveAnswer => ({
    connectorId: "acme-pay",
    connector: "Acme Pay",
    stream: "revenue",
    by: "day",
    period: { from: "2026-11-24", to: "2026-11-25", timeZone: "UTC", finalThrough: "2026-11-25", words: "made up" },
    rows: [{ day: "2026-11-24", mrr: 6000, currency }, { day: "2026-11-25", mrr: 6200, currency }],
    totals: null,
    more: false,
    meanings: {},
    notes: [],
    asOf: NOW.toISOString(),
  });
  let db: FakeFirestore;
  beforeEach(async () => {
    db = new FakeFirestore();
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    const at = "2026-11-01T10:00:00.000Z";
    await createDataConnection(
      ACME,
      { id: "dcn_paypaypaypaypaypaypa", connectorId: pay.id, method: "token_fields", label: "Acme", account: "acct_made_up", ownerUid: "usr_admin", grants: PLANNING, secrets: {}, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null, collect: freshCollect(at) },
      [{ kind: "connected", by: "usr_admin", at }],
      db,
    );
  });
  afterEach(() => resetMeasureCache());
  const fill = (currency: string) => {
    const live = vi.fn(async () => ({ ok: true as const, status: 200 as const, value: answer(currency) }));
    return fillBlock(metricReader(ACME, { db, now: () => NOW, catalog: () => [pay], live }), { meaning: "mrr", grain: "total" });
  };

  it("keeps the currency the tool gave, and shows the figure in it", async () => {
    const f = await fill("USD");
    expect(f.block).toMatchObject({ meaning: "mrr", value: 6200, currency: "USD", display: "$6,200", source: { kind: "connected", connector: "Acme Pay" } });
    expect(f.need).toBeNull();
  });

  it("gives no figure in a currency decks don't show, and says which and what to do", async () => {
    const f = await fill("AUD");
    expect(f.block).toMatchObject({ value: null, display: "" });
    expect(f.block.currency).toBeUndefined();
    expect(f.need).toBe(BLOCK_SHORT.mrr);
    expect(f.warning).toBe(MONEY_WORDS.otherCurrency("Acme Pay", BLOCK_SHORT.mrr, "AUD"));
  });

  describe("with RAISE_MORE_CURRENCIES_ENABLED", () => {
    const fillHeld = (currency: string, held: string[]) => {
      const live = vi.fn(async () => ({ ok: true as const, status: 200 as const, value: answer(currency) }));
      return fillBlock(metricReader(ACME, { db, now: () => NOW, catalog: () => [pay], live }), { meaning: "mrr", grain: "total" }, { held: held as never });
    };

    it("shows a tool's Canadian dollars with C$, never converted", async () => {
      vi.stubEnv("RAISE_KIT_ENABLED", "true");
      vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "true");
      const f = await fill("CAD");
      expect(f.block).toMatchObject({ value: 6200, currency: "CAD", display: "C$6,200" });
      expect(f.warning).toBeUndefined();
      const inr = await fill("INR");
      expect(inr.block).toMatchObject({ value: 6200, currency: "INR", display: "₹6,200" });
    });

    it("still gives no figure in a currency none of the eight is, naming them all", async () => {
      vi.stubEnv("RAISE_KIT_ENABLED", "true");
      vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "true");
      const f = await fill("JPY");
      expect(f.block).toMatchObject({ value: null, display: "" });
      expect(f.warning).toBe(MONEY_WORDS.otherCurrencyOf("Acme Pay", BLOCK_SHORT.mrr, "JPY", ["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"]));
      expect(f.warning).toContain("in JPY. Decks show GBP, USD, EUR, CAD, AUD, NZD, INR or SGD for now");
    });

    it("off, a deck already in CAD keeps showing a tool's CAD, and a new one doesn't", async () => {
      vi.stubEnv("RAISE_KIT_ENABLED", "true");
      expect((await fillHeld("CAD", ["CAD"])).block).toMatchObject({ value: 6200, currency: "CAD", display: "C$6,200" });
      const fresh = await fillHeld("CAD", []);
      expect(fresh.block.value).toBeNull();
      expect(fresh.warning).toBe(MONEY_WORDS.otherCurrency("Acme Pay", BLOCK_SHORT.mrr, "CAD"));
    });

    describe("on a slide added or rewritten in a deck already in CAD, off", () => {
      const menuPack = (): RaisePack => ({
        brandName: "Acme",
        parts: { identity: [], customers: [], problem: [], site: [], product: [], edge: [], competition: [], team: [], goal: [] },
        lines: [],
        voice: null,
        numbers: { waitlist: { weeks: 12, hasData: false }, growth: { hasData: false }, launches: null },
        kind: null,
        menu: {
          evidence: { version: 1, outline: "investor_seed", kind: "app", rows: [], missing: [], alsoHeld: [] },
          measures: [],
          lines: [{ ref: "N1", key: "mrr", section: "traction", item: "recurring_revenue", connectionId: "dcn_paypaypaypaypaypaypa", band: "thousands" }],
        },
        authors: [],
        missing: [],
      });
      const ctxOf = (held?: Currency[]): TextCtx => {
        const live = vi.fn(async () => ({ ok: true as const, status: 200 as const, value: answer("CAD") }));
        const reader = metricReader(ACME, { db, now: () => NOW, catalog: () => [pay], live });
        return { outline: outlineFor("investor", "seed"), pack: menuPack(), reader, now: NOW, stage: "seed", ...(held ? { held: new Set(held) } : {}) };
      };
      const model = (): ModelSlide => ({ section: "traction", layout: "big_number", headline: "{{b1}} a month", points: [], compare: null, people: [], notes: "", blocks: [{ key: "b1", ref: "N1", grain: "total", weeks: null, months: null, days: null }], needs: [], sources: [] });

      it("Add slide shows the tool's CAD, as the deck's own numbers do", async () => {
        vi.stubEnv("RAISE_KIT_ENABLED", "true");
        const made = await buildSlide(model(), { section: "traction", n: 4 }, ctxOf(["CAD"]), []);
        expect(made.blocks.map((b) => b.display)).toEqual(["C$6,200"]);
        const outline = await outlineSlide("traction", ctxOf(["CAD"]), "Acme", [], "big_number");
        expect(outline.blocks.map((b) => b.display)).toEqual(["C$6,200"]);
        // A deck with no CAD still gets none.
        const warnings: string[] = [];
        expect((await buildSlide(model(), { section: "traction", n: 4 }, ctxOf(), warnings)).blocks).toEqual([]);
        expect(warnings).toContain(MONEY_WORDS.otherCurrency("Acme Pay", BLOCK_SHORT.mrr, "CAD"));
      });

      it("a rewrite shows the tool's CAD on a slide that held none of its own", async () => {
        vi.stubEnv("RAISE_KIT_ENABLED", "true");
        const plain = slide({ section: "traction", layout: "big_number", blocks: [] });
        const made = await rewritten(plain, model(), 4, ctxOf(["CAD"]), []);
        expect(made.blocks.map((b) => b.display)).toEqual(["C$6,200"]);
        expect((await rewritten(plain, model(), 4, ctxOf(), [])).blocks).toEqual([]);
      });
    });
  });
});

describe("a month's churn and net revenue retention, from a subscriptions tool (ChartMogul)", () => {
  let db: FakeFirestore;
  beforeEach(async () => {
    for (const k of ["RAISE_KIT_ENABLED", "RAISE_NUMBERS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_MONTHS_ENABLED"]) vi.stubEnv(k, "true");
    resetMeasureCache();
    db = new FakeFirestore();
    await seedChartMogul(ACME, db);
  });
  /** Made up: 72 customers at the end of September 2026 and one more each month (testing/chartmogul.ts). */
  const reading = (over: MadeUpChartMogul = {}, now = NOW) => metricReader(ACME, { db, now: () => now, catalog: chartmogulCatalog, live: chartmogulLive(madeUpChartMogul(over), now) });
  const spaced = (s: string | undefined) => (s ?? "").replace(/[\u00a0\u202f]/g, " ");

  it("are one figure each, for its month and who it is out of, in English and in a deck's language", async () => {
    const churn = await fillBlock(reading(), { meaning: "customerChurn", grain: "total" });
    expect(churn.block).toMatchObject({ value: 3.1, unit: "share", display: "3.1%", name: "Monthly customer churn", noun: "customers", periodWords: "of 72 customers, Oct 2026", source: { kind: "connected", connector: "ChartMogul" } });
    expect(churn).toMatchObject({ need: null });
    expect(churn).not.toHaveProperty("warning");
    const kept = await fillBlock(reading(), { meaning: "netRevenueRetention", grain: "total" });
    expect(kept.block).toMatchObject({ value: 108.4, unit: "share", display: "108%", name: "Net revenue retention", periodWords: "12 months to Oct 2026" });
    for (const b of [churn.block, kept.block]) for (const k of ["series", "months", "weeks", "currency"]) expect(b, k).not.toHaveProperty(k);
    // In French there are no English words: the month, and what a share is out of as a count.
    const fr = { language: "fr" };
    const taux = (await fillBlock(reading(), { meaning: "customerChurn", grain: "total", name: "Taux d'attrition" }, fr)).block;
    expect([taux.name, spaced(taux.display), spaced(taux.periodWords)]).toEqual(["Taux d'attrition", "3,1 %", "n = 72, oct. 2026"]);
    const net = (await fillBlock(reading(), { meaning: "netRevenueRetention", grain: "total" }, fr)).block;
    expect([spaced(net.display), spaced(net.periodWords)]).toEqual(["108 %", "12 mois, oct. 2026"]);
  });

  it("say why a month has none, and never show a share of too few customers", async () => {
    // 5 customers at the end of June 2026 and one more each month: 8 at the end of September.
    const few = { first: "2026-06-01", customers: (i: number) => 5 + i };
    const churn = await fillBlock(reading(few), { meaning: "customerChurn", grain: "total" });
    expect(churn.block).toMatchObject({ value: null, display: "" });
    expect(churn.warning).toBe("Monthly customer churn needs at least 10 customers at the start of the month, and Oct 2026 started with 8, so it's left out.");
    expect(churn.need).toBe("monthly customer churn");
    const kept = await fillBlock(reading(few), { meaning: "netRevenueRetention", grain: "total" });
    // ChartMogul gives none for either reason, so both are said, once.
    expect(kept.warning).toBe("ChartMogul gave no net revenue retention for Oct 2026, or fewer than 10 customers were paying a year before, so it's left out.");
    // An account whose first customers came that month started it with none.
    expect((await fillBlock(reading({ first: "2026-10-01", customers: (i) => 12 + i }), { meaning: "customerChurn", grain: "total" })).warning).toContain("and Oct 2026 started with 0, so it's left out.");
    // The tool gave none for the month, with customers enough.
    expect((await fillBlock(reading({ churn: () => null }), { meaning: "customerChurn", grain: "total" })).warning).toBe("ChartMogul gave no monthly customer churn for Oct 2026, so it's left out.");
    for (const w of [churn.warning!, kept.warning!]) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("take the new month on a refresh even when it reads the same, and keep the figure, saying why, when the new month has none", async () => {
    const LATER = new Date("2026-12-10T10:00:00Z");
    const blocks = [(await fillBlock(reading(), { meaning: "customerChurn", grain: "total" })).block, (await fillBlock(reading(), { meaning: "netRevenueRetention", grain: "total" })).block];
    const deck = [slide({ blocks: [] }), slide({ blocks })];
    // The same day again: nothing moved.
    expect(await refreshBlocks(reading(), deck)).toMatchObject({ changed: [], warnings: [] });
    // November's churn reads the same, but it is November's, out of November's customers.
    const same = await refreshBlocks(reading({ retention: () => 111.2 }, LATER), deck);
    expect(same.warnings).toEqual([]);
    expect(same.slides[1]!.blocks.map((b) => [b.display, b.periodWords])).toEqual([["3.1%", "of 73 customers, Nov 2026"], ["111%", "12 months to Nov 2026"]]);
    expect(same.changed).toEqual([
      { slideN: 2, name: "monthly customer churn", from: "3.1% (of 72 customers, Oct 2026)", to: "3.1% (of 73 customers, Nov 2026)" },
      { slideN: 2, name: "net revenue retention", from: "108% (12 months to Oct 2026)", to: "111% (12 months to Nov 2026)" },
    ]);
    // November has neither: the deck keeps October's, and says what ChartMogul said, not that it couldn't be read.
    const none = await refreshBlocks(reading({ churn: () => null, retention: () => null }, LATER), deck);
    expect(none.slides[1]!.blocks).toEqual(blocks);
    expect(none.changed).toEqual([]);
    expect(none.warnings).toEqual([
      "ChartMogul gave no monthly customer churn for Nov 2026, so slide 2 keeps its 26 Nov figure.",
      "ChartMogul gave no net revenue retention for Nov 2026, or fewer than 10 customers were paying a year before, so slide 2 keeps its 26 Nov figure.",
    ]);
    // Really unreadable, and month reads turned off, keep the words they have today.
    const down = metricReader(ACME, { db, now: () => LATER, catalog: chartmogulCatalog, live: (async () => ({ ok: false as const, status: 409 as const, error: "unavailable" as const })) as never });
    expect((await refreshBlocks(down, deck)).warnings).toEqual(["ChartMogul couldn't be read, so slide 2 keeps its 26 Nov figures."]);
    // A line for each slide, and one number is one figure.
    expect((await refreshBlocks(down, [slide({ blocks: [blocks[0]!] }), slide({ blocks })])).warnings).toEqual([
      "ChartMogul couldn't be read, so slide 1 keeps its 26 Nov figure.",
      "ChartMogul couldn't be read, so slide 2 keeps its 26 Nov figures.",
    ]);
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "false");
    expect(await refreshBlocks(reading({}, LATER), deck)).toMatchObject({ slides: deck, changed: [], warnings: ["Reading by month is off here, so slide 2 keeps its 26 Nov figures."] });
  });

  it("leave one with no figure as it is on a refresh that still finds none, saying why, and fill it once there is one", async () => {
    const few = { first: "2026-06-01", customers: (i: number) => 5 + i };
    const deck = [slide({ blocks: [(await fillBlock(reading(few), { meaning: "customerChurn", grain: "total" })).block] })];
    expect(await refreshBlocks(reading(few), deck)).toEqual({ slides: deck, changed: [], warnings: ["Monthly customer churn needs at least 10 customers at the start of the month, and Oct 2026 started with 8, so it's left out."] });
    // A month later it started with 9; the month after with 10.
    const JANUARY = new Date("2027-01-10T10:00:00Z");
    const later = await refreshBlocks(reading(few, JANUARY), deck);
    expect(later.warnings).toEqual([]);
    expect(later.changed).toEqual([{ slideN: 1, name: "monthly customer churn", from: "none", to: "3.1% (of 10 customers, Dec 2026)" }]);
  });

  it("say which tool couldn't be read when a number has no figure yet, once for each number on a refresh, and fill it once the tool answers", async () => {
    const down = metricReader(ACME, { db, now: () => NOW, catalog: chartmogulCatalog, live: (async () => ({ ok: false as const, status: 409 as const, error: "unavailable" as const })) as never });
    const unread = async (meaning: "customerChurn" | "payingCustomers") => {
      const f = await fillBlock(down, { meaning, grain: "total" });
      expect(f.block).toMatchObject({ value: null, display: "" });
      // Nothing was read, so the number isn't tied to this tool.
      expect(f.block).not.toHaveProperty("connectionId");
      return f;
    };
    const churn = await unread("customerChurn");
    expect(churn.warning).toBe("ChartMogul couldn't be read just now, so there's no figure yet for monthly customer churn.");
    expect(dashesIn(churn.warning!)).toEqual([]);
    expect(aiTellsIn(churn.warning!)).toEqual([]);
    const paying = await unread("payingCustomers");
    const deck = [slide({ blocks: [churn.block] }), slide({ blocks: [(await unread("customerChurn")).block, paying.block] })];
    expect(await refreshBlocks(down, deck)).toEqual({ slides: deck, changed: [], warnings: [churn.warning, "ChartMogul couldn't be read just now, so there's no figure yet for paying customers."] });
    const back = await refreshBlocks(reading(), deck);
    expect(back.warnings).toEqual([]);
    expect(back.changed.map((c) => [c.slideN, c.name, c.from])).toEqual([
      [1, "monthly customer churn", "none"],
      [2, "monthly customer churn", "none"],
      [2, "paying customers", "none"],
    ]);
  });

  it("keep a chart with nothing to draw a chart, so a later refresh draws it", async () => {
    const chart = await fillBlock(reading({ currency: "JPY" }), { meaning: "arr", grain: "month", months: 12 });
    expect(chart.block).toMatchObject({ value: null, grain: "month", months: 12 });
    const drawn = (await refreshBlocks(reading(), [slide({ blocks: [chart.block] })])).slides[0]!.blocks[0]!;
    expect(drawn).toMatchObject({ grain: "month", months: 12, periodWords: "Oct 2026" });
    expect(drawn.series).toHaveLength(12);
  });

  describe("beside Stripe", () => {
    const reader = (over: { prefer?: MetricDeps["prefer"]; down?: boolean } = {}) =>
      metricReader(ACME, { db, now: () => NOW, ...besideStripe(NOW, { down: over.down }), ...(over.prefer ? { prefer: over.prefer } : {}) });
    const mrrOf = async (r = reader()) => (await fillBlock(r, { meaning: "mrr", grain: "total", connectionId: STRIPE_CONNECTION })).block;

    beforeEach(() => seedStripe(ACME, db));

    it("move a number to the tool that gives it now once its own is gone, saying both, and never while it is only failing", async () => {
      const mrr = await mrrOf();
      expect(mrr).toMatchObject({ display: "£6,200", source: { connector: "Stripe" }, connectionId: STRIPE_CONNECTION });
      const deck = [slide({ blocks: [mrr] })];
      // Stripe is there: read again, nothing moved. Failing: its figure stays.
      expect(await refreshBlocks(reader(), deck)).toMatchObject({ changed: [], warnings: [] });
      expect(await refreshBlocks(reader({ down: true }), deck)).toEqual({ slides: deck, changed: [], warnings: ["Stripe couldn't be read, so slide 1 keeps its 26 Nov figure."] });
      // Disconnected: ChartMogul gives it now.
      await disconnected(ACME, db, STRIPE_CONNECTION);
      const after = await refreshBlocks(reader(), deck);
      expect(after.slides[0]!.blocks[0]).toMatchObject({ id: mrr.id, display: "£7,400", source: { connector: "ChartMogul" }, connectionId: CHARTMOGUL_CONNECTION });
      expect(after.changed).toEqual([{ slideN: 1, name: "monthly recurring revenue", from: "£6,200 from Stripe", to: "£7,400 from ChartMogul" }]);
      expect(after.warnings).toEqual(["Slide 1's monthly recurring revenue now comes from ChartMogul, as Stripe is no longer connected and shared with your team and Vizzy."]);
      // Payments come only from Stripe, so theirs is kept.
      const paid = block({ meaning: "monthlyRevenue", grain: "total", months: 3, weeks: undefined, value: 9200, display: "£9,200", unit: "money", currency: "GBP", source: { kind: "connected", connector: "Stripe" }, connectionId: STRIPE_CONNECTION });
      expect((await refreshBlocks(reader(), [slide({ blocks: [paid] })])).warnings).toEqual(["Stripe couldn't be read, so slide 1 keeps its 26 Nov figure."]);
    });

    it("take another figure of a number on the deck from the tool it shows it from", async () => {
      const deck = [slide({ blocks: [await mrrOf()] }), slide({ blocks: [typedBlock({ name: "MRR", value: 6200, unit: "money", about: "mrr" }, { typedBy: "usr_admin" }, NOW)] })];
      expect(deckTools(deck)).toEqual({ mrr: STRIPE_CONNECTION });
      const tool = async (r: ReturnType<typeof reader>, meaning: "mrr" | "arr") => (await fillBlock(r, { meaning, grain: "month", months: 6 })).block.source.connector;
      expect(await tool(reader(), "mrr")).toBe("ChartMogul");
      expect(await tool(reader({ prefer: deckTools(deck) }), "mrr")).toBe("Stripe");
      // Stripe gives no yearly figure, so that one is ChartMogul's; the deck's check says two tools are used.
      expect(await tool(reader({ prefer: deckTools(deck) }), "arr")).toBe("ChartMogul");
    });
  });

  it("take ARR as ChartMogul gives it, and leave amounts out in a currency with no cents, saying which", async () => {
    const arr = (await fillBlock(reading(), { meaning: "arr", grain: "total" })).block;
    expect(arr).toMatchObject({ value: 89_300, unit: "money", currency: "GBP", display: "£89,300", name: "Annual recurring revenue", periodWords: "as of 25 Nov" });
    const yen = await fillBlock(reading({ currency: "JPY" }), { meaning: "arr", grain: "total" });
    expect(yen.block).toMatchObject({ value: null, display: "" });
    expect(yen.block.currency).toBeUndefined();
    expect(yen.warning).toBe("ChartMogul gives annual recurring revenue in JPY. Decks show pounds, dollars and euros for now, so type it in one of those.");
    // An account with no currency named: no code to say.
    expect((await fillBlock(reading({ currency: null }), { meaning: "arr", grain: "total" })).warning).toBe(MONEY_WORDS.noCurrency("ChartMogul", BLOCK_SHORT.arr));
    // Churn has no currency, so it still shows.
    expect((await fillBlock(reading({ currency: "JPY" }), { meaning: "customerChurn", grain: "total" })).block.display).toBe("3.1%");
  });
});
