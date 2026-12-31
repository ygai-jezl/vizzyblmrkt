import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UseDeps } from "@/lib/connectors/byUse";
import { connect, disconnect, readLiveFor, setGrants } from "@/lib/connectors/service";
import type { Transport } from "@/lib/connectors/safeFetch";
import { fakeMcpServer } from "@/lib/connectors/testing/mcpServer";
import { answer as google } from "@/lib/connectors/testing/providers";
import { seedSite, SITE_CONNECTION, siteCatalog, siteLive, type Did, type MadeUpSite } from "@/lib/connectors/testing/siteActions";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { STRIPE_CONNECTION, seedStripe, stripeCatalog, stripeLive } from "@/lib/connectors/testing/stripeMonths";
import { changeDataConnection, eraseResultWeeks, forTenant, readResultWeeks, resultWeekId, type TenantContext } from "@/lib/tenant";
import { listAllTenants } from "@/lib/tenant/registry";
import { setUpList } from "@/lib/raise/updates/list";
import { failingDocReads, failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { indexCheckingFirestore, withNoIndex, type QueryRun } from "@/lib/tenant/testing/queryIndex";
import type { ResultPick } from "@/lib/types/brandResult";
import { freshCollect } from "@/lib/types/dataConnection";
import { BOOKINGS, CLUB, KILN, ORDERS, OTHER, seedApp, seedKiln } from "./testing/kiln";
import { oneNumberOn } from "./testing/on";
import { codeFor, seedArticle, seedBooking, seedClick, seedEmail, seedJourney, seedNewsletter, seedPost, seedSignup } from "./testing/week";
import { isResultTick, LOOKUPS_AT_ONCE, RESULT_WEEKS_BUDGET_MS, runResultWeeks, type ResultTickDeps } from "./tick";

// The job that keeps each brand's week (BRAND_RESULT_ENABLED), for a made-up pottery studio and its
// neighbours. The tool is a stand in, so no provider is called.

/** The first of the job's own ticks at or after a moment. */
function tickFrom(iso: string): Date {
  let ms = Math.floor(Date.parse(iso) / 120_000) * 120_000;
  while (!isResultTick(ms)) ms += 120_000;
  return new Date(ms + 1_000);
}
const W46 = "2026-W46";
const WEDNESDAY = tickFrom("2026-11-18T09:00:00.000Z");
const at = "2026-10-05T09:00:00.000Z";
const SIGNUPS: ResultPick = { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow", at };
const PAYMENTS: ResultPick = { number: { kind: "payments", connectionId: STRIPE_CONNECTION }, name: "Payments taken", source: "Stripe", at };
const EVENT: ResultPick = { ...BOOKINGS, at };
const ACTION: ResultPick = { ...ORDERS, at };
const later = (from: Date, hours: number) => tickFrom(new Date(from.getTime() + hours * 3_600_000).toISOString());
const refused: UseDeps["live"] = async () => ({ ok: false, status: 502, error: "provider_unavailable" }) as never;
const NIA = { kind: "human", uid: "usr_nia", role: "admin" } as const;

let db: FakeFirestore;
const run = (now: Date, over: ResultTickDeps = {}, leftMs = 60_000) =>
  runResultWeeks({ deadlineMs: Date.now() + leftMs, startedMs: now.getTime() }, { db, now, catalog: stripeCatalog, live: stripeLive({ now }) as UseDeps["live"], listTenants: () => listAllTenants(db), ...over });
const rows = async (ctx: TenantContext = KILN) => (await forTenant(ctx, db).resultWeeks.find()).sort((a, b) => a.week.localeCompare(b.week));
const row = async (pick: ResultPick = SIGNUPS, week = W46, ctx: TenantContext = KILN) => (await readResultWeeks(ctx, pick.number, [week], db)).get(week);
/** Date.now() moves on only when it is told to. */
function clock() {
  let ms = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => ms);
  return { wait: (more: number) => void (ms += more), now: () => ms };
}
/**
 * The real way to Stripe, up to the network, for the pottery: a session is opened, asked for the numbers and then
 * for the account's currency, and closed. `on` is told of each request before it is answered, and may answer it itself.
 */
async function realStripe(on: (what: string) => Response | void) {
  for (const k of ["CONNECTOR_MCP_ENABLED", "CONNECTOR_STRIPE_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "made-up-vault-root-0123456789abcdef");
  const id = "dcn_slowstripeaaaaaaaaaa";
  const pick: ResultPick = { ...PAYMENTS, number: { kind: "payments", connectionId: id } };
  seedKiln(db, { resultPick: pick });
  const days = Array.from({ length: 7 }, (_, i) => `2026-11-${String(9 + i).padStart(2, "0")}T00:00:00.000Z`);
  const stripe = fakeMcpServer({
    sessionId: "made-up",
    tools: {
      stripe_api_read: () => ({ id: "acct_madeup0000000001", object: "account", default_currency: "gbp", settings: { dashboard: { display_name: "Kiln" } }, business_profile: { name: "Kiln" } }),
      stripe_analytics: () => ({ tooltip: "x", result: { data: days.map((timestamp, i) => ({ id: `m${i}`, dimensions: {}, results: [{ currency: null, metric: "m", name: "n", value: "10000" }], timestamp })), next_page_url: null, livemode: false } }),
    },
  });
  const own = { db, transport: stripe.transport, limit: async () => false, log: () => {}, now: WEDNESDAY };
  expect(await connect(KILN, NIA, "stripe", { fields: { apiKey: "rk_test_madeup000000000" } }, { ...own, newId: () => id })).toMatchObject({ ok: true });
  await setGrants(KILN, NIA, id, { grants: PLANNING }, own);
  const asked: string[] = [];
  const transport: Transport = async (url, init, opts) => {
    const body = init.body ? (JSON.parse(String(init.body)) as { method: string; params?: { name?: string } }) : { method: "close" };
    const what = body.params?.name ?? body.method;
    asked.push(what);
    return on(what) ?? stripe.transport(url, init, opts);
  };
  const live: UseDeps["live"] = (ctx, actor, connection, query, deps) => readLiveFor(ctx, actor, connection, query, { ...deps, transport, log: () => {} });
  return { id, pick, asked, over: { live, catalog: undefined, limit: async () => false } satisfies ResultTickDeps };
}

beforeEach(() => {
  db = new FakeFirestore();
  oneNumberOn();
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("LIFECYCLE_ENABLED", "true");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("when the job runs", () => {
  beforeEach(() => seedKiln(db, { resultPick: SIGNUPS }));

  it("does nothing with the switch off", async () => {
    vi.stubEnv("BRAND_RESULT_ENABLED", "");
    const list = vi.fn(async () => listAllTenants(db));
    expect(await run(WEDNESDAY, { listTenants: list })).toEqual({ brands: 0, kept: 0, waiting: 0, failed: 0 });
    expect(list).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });

  it("does nothing on the 14 ticks of 15 that aren't its own, judged by when the tick began", async () => {
    // Offset 12: the lifecycle tick's own list of who runs when has nobody else there.
    expect(Array.from({ length: 30 }, (_, i) => i).filter((i) => isResultTick(i * 120_000))).toEqual([12, 27]);
    const list = vi.fn(async () => listAllTenants(db));
    for (let i = 1; i < 15; i++) {
      const other = new Date(WEDNESDAY.getTime() + i * 120_000);
      expect(isResultTick(other.getTime())).toBe(false);
      await run(other, { listTenants: list });
    }
    expect(list).not.toHaveBeenCalled();
    // The journeys before it took two minutes: still this tick's turn.
    await runResultWeeks({ deadlineMs: Date.now() + 60_000, startedMs: WEDNESDAY.getTime() }, { db, now: new Date(WEDNESDAY.getTime() + 120_000), listTenants: list });
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("counts a week from the Wednesday after it, where the brand is", async () => {
    await run(tickFrom("2026-11-17T22:50:00.000Z"));
    expect((await rows()).map((r) => r.week)).toEqual(["2026-W45"]);
    await run(tickFrom("2026-11-18T00:00:00.000Z"));
    expect((await rows()).map((r) => r.week)).toEqual(["2026-W45", W46]);
    // Wednesday comes later in New York.
    seedKiln(db, { resultPick: SIGNUPS, timeZone: "America/New_York" }, "ten_other");
    await run(tickFrom("2026-11-18T04:00:00.000Z"));
    expect((await rows(OTHER)).map((r) => r.week)).toEqual(["2026-W45"]);
  });
});

describe("a brand's week", () => {
  it("is kept once, with what went out and what came from it, and never changes", async () => {
    seedKiln(db, { resultPick: SIGNUPS });
    seedPost(db, "A team day in clay");
    seedSignup(db, "su_1", { utm: { content: db.raw("campaign_scheduled_posts", "A team day in clay")?.linkTag } });
    seedSignup(db, "su_2");
    expect(await run(WEDNESDAY)).toEqual({ brands: 1, kept: 1, waiting: 0, failed: 0 });
    const kept = await row();
    expect(kept).toMatchObject({
      tenantId: "ten_kiln",
      week: W46,
      from: "2026-11-09",
      to: "2026-11-15",
      timeZone: "Europe/London",
      number: { kind: "signups" },
      name: "Waitlist sign-ups",
      source: "YouGrow",
      state: "kept",
      waits: 0,
      retryAt: null,
      value: 2,
      missing: null,
      traced: 1,
      capped: false,
      createdAt: WEDNESDAY.toISOString(),
    });
    expect(kept?.items).toMatchObject([{ kind: "linkedin", title: "A team day in clay", came: 1 }]);
    // Somebody is deleted since, and the job comes round again: the week stands as it was counted.
    await forTenant(KILN, db).signups.delete("su_2");
    expect(await run(later(WEDNESDAY, 1))).toEqual({ brands: 0, kept: 0, waiting: 0, failed: 0 });
    expect(await rows()).toEqual([kept]);
  });

  it("says nothing of who signed up, who clicked or who chose the number", async () => {
    seedKiln(db, { resultPick: { ...SIGNUPS, by: "usr_nia" } });
    seedSignup(db, "su_marta", { email: "marta@example.com", name: "Marta" });
    await run(WEDNESDAY);
    expect(JSON.stringify(await rows())).not.toMatch(/marta|usr_nia|su_/i);
  });

  it("is its own brand's only", async () => {
    seedKiln(db, { resultPick: SIGNUPS });
    seedKiln(db, { resultPick: SIGNUPS }, "ten_other");
    seedSignup(db, "su_1");
    seedSignup(db, "su_2", { tenantId: "ten_other" });
    seedSignup(db, "su_3", { tenantId: "ten_other" });
    expect(await run(WEDNESDAY)).toMatchObject({ brands: 2, kept: 2 });
    expect([(await row())?.value, (await row(SIGNUPS, W46, OTHER))?.value]).toEqual([1, 2]);
  });

  it("starts again for a new number, and leaves what the old one counted", async () => {
    seedKiln(db, { resultPick: SIGNUPS });
    seedApp(db);
    seedSignup(db, "su_1");
    seedBooking(db, "ev_1", "pu_1");
    seedBooking(db, "ev_2", "pu_2");
    await run(WEDNESDAY);
    seedKiln(db, { resultPick: EVENT });
    expect(await run(later(WEDNESDAY, 1))).toMatchObject({ brands: 1, kept: 1 });
    expect([(await row(SIGNUPS))?.value, (await row(EVENT))?.value]).toEqual([1, 2]);
    // Back to the first: its week is still there, and isn't counted again.
    seedKiln(db, { resultPick: SIGNUPS });
    expect(await run(later(WEDNESDAY, 2))).toMatchObject({ brands: 0 });
  });

  it("is kept without a number, and doesn't wait, when the app has never sent the action", async () => {
    seedKiln(db, { resultPick: EVENT });
    seedApp(db);
    seedNewsletter(db, "Issue 4");
    expect(await run(WEDNESDAY)).toEqual({ brands: 1, kept: 1, waiting: 0, failed: 0 });
    expect(await row(EVENT)).toMatchObject({ state: "kept", value: null, traced: null, missing: { tool: "Kiln Club", why: "never_sent" }, items: [{ title: "Issue 4", came: null }] });
  });

  it("is kept without a number, and doesn't wait, when the brand was stopped for some of it", async () => {
    seedKiln(db, { resultPick: SIGNUPS, stops: [{ from: "2026-11-02T09:00:00.000Z", to: "2026-11-10T09:00:00.000Z" }] });
    seedSignup(db, "su_1");
    seedNewsletter(db, "Issue 4");
    expect(await run(WEDNESDAY)).toEqual({ brands: 1, kept: 1, waiting: 0, failed: 0 });
    expect(await row()).toMatchObject({ state: "kept", value: null, waits: 0, missing: { why: "brand_stopped", href: null }, items: [{ title: "Issue 4", came: null }] });
    // The week after it is whole.
    seedSignup(db, "su_2", { createdAt: "2026-11-18T12:00:00.000Z" });
    await run(tickFrom("2026-11-25T09:00:00.000Z"));
    expect(await row(SIGNUPS, "2026-W47")).toMatchObject({ state: "kept", value: 1, missing: null });
  });

  it("isn't counted for a brand that is stopped, or has picked nothing", async () => {
    seedKiln(db, { resultPick: SIGNUPS, status: "suspended" });
    seedKiln(db, {}, "ten_other");
    expect(await run(WEDNESDAY)).toMatchObject({ brands: 0 });
    expect(db.dump("result_weeks")).toEqual([]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("says from which day it was counted, when the brand came part way through it", async () => {
    seedKiln(db, { resultPick: SIGNUPS, createdAt: "2026-11-11T09:00:00.000Z" });
    seedSignup(db, "su_1");
    await run(WEDNESDAY);
    expect(await row()).toMatchObject({ state: "kept", value: 1, countedFrom: "2026-11-11" });
  });

  it("leaves no row, and takes nobody's place, for brands that weren't here yet", async () => {
    for (const id of ["ten_a", "ten_b", "ten_c"]) seedKiln(db, { resultPick: SIGNUPS, createdAt: "2026-11-17T09:00:00.000Z" }, id);
    seedKiln(db, { resultPick: SIGNUPS });
    expect(await run(WEDNESDAY)).toEqual({ brands: 1, kept: 1, waiting: 0, failed: 0 });
    expect(db.dump("result_weeks").map((r) => r.tenantId)).toEqual(["ten_kiln"]);
  });
});

describe("its queries", () => {
  // Firestore refuses one that needs an index it doesn't have, and only once deployed.
  it.each([["sign-ups", SIGNUPS], ["payments", PAYMENTS], ["an app's action", EVENT], ["something done on the site", ACTION]] as const)("all have the index they need, for %s", async (_name, pick) => {
    vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
    seedKiln(db, { resultPick: pick });
    seedApp(db);
    await seedStripe(KILN, db);
    await seedSite(KILN, db);
    const { list } = await setUpList(KILN, "Harbour Kiln Pottery", { db });
    seedPost(db, "A team day in clay");
    seedPost(db, "An older post", {}, "2026-10-12T09:00:00.000Z");
    seedNewsletter(db, "Issue 4");
    seedArticle(db, "What to wear", "https://harbourkiln.example/journal/what-to-wear");
    seedJourney(db, "lcj_welcome", "Welcome");
    seedEmail(db, "lcj_welcome", "pu_1", { connectionId: CLUB, recipientKind: "product_user" });
    seedClick(db, "lcj_welcome", "pu_1", "2026-11-13T10:00:00.000Z");
    seedBooking(db, "ev_1", "pu_1");
    seedSignup(db, "su_1", { utm: { content: codeFor.post("An older post") } });
    seedSignup(db, "su_2", { utm: { content: codeFor.email("lcj_welcome", "e1") } });
    seedSignup(db, "su_3", { utm: { content: codeFor.newsletter("Never sent") } });
    seedSignup(db, "su_investor", { campaignId: list.id });
    const runs: QueryRun[] = [];
    const tags = [codeFor.post("An older post"), codeFor.email("lcj_welcome", "e1"), codeFor.newsletter("Never sent")];
    const site = { catalog: siteCatalog, live: siteLive(tags.map((tag) => ({ action: "order_placed", on: "2026-11-13", tag })), { now: WEDNESDAY }) };
    expect(await run(WEDNESDAY, { ...(pick === ACTION ? site : {}), db: indexCheckingFirestore(db, runs) })).toMatchObject({ kept: 1, failed: 0 });
    // Everything a week is made of was asked for: nothing here is passed by never being run.
    const asked = new Set(runs.map((r) => r.collection));
    const theirOwn = pick === SIGNUPS ? ["signups", "campaigns"] : pick === EVENT ? ["product_events"] : pick === ACTION ? ["data_connections", "lifecycle_versions"] : [];
    for (const c of ["campaign_scheduled_posts", "broadcasts", "email_events", "workspaces", "product_connections", ...theirOwn]) expect(asked, c).toContain(c);
    expect(withNoIndex(runs)).toEqual([]);
  });
});

describe("a week whose tool can't be read", () => {
  beforeEach(async () => {
    seedKiln(db, { resultPick: PAYMENTS });
    await seedStripe(KILN, db);
  });

  it("is the seven days added up when it can", async () => {
    expect(await run(WEDNESDAY)).toEqual({ brands: 1, kept: 1, waiting: 0, failed: 0 });
    const kept = await row(PAYMENTS);
    expect(kept).toMatchObject({ state: "kept", value: 700, currency: "GBP", traced: null });
    expect(kept).not.toHaveProperty("toolZone");
    // Elsewhere, Stripe's days aren't the brand's.
    const theirs: ResultPick = { ...PAYMENTS, number: { kind: "payments", connectionId: "dcn_stripemonthsbbbbbbbb" } };
    await seedStripe(OTHER, db, "dcn_stripemonthsbbbbbbbb");
    seedKiln(db, { resultPick: theirs, timeZone: "America/New_York" }, "ten_other");
    await run(later(WEDNESDAY, 24));
    expect(await row(theirs, W46, OTHER)).toMatchObject({ value: 700, toolZone: "UTC" });
  });

  it("waits a day, twice, and is then kept with the tool named, never as a zero", async () => {
    expect(await run(WEDNESDAY, { live: refused })).toEqual({ brands: 1, kept: 0, waiting: 1, failed: 0 });
    expect(await row(PAYMENTS)).toMatchObject({ state: "waiting", waits: 1, value: null, missing: { tool: "Stripe", why: "failed", at: WEDNESDAY.toISOString() }, retryAt: new Date(WEDNESDAY.getTime() + 24 * 3_600_000).toISOString() });
    // Not looked at again before then.
    expect(await run(later(WEDNESDAY, 23), { live: refused })).toMatchObject({ brands: 0 });
    const thursday = later(WEDNESDAY, 24);
    expect(await run(thursday, { live: refused })).toMatchObject({ waiting: 1 });
    expect(await row(PAYMENTS)).toMatchObject({ state: "waiting", waits: 2 });
    const friday = later(thursday, 24);
    expect(await run(friday, { live: refused })).toMatchObject({ kept: 1, waiting: 0 });
    expect(await row(PAYMENTS)).toMatchObject({ state: "kept", waits: 2, value: null, retryAt: null, missing: { tool: "Stripe", why: "failed", href: expect.stringContaining(STRIPE_CONNECTION) } });
    // The tool is back a week later: what was kept stands.
    expect(await run(later(friday, 24))).toMatchObject({ brands: 0 });
  });

  it("is counted on the day the tool is back", async () => {
    await run(WEDNESDAY, { live: refused });
    expect(await run(later(WEDNESDAY, 24))).toMatchObject({ kept: 1 });
    expect(await row(PAYMENTS)).toMatchObject({ state: "kept", value: 700, missing: null, retryAt: null, createdAt: WEDNESDAY.toISOString() });
  });

  it("doesn't wait for what waiting won't change", async () => {
    await run(WEDNESDAY, { live: stripeLive({ now: WEDNESDAY, currency: "" }) as UseDeps["live"] });
    expect(await row(PAYMENTS)).toMatchObject({ state: "kept", waits: 0, value: null, missing: { why: "currency" } });
    seedKiln(db, { resultPick: { ...PAYMENTS, number: { kind: "payments", connectionId: "dcn_neverthere" } } });
    await run(later(WEDNESDAY, 1));
    expect(await row({ ...PAYMENTS, number: { kind: "payments", connectionId: "dcn_neverthere" } })).toMatchObject({ state: "kept", waits: 0, missing: { why: "gone" } });
  });

  it.each<[string, () => Response]>([
    ["turned YouGrow down", () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } })],
    ["asked it to slow down", () => new Response("{}", { status: 429, headers: { "content-type": "application/json" } })],
    [
      "never answered",
      () => {
        throw Object.assign(new Error("The operation timed out"), { name: "TimeoutError" });
      },
    ],
  ])("is asked again when the tool gave its numbers and then %s over their currency", async (_what, bad) => {
    let broken = true;
    const { pick, over, asked } = await realStripe((what) => (broken && what === "stripe_api_read" ? bad() : undefined));
    expect(await run(WEDNESDAY, over)).toMatchObject({ waiting: 1 });
    expect(asked).toContain("stripe_analytics");
    expect(await row(pick)).toMatchObject({ state: "waiting", waits: 1, value: null, missing: { tool: "Stripe", why: "failed" } });
    broken = false;
    expect(await run(later(WEDNESDAY, 24), over)).toMatchObject({ kept: 1 });
    expect(await row(pick)).toMatchObject({ state: "kept", value: 700, currency: "GBP", missing: null });
  });

  it("is counted once this copy's connections are switched on again", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "");
    expect(await run(WEDNESDAY)).toMatchObject({ waiting: 1 });
    expect(await row(PAYMENTS)).toMatchObject({ state: "waiting", value: null, missing: { tool: "Stripe", why: "off", href: null } });
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    expect(await run(later(WEDNESDAY, 24))).toMatchObject({ kept: 1 });
    expect(await row(PAYMENTS)).toMatchObject({ value: 700, missing: null });
  });

  it("goes with the tool, when somebody disconnects it while it is being read", async () => {
    const live: UseDeps["live"] = async (...args) => {
      const gone = await disconnect(KILN, NIA, STRIPE_CONNECTION, { db, now: WEDNESDAY, limit: async () => false, log: () => {} });
      expect(gone.ok).toBe(true);
      return stripeLive({ now: WEDNESDAY })(...(args as unknown as Parameters<ReturnType<typeof stripeLive>>)) as never;
    };
    await run(WEDNESDAY, { live });
    expect(await rows()).toEqual([]);
    // The next look says the tool is gone.
    await run(later(WEDNESDAY, 1));
    expect(await row(PAYMENTS)).toMatchObject({ state: "kept", value: null, missing: { tool: "Stripe", why: "gone", since: WEDNESDAY.toISOString() } });
  });
});

describe("something done on the brand's site", () => {
  const DID: Did[] = [{ action: "order_placed", on: "2026-11-13", tag: codeFor.post("A team day in clay"), times: 2 }, { action: "order_placed", on: "2026-11-10", page: "/shop" }];
  beforeEach(async () => {
    seedKiln(db, { resultPick: ACTION });
    seedPost(db, "A team day in clay");
    await seedSite(KILN, db);
  });
  const look = (now: Date, site: Partial<MadeUpSite> = {}, did = DID, over: ResultTickDeps = {}) => run(now, { catalog: siteCatalog, live: siteLive(did, { now, ...site }), ...over });

  it("is kept with its number, and with what brought it", async () => {
    expect(await look(WEDNESDAY)).toEqual({ brands: 1, kept: 1, waiting: 0, failed: 0 });
    const kept = await row(ACTION);
    expect(kept).toMatchObject({ state: "kept", value: 3, traced: 2, missing: null, name: "Order placed", source: "Google Analytics 4", items: [{ title: "A team day in clay", came: 2 }] });
    for (const part of ["lastOn", "inexact", "toolZone", "unread"]) expect(kept).not.toHaveProperty(part);
  });

  it("is kept with when the last one was, or that Google says it isn't exact", async () => {
    await look(WEDNESDAY, {}, [{ action: "order_placed", on: "2026-11-02" }]);
    expect(await row(ACTION)).toMatchObject({ state: "kept", value: 0, traced: 0, lastOn: "2026-11-02" });
    db = new FakeFirestore();
    seedKiln(db, { resultPick: ACTION, timeZone: "America/New_York" });
    await seedSite(KILN, db);
    const day = (heldBack: Record<string, unknown>) => google({ ...heldBack, metadata: { timeZone: "Europe/London", subjectToThresholding: true } });
    const some = { rows: [{ dimensionValues: [{ value: "20261110" }], metricValues: [{ value: "6" }] }], rowCount: 1 };
    await look(later(WEDNESDAY, 24), { on: (what) => (what === "day" ? day(some) : undefined) });
    expect(await row(ACTION)).toMatchObject({ state: "kept", value: 6, inexact: true, toolZone: "Europe/London" });
    // With none, all there were may be held back: no number, at once, as Google would say the same tomorrow.
    db = new FakeFirestore();
    seedKiln(db, { resultPick: ACTION });
    await seedSite(KILN, db);
    expect(await look(WEDNESDAY, { on: (what) => (what === "day" ? day({}) : undefined) })).toMatchObject({ kept: 1, waiting: 0 });
    expect(await row(ACTION)).toMatchObject({ state: "kept", waits: 0, value: null, traced: null, missing: { why: "inexact", href: null } });
  });

  const only = (res: () => Response): Partial<MadeUpSite> => ({ on: (what) => (what === "tag" ? res() : undefined) });

  it("waits a day, twice, when only what brought it couldn't be read, and is then kept with its number alone", async () => {
    const down = only(() => google({}, 503));
    expect(await look(WEDNESDAY, down)).toEqual({ brands: 1, kept: 0, waiting: 1, failed: 0 });
    // No number is shown while it waits: the week isn't in yet. It is held for when it is.
    const waiting = await row(ACTION);
    expect(waiting).toMatchObject({ state: "waiting", waits: 1, value: null, held: { value: 3 }, traced: null, missing: { tool: "Google Analytics 4", why: "failed", at: WEDNESDAY.toISOString() } });
    expect(waiting).not.toHaveProperty("unread");
    const thursday = later(WEDNESDAY, 24);
    expect(await look(thursday, down)).toMatchObject({ waiting: 1 });
    expect(await look(later(thursday, 24), down)).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject({ state: "kept", waits: 2, value: 3, held: null, traced: null, missing: null, retryAt: null, items: [{ title: "A team day in clay", came: null }] });
  });

  it("keeps a number it was given while it waited, when the tool can't be read again or somebody pauses it", async () => {
    const [down, silent] = [{ on: () => google({}, 503) }, only(() => google({}, 503))];
    const [thursday, friday] = [later(WEDNESDAY, 24), later(WEDNESDAY, 48)];
    const told = { state: "kept", value: 4, toolZone: "America/New_York", held: null, traced: null, missing: null };
    const orders: Did[] = [{ action: "order_placed", on: "2026-11-09", times: 4 }];
    await look(WEDNESDAY, { ...silent, timeZone: "America/New_York" }, orders);
    await look(thursday, { ...silent, timeZone: "America/New_York" }, orders);
    expect(await look(friday, down)).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject(told);
    // The same when nobody could ask it from the second day on.
    db = new FakeFirestore();
    seedKiln(db, { resultPick: ACTION });
    await seedSite(KILN, db);
    await look(WEDNESDAY, { ...silent, timeZone: "America/New_York" }, orders);
    await changeDataConnection(KILN, SITE_CONNECTION, () => ({ patch: { pausedAt: thursday.toISOString(), pausedBy: "usr_nia" }, activity: [] }), db);
    expect(await look(thursday)).toMatchObject({ waiting: 1 });
    expect(await row(ACTION)).toMatchObject({ state: "waiting", held: { value: 4 }, missing: { why: "paused" } });
    expect(await look(friday)).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject(told);
  });

  it("goes by what the tool says now rather than what it said before", async () => {
    await look(WEDNESDAY, only(() => google({}, 503)));
    // One more came in late.
    expect(await look(later(WEDNESDAY, 24), {}, [...DID, { action: "order_placed", on: "2026-11-15" }])).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject({ state: "kept", value: 4, held: null, traced: 2 });
  });

  it("never keeps a number held from another property", async () => {
    await look(WEDNESDAY, only(() => google({}, 503)));
    // The property was changed, and the old one's weeks aren't gone yet.
    await changeDataConnection(KILN, SITE_CONNECTION, () => ({ patch: { account: "properties/2000", collect: { ...freshCollect(null, 1), erasePending: [0] } }, activity: [] }), db);
    const down = { on: () => google({}, 503) };
    expect(await look(later(WEDNESDAY, 24), down)).toMatchObject({ waiting: 1 });
    expect(await row(ACTION)).toMatchObject({ gen: 1, held: null, value: null });
    expect(await look(later(WEDNESDAY, 48), down)).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject({ value: null, missing: { why: "failed" } });
  });

  it("is traced on the day the tool is back", async () => {
    await look(WEDNESDAY, only(() => google({}, 503)));
    expect(await look(later(WEDNESDAY, 24))).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject({ state: "kept", value: 3, traced: 2, missing: null });
  });

  it("is kept with its number at once when Google won't ever say what brought it", async () => {
    expect(await look(WEDNESDAY, only(() => google({ error: { code: 400, status: "INVALID_ARGUMENT" } }, 400)))).toMatchObject({ kept: 1, waiting: 0 });
    expect(await row(ACTION)).toMatchObject({ state: "kept", waits: 0, value: 3, traced: null, missing: null });
  });

  it("waits for the tool when it can't say the number either, and is kept without one", async () => {
    const down = { on: () => google({}, 503) };
    await look(WEDNESDAY, down);
    await look(later(WEDNESDAY, 24), down);
    expect(await look(later(WEDNESDAY, 48), down)).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject({ state: "kept", value: null, traced: null, missing: { tool: "Google Analytics 4", why: "failed" } });
  });

  it("goes with the tool, when somebody disconnects it while it is being read", async () => {
    const real = siteLive(DID, { now: WEDNESDAY });
    const live: UseDeps["live"] = async (...args) => {
      await disconnect(KILN, NIA, SITE_CONNECTION, { db, now: WEDNESDAY, limit: async () => false, log: () => {} });
      return real(...args);
    };
    await look(WEDNESDAY, {}, DID, { live });
    expect(await rows()).toEqual([]);
  });

  it("goes with the property, when somebody changes it while it is being read, and is counted again from the new one", async () => {
    const real = siteLive(DID, { now: WEDNESDAY });
    const change = () => changeDataConnection(KILN, SITE_CONNECTION, () => ({ patch: { account: "properties/2000", collect: freshCollect(null, 1) }, activity: [] }), db);
    let first = true;
    const live: UseDeps["live"] = async (...args) => {
      if (first) await change();
      first = false;
      return real(...args);
    };
    await look(WEDNESDAY, {}, DID, { live });
    expect(await rows()).toEqual([]);
    expect(await look(later(WEDNESDAY, 1))).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject({ value: 3, gen: 1 });
  });

  it("isn't started with less time left than Google Analytics may take, and a brand with its own number is", async () => {
    seedKiln(db, { resultPick: SIGNUPS }, "ten_other");
    // Its slowest answer is 15 seconds, and our own reads take up to 5.
    expect(await run(WEDNESDAY, { catalog: siteCatalog, live: siteLive(DID, { now: WEDNESDAY }) }, 19_000)).toMatchObject({ kept: 1 });
    expect([await row(ACTION), (await row(SIGNUPS, W46, OTHER))?.state]).toEqual([undefined, "kept"]);
    expect(await run(later(WEDNESDAY, 1), { catalog: siteCatalog, live: siteLive(DID, { now: WEDNESDAY }) }, 21_000)).toMatchObject({ kept: 1 });
    expect(await row(ACTION)).toMatchObject({ value: 3 });
  });
});

describe("a look that fails on YouGrow's side", () => {
  it("waits an hour, holds nothing against anybody, and doesn't stop the next brand", async () => {
    seedKiln(db, { resultPick: SIGNUPS });
    seedKiln(db, { resultPick: SIGNUPS }, "ten_other");
    const broken = failingFirestore(db, { collections: ["signups"], tenants: ["ten_kiln"] });
    expect(await run(WEDNESDAY, { db: broken })).toEqual({ brands: 2, kept: 1, waiting: 0, failed: 1 });
    expect(await row()).toMatchObject({ state: "waiting", waits: 0, value: null, missing: null, items: [], retryAt: new Date(WEDNESDAY.getTime() + 3_600_000).toISOString() });
    expect((await row(SIGNUPS, W46, OTHER))?.state).toBe("kept");
    expect(await run(tickFrom(new Date(WEDNESDAY.getTime() + 25 * 60_000).toISOString()))).toMatchObject({ brands: 0 });
    expect(await run(later(WEDNESDAY, 1))).toMatchObject({ kept: 1 });
    expect(await row()).toMatchObject({ state: "kept", value: 0 });
  });

  it("keeps how long a tool has been waited for", async () => {
    seedKiln(db, { resultPick: PAYMENTS });
    await seedStripe(KILN, db);
    await run(WEDNESDAY, { live: refused });
    const thursday = later(WEDNESDAY, 24);
    // YouGrow's own limit on how often it asks: nothing is wrong with the tool.
    expect(await run(thursday, { live: async () => ({ ok: false, status: 429, error: "busy" }) as never })).toMatchObject({ failed: 1 });
    // The reason is still of the Wednesday it was seen on.
    expect(await row(PAYMENTS)).toMatchObject({ state: "waiting", waits: 1, missing: { tool: "Stripe", why: "failed", at: WEDNESDAY.toISOString() }, retryAt: new Date(thursday.getTime() + 3_600_000).toISOString() });
  });

  it("holds nothing against a tool whose numbers came and whose currency YouGrow's own limit stopped it asking for", async () => {
    const { pick, over, asked } = await realStripe(() => {});
    expect(await run(WEDNESDAY, { ...over, limit: async () => asked.at(-1) === "stripe_analytics" })).toMatchObject({ failed: 1, kept: 0 });
    expect(asked).not.toContain("stripe_api_read");
    expect(await row(pick)).toMatchObject({ state: "waiting", waits: 0, missing: null, retryAt: new Date(WEDNESDAY.getTime() + 3_600_000).toISOString() });
  });

  it("leaves a brand whose own weeks can't be read for the next run", async () => {
    seedKiln(db, { resultPick: SIGNUPS });
    seedKiln(db, { resultPick: SIGNUPS }, "ten_other");
    const broken = failingDocReads(db, "result_weeks", [resultWeekId("ten_kiln", W46, SIGNUPS.number)]);
    expect(await run(WEDNESDAY, { db: broken })).toEqual({ brands: 1, kept: 1, waiting: 0, failed: 0 });
    expect(await row()).toBeUndefined();
  });
});

describe("whose turn it is", () => {
  it("is three brands a run, those never looked at first and then the longest waiting", async () => {
    const ids = ["ten_a", "ten_b", "ten_c", "ten_d", "ten_e"];
    for (const id of ids) seedKiln(db, { resultPick: SIGNUPS }, id);
    // Two have waited before: the one due longest ago comes first of them.
    const broken = failingFirestore(db, { collections: ["signups"], tenants: ["ten_a"] });
    await run(WEDNESDAY, { db: broken, listTenants: async () => (await listAllTenants(db)).filter((t) => t.id === "ten_a") });
    const next = later(WEDNESDAY, 0.6);
    await run(next, { db: failingFirestore(db, { collections: ["signups"], tenants: ["ten_b"] }), listTenants: async () => (await listAllTenants(db)).filter((t) => t.id === "ten_b") });
    const due = later(next, 1);
    vi.mocked(console.warn).mockClear();
    expect(await run(due)).toEqual({ brands: 3, kept: 3, waiting: 0, failed: 0 });
    expect(console.warn).not.toHaveBeenCalled();
    const kept = () => db.dump("result_weeks").filter((r) => r.state === "kept").map((r) => r.tenantId).sort();
    expect(kept()).toEqual(["ten_c", "ten_d", "ten_e"]);
    // One place left over for each in turn.
    seedKiln(db, { resultPick: SIGNUPS }, "ten_f");
    seedKiln(db, { resultPick: SIGNUPS }, "ten_g");
    await run(later(due, 0.5));
    expect(kept()).toEqual(["ten_a", "ten_c", "ten_d", "ten_e", "ten_f", "ten_g"]);
    await run(later(due, 1));
    expect(kept()).toEqual(["ten_a", "ten_b", "ten_c", "ten_d", "ten_e", "ten_f", "ten_g"]);
  });

  it("isn't held up by brands whose look failed and couldn't even be put off", async () => {
    const ids = ["ten_a", "ten_b", "ten_c", "ten_d"];
    for (const id of ids) seedKiln(db, { resultPick: SIGNUPS }, id);
    // The database takes nothing from the first three just now.
    const write = db.runTransaction.bind(db);
    vi.spyOn(db, "runTransaction").mockImplementation((fn) =>
      write((tx) =>
        fn({
          ...tx,
          create: (ref, data) => {
            if (data.tenantId !== "ten_d") throw new Error("UNAVAILABLE");
            tx.create(ref, data);
          },
        }),
      ),
    );
    expect(await run(WEDNESDAY)).toEqual({ brands: 1, kept: 1, waiting: 0, failed: 3 });
    expect(db.dump("result_weeks").map((r) => r.tenantId)).toEqual(["ten_d"]);
  });
});

describe("the time a run has", () => {
  /** Each answer about a brand's weeks takes this long, and what is asked for together comes back together. */
  function answersTake(ms: number): void {
    const { wait } = clock();
    let asked = false;
    db.getFails = (collection) => {
      if (collection === "result_weeks" && !asked) {
        asked = true;
        queueMicrotask(() => {
          wait(ms);
          asked = false;
        });
      }
      return false;
    };
  }
  /** Brands whose week was kept already, as most are by Wednesday night. */
  function keptAlready(count: number): void {
    for (let i = 0; i < count; i++) {
      const id = `ten_${String(i).padStart(4, "0")}`;
      seedKiln(db, { resultPick: SIGNUPS }, id);
      db.seed("result_weeks", resultWeekId(id, W46, SIGNUPS.number), { tenantId: id, week: W46, state: "kept", retryAt: null });
    }
  }
  const outOfTime = (left: number, of: number) => `[result-weeks] out of time: ${left} of ${of} brands are left for the next run`;

  it("is enough to find the one brand left among many, looked up together", async () => {
    keptAlready(400);
    seedKiln(db, { resultPick: SIGNUPS });
    answersTake(100);
    expect(await run(WEDNESDAY, {}, 25_000)).toMatchObject({ brands: 1, kept: 1 });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("ends the run, which says how many brands it leaves", async () => {
    keptAlready(LOOKUPS_AT_ONCE);
    for (const id of ["ten_a", "ten_b"]) seedKiln(db, { resultPick: SIGNUPS }, id);
    expect(await run(WEDNESDAY, {}, 4_000)).toEqual({ brands: 0, kept: 0, waiting: 0, failed: 0 });
    expect(console.warn).toHaveBeenLastCalledWith(outOfTime(52, 52));
    // The first lot are looked up, and that takes nearly all of it.
    answersTake(30_000);
    expect(await run(WEDNESDAY, {}, 33_000)).toMatchObject({ brands: 0 });
    expect(console.warn).toHaveBeenLastCalledWith(outOfTime(2, 52));
  });

  it("isn't spent on a brand found with too little of it left for reading its week", async () => {
    seedKiln(db, { resultPick: SIGNUPS });
    answersTake(30_000);
    expect(await run(WEDNESDAY, {}, 34_000)).toEqual({ brands: 0, kept: 0, waiting: 0, failed: 0 });
    expect(console.warn).toHaveBeenLastCalledWith(outOfTime(1, 1));
    expect(await row(SIGNUPS)).toBeUndefined();
    answersTake(30_000);
    expect(await run(WEDNESDAY, {}, 36_000)).toMatchObject({ brands: 1, kept: 1 });
  });

  it("is never started on a tool with less of it left than its slowest answer, and goes to somebody else", async () => {
    seedKiln(db, { resultPick: PAYMENTS });
    await seedStripe(KILN, db);
    seedKiln(db, { resultPick: SIGNUPS }, "ten_other");
    expect(await run(WEDNESDAY, {}, 12_000)).toMatchObject({ brands: 1, kept: 1 });
    expect([await row(PAYMENTS), (await row(SIGNUPS, W46, OTHER))?.state]).toEqual([undefined, "kept"]);
    expect(console.warn).toHaveBeenLastCalledWith(outOfTime(1, 2));
  });

  /** Every answer of Stripe's takes this long, but for its goodbye. */
  const slowly = async (ms: number) => {
    const slow = { ms: 0 };
    const stripe = await realStripe((what) => (what === "close" ? undefined : time.wait(slow.ms)));
    const time = clock();
    slow.ms = ms;
    return { ...stripe, time };
  };

  it("is kept to when each of a tool's answers is slow, and nothing is held against the tool", async () => {
    const { id, pick, over, time } = await slowly(14_000);
    const began = time.now();
    expect(await run(WEDNESDAY, over, 25_000)).toEqual({ brands: 1, kept: 0, waiting: 0, failed: 1 });
    expect(time.now() - began).toBeLessThanOrEqual(25_000);
    expect(await row(pick)).toMatchObject({ state: "waiting", waits: 0, missing: null, retryAt: new Date(WEDNESDAY.getTime() + 3_600_000).toISOString() });
    expect((await forTenant(KILN, db).dataConnections.getById(id))?.health).toMatchObject({ state: "ok", failures: 0 });
    expect(await run(later(WEDNESDAY, 1), over, 120_000)).toMatchObject({ kept: 1 });
    expect(await row(pick)).toMatchObject({ value: 700, currency: "GBP" });
    // YouGrow's own limit on how often it asks still holds.
    await eraseResultWeeks(KILN, id, "all", db);
    expect(await run(later(WEDNESDAY, 2), { ...over, limit: async () => true }, 120_000)).toMatchObject({ failed: 1 });
  });

  it("is enough for a tool that takes 7 seconds over each answer", async () => {
    const { pick, over } = await slowly(7_000);
    expect(await run(WEDNESDAY, over, RESULT_WEEKS_BUDGET_MS)).toMatchObject({ kept: 1 });
    expect(await row(pick)).toMatchObject({ value: 700, currency: "GBP" });
  });

  it.each([9_000, 13_000])("is never enough for one that takes %i ms, so it is waited for twice and then named", async (ms) => {
    const { pick, over, time, asked } = await slowly(ms);
    for (const [day, state] of ["waiting", "waiting", "kept"].entries()) {
      const began = time.now();
      expect(await run(later(WEDNESDAY, 24 * day), over, RESULT_WEEKS_BUDGET_MS)).toMatchObject({ brands: 1, failed: 0 });
      expect(time.now() - began).toBeLessThanOrEqual(RESULT_WEEKS_BUDGET_MS);
      expect(await row(pick)).toMatchObject({ state, waits: Math.min(day + 1, 2), value: null, missing: { tool: "Stripe", why: "failed", since: null } });
    }
    // Three looks in all, not one an hour for a week.
    expect(asked.filter((what) => what === "initialize")).toHaveLength(3);
  });
});
