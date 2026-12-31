import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer as google } from "@/lib/connectors/testing/providers";
import { seedSite, SITE_CONNECTION, siteCatalog, siteLive, type Did, type MadeUpSite } from "@/lib/connectors/testing/siteActions";
import { STRIPE_CONNECTION, seedStripe, stripeCatalog, stripeLive } from "@/lib/connectors/testing/stripeMonths";
import type { LiveAnswer } from "@/lib/connectors/live";
import type { UseDeps } from "@/lib/connectors/byUse";
import { deleteUser, patchUser, recordUserEvent } from "@/lib/connect/v2/users";
import { setUpList } from "@/lib/raise/updates/list";
import { forTenant } from "@/lib/tenant";
import { failingDocReads, failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { ResultPick } from "@/lib/types/brandResult";
import { countWeek, type CountDeps, type WeekCount } from "./count";
import { pickable, resultOptions } from "./options";
import { BOOKINGS, CLUB, KILN, ORDERS, seedApp, seedKiln } from "./testing/kiln";
import { weekOf } from "./week";

const WEEK = weekOf("2026-W50", "Europe/London");
const NOW = new Date("2026-12-16T09:00:00.000Z");
const BRAND = { createdAt: "2026-09-01T00:00:00.000Z" };
const at = "2026-10-05T09:00:00.000Z";
const SIGNUPS: ResultPick = { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow", at };
const EVENT: ResultPick = { ...BOOKINGS, at };
const PAYMENTS: ResultPick = { number: { kind: "payments", connectionId: STRIPE_CONNECTION }, name: "Payments taken", source: "Stripe", at };

let db: FakeFirestore;
let n = 0;
const live = stripeLive({ now: NOW }) as UseDeps["live"];
const deps = (over: CountDeps = {}): CountDeps => ({ db, now: NOW, catalog: stripeCatalog, live, ...over });
const signup = (createdAt: string, over: Record<string, unknown> = {}) => db.seed("signups", `s${++n}`, { tenantId: "ten_kiln", campaignId: "spring", email: `p${n}@example.com`, status: "pending", createdAt, ...over });
const booking = (receivedAt: string, over: Record<string, unknown> = {}) =>
  db.seed("product_events", `pe${++n}`, { tenantId: "ten_kiln", connectionId: CLUB, productUserId: `pu${n}`, type: "track", event: "workshop.booked", receivedAt, timestamp: receivedAt, applied: true, ...over });

beforeEach(() => {
  db = new FakeFirestore();
  n = 0;
  seedKiln(db);
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
  vi.stubEnv("LIFECYCLE_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sign-ups in a week", () => {
  it("are those that arrived in it where the brand is, whatever became of them since", async () => {
    signup("2026-12-07T00:00:00.000Z");
    signup("2026-12-10T12:00:00.000Z", { status: "verified_active" });
    signup("2026-12-13T23:59:59.999Z", { status: "offboarded" });
    signup("2026-12-06T23:59:59.999Z");
    signup("2026-12-14T00:00:00.000Z");
    signup("2026-12-10T12:00:00.000Z", { tenantId: "ten_other" });
    expect(await countWeek(KILN, BRAND, SIGNUPS, WEEK, deps())).toEqual({ state: "counted", value: 3 });
  });

  it("never have an investor in them who only joined the brand's updates list", async () => {
    vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
    const { list } = await setUpList(KILN, "Harbour Kiln Pottery", { db, now: new Date("2026-12-08T09:00:00.000Z") });
    const theirs = await setUpList({ ...KILN, tenantId: "ten_other" }, "Somebody else", { db });
    signup("2026-12-10T12:00:00.000Z");
    signup("2026-12-10T12:00:00.000Z", { campaignId: theirs.list.id }); // Nobody else's list says whose a sign-up is.
    for (const day of ["07", "09", "13"]) signup(`2026-12-${day}T12:00:00.000Z`, { campaignId: list.id });
    signup("2026-12-15T12:00:00.000Z", { campaignId: list.id });
    expect(await countWeek(KILN, BRAND, SIGNUPS, WEEK, deps())).toEqual({ state: "counted", value: 2 });
    // Put away, its people are still investors.
    db.seed("campaigns", list.id, { ...db.raw("campaigns", list.id)!, archivedAt: "2026-12-12T09:00:00.000Z" });
    expect(await countWeek(KILN, BRAND, SIGNUPS, WEEK, deps())).toEqual({ state: "counted", value: 2 });
  });

  it("follow the clocks in the week they change", async () => {
    // The clocks went back on 25 October, so that Sunday was 25 hours long.
    const week = weekOf("2026-W43", "Europe/London");
    signup("2026-10-18T22:59:00.000Z"); // Sunday, 23:59
    signup("2026-10-18T23:00:00.000Z"); // Monday, 00:00
    signup("2026-10-25T23:30:00.000Z"); // Sunday, 23:30
    signup("2026-10-26T00:00:00.000Z"); // Monday, 00:00
    expect(await countWeek(KILN, BRAND, SIGNUPS, week, deps())).toEqual({ state: "counted", value: 2 });
    // The same moments in a brand of another place are another week's.
    expect(await countWeek(KILN, BRAND, SIGNUPS, weekOf("2026-W43", "America/New_York"), deps())).toEqual({ state: "counted", value: 2 });
    expect(await countWeek(KILN, BRAND, SIGNUPS, weekOf("2026-W43", "Pacific/Auckland"), deps())).toEqual({ state: "counted", value: 2 });
    expect(await countWeek(KILN, BRAND, SIGNUPS, weekOf("2026-W44", "Europe/London"), deps())).toEqual({ state: "counted", value: 1 });
  });

  it("are a real nothing when nobody signed up", async () => {
    expect(await countWeek(KILN, BRAND, SIGNUPS, WEEK, deps())).toEqual({ state: "counted", value: 0 });
  });

  it("say from which day they count in the brand's first week, and nothing of a week before it", async () => {
    signup("2026-12-10T12:00:00.000Z");
    signup("2026-12-13T12:00:00.000Z");
    expect(await countWeek(KILN, { createdAt: "2026-12-13T09:00:00.000Z" }, SIGNUPS, WEEK, deps())).toEqual({ state: "counted", value: 2, countedFrom: "2026-12-13" });
    // 23:30 on Tuesday in UTC is Wednesday in Berlin.
    expect(await countWeek(KILN, { createdAt: "2026-12-08T23:30:00.000Z" }, SIGNUPS, weekOf("2026-W50", "Europe/Berlin"), deps())).toEqual({ state: "counted", value: 2, countedFrom: "2026-12-09" });
    expect(await countWeek(KILN, { createdAt: "2026-12-07T08:00:00.000Z" }, SIGNUPS, WEEK, deps())).toEqual({ state: "counted", value: 2 });
    expect(await countWeek(KILN, { createdAt: "2026-12-14T00:00:00.000Z" }, SIGNUPS, WEEK, deps())).toEqual({ state: "before" });
    // A brand whose record says no day it was made is counted all the same, or it never would be.
    for (const createdAt of ["", "last spring"]) expect(await countWeek(KILN, { createdAt }, SIGNUPS, WEEK, deps()), createdAt).toEqual({ state: "counted", value: 2 });
  });

  it("are counted later, never as nothing, when our own records can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    signup("2026-12-10T12:00:00.000Z");
    await expect(countWeek(KILN, BRAND, SIGNUPS, WEEK, deps({ db: failingFirestore(db, { counts: true }) }))).rejects.toThrow();
    // Nor when it can't be told who the investors are.
    await expect(countWeek(KILN, BRAND, SIGNUPS, WEEK, deps({ db: failingFirestore(db, { collections: ["campaigns"] }) }))).rejects.toThrow();
  });
});

describe("a week the brand was stopped for some of", () => {
  const stopped = (...stops: Array<[from: string, to: string]>) => ({ ...BRAND, stops: stops.map(([from, to]) => ({ from, to })) });
  const none = (tool: string) => ({ state: "missing", missing: { tool, why: "brand_stopped", since: null, href: null } });
  beforeEach(() => {
    seedApp(db);
    signup("2026-12-10T12:00:00.000Z");
    booking("2026-10-20T12:00:00.000Z");
    booking("2026-12-10T12:00:00.000Z");
  });

  it("has no number for what YouGrow takes in itself, however short the stop was", async () => {
    for (const stop of [["2026-12-08T09:00:00.000Z", "2026-12-08T09:10:00.000Z"], ["2026-11-02T09:00:00.000Z", "2026-12-07T00:00:00.001Z"], ["2026-12-13T23:59:59.999Z", "2026-12-15T09:00:00.000Z"], ["2026-11-02T09:00:00.000Z", "2026-12-15T09:00:00.000Z"]] as const) {
      expect(await countWeek(KILN, stopped([...stop]), SIGNUPS, WEEK, deps()), stop[0]).toEqual(none("YouGrow"));
      expect(await countWeek(KILN, stopped([...stop]), EVENT, WEEK, deps()), stop[0]).toEqual(none("Kiln Club"));
    }
    // An older stop beside it changes nothing.
    expect(await countWeek(KILN, stopped(["2026-10-01T09:00:00.000Z", "2026-10-02T09:00:00.000Z"], ["2026-12-08T09:00:00.000Z", "2026-12-08T10:00:00.000Z"]), SIGNUPS, WEEK, deps())).toEqual(none("YouGrow"));
  });

  it("is counted when the stop ended as it began, or began as it ended", async () => {
    const brand = stopped(["2026-12-01T09:00:00.000Z", "2026-12-07T00:00:00.000Z"], ["2026-12-14T00:00:00.000Z", "2026-12-15T09:00:00.000Z"]);
    expect(await countWeek(KILN, brand, SIGNUPS, WEEK, deps())).toEqual({ state: "counted", value: 1 });
    expect(await countWeek(KILN, brand, EVENT, WEEK, deps())).toEqual({ state: "counted", value: 1 });
  });

  it("keeps the reason it would have had anyway", async () => {
    const brand = stopped(["2026-12-08T09:00:00.000Z", "2026-12-08T10:00:00.000Z"]);
    expect(await countWeek(KILN, { ...brand, createdAt: "2026-12-14T00:00:00.000Z" }, SIGNUPS, WEEK, deps())).toEqual({ state: "before" });
    seedApp(db, CLUB, { status: "revoked", updatedAt: "2026-12-09T10:00:00.000Z" });
    expect(await countWeek(KILN, brand, EVENT, WEEK, deps())).toMatchObject({ state: "missing", missing: { why: "gone" } });
  });

  it("still has what a tool counted, as that went on", async () => {
    await seedStripe(KILN, db);
    const brand = stopped(["2026-12-08T09:00:00.000Z", "2026-12-08T10:00:00.000Z"]);
    expect(await countWeek(KILN, brand, PAYMENTS, WEEK, deps())).toEqual({ state: "counted", value: 700, currency: "GBP" });
    await seedSite(KILN, db);
    const site = deps({ catalog: siteCatalog, live: siteLive([{ action: "order_placed", on: "2026-12-07" }, { action: "order_placed", on: "2026-12-09" }], { now: NOW }) });
    expect(await countWeek(KILN, brand, { ...ORDERS, at }, WEEK, site)).toMatchObject({ state: "counted", value: 2 });
  });
});

describe("an app's own event in a week", () => {
  beforeEach(() => {
    seedApp(db);
    booking("2026-10-20T12:00:00.000Z"); // It had sent some before.
  });

  it("is each one that reached YouGrow in it, of that name, from that app", async () => {
    booking("2026-12-07T00:00:00.000Z");
    booking("2026-12-13T23:59:59.999Z", { productUserId: "pu2" }); // The same person again: another booking.
    booking("2026-12-06T23:59:59.999Z");
    booking("2026-12-14T00:00:00.000Z");
    booking("2026-12-10T12:00:00.000Z", { event: "member.joined" });
    booking("2026-12-10T12:00:00.000Z", { connectionId: "pcn_shop" });
    booking("2026-12-10T12:00:00.000Z", { tenantId: "ten_other" });
    booking("2026-12-10T12:00:00.000Z", { type: "identify", event: null });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toEqual({ state: "counted", value: 2 });
  });

  it("counts from the day the app was connected, and nothing of a week before it", async () => {
    booking("2026-12-10T12:00:00.000Z");
    seedApp(db, CLUB, { createdAt: "2026-12-09T15:00:00.000Z" });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toEqual({ state: "counted", value: 1, countedFrom: "2026-12-09" });
    seedApp(db, CLUB, { createdAt: "2026-12-15T15:00:00.000Z" });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toEqual({ state: "before" });
  });

  it("goes on while the app is paused, which only stops emails", async () => {
    booking("2026-12-10T12:00:00.000Z");
    seedApp(db, CLUB, { status: "paused" });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toEqual({ state: "counted", value: 1 });
  });

  it("says the app is gone from when it was cut off, and still counts a week that was over by then", async () => {
    booking("2026-12-08T12:00:00.000Z");
    seedApp(db, CLUB, { status: "revoked", updatedAt: "2026-12-09T10:00:00.000Z" });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toEqual({ state: "missing", missing: { tool: "Kiln Club", why: "gone", since: "2026-12-09T10:00:00.000Z", href: "/admin/products" } });
    seedApp(db, CLUB, { status: "revoked", updatedAt: "2026-12-15T10:00:00.000Z" });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toEqual({ state: "counted", value: 1 });
    // Deleted outright: the pick still knows what it was called.
    expect(await countWeek(KILN, BRAND, { ...EVENT, number: { ...BOOKINGS.number, connectionId: "pcn_deleted" } }, WEEK, deps())).toEqual({ state: "missing", missing: { tool: "Kiln Club", why: "gone", since: null, href: "/admin/products" } });
  });

  it("never counts a test copy, or another brand's app", async () => {
    booking("2026-12-10T12:00:00.000Z");
    seedApp(db, CLUB, { environment: "staging" });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toMatchObject({ state: "missing", missing: { why: "test_copy" } });
    // Cut off since, it was still a test copy.
    seedApp(db, CLUB, { environment: "staging", status: "revoked", updatedAt: "2026-12-15T10:00:00.000Z" });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toMatchObject({ state: "missing", missing: { why: "test_copy" } });
    seedApp(db, CLUB, { tenantId: "ten_other" });
    expect(await countWeek(KILN, BRAND, EVENT, WEEK, deps())).toMatchObject({ state: "missing", missing: { why: "gone" } });
  });

  it("is counted later, never as nothing, while it can't be read", async () => {
    // The index that counts them is still building, just after a deploy.
    await expect(countWeek(KILN, BRAND, EVENT, WEEK, deps({ db: failingFirestore(db, { countsNeedIndex: ["product_events"] }) }))).rejects.toThrow("requires an index");
    for (const c of ["product_events", "product_connections", "connection_diagnostics"]) {
      await expect(countWeek(KILN, BRAND, EVENT, WEEK, deps({ db: failingDocReads(failingFirestore(db, { collections: [c] }), c, [CLUB]) })), c).rejects.toThrow();
    }
  });
});

describe("an app's action that hadn't always been sent", () => {
  beforeEach(() => seedApp(db));
  const count = (week = WEEK) => countWeek(KILN, BRAND, EVENT, week, deps());
  const BEFORE = weekOf("2026-W49", "Europe/London");
  /** What YouGrow has seen the app send since it was connected. The events themselves are kept for 90 days. */
  const seen = (event: string, lastAt: string, app = CLUB) =>
    db.seed("connection_diagnostics", app, { tenantId: "ten_kiln", observedEvents: { [event]: { count: 40, lastAt } }, observedTraits: {}, recentRejections: [], updatedAt: lastAt });

  it("is never a zero while it never has been, and says where to put it right", async () => {
    booking("2026-12-10T12:00:00.000Z", { event: "member.joined" });
    booking("2026-12-10T12:00:00.000Z", { connectionId: "pcn_shop" });
    booking("2026-12-10T12:00:00.000Z", { tenantId: "ten_other" });
    seen("member.joined", at);
    seen("workshop.booked", at, "pcn_shop");
    expect(await count()).toEqual({ state: "missing", missing: { tool: "Kiln Club", why: "never_sent", since: null, href: "/admin/products/pcn_club" } });
    // Nor does it wait for an app that was only connected after the week.
    seedApp(db, CLUB, { createdAt: "2026-12-15T15:00:00.000Z" });
    expect(await count()).toEqual({ state: "before" });
  });

  it("counts from the day it first was, and says nothing of a week before that", async () => {
    booking("2026-12-10T12:00:00.000Z");
    booking("2026-12-12T12:00:00.000Z");
    seen("workshop.booked", "2026-12-12T12:00:00.000Z");
    expect(await count()).toEqual({ state: "counted", value: 2, countedFrom: "2026-12-10" });
    booking("2026-12-07T08:00:00.000Z");
    expect(await count()).toEqual({ state: "counted", value: 3 });
    db = new FakeFirestore();
    seedApp(db);
    booking("2026-12-14T00:00:00.000Z"); // Midnight on the Monday after.
    expect(await count()).toEqual({ state: "before" });
  });

  it("is a real nothing in a quiet week once it has been, however long ago that was", async () => {
    // A studio with one season a year: its last bookings are gone from the 90 days that are kept.
    seen("workshop.booked", at);
    expect(await count()).toEqual({ state: "counted", value: 0 });
    // The first of the new season isn't the first ever, in that week or for the one before it.
    await guestBooks("guest", "2026-12-10T12:00:00.000Z");
    expect(await count()).toEqual({ state: "counted", value: 1 });
    expect(await count(BEFORE)).toEqual({ state: "counted", value: 0 });
  });

  const app = async () => (await forTenant(KILN, db).productConnections.getById(CLUB))!;
  /** A booking as the app sends it, by somebody it has just told YouGrow of. */
  async function guestBooks(who: string, when: string): Promise<void> {
    await patchUser(KILN, await app(), who, { email: `${who}@example.com` }, { db, nowMs: Date.parse(when) - 60_000 });
    expect(await recordUserEvent(KILN, await app(), who, { event: "workshop.booked" }, { db, nowMs: Date.parse(when) })).toMatchObject({ recorded: true });
  }

  it("still knows when it first was once whoever did it is deleted, as somebody trying the app out is", async () => {
    seedApp(db, CLUB, { consentPolicy: { marketingBases: ["consent"], verifyCorporateDomain: false } });
    await guestBooks("developer", "2026-12-10T10:00:00.000Z");
    await deleteUser(KILN, await app(), "developer", { db, nowMs: Date.parse("2026-12-10T11:00:00.000Z") });
    expect(db.dump("product_events").filter((e) => e.event === "workshop.booked")).toEqual([]);
    // Nobody has booked since. The app could send it from the Thursday, and never a day of the week before.
    expect(await count()).toEqual({ state: "counted", value: 0, countedFrom: "2026-12-10" });
    expect(await count(BEFORE)).toEqual({ state: "before" });
    await guestBooks("guest", "2026-12-11T10:00:00.000Z");
    expect(await count()).toEqual({ state: "counted", value: 1, countedFrom: "2026-12-10" });
    expect(await count(BEFORE)).toEqual({ state: "before" });
    // One first seen before that day was kept: it had been sent by the last time YouGrow had heard of.
    seen("workshop.booked", "2026-12-09T09:00:00.000Z");
    await guestBooks("guest", "2026-12-12T10:00:00.000Z");
    expect(await count()).toEqual({ state: "counted", value: 2, countedFrom: "2026-12-09" });
  });
});

describe("payments in a week", () => {
  beforeEach(() => seedStripe(KILN, db));
  const change = (over: Record<string, unknown>) => db.seed("data_connections", STRIPE_CONNECTION, { ...db.raw("data_connections", STRIPE_CONNECTION)!, ...over });
  const count = (over?: CountDeps) => countWeek(KILN, BRAND, PAYMENTS, WEEK, deps(over));
  /** Stripe's own answer, changed. */
  const answer = (edit: (a: LiveAnswer) => Partial<LiveAnswer>): UseDeps["live"] => async (...args) => {
    const r = await live!(...args);
    return r.ok ? { ...r, value: { ...r.value, ...edit(r.value) } } : r;
  };

  it("are the tool's seven days added up, in its currency, from the account picked and no other", async () => {
    await seedStripe(KILN, db, "dcn_sandboxaaaaaaaaaaaaa");
    const seen = vi.fn(live!);
    expect(await count({ live: seen })).toEqual({ state: "counted", value: 700, currency: "GBP" });
    expect(seen.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([[{ kind: "job", job: "brand_result" }, STRIPE_CONNECTION, { stream: "payments_daily", from: "2026-12-07", to: "2026-12-13", by: "day", limit: expect.any(Number) }]]);
    // Seven of 1.1 come to 7.699999999999999 when they are added one by one.
    const pence = answer((a) => ({ rows: a.rows.map((r) => ({ ...r, monthlyRevenue: 1.1 })) }));
    expect(await count({ live: pence })).toEqual({ state: "counted", value: 7.7, currency: "GBP" });
    // Another day's money isn't this week's, should a tool give it.
    const wider = answer((a) => ({ rows: [{ ...a.rows[0]!, day: "2026-12-06" }, ...a.rows, { ...a.rows[0]!, day: "2026-12-14" }] }));
    expect(await count({ live: wider })).toEqual({ state: "counted", value: 700, currency: "GBP" });
  });

  it("say whose days they are, when the tool's start at other moments than the brand's", async () => {
    // London is on UTC in December and an hour ahead in July; New York never is.
    expect(await count()).not.toHaveProperty("toolZone");
    const now = new Date("2027-07-14T09:00:00.000Z");
    const summer = deps({ now, live: stripeLive({ now }) as UseDeps["live"] });
    expect(await countWeek(KILN, BRAND, PAYMENTS, weekOf("2027-W27", "Europe/London"), summer)).toEqual({ state: "counted", value: 700, currency: "GBP", toolZone: "UTC" });
    expect(await countWeek(KILN, BRAND, PAYMENTS, weekOf("2026-W50", "America/New_York"), deps())).toMatchObject({ value: 700, toolZone: "UTC" });
    // The weeks its clocks change, London's starts or ends with Stripe's, and doesn't do both.
    for (const [week, wednesday] of [["2026-W43", "2026-10-28"], ["2027-W12", "2027-03-31"]] as const) {
      const then = new Date(`${wednesday}T09:00:00.000Z`);
      const changing = await countWeek(KILN, BRAND, PAYMENTS, weekOf(week, "Europe/London"), deps({ now: then, live: stripeLive({ now: then }) as UseDeps["live"] }));
      expect(changing, week).toMatchObject({ value: 700, toolZone: "UTC" });
    }
    // A tool that doesn't say whose days they are, or names a zone nobody knows, is never spoken for.
    for (const timeZone of [null, "Mars/Olympus_Mons"]) {
      const unnamed = deps({ live: answer((a) => ({ period: { ...a.period, timeZone } })) });
      expect(await countWeek(KILN, BRAND, PAYMENTS, weekOf("2026-W50", "America/New_York"), unnamed)).toEqual({ state: "counted", value: 700, currency: "GBP" });
    }
  });

  it("are a real nothing when Stripe says every day was nothing", async () => {
    expect(await count({ live: stripeLive({ now: NOW, first: "2027-01-01" }) as UseDeps["live"] })).toEqual({ state: "counted", value: 0, currency: "GBP" });
  });

  /** Every way they can't be read. None is a number. */
  const why = (w: WeekCount) => (w.state === "missing" ? [w.missing.tool, w.missing.why] : w);
  it.each<[string, string, () => CountDeps | void]>([
    ["it was disconnected", "gone", () => change({ status: "disconnected", disconnectedAt: "2026-12-08T10:00:00.000Z" })],
    ["it was deleted", "gone", () => change({ tenantId: "ten_other" })],
    ["this copy's connections are switched off", "off", () => void vi.stubEnv("CONNECTORS_ENABLED", "")],
    ["somebody paused it", "paused", () => change({ pausedAt: "2026-12-08T10:00:00.000Z" })],
    ["it is no longer shared with the team", "not_shared", () => change({ grants: [{ to: "agent:vizzy", can: "read" }] })],
    ["it is no longer shared with Vizzy", "not_shared", () => change({ grants: [{ to: "members", can: "read" }] })],
    ["it turned YouGrow down", "failed", () => ({ live: async () => ({ ok: false, status: 409, error: "token_refused" }) })],
    ["it didn't answer", "failed", () => ({ live: async () => ({ ok: false, status: 502, error: "provider_error" }) })],
    ["this copy no longer offers it", "off", () => ({ catalog: () => [] })],
    // Somebody here can put that right, so it is never told as this copy's doing.
    ["nobody has picked what it reads", "failed", () => change({ account: "" })],
    ["it answered in a shape we don't read", "partial", () => ({ live: answer(() => ({ rows: [], unreadShape: true })) })],
    ["it has more than it gave", "partial", () => ({ live: answer(() => ({ more: true })) })],
    ["it gave no days", "partial", () => ({ live: answer(() => ({ rows: [] })) })],
    ["it left a day out", "partial", () => ({ live: answer((a) => ({ rows: a.rows.slice(1) })) })],
    ["a day has no amount", "partial", () => ({ live: answer((a) => ({ rows: a.rows.map((r, i) => (i === 3 ? { ...r, monthlyRevenue: null } : r)) })) })],
    ["it hasn't finished the week", "partial", () => ({ live: answer((a) => ({ period: { ...a.period, to: "2026-12-12" } })) })],
    ["it named no currency", "currency", () => ({ live: answer((a) => ({ rows: a.rows.map((r) => ({ ...r, currency: null })) })) })],
    ["it named one that isn't a currency's code", "currency", () => ({ live: answer((a) => ({ rows: a.rows.map((r) => ({ ...r, currency: "pounds" })) })) })],
    ["it named two currencies", "currency", () => ({ live: answer((a) => ({ rows: a.rows.map((r, i) => ({ ...r, currency: i ? "GBP" : "EUR" })) })) })],
    ["it left out amounts it couldn't price", "currency", () => ({ live: answer(() => ({ unpriced: true })) })],
    // It never said that it names none, so this is no reason to stop asking.
    ["it didn't answer when asked for its currency", "failed", () => ({ live: answer(() => ({ unpriced: true, currencyFailed: "provider_error" })) })],
  ])("are never a zero when %s: %s", async (_when, expected, arrange) => {
    const more = arrange() ?? undefined;
    expect(why(await count(more as CountDeps | undefined))).toEqual(["Stripe", expected]);
  });

  it("say since when, and where to put it right", async () => {
    const href = `/admin/account/connections/connected?c=${STRIPE_CONNECTION}`;
    change({ pausedAt: "2026-12-08T10:00:00.000Z" });
    expect(await count()).toEqual({ state: "missing", missing: { tool: "Stripe", why: "paused", since: "2026-12-08T10:00:00.000Z", href } });
    change({ pausedAt: null, health: { state: "broken", lastOkAt: null, lastCheckedAt: null, lastErrorCode: "token_refused", failures: 4, pausedUntil: null, since: "2026-12-09T08:00:00.000Z" } });
    expect(await count({ live: async () => ({ ok: false, status: 409, error: "token_refused" }) })).toEqual({ state: "missing", missing: { tool: "Stripe", why: "failed", since: "2026-12-09T08:00:00.000Z", href } });
    change({ status: "disconnected", disconnectedAt: "2026-12-10T08:00:00.000Z" });
    expect(await count()).toEqual({ state: "missing", missing: { tool: "Stripe", why: "gone", since: "2026-12-10T08:00:00.000Z", href: "/admin/account/connections" } });
  });

  it("are counted later when it is YouGrow that couldn't ask, or couldn't ask for the currency", async () => {
    const busy: UseDeps["live"] = async () => ({ ok: false, status: 429, error: "busy" });
    const halfWay = answer(() => ({ unpriced: true, currencyFailed: "busy" }));
    await expect(count({ live: busy })).rejects.toThrow("busy");
    await expect(count({ live: halfWay })).rejects.toThrow("busy");
    await expect(count({ live: async () => Promise.reject(new Error("Firestore is away")) })).rejects.toThrow("network");
    // Unless it was the tool that left YouGrow no time to.
    for (const live of [busy, halfWay]) expect(why(await count({ live, tooSlow: () => true }))).toEqual(["Stripe", "failed"]);
    await expect(count({ live: async () => Promise.reject(new Error("Firestore is away")), tooSlow: () => true })).rejects.toThrow("network");
  });
});

describe("something done on the site in a week", () => {
  beforeEach(() => seedSite(KILN, db));
  const PICK: ResultPick = { ...ORDERS, at };
  const order = (on: string, over: Partial<Did> = {}): Did => ({ action: "order_placed", on, ...over });
  const WEEKS_ORDERS = [order("2026-12-07"), order("2026-12-10", { times: 3 }), order("2026-12-13", { times: 2 })];
  const count = (did: readonly Did[] = WEEKS_ORDERS, site: Partial<MadeUpSite> = {}, week = WEEK) =>
    countWeek(KILN, BRAND, PICK, week, deps({ catalog: siteCatalog, live: siteLive(did, { now: NOW, ...site }) }));
  const held = (over: Record<string, unknown>) => google({ metadata: { timeZone: "Europe/London", ...over } });

  it("is each time it happened in the week's seven days, by the name the site gives it", async () => {
    const did = [...WEEKS_ORDERS, order("2026-12-06"), order("2026-12-14"), order("2026-12-10", { action: "newsletter_joined", times: 9 }), order("2026-12-10", { action: "Order_placed", times: 9 })];
    const asked: string[] = [];
    expect(await count(did, { on: (what) => void asked.push(what) })).toEqual({ state: "counted", value: 6 });
    // The week's own days and nothing else are asked for, so nothing makes Google work its number out from a sample.
    expect(asked).toEqual(["day"]);
  });

  it("goes on when the site no longer marks it: the pick is what it does, not what it marks", async () => {
    expect(await count(WEEKS_ORDERS, { marked: [] })).toEqual({ state: "counted", value: 6 });
  });

  it("says whose days they are when the property's start at other moments", async () => {
    expect(await count(WEEKS_ORDERS, { timeZone: "America/New_York" })).toEqual({ state: "counted", value: 6, toolZone: "America/New_York" });
  });

  it("says when the last one was in a week with none, or that there was none in the 3 months before", async () => {
    expect(await count([order("2026-11-05"), order("2026-10-01")])).toEqual({ state: "counted", value: 0, lastOn: "2026-11-05" });
    expect(await count([])).toEqual({ state: "counted", value: 0, lastOn: null });
    // As far back as one read goes: 93 days before the Monday, and no further.
    expect(await count([order("2026-09-05")])).toMatchObject({ lastOn: "2026-09-05" });
    expect(await count([order("2026-09-04")])).toMatchObject({ lastOn: null });
    // One since is no word of the week, nor of what came before it.
    expect(await count([order("2026-12-15")])).toMatchObject({ value: 0, lastOn: null });
    // Another of the site's actions says nothing of this one.
    expect(await count([order("2026-11-05", { action: "newsletter_joined" })])).toMatchObject({ lastOn: null });
  });

  it("says nothing of the last one when it can't be seen, and keeps the week's own none", async () => {
    for (const second of [() => google({}, 500), () => held({ subjectToThresholding: true }), () => google({ rows: [{}] })]) {
      let asked = 0;
      expect(await count([order("2026-11-05")], { on: () => (++asked > 1 ? second() : undefined) })).toEqual({ state: "counted", value: 0 });
      expect(asked).toBeGreaterThan(1);
    }
    // Nor when it is YouGrow's own limit that stops the second question.
    const real = siteLive([], { now: NOW });
    const live = vi.fn(real).mockImplementationOnce(real).mockResolvedValue({ ok: false, status: 429, error: "busy" });
    expect(await countWeek(KILN, BRAND, PICK, WEEK, deps({ catalog: siteCatalog, live }))).toEqual({ state: "counted", value: 0 });
    expect(live).toHaveBeenCalledTimes(2);
  });

  it("is counted from the day of its first when the site only began to send it part way through", async () => {
    // Nothing on the Monday, and nothing in the 3 months before: it isn't a whole week of them.
    expect(await count([order("2026-12-10", { times: 3 }), order("2026-12-12")])).toEqual({ state: "counted", value: 4, countedFrom: "2026-12-10" });
    // One on the Monday, or one before it, and there is nothing to say so by.
    expect(await count([order("2026-12-07"), order("2026-12-10")])).toEqual({ state: "counted", value: 2 });
    expect(await count([order("2026-09-05"), order("2026-12-10")])).toEqual({ state: "counted", value: 1 });
    // As when that can't be seen, or may have been held back.
    for (const before of [() => google({}, 500), () => held({ subjectToThresholding: true })]) {
      let asked = 0;
      expect(await count([order("2026-12-10")], { on: () => (++asked > 1 ? before() : undefined) })).toEqual({ state: "counted", value: 1 });
      expect(asked).toBeGreaterThan(1);
    }
  });

  it("says a number isn't exact when Google says so, and never calls a none like that a none", async () => {
    // Held back for privacy, a sample of the visits, or rows it left out of what was asked for.
    for (const how of [{ subjectToThresholding: true }, { samplingMetadatas: [{ samplesReadCount: "1", samplingSpaceSize: "9" }] }, { dataLossFromOtherRow: true }]) {
      const asked: string[] = [];
      const some = { rows: [{ dimensionValues: [{ value: "20261210" }], metricValues: [{ value: "6" }] }], rowCount: 1 };
      expect(await count([], { on: (what) => (asked.push(what), google({ ...some, metadata: { timeZone: "Europe/London", ...how } })) })).toEqual({ state: "counted", value: 6, inexact: true });
      // Neither whether it had stopped, nor from which day it was counted, can be told by it.
      expect(asked).toEqual(["day"]);
      expect(await count([], { on: () => held(how) })).toEqual({ state: "missing", missing: { tool: "Google Analytics 4", why: "inexact", since: null, href: null } });
    }
  });

  it("is never a zero when it couldn't be read", async () => {
    const why = async (site: Partial<MadeUpSite>, week = WEEK) => {
      const w = await count([], site, week);
      return w.state === "missing" ? [w.missing.tool, w.missing.why, w.missing.href] : w;
    };
    const href = `/admin/account/connections/connected?c=${SITE_CONNECTION}`;
    expect(await why({ on: () => google({}, 503) })).toEqual(["Google Analytics 4", "failed", href]);
    expect(await why({ on: () => google({ rows: [{ metricValues: [] }] }) })).toEqual(["Google Analytics 4", "failed", href]);
    // The week isn't over yet where the property is.
    expect(await why({ now: new Date("2026-12-13T09:00:00.000Z") })).toEqual(["Google Analytics 4", "partial", href]);
    // Whoever asks, it is somebody at this brand: another's connection is no connection of theirs.
    db.seed("data_connections", SITE_CONNECTION, { ...db.raw("data_connections", SITE_CONNECTION)!, tenantId: "ten_other" });
    expect(await why({})).toEqual(["Google Analytics 4", "gone", "/admin/account/connections"]);
  });
});

describe("what a brand can pick", () => {
  it("can always be counted, once its app has sent it", async () => {
    seedApp(db);
    for (const event of ["workshop.booked", "member.joined"]) booking("2026-10-20T12:00:00.000Z", { event });
    await seedStripe(KILN, db);
    const options = pickable(await resultOptions(KILN, deps()));
    expect(options.map((o) => o.number.kind)).toEqual(["signups", "payments", "event", "event"]);
    for (const o of options) expect(await countWeek(KILN, BRAND, { ...o, at }, WEEK, deps()), o.name).toMatchObject({ state: "counted" });
  });
});
