import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countTag } from "@/lib/audience/peopleList";
import { healthyAt } from "@/lib/connectors/health";
import { rolledId } from "@/lib/connectors/keys";
import type { LiveAnswer } from "@/lib/connectors/live";
import { parseManifest, type ConnectorManifest } from "@/lib/connectors/manifest";
import { addDays } from "@/lib/connectors/period";
import { putSnapshot, ttlFor } from "@/lib/connectors/snapshots";
import { CHARTMOGUL_CONNECTION, besideStripe, chartmogulCatalog, chartmogulLive, madeUpChartMogul, seedChartMogul, type MadeUpChartMogul } from "@/lib/connectors/testing/chartmogul";
import { testMcpManifest } from "@/lib/connectors/testing/mcpServer";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { STRIPE_CONNECTION, seedStripe, stripeCatalog } from "@/lib/connectors/testing/stripeMonths";
import type { WeekPoint } from "@/lib/insights/overview";
import { TenantCollection, createDataConnection, type TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { freshCollect, type ConnectionGrant, type ConnectionHealth } from "@/lib/types/dataConnection";
import { availableMeasures, canFill, measureReader, readMeasure, resetMeasureCache, type MeasureDeps } from "./measureReader";
import type { MeasureKey } from "./measures";

// The measure reader, on made-up brands: Acme (an app) and another brand whose records it must
// never see. Every connector is made up and every live read is a stub, so no provider is called.
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const NOW = new Date("2026-11-26T10:00:00.000Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

/** Twelve rolling weeks ending now, oldest first, with these counts (null: a failed read). */
const weeksOf = (values: Array<number | null>): WeekPoint[] =>
  values.map((signups, i) => ({ start: new Date(NOW.getTime() - (values.length - i) * 7 * DAY).toISOString().slice(0, 10), signups }));

let db: FakeFirestore;
const reader = (deps: MeasureDeps = {}, now = NOW) => measureReader(ACME, { db, now: () => now, ...deps });

beforeEach(() => {
  db = new FakeFirestore();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetMeasureCache();
});

describe("sign-ups", () => {
  beforeEach(() => {
    const at = (iso: string, status = "verified_active") => ({ tenantId: "ten_acme", campaignId: "camp_spring", status, createdAt: iso });
    db.seed("signups", "aug", at("2026-08-05T10:00:00.000Z"));
    db.seed("signups", "sep", at("2026-09-30T23:59:59.000Z"));
    db.seed("signups", "oct1", at("2026-10-15T10:00:00.000Z"));
    // Still October in UTC, though November in Europe.
    db.seed("signups", "oct2", at("2026-10-31T23:30:00.000Z"));
    db.seed("signups", "oct_gone", at("2026-10-20T10:00:00.000Z", "deleted"));
    // The month under way: in the weeks, never in the months.
    db.seed("signups", "nov", at("2026-11-01T00:30:00.000Z"));
    db.seed("signups", "recent", at(ago(3)));
    db.seed("signups", "recent_gone", at(ago(3), "deleted"));
    db.seed("signups", "other", { tenantId: "ten_other", campaignId: "x", status: "verified_active", createdAt: "2026-10-10T10:00:00.000Z" });
  });

  it("count whole calendar months in UTC, each less its removed sign-ups, and never another brand's", async () => {
    const r = reader();
    const three = await readMeasure(r, { key: "waitlistSignups", grain: "month", months: 3 });
    expect(three).toMatchObject({
      value: 4,
      grain: "month",
      months: 3,
      series: [
        { start: "2026-08-01", value: 1 },
        { start: "2026-09-01", value: 1 },
        { start: "2026-10-01", value: 2 },
      ],
      period: { from: "2026-08-01", to: "2026-10-31" },
      band: "under_10",
      source: { kind: "own" },
      asOf: NOW.toISOString(),
    });
    const year = await readMeasure(r, { key: "waitlistSignups", months: 12 });
    expect(year).toMatchObject({ value: 4, grain: "total", months: 12, period: { from: "2025-11-01", to: "2026-10-31" } });
    expect(year.series).toBeUndefined();
  });

  it("count rolling weeks to now, removed ones left out", async () => {
    const r = reader();
    // 31 Oct, 1 Nov and 3 days ago, less the one removed 3 days ago.
    expect(await readMeasure(r, { key: "waitlistSignups", weeks: 4 })).toMatchObject({ value: 3, weeks: 4, period: { from: "2026-10-29", to: "2026-11-26" } });
    const weekly = await readMeasure(r, { key: "waitlistSignups", grain: "week" });
    expect(weekly).toMatchObject({ value: 5, weeks: 12 });
    expect(weekly.series).toHaveLength(12);
    expect(weekly.series!.at(-1)).toEqual({ start: "2026-11-19", value: 1 });
  });

  it("read each window once a reader, and a failed read gives null, never 0", async () => {
    const weekly = vi.fn(async () => weeksOf([3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4]));
    const r = reader({ weekly });
    await readMeasure(r, { key: "waitlistSignups" });
    await readMeasure(r, { key: "waitlistSignups", grain: "week", weeks: 8 });
    const g = await readMeasure(r, { key: "signupGrowth" });
    expect(weekly).toHaveBeenCalledTimes(1);
    expect(g).toMatchObject({ value: 33, base: 18, trend: "rising", band: "tens" });

    const broken = reader({ weekly: async () => Promise.reject(new Error("down")), monthly: async () => weeksOf([...Array(11).fill(2), null]) });
    for (const ask of [{ key: "waitlistSignups" }, { key: "signupGrowth" }, { key: "waitlistSignups", grain: "month" }] as const) {
      const v = await readMeasure(broken, ask);
      expect([v.value, v.why]).toEqual([null, "unreadable"]);
    }
    expect((await readMeasure(reader({ weekly: async () => weeksOf(Array(12).fill(0)) }), { key: "waitlistSignups" })).why).toBe("nothing");
  });

  it("give no growth on a first half under 10, and refuse a window the registry doesn't name", async () => {
    // 2 then 10 would be +400%.
    const tiny = await readMeasure(reader({ weekly: async () => weeksOf([0, 0, 1, 0, 1, 0, 2, 2, 2, 2, 1, 1]) }), { key: "signupGrowth" });
    expect(tiny).toMatchObject({ value: null, why: "small_base", base: 2 });
    expect((await readMeasure(reader(), { key: "signupGrowth", grain: "month" })).why).toBe("window");
    expect((await readMeasure(reader(), { key: "waitlistSignups", days: 28 })).why).toBe("window");
    expect((await readMeasure(reader(), { key: "cfVisits", days: 90 })).why).toBe("window");
  });
});

describe("people", () => {
  beforeEach(() => {
    db.seed("campaigns", "camp_spring", { tenantId: "ten_acme", waitlistName: "Spring launch" });
    db.seed("contacts", "c1", { tenantId: "ten_acme", memberOf: ["all", "launch:any", "launch:camp_spring", "via:site"], reach: "yes" });
    db.seed("contacts", "c2", { tenantId: "ten_acme", memberOf: ["all", "launch:any", "launch:camp_spring", "via:form"], reach: "no" });
    // An investor in People, on no launch: never counted.
    db.seed("contacts", "c3", { tenantId: "ten_acme", memberOf: ["all"], reach: "yes" });
    db.seed("contacts", "o1", { tenantId: "ten_other", memberOf: ["all", "launch:any", "via:site"], reach: "yes" });
  });

  it("are off without the one People list", async () => {
    for (const key of ["waitlistPeople", "launchSignups", "activeProductUsers"] as const) expect((await readMeasure(reader(), { key })).why).toBe("off");
    const rows = await availableMeasures(reader(), { keys: ["waitlistPeople", "launchSignups"] });
    expect(rows.map((a) => [a.key, a.state])).toEqual([
      ["launchSignups", "off"],
      ["waitlistPeople", "off"],
    ]);
  });

  it("count one tag each, never Everyone, and never another brand's", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    const counted = vi.spyOn(TenantCollection.prototype, "count");
    const r = reader();
    expect(await readMeasure(r, { key: "waitlistPeople" })).toMatchObject({ value: 2, period: null, band: "under_10" });
    expect((await readMeasure(r, { key: "reachablePeople" })).value).toBe(1);
    expect((await readMeasure(r, { key: "siteSignups" })).value).toBe(1);
    expect(await readMeasure(r, { key: "launchSignups", launchId: "camp_spring" })).toMatchObject({ value: 2, subject: { id: "camp_spring", name: "Spring launch" } });
    expect((await readMeasure(r, { key: "launchSignups", launchId: "camp_none" })).why).toBe("not_found");
    await readMeasure(r, { key: "waitlistPeople" });
    for (const [where] of counted.mock.calls) expect(JSON.stringify(where)).not.toContain('"all"');
    // Each tag once: launch:any, launch:any with reach, via:site, and the launch's own.
    expect(counted.mock.calls.map(([w]) => JSON.stringify(w)).filter((w) => w.includes('"launch:any"'))).toHaveLength(2);
    await expect(countTag(ACME, "all", { db })).rejects.toThrow(/not a group/);
  });
});

describe("a product's people", () => {
  const product = (id: string, over: Record<string, unknown> = {}) => ({
    tenantId: "ten_acme",
    name: "Acme app",
    kind: "custom",
    status: "active",
    environment: "production",
    catalog: { events: [], traits: [], onboardingSteps: [{ id: "connect", label: "Connect your site" }], facts: [{ id: "last_active_at", label: "Last active", type: "date" }], glossary: [], entityKinds: [] },
    stageClocks: { newForDays: 2, stuckAfterDays: 7, quietAfterDays: 30 },
    ...over,
  });
  const people = (n: number, tags: string[], tenantId = "ten_acme") => {
    for (let i = 0; i < n; i++) db.seed("contacts", `${tenantId}_${tags.join("_")}_${i}`, { tenantId, memberOf: ["all", ...tags] });
  };
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    db.seed("product_connections", "pcn_app", product("pcn_app"));
    // A staging copy and a revoked one never count.
    db.seed("product_connections", "pcn_stage", product("pcn_stage", { environment: "staging" }));
    db.seed("product_connections", "pcn_gone", product("pcn_gone", { status: "revoked" }));
    people(5, ["product:any", "product:pcn_app", "stage:pcn_app:activated", "active:pcn_app"]);
    people(3, ["product:any", "product:pcn_app", "stage:pcn_app:onboarding", "active:pcn_app"]);
    people(4, ["product:any", "product:pcn_app", "stage:pcn_app:onboarding", "quiet:pcn_app"]);
    people(9, ["product:any", "product:pcn_stage", "active:pcn_stage"]);
    people(7, ["product:any", "product:pcn_app", "active:pcn_app"], "ten_other");
  });

  it("count active people only from the active tag, with the product's own clock", async () => {
    const r = reader();
    expect(await readMeasure(r, { key: "activeProductUsers" })).toMatchObject({ value: 8, clockDays: 30, subject: { id: "pcn_app", name: "Acme app" }, source: { kind: "own" } });
    expect((await readMeasure(r, { key: "productUsers", productId: "pcn_app" })).value).toBe(12);
    expect((await readMeasure(r, { key: "activeProductUsers", productId: "pcn_stage" })).why).toBe("not_found");
    // 5 of 12 finished getting started.
    expect(await readMeasure(r, { key: "activationRate" })).toMatchObject({ value: 42, base: 12, band: "tens" });
    // Active people held: people signed up, all time, aren't offered.
    const rows = await availableMeasures(r, { keys: ["activeProductUsers", "productUsers", "activationRate"] });
    expect(rows.map((a) => [a.key, a.state, a.value.value])).toEqual([
      ["activeProductUsers", "held", 8],
      ["activationRate", "held", 42],
    ]);
  });

  it("give no active people without last_active_at, and offer people signed up instead", async () => {
    db.seed("product_connections", "pcn_app", product("pcn_app", { catalog: { events: [], traits: [], onboardingSteps: [], facts: [], glossary: [], entityKinds: [] } }));
    const r = reader();
    expect(await readMeasure(r, { key: "activeProductUsers" })).toMatchObject({ value: null, why: "no_activity_date", clockDays: 30 });
    // Without onboarding steps everyone is a member, so no activation at all.
    expect((await readMeasure(r, { key: "activationRate" })).why).toBe("no_steps");
    const rows = await availableMeasures(r, { keys: ["activeProductUsers", "productUsers", "activationRate"] });
    expect(rows.map((a) => [a.key, a.state, a.value.why ?? a.value.value])).toEqual([
      ["activeProductUsers", "not_set_up", "no_activity_date"],
      ["productUsers", "held", 12],
      ["activationRate", "not_set_up", "no_steps"],
    ]);
  });

  it("give no activation on fewer than 10 people, and say when there's no product", async () => {
    const small = new FakeFirestore();
    small.seed("product_connections", "pcn_app", product("pcn_app"));
    for (let i = 0; i < 6; i++) small.seed("contacts", `p${i}`, { tenantId: "ten_acme", memberOf: ["all", "product:pcn_app", "stage:pcn_app:activated"] });
    expect(await readMeasure(measureReader(ACME, { db: small, now: () => NOW }), { key: "activationRate" })).toMatchObject({ value: null, why: "small_base", base: 6 });
    const empty = measureReader(ACME, { db: new FakeFirestore(), now: () => NOW });
    expect((await readMeasure(empty, { key: "activeProductUsers" })).why).toBe("no_product");
    expect((await availableMeasures(empty, { keys: ["productUsers"] })).map((a) => [a.state, a.value.why])).toEqual([["not_set_up", "no_product"]]);
  });
});

describe("invites", () => {
  const invite = (n: number, signedUp: number, tenantId = "ten_acme") => {
    for (let i = 0; i < n; i++) db.seed("invites", `${tenantId}_${i}`, { tenantId, invited: true, signedUp: i < signedUp });
  };

  it("give the share who signed up, only with 10 invited and the invites switch on", async () => {
    invite(12, 5);
    invite(40, 40, "ten_other");
    expect((await readMeasure(reader(), { key: "inviteSignupRate" })).why).toBe("off");
    vi.stubEnv("INVITES_ENABLED", "true");
    expect(await readMeasure(reader(), { key: "inviteSignupRate" })).toMatchObject({ value: 42, base: 12 });
    const few = new FakeFirestore();
    for (let i = 0; i < 6; i++) few.seed("invites", `i${i}`, { tenantId: "ten_acme", invited: true, signedUp: true });
    expect(await readMeasure(measureReader(ACME, { db: few, now: () => NOW }), { key: "inviteSignupRate" })).toMatchObject({ value: null, why: "small_base", base: 6 });
  });
});

describe("a tool's numbers", () => {
  const made = parseManifest(testMcpManifest);
  const daily = made.produces.find((p) => p.stream === "daily")!;
  /** A made-up payments tool declaring revenue, and a made-up analytics tool declaring traffic. */
  const pay: ConnectorManifest = {
    ...made,
    id: "acme-pay",
    name: "Acme Pay",
    uses: ["vizzy.read", "signals.revenue"],
    produces: [{ ...daily, stream: "revenue", keys: ["day", "currency"], measures: ["mrr", "payingCustomers", "monthlyRevenue"] }],
  };
  const traffic: ConnectorManifest = { ...made, id: "acme-traffic", name: "Acme Traffic", uses: ["vizzy.read", "signals.traffic"], produces: [{ ...daily, stream: "traffic", measures: ["ga4Sessions", "ga4KeyEvents"] }] };
  const catalog = () => [pay, traffic];

  async function seed(ctx: TenantContext, id: string, connectorId: string, grants: ConnectionGrant[] = PLANNING, createdAt = "2026-11-01T10:00:00.000Z", into: FakeFirestore = db) {
    await createDataConnection(
      ctx,
      {
        id,
        connectorId,
        method: "token_fields",
        label: "Acme",
        account: "acme.example",
        ownerUid: "usr_admin",
        grants,
        secrets: {},
        health: healthyAt(new Date(createdAt)),
        pausedAt: null,
        pausedBy: null,
        status: "connected",
        createdAt,
        updatedAt: createdAt,
        disconnectedAt: null,
        collect: freshCollect(createdAt),
      },
      [{ kind: "connected", by: "usr_admin", at: createdAt }],
      into,
    );
  }

  /** Days from `from` to `to`, a row each, numbered from 1. */
  const rows = (from: string, to: string, row: (i: number, day: string) => Record<string, number>) => {
    const out: LiveAnswer["rows"] = [];
    for (let d = from, i = 1; d <= to; d = addDays(d, 1), i++) out.push({ day: d, ...row(i, d) });
    return out;
  };
  const answer = (stream: string, from: string, to: string, list: LiveAnswer["rows"]): LiveAnswer => ({
    connectorId: "acme",
    connector: "Acme",
    stream,
    by: "day",
    period: { from, to, timeZone: "UTC", finalThrough: to, words: "made up" },
    rows: list,
    totals: null,
    more: false,
    meanings: {},
    notes: [],
    asOf: NOW.toISOString(),
  });
  /**
   * Traffic: 10 visits and 1 key action a day over 28 days; over 90 (exactly 90 days, as a real read
   * is), visits rise by one a day. Revenue: MRR and customers by day; asked for explicit days, 100 a
   * day of sales over just those days.
   */
  /** Money rows name their currency, as a payments tool's do. */
  const inPounds = (list: LiveAnswer["rows"]) => list.map((r) => ({ ...r, currency: "GBP" }));
  const stub = () => vi.fn(async (_c: TenantContext, _a: unknown, _id: string, query: unknown) => {
    const q = query as { stream: string; period?: string; from?: string; to?: string };
    if (q.stream === "traffic" && q.period === "last_28_days") return { ok: true as const, status: 200 as const, value: answer("traffic", "2026-10-28", "2026-11-24", rows("2026-10-28", "2026-11-24", () => ({ ga4Sessions: 10, ga4KeyEvents: 1 }))) };
    if (q.stream === "traffic") return { ok: true as const, status: 200 as const, value: answer("traffic", "2026-08-27", "2026-11-24", rows("2026-08-27", "2026-11-24", (i) => ({ ga4Sessions: i, ga4KeyEvents: 0 }))) };
    if (q.from && q.to) return { ok: true as const, status: 200 as const, value: answer("revenue", q.from, q.to, inPounds(rows(q.from, q.to, () => ({ monthlyRevenue: 100 })))) };
    if (q.period === "last_90_days") return { ok: true as const, status: 200 as const, value: answer("revenue", "2026-08-27", "2026-11-24", inPounds(rows("2026-08-27", "2026-11-24", () => ({ monthlyRevenue: 100 })))) };
    return { ok: true as const, status: 200 as const, value: answer("revenue", "2026-11-23", "2026-11-24", inPounds([{ day: "2026-11-24", mrr: 6200, payingCustomers: 41 }, { day: "2026-11-23", mrr: 6000, payingCustomers: 40 }])) };
  });
  let live: ReturnType<typeof stub>;
  const deps = (): MeasureDeps => ({ catalog, live });

  beforeEach(async () => {
    live = stub();
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    // An older traffic connection nobody shared, the shared one coverage picks, and the payments tool.
    await seed(ACME, "dcn_aaaaaaaaaaaaaaaaaaaa", traffic.id, [{ to: "members", can: "read" }], "2026-10-01T10:00:00.000Z");
    await seed(ACME, "dcn_bbbbbbbbbbbbbbbbbbbb", traffic.id);
    await seed(ACME, "dcn_cccccccccccccccccccc", pay.id);
  });

  it("read only the connection coverage picked, as the raise_deck job, once for every number its stream holds", async () => {
    const r = reader(deps());
    const sessions = await readMeasure(r, { key: "ga4Sessions" });
    expect(sessions).toMatchObject({
      value: 280,
      days: 28,
      period: { from: "2026-10-28", to: "2026-11-24" },
      trend: "flat",
      band: "hundreds",
      source: { kind: "connected", connectionId: "dcn_bbbbbbbbbbbbbbbbbbbb", connectorId: "acme-traffic", connector: "Acme Traffic", from: "live", more: false },
    });
    expect((await readMeasure(r, { key: "ga4KeyEvents" })).value).toBe(28);
    expect(live).toHaveBeenCalledTimes(1);
    expect(live.mock.calls[0]![1]).toEqual({ kind: "job", job: "raise_deck" });
    expect(live.mock.calls[0]![2]).toBe("dcn_bbbbbbbbbbbbbbbbbbbb");
    // A block keeps the connection it was filled from, and one nobody shared is never read.
    expect((await readMeasure(r, { key: "ga4Sessions", connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa" })).why).toBe("not_shared");
    expect((await readMeasure(r, { key: "ga4Sessions", connectionId: "dcn_zzzzzzzzzzzzzzzzzzzz" })).why).toBe("not_found");
    expect(live.mock.calls.map((c) => c[2])).not.toContain("dcn_aaaaaaaaaaaaaaaaaaaa");
  });

  it("sum a flow by day, in weeks or whole months, and take a level's latest day", async () => {
    const r = reader(deps());
    const weekly = await readMeasure(r, { key: "ga4Sessions", grain: "week" });
    // 12 weeks of 7 days end on the read's last day: days 7 to 90 of the made-up rows.
    expect(weekly).toMatchObject({ weeks: 12, period: { from: "2026-09-02", to: "2026-11-24" }, trend: "rising", value: (7 + 90) * 42 });
    expect(weekly.series).toHaveLength(12);
    expect(weekly.series![0]).toEqual({ start: "2026-09-02", value: 7 + 8 + 9 + 10 + 11 + 12 + 13 });
    const months = await readMeasure(r, { key: "monthlyRevenue", grain: "month" });
    expect(months).toMatchObject({ value: 9200, months: 3, period: { from: "2026-08-01", to: "2026-10-31" }, series: [{ start: "2026-08-01", value: 3100 }, { start: "2026-09-01", value: 3000 }, { start: "2026-10-01", value: 3100 }] });
    expect(await readMeasure(r, { key: "mrr" })).toMatchObject({ value: 6200, period: { from: "2026-11-24", to: "2026-11-24" }, band: "thousands" });
    expect((await readMeasure(r, { key: "payingCustomers" })).value).toBe(41);
    // Money keeps the currency its tool gave; a count has none.
    expect((await readMeasure(r, { key: "mrr" })).currency).toBe("GBP");
    expect(months.currency).toBe("GBP");
    expect((await readMeasure(r, { key: "payingCustomers" })).currency).toBeUndefined();
    // MRR and customers came from one read.
    expect(live.mock.calls.filter((c) => (c[3] as { stream: string }).stream === "revenue")).toHaveLength(2);
  });

  it("give money no figure when its tool named no currency, or two across the days shown", async () => {
    const months = (currencyOf: (day: string) => string | null) =>
      vi.fn(async (_c: TenantContext, _a: unknown, _id: string, query: unknown) => {
        const q = query as { from?: string; to?: string };
        const from = q.from ?? "2026-08-27";
        const to = q.to ?? "2026-11-24";
        return { ok: true as const, status: 200 as const, value: answer("revenue", from, to, rows(from, to, () => ({ monthlyRevenue: 100, mrr: 50 })).map((row) => ({ ...row, currency: currencyOf(String(row.day)) }))) };
      });
    const none = await readMeasure(reader({ catalog, live: months(() => null) }), { key: "monthlyRevenue", grain: "month" });
    expect(none).toMatchObject({ value: null, why: "currency" });
    // Euros from October: August to October add up pounds and euros, so no figure.
    const two = await readMeasure(reader({ catalog, live: months((day) => (day >= "2026-10-01" ? "EUR" : "GBP")) }), { key: "monthlyRevenue", grain: "month" });
    expect(two).toMatchObject({ value: null, why: "currency" });
    // As the engine gives it: a day it had no currency for has no amount either. A level never falls back to an older day.
    const lastDayUnknown = vi.fn(async () => ({
      ok: true as const,
      status: 200 as const,
      value: answer("revenue", "2026-11-23", "2026-11-24", [{ day: "2026-11-23", mrr: 6000, currency: "GBP" }, { day: "2026-11-24", mrr: null, currency: null }]),
    }));
    expect(await readMeasure(reader({ catalog, live: lastDayUnknown }), { key: "mrr" })).toMatchObject({ value: null, why: "currency" });
    // A level reads its latest day alone, so the day's own currency stands.
    expect(await readMeasure(reader({ catalog, live: months((day) => (day >= "2026-10-01" ? "EUR" : "GBP")) }), { key: "mrr" })).toMatchObject({ value: 50, currency: "EUR" });
  });

  it("read a tool's months over exactly the whole calendar months shown, whatever day it is", async () => {
    // On 24 Nov, 1 Dec and 31 Jan, a rolling 90 days holds 3 whole months on none of them.
    for (const [now, from, to] of [
      ["2026-11-24T10:00:00.000Z", "2026-08-01", "2026-10-31"],
      ["2026-12-01T00:30:00.000Z", "2026-09-01", "2026-11-30"],
      ["2027-01-31T23:00:00.000Z", "2026-10-01", "2026-12-31"],
    ] as const) {
      live.mockClear();
      const v = await readMeasure(reader(deps(), new Date(now)), { key: "monthlyRevenue", grain: "month" });
      expect(v).toMatchObject({ months: 3, period: { from, to } });
      expect(v.value).toBeGreaterThan(9000);
      expect(v.series).toHaveLength(3);
      expect(live.mock.calls[0]![3]).toMatchObject({ stream: "revenue", from, to });
      expect(live.mock.calls[0]![3]).not.toHaveProperty("period");
    }
  });

  it("never count a tool's number as held when its days fall short or it counted nothing", async () => {
    // The tool gives fewer days than the months asked for: short, so a deck still asks for it.
    const shortRead = vi.fn(async () => ({ ok: true as const, status: 200 as const, value: answer("revenue", "2026-10-01", "2026-10-31", inPounds(rows("2026-10-01", "2026-10-31", () => ({ monthlyRevenue: 100 })))) }));
    const short = await readMeasure(reader({ catalog, live: shortRead }), { key: "monthlyRevenue" });
    expect(short).toMatchObject({ value: null, why: "short", source: { kind: "connected" } });
    vi.stubEnv("CONNECTORS_COLLECT_ENABLED", "true");
    await putSnapshot(
      ACME,
      rolledId("dcn_bbbbbbbbbbbbbbbbbbbb", 0, "traffic", "day", "r28"),
      {
        connectionId: "dcn_bbbbbbbbbbbbbbbbbbbb",
        gen: 0,
        account: "acme.example",
        connectorId: traffic.id,
        stream: "traffic",
        by: "day",
        day: null,
        window: { from: "2026-10-27", to: "2026-11-23" },
        days: 28,
        timeZone: "UTC",
        final: true,
        totals: { ga4Sessions: 0 },
        rows: [{ key: "2026-11-23", m: { ga4Sessions: 0, ga4KeyEvents: 0 } }],
        rowsSeen: 1,
        rowsDropped: 0,
        more: false,
        floor: null,
        basis: null,
        notes: [],
        collectedAt: NOW.toISOString(),
        ttlAt: ttlFor("2026-11-23", 90),
      },
      { db },
    );
    const rows2 = await availableMeasures(reader(deps()), { keys: ["ga4Sessions", "monthlyRevenue"] });
    // Nothing counted is nothing to show; months are never kept, so a fill reads them.
    expect(rows2.map((a) => [a.key, a.state, a.value.why])).toEqual([
      ["ga4Sessions", "not_set_up", "nothing"],
      ["monthlyRevenue", "readable", "not_kept"],
    ]);
    expect(live).not.toHaveBeenCalled();
  });

  it("give null for a failed read, never 0, and say why when no connection gives it", async () => {
    const failing = vi.fn(async () => ({ ok: false as const, status: 409 as const, error: "token_refused" }));
    expect(await readMeasure(reader({ catalog, live: failing }), { key: "ga4Sessions" })).toMatchObject({ value: null, why: "failed", failedTool: traffic.name, source: { kind: "own" } });
    // Nothing declares searches here, and connectors off reads nothing at all.
    expect((await readMeasure(reader(deps()), { key: "searchClicks" })).why).toBe("not_connected");
    vi.stubEnv("CONNECTORS_ENABLED", "false");
    expect((await readMeasure(reader(deps()), { key: "ga4Sessions" })).why).toBe("off");
    expect(live).not.toHaveBeenCalled();
  });

  it("list what the brand holds from kept docs only, never calling the tool", async () => {
    vi.stubEnv("CONNECTORS_COLLECT_ENABLED", "true");
    await putSnapshot(
      ACME,
      rolledId("dcn_bbbbbbbbbbbbbbbbbbbb", 0, "traffic", "day", "r28"),
      {
        connectionId: "dcn_bbbbbbbbbbbbbbbbbbbb",
        gen: 0,
        account: "acme.example",
        connectorId: traffic.id,
        stream: "traffic",
        by: "day",
        day: null,
        window: { from: "2026-10-27", to: "2026-11-23" },
        days: 28,
        timeZone: "UTC",
        final: true,
        totals: { ga4Sessions: 2140 },
        rows: [
          { key: "2026-11-22", m: { ga4Sessions: 1000, ga4KeyEvents: 3 } },
          { key: "2026-11-23", m: { ga4Sessions: 1140, ga4KeyEvents: 4 } },
        ],
        rowsSeen: 2,
        rowsDropped: 0,
        more: false,
        floor: null,
        basis: null,
        notes: [],
        collectedAt: NOW.toISOString(),
        ttlAt: ttlFor("2026-11-23", 90),
      },
      { db },
    );
    const rows = await availableMeasures(reader(deps()), { keys: ["ga4Sessions", "cfVisits", "mrr", "arr"] });
    expect(live).not.toHaveBeenCalled();
    expect(rows.map((a) => [a.key, a.state, a.value.value])).toEqual([
      ["ga4Sessions", "held", 2140],
      ["cfVisits", "not_connected", null],
      ["mrr", "readable", null],
      ["arr", "not_connected", null],
    ]);
    expect(rows[0]!.value).toMatchObject({ period: { from: "2026-10-27", to: "2026-11-23" }, source: { kind: "connected", from: "collected", connector: "Acme Traffic" } });
    expect(rows[0]!.coverage).toMatchObject({ state: "measured", connectionId: "dcn_bbbbbbbbbbbbbbbbbbbb", alsoConnected: [] });
  });

  it("say not shared when only an unshared connection gives it, and never see another brand's connections", async () => {
    // Only another brand has the payments tool, shared; Acme's traffic tool isn't shared.
    const fresh = new FakeFirestore();
    await seed(OTHER, "dcn_dddddddddddddddddddd", pay.id, PLANNING, undefined, fresh);
    await seed(ACME, "dcn_eeeeeeeeeeeeeeeeeeee", traffic.id, [{ to: "members", can: "read" }], undefined, fresh);
    const r = measureReader(ACME, { db: fresh, now: () => NOW, ...deps() });
    const rows = await availableMeasures(r, { keys: ["ga4Sessions", "mrr"] });
    expect(rows.map((a) => [a.key, a.state])).toEqual([
      ["ga4Sessions", "not_shared"],
      ["mrr", "not_connected"],
    ]);
    expect(rows[1]!.coverage).toMatchObject({ state: "not_connected", could: [{ connectorId: "acme-pay", name: "Acme Pay" }] });
    expect(live).not.toHaveBeenCalled();
  });

  describe("by month, with month rows on (CONNECTOR_MONTHS_ENABLED)", () => {
    /** The payments tool with month streams too, as Stripe's manifest has them. */
    const payMonths: ConnectorManifest = { ...pay, produces: [...pay.produces, { ...pay.produces[0]!, stream: "revenue_monthly", liveBy: ["month"], maxMonths: 13, collect: undefined }] };
    const catalogMonths = () => [payMonths, traffic];
    /** A month read gives one row a whole month, keyed by its first day: payments rise by 100 a month. */
    /**
     * `skip`: a month the tool leaves out. `first`: the first month with anything, the months before
     * it rows of zeros, as Stripe gives an account's empty months. `zero`: a month of zeros after it.
     */
    const monthRead = (o: { skip?: string; first?: string; zero?: string } = {}) =>
      vi.fn(async (c: TenantContext, a: unknown, id: string, query: unknown) => {
        const q = query as { stream: string; by: string; from: string; to: string };
        if (q.by !== "month") return live(c, a, id, query);
        const list: LiveAnswer["rows"] = [];
        for (let m = q.from, i = 0; m <= q.to; m = addMonth(m)) {
          if (m === o.skip) {
            i++;
            continue;
          }
          const empty = (o.first !== undefined && m < o.first) || m === o.zero;
          list.push(empty ? { day: m, monthlyRevenue: 0, mrr: 0, payingCustomers: 0, currency: "GBP" } : { day: m, monthlyRevenue: 1000 + i * 100, mrr: 500 + i * 10, payingCustomers: 10 + i, currency: "GBP" });
          if (o.first === undefined || m >= o.first) i++;
        }
        return { ok: true as const, status: 200 as const, value: { ...answer("revenue_monthly", q.from, q.to, list), by: "month" as const } };
      });
    const addMonth = (first: string) => {
      const d = new Date(`${first}T00:00:00Z`);
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    };

    it("never reaches past 3 months while the switch is off, whatever a manifest offers", async () => {
      const r = reader({ catalog: catalogMonths, live: monthRead() });
      expect(await readMeasure(r, { key: "monthlyRevenue", months: 12 })).toMatchObject({ value: null, why: "window" });
      expect(await readMeasure(r, { key: "mrr", grain: "month" })).toMatchObject({ value: null, why: "window" });
      expect((await readMeasure(r, { key: "monthlyRevenue", grain: "month" })).months).toBe(3);
    });

    it("reads 12 whole months of payments by month, one read, ending with last month", async () => {
      vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
      const read = monthRead();
      const r = reader({ catalog: catalogMonths, live: read });
      const year = await readMeasure(r, { key: "monthlyRevenue", grain: "month", months: 12 });
      // 26 Nov: November 2025 to October 2026, 1,000 rising by 100 a month.
      expect(year).toMatchObject({ months: 12, period: { from: "2025-11-01", to: "2026-10-31" }, currency: "GBP", trend: "rising", source: { kind: "connected", connectionId: "dcn_cccccccccccccccccccc" } });
      expect(year.value).toBe(12 * 1000 + 100 * 66);
      expect(year.series).toHaveLength(12);
      expect(year.series![0]).toEqual({ start: "2025-11-01", value: 1000 });
      expect(year.series![11]).toEqual({ start: "2026-10-01", value: 2100 });
      const monthCalls = read.mock.calls.filter((c) => (c[3] as { by: string }).by === "month");
      expect(monthCalls).toHaveLength(1);
      expect(monthCalls[0]![3]).toMatchObject({ stream: "revenue_monthly", by: "month", from: "2025-11-01", to: "2026-10-31" });
      expect(monthCalls[0]![1]).toEqual({ kind: "job", job: "raise_deck" });
      // Six months is the last six of a month read, one figure.
      expect(await readMeasure(r, { key: "monthlyRevenue", months: 6 })).toMatchObject({ months: 6, period: { from: "2026-05-01", to: "2026-10-31" } });
    });

    it("keeps 3 months and every default on the daily read, as before", async () => {
      vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
      const read = monthRead();
      const r = reader({ catalog: catalogMonths, live: read });
      expect(await readMeasure(r, { key: "monthlyRevenue", grain: "month" })).toMatchObject({ value: 9200, months: 3, period: { from: "2026-08-01", to: "2026-10-31" } });
      expect(await readMeasure(r, { key: "monthlyRevenue" })).toMatchObject({ months: 3 });
      expect(await readMeasure(r, { key: "mrr" })).toMatchObject({ value: 6200, period: { from: "2026-11-24", to: "2026-11-24" } });
      expect(await readMeasure(r, { key: "payingCustomers" })).toMatchObject({ value: 41 });
      expect(read.mock.calls.every((c) => (c[3] as { by: string }).by === "day")).toBe(true);
    });

    it("charts a level as of each month's end, its figure the last month's", async () => {
      vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
      const r = reader({ catalog: catalogMonths, live: monthRead() });
      const mrr = await readMeasure(r, { key: "mrr", grain: "month" });
      expect(mrr).toMatchObject({ value: 610, months: 12, currency: "GBP", period: { from: "2025-11-01", to: "2026-10-31" } });
      expect(mrr.series!.map((p) => p.value)).toEqual(Array.from({ length: 12 }, (_, i) => 500 + i * 10));
      // Six months is its own read, May to October, as a chart: the figure is October's.
      const six = await readMeasure(r, { key: "payingCustomers", grain: "month", months: 6 });
      expect(six).toMatchObject({ value: 15, months: 6, period: { from: "2026-05-01", to: "2026-10-31" } });
      expect(six.series!.map((p) => p.value)).toEqual([10, 11, 12, 13, 14, 15]);
    });

    it("gives a level's chart by month no figure when the months it draws come in two currencies, as payments by month", async () => {
      vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
      const months = monthRead();
      // The first 6 months in dollars, the rest in pounds.
      const mixed = vi.fn(async (c: TenantContext, a: unknown, id: string, query: unknown) => {
        const out = await months(c, a, id, query);
        if (out.ok && (query as { by: string }).by === "month") out.value.rows = out.value.rows.map((row, i) => ({ ...row, currency: i < 6 ? "USD" : "GBP" }));
        return out;
      });
      const r = reader({ catalog: catalogMonths, live: mixed });
      expect(await readMeasure(r, { key: "mrr", grain: "month" })).toMatchObject({ value: null, why: "currency" });
      expect(await readMeasure(r, { key: "monthlyRevenue", grain: "month", months: 12 })).toMatchObject({ value: null, why: "currency" });
      // A read of 6 months is its own, all in dollars: that chart stands.
      expect(await readMeasure(r, { key: "mrr", grain: "month", months: 6 })).toMatchObject({ value: 550, months: 6, currency: "USD" });
    });

    it("never gives a level over months as one total: its months come only month by month", async () => {
      vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
      const read = monthRead();
      const r = reader({ catalog: catalogMonths, live: read });
      for (const key of ["mrr", "payingCustomers"] as const) {
        for (const months of [3, 6, 12] as const) expect(await readMeasure(r, { key, months }), `${key} ${months}`).toMatchObject({ value: null, why: "window" });
        expect(await readMeasure(r, { key, grain: "total", months: 12 })).toMatchObject({ value: null, why: "window" });
      }
      expect(read.mock.calls.some((c) => (c[3] as { by: string }).by === "month")).toBe(false);
      // A flow's months still add up to one total.
      expect(await readMeasure(r, { key: "monthlyRevenue", months: 12 })).toMatchObject({ value: 12 * 1000 + 100 * 66, months: 12 });
    });

    it("keeps zero months as real zeros, whether before an account had sales or in a quiet month", async () => {
      vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
      // Stripe gives months with nothing as zeros, before an account existed and when a shop sold
      // nothing alike: November to June here, then 1,000, 1,100, 1,200 and 1,300.
      const r = reader({ catalog: catalogMonths, live: monthRead({ first: "2026-07-01" }) });
      const year = await readMeasure(r, { key: "monthlyRevenue", grain: "month", months: 12 });
      expect(year).toMatchObject({ value: 4600, months: 12, period: { from: "2025-11-01", to: "2026-10-31" } });
      expect(year).not.toHaveProperty("since");
      expect(year.series!.map((p) => p.value)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1000, 1100, 1200, 1300]);
      expect(await readMeasure(r, { key: "monthlyRevenue", months: 6 })).toMatchObject({ value: 4600, period: { from: "2026-05-01", to: "2026-10-31" } });
      const mrr = await readMeasure(r, { key: "mrr", grain: "month" });
      expect(mrr).toMatchObject({ value: 530, period: { from: "2025-11-01", to: "2026-10-31" } });
      expect(mrr.series!.map((p) => p.value).slice(-5)).toEqual([0, 500, 510, 520, 530]);
      // A quiet month after the first is a zero too, and every month zero is no figure.
      const quiet = await readMeasure(reader({ catalog: catalogMonths, live: monthRead({ first: "2026-07-01", zero: "2026-09-01" }) }), { key: "monthlyRevenue", grain: "month", months: 12 });
      expect(quiet.series!.map((p) => p.value).slice(-4)).toEqual([1000, 1100, 0, 1300]);
      expect(quiet).toMatchObject({ value: 3400, period: { from: "2025-11-01", to: "2026-10-31" } });
      const none = await readMeasure(reader({ catalog: catalogMonths, live: monthRead({ first: "2027-01-01" }) }), { key: "monthlyRevenue", grain: "month", months: 12 });
      expect(none).toMatchObject({ value: null, why: "nothing" });
    });

    it("keeps 3 months on the daily read whole, zero months and all, switch on or off", async () => {
      // Days before October are zeros.
      const newer = vi.fn(async (c: TenantContext, a: unknown, id: string, query: unknown) => {
        const q = query as { from?: string; to?: string };
        if (!q.from || !q.to) return live(c, a, id, query);
        return { ok: true as const, status: 200 as const, value: answer("revenue", q.from, q.to, inPounds(rows(q.from, q.to, (_i, day) => ({ monthlyRevenue: day < "2026-10-01" ? 0 : 100 })))) };
      });
      for (const on of ["true", "false"]) {
        vi.stubEnv("CONNECTOR_MONTHS_ENABLED", on);
        const three = await readMeasure(reader({ catalog: catalogMonths, live: newer }), { key: "monthlyRevenue", grain: "month", months: 3 });
        expect(three, on).toMatchObject({ value: 3100, months: 3, period: { from: "2026-08-01", to: "2026-10-31" } });
        expect(three, on).not.toHaveProperty("since");
        expect(three.series!.map((p) => p.value), on).toEqual([0, 0, 3100]);
      }
      expect(newer.mock.calls.some((c) => (c[3] as { by: string }).by === "month")).toBe(false);
    });

    it("gives no figure, never a zero, when a month is missing from the read", async () => {
      vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
      const r = reader({ catalog: catalogMonths, live: monthRead({ skip: "2026-03-01" }) });
      expect(await readMeasure(r, { key: "monthlyRevenue", months: 12 })).toMatchObject({ value: null, why: "short" });
    });

    it("can't reach 12 months from a tool with no month rows, and never reads another brand's connection", async () => {
      vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
      expect(await readMeasure(reader({ catalog, live: monthRead() }), { key: "monthlyRevenue", months: 12 })).toMatchObject({ value: null, why: "window" });
      const read = monthRead();
      const other = await readMeasure(measureReader(OTHER, { db, now: () => NOW, catalog: catalogMonths, live: read }), { key: "monthlyRevenue", months: 12 });
      expect(other).toMatchObject({ value: null, why: "not_connected" });
      expect(read).not.toHaveBeenCalled();
    });
  });
});

describe("a subscriptions tool's numbers: ARR, monthly churn and net retention (ChartMogul)", () => {
  // Made up: 40 customers at the end of January 2024 and one more each month, so 72 in September
  // 2026, 73 in October and 74 in November, at 100.00 a month each (testing/chartmogul.ts).
  const OCTOBER = { from: "2026-10-01", to: "2026-10-31" };
  const chartmogul = (over: MadeUpChartMogul = {}, now = NOW, ctx = ACME) => {
    const cm = madeUpChartMogul(over);
    return { cm, r: measureReader(ctx, { db, now: () => now, catalog: chartmogulCatalog, live: chartmogulLive(cm, now) }) };
  };

  beforeEach(async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
    await seedChartMogul(ACME, db);
  });

  it("give the last finished month's churn out of the customers it started with, and its net retention, from one read", async () => {
    const { cm, r } = chartmogul();
    const churn = await readMeasure(r, { key: "customerChurn" });
    expect(churn).toMatchObject({ value: 3.1, base: 72, period: OCTOBER, band: "tens", grain: "total", source: { kind: "connected", connectionId: CHARTMOGUL_CONNECTION, connector: "ChartMogul", from: "live" } });
    const kept = await readMeasure(r, { key: "netRevenueRetention" });
    expect(kept).toMatchObject({ value: 108.4, period: OCTOBER, band: null, source: { connector: "ChartMogul" } });
    for (const v of [churn, kept]) for (const k of ["series", "months", "trend", "currency"]) expect(v, k).not.toHaveProperty(k);
    expect(kept).not.toHaveProperty("base");
    // One read by month gave both.
    expect(cm.asked().filter((u) => u.startsWith("/v1/metrics/all"))).toHaveLength(1);
    expect(cm.asked().filter((u) => u.startsWith("/v2/metrics/net_mrr_retention"))).toHaveLength(1);
  });

  it("give no churn for a month that started with under 10 customers, and no net retention with too few a year before", async () => {
    // 5 customers at the end of June 2026 and one more each month: 8 at the end of September.
    const { r } = chartmogul({ first: "2026-06-01", customers: (i) => 5 + i });
    expect(await readMeasure(r, { key: "customerChurn" })).toMatchObject({ value: null, why: "small_base", base: 8, period: OCTOBER });
    expect(await readMeasure(r, { key: "netRevenueRetention" })).toMatchObject({ value: null, why: "nothing" });
    // Ten is enough.
    expect(await readMeasure(chartmogul({ first: "2026-06-01", customers: (i) => 7 + i }).r, { key: "customerChurn" })).toMatchObject({ value: 3.1, base: 10 });
    // The first customers came that month: it started with none, which is too few, not a number the tool didn't give.
    expect(await readMeasure(chartmogul({ first: "2026-10-01", customers: (i) => 12 + i }).r, { key: "customerChurn" })).toMatchObject({ value: null, why: "small_base", base: 0, period: OCTOBER });
  });

  it("show a month nobody left as 0%, and never stand an older month in for one with no figure", async () => {
    expect(await readMeasure(chartmogul({ churn: () => 0 }).r, { key: "customerChurn" })).toMatchObject({ value: 0, base: 72, period: OCTOBER });
    // October (the 34th month) has none; September does.
    const { r } = chartmogul({ churn: (i) => (i === 33 ? null : 3.1), retention: (month) => (month === "2026-10-01" ? null : 108.4) });
    for (const key of ["customerChurn", "netRevenueRetention"] as const) expect(await readMeasure(r, { key }), key).toMatchObject({ value: null, why: "nothing", period: OCTOBER, source: { connector: "ChartMogul" } });
  });

  it("read the month before while the tool's own zone hasn't finished UTC's last month", async () => {
    // 1 December in UTC, still 30 November in Los Angeles.
    const first = new Date("2026-12-01T03:00:00.000Z");
    expect(await readMeasure(chartmogul({ timeZone: "America/Los_Angeles" }, first).r, { key: "customerChurn" })).toMatchObject({ value: 3.1, base: 72, period: OCTOBER });
    expect(await readMeasure(chartmogul({}, first).r, { key: "customerChurn" })).toMatchObject({ value: 3.1, base: 73, period: { from: "2026-11-01", to: "2026-11-30" } });
  });

  it("are never read while month reads are off, and never asked for over a window or as a chart", async () => {
    const { cm, r } = chartmogul();
    for (const key of ["customerChurn", "netRevenueRetention"] as const) {
      expect((await readMeasure(r, { key, months: 12 })).why, key).toBe("window");
      expect((await readMeasure(r, { key, grain: "month" })).why, key).toBe("window");
    }
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "false");
    const off = chartmogul().r;
    for (const key of ["customerChurn", "netRevenueRetention"] as const) expect((await readMeasure(off, { key })).why, key).toBe("off");
    expect((await availableMeasures(off, { keys: ["arr", "customerChurn", "netRevenueRetention"] })).map((a) => [a.key, a.state])).toEqual([["arr", "readable"], ["customerChurn", "off"], ["netRevenueRetention", "off"]]);
    expect(cm.transport).not.toHaveBeenCalled();
  });

  it("take ARR as the tool gives it, never 12 times its month, as of a day or each month's end", async () => {
    const { r } = chartmogul();
    expect(await readMeasure(r, { key: "mrr" })).toMatchObject({ value: 7400, currency: "GBP", period: { to: "2026-11-25" } });
    expect(await readMeasure(r, { key: "arr" })).toMatchObject({ value: 7400 * 12 + 500, currency: "GBP", period: { to: "2026-11-25" } });
    const chart = await readMeasure(r, { key: "arr", grain: "month" });
    expect(chart).toMatchObject({ value: 7300 * 12 + 500, months: 12, period: { from: "2025-11-01", to: "2026-10-31" } });
    expect(chart.series).toHaveLength(12);
  });

  it("chart the months the tool has finished on the 1st, when its zone is behind UTC, never none for the one it hasn't", async () => {
    // 1 December in UTC, still 30 November in Los Angeles: its last finished month is October.
    const first = new Date("2026-12-01T03:00:00.000Z");
    const behind = chartmogul({ timeZone: "America/Los_Angeles" }, first);
    for (const [key, value] of [["mrr", 7300], ["arr", 7300 * 12 + 500], ["payingCustomers", 73]] as const) {
      const chart = await readMeasure(behind.r, { key, grain: "month", months: 12 });
      expect(chart, key).toMatchObject({ value, months: 12, period: { from: "2025-11-01", to: "2026-10-31" } });
      expect(chart.series, key).toHaveLength(12);
    }
    // One read by month gave all three.
    expect(behind.cm.asked().filter((u) => u.startsWith("/v1/metrics/all"))).toHaveLength(1);
    // In London November is finished, and the spare month before the 12 isn't shown.
    const london = await readMeasure(chartmogul({}, first).r, { key: "mrr", grain: "month", months: 12 });
    expect(london).toMatchObject({ value: 7400, period: { from: "2025-12-01", to: "2026-11-30" } });
    expect(london.series!.map((p) => p.start)).toEqual(Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2025, 11 + i, 1)).toISOString().slice(0, 10)));
    // A month before the first customers is a real zero, as any other.
    expect((await readMeasure(chartmogul({ first: "2026-01-01" }, first).r, { key: "mrr", grain: "month", months: 12 })).series![0]).toEqual({ start: "2025-12-01", value: 0 });
  });

  const beside = (over: Partial<MeasureDeps> = {}) => {
    const r = measureReader(ACME, { db, now: () => NOW, ...besideStripe(NOW), ...over });
    const toolOf = async (key: MeasureKey) => {
      const v = await readMeasure(r, { key });
      return v.source.kind === "connected" ? v.source.connector : v.why;
    };
    return { r, toolOf };
  };

  it("come from Stripe while ChartMogul's calls are paused or its last one failed, and from ChartMogul again once they work", async () => {
    const tool = async (health: Partial<ConnectionHealth>, now = NOW) => {
      db = new FakeFirestore();
      await seedStripe(ACME, db);
      await seedChartMogul(ACME, db, { health });
      return beside({ db, now: () => now }).toolOf("mrr");
    };
    const until = new Date(NOW.getTime() + 60 * 60_000).toISOString();
    expect(await tool({ state: "paused", failures: 5, pausedUntil: until })).toBe("Stripe");
    expect(await tool({ state: "check", failures: 1 })).toBe("Stripe");
    expect(await tool({ state: "ok" })).toBe("ChartMogul");
    // With no other tool for it, a failing one is still asked: its next call may work.
    db = new FakeFirestore();
    await seedChartMogul(ACME, db, { health: { state: "check", failures: 1 } });
    expect(await beside({ db }).toolOf("customerChurn")).toBe("ChartMogul");
  });

  it("name the tool when it is broken, as when one read of it fails", async () => {
    db = new FakeFirestore();
    await seedChartMogul(ACME, db, { health: { state: "broken", failures: 1 } });
    expect(await readMeasure(chartmogul().r, { key: "customerChurn" })).toMatchObject({ value: null, why: "failed", failedTool: "ChartMogul", source: { kind: "own" } });
    // One not shared, or not connected, wasn't read at all.
    db = new FakeFirestore();
    await seedChartMogul(ACME, db, { grants: [{ to: "members", can: "read" }] });
    const closed = await readMeasure(chartmogul().r, { key: "customerChurn" });
    expect([closed.why, closed.failedTool]).toEqual(["not_shared", undefined]);
  });

  it("keep a number from the tool it is already shown from, and the kept list apart for each", async () => {
    await seedStripe(ACME, db);
    const { toolOf } = beside({ prefer: { mrr: STRIPE_CONNECTION } });
    expect(await toolOf("mrr")).toBe("Stripe");
    expect(await toolOf("payingCustomers")).toBe("ChartMogul");
    // The 60 second answer is kept for each set of tools, never one for the other.
    for (const k of ["CONNECTOR_MCP_ENABLED", "CONNECTOR_STRIPE_ENABLED", "CONNECTOR_CHARTMOGUL_ENABLED"]) vi.stubEnv(k, "true");
    resetMeasureCache();
    const given = async (prefer?: MeasureDeps["prefer"]) => {
      const [mrr] = await availableMeasures(measureReader(ACME, { db, now: () => NOW, ...(prefer ? { prefer } : {}) }), { keys: ["mrr"] });
      return mrr!.coverage?.state === "measured" ? mrr!.coverage.connector : mrr!.state;
    };
    expect(await given()).toBe("ChartMogul");
    expect(await given({ mrr: STRIPE_CONNECTION })).toBe("Stripe");
    expect(await given()).toBe("ChartMogul");
  });

  it("come from one tool when Stripe is connected too, payments stay with Stripe, and a number a deck holds keeps its tool", async () => {
    await seedStripe(ACME, db);
    const { r, toolOf } = beside();
    // Stripe was connected first.
    for (const key of ["mrr", "arr", "payingCustomers", "customerChurn", "netRevenueRetention"] as const) expect(await toolOf(key), key).toBe("ChartMogul");
    expect(await toolOf("monthlyRevenue")).toBe("Stripe");
    expect(await readMeasure(r, { key: "mrr", connectionId: STRIPE_CONNECTION })).toMatchObject({ value: 6200, source: { connector: "Stripe" } });
    const [mrr] = await availableMeasures(r, { keys: ["mrr"] });
    expect(mrr).toMatchObject({ state: "readable", coverage: { state: "measured", connector: "ChartMogul", alsoConnected: [{ connectionId: STRIPE_CONNECTION, connector: "Stripe" }] } });
  });

  it("say not shared or not connected as any tool's do, and are never another brand's", async () => {
    const keys = ["arr", "customerChurn", "netRevenueRetention"] as const;
    expect((await availableMeasures(chartmogul({}, NOW, OTHER).r, { keys })).map((a) => a.state)).toEqual(["not_connected", "not_connected", "not_connected"]);
    db = new FakeFirestore();
    await seedChartMogul(ACME, db, { grants: [{ to: "members", can: "read" }] });
    expect((await availableMeasures(chartmogul().r, { keys })).map((a) => a.state)).toEqual(["not_shared", "not_shared", "not_shared"]);
  });

  it("can be filled only where this copy has a tool that gives them", () => {
    const fills = (catalog: () => ConnectorManifest[]) => (["waitlistSignups", "mrr", "monthlyRevenue", "arr", "customerChurn", "netRevenueRetention", "retainedShare"] as const).filter((key) => canFill(measureReader(ACME, { db, now: () => NOW, catalog }), key));
    expect(fills(() => [])).toEqual(["waitlistSignups"]);
    expect(fills(stripeCatalog)).toEqual(["waitlistSignups", "mrr", "monthlyRevenue"]);
    expect(fills(chartmogulCatalog)).toEqual(["waitlistSignups", "mrr", "arr", "customerChurn", "netRevenueRetention"]);
  });
});

describe("what the brand holds", () => {
  it("lists every measure, with a row per launch, and keeps the answer for 60 seconds", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    db.seed("campaigns", "camp_spring", { tenantId: "ten_acme", waitlistName: "Spring launch" });
    db.seed("campaigns", "camp_beta", { tenantId: "ten_acme", waitlistName: "Acme beta" });
    for (let i = 0; i < 3; i++) db.seed("contacts", `c${i}`, { tenantId: "ten_acme", memberOf: ["all", "launch:any", "launch:camp_spring"] });
    for (let i = 0; i < 12; i++) db.seed("signups", `s${i}`, { tenantId: "ten_acme", campaignId: "camp_spring", status: "verified_active", createdAt: ago(1 + i * 6) });

    const first = await availableMeasures(reader());
    const by = (list: typeof first, key: string) => list.filter((a) => a.key === key);
    expect(by(first, "launchSignups").map((a) => [a.value.subject?.name, a.state, a.value.value]).sort()).toEqual([
      ["Acme beta", "not_set_up", null],
      ["Spring launch", "held", 3],
    ]);
    expect(by(first, "waitlistSignups")[0]).toMatchObject({ state: "held", value: { value: 12, weeks: 12 } });
    expect(by(first, "inviteSignupRate")[0]!.state).toBe("off");
    expect(by(first, "ga4Sessions")[0]!.state).toBe("off");
    expect(by(first, "activeProductUsers")[0]).toMatchObject({ state: "not_set_up", value: { why: "no_product" } });
    expect(by(first, "netBurn")[0]!.state).toBe("typed_only");
    expect(new Set(first.map((a) => a.key)).size).toBe(28);

    db.seed("contacts", "late", { tenantId: "ten_acme", memberOf: ["all", "launch:any", "launch:camp_spring"] });
    const counted = vi.spyOn(TenantCollection.prototype, "count");
    const kept = await availableMeasures(reader({}, new Date(NOW.getTime() + 30_000)), { keys: ["waitlistPeople"] });
    expect(kept[0]!.value.value).toBe(3);
    expect(counted).not.toHaveBeenCalled();
    // fresh reads again inside the 60 seconds (a tool just shared in another tab), and keeps the new answer.
    const fresh = await availableMeasures(reader({}, new Date(NOW.getTime() + 31_000)), { keys: ["waitlistPeople"], fresh: true });
    expect(fresh[0]!.value.value).toBe(4);
    expect(counted).toHaveBeenCalled();
    counted.mockClear();
    expect((await availableMeasures(reader({}, new Date(NOW.getTime() + 32_000)), { keys: ["waitlistPeople"] }))[0]!.value.value).toBe(4);
    expect(counted).not.toHaveBeenCalled();
    const later = await availableMeasures(reader({}, new Date(NOW.getTime() + 61_000)), { keys: ["waitlistPeople"] });
    expect(later[0]!.value.value).toBe(4);
  });
});
