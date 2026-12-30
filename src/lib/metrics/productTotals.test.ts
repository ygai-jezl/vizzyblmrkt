import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME_APP, FIGURES_NOW, acmeApp, madeUpBrand, monthOf, seedEvents, seedUsers, type SeededEvent, type SeededUser } from "@/lib/brandFigures/testing/product";
import type { TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { ProductConnection } from "@/lib/types/productConnection";
import { FIGURE_FLOOR, TOTAL_LIMITS, countableEvents, productTotals, wholeMonths, type TotalAsk } from "./productTotals";

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };

let db: FakeFirestore;
const totals = (o: { product?: ProductConnection; now?: Date } = {}) => productTotals(ACME, o.product ?? acmeApp(), { db, now: () => o.now ?? FIGURES_NOW });
const read = (ask: Partial<TotalAsk> & Pick<TotalAsk, "kind">, o: Parameters<typeof totals>[0] = {}) => totals(o).read({ event: null, step: null, ...ask });
const NOV = { from: "2026-11-01", to: "2026-11-30" };
/** One event before the month and one since, so it is known to be whole. */
const around = (event: string) => seedEvents(db, ["2026-10-05T10:00:00.000Z", "2026-12-05T10:00:00.000Z"].map((at) => ({ event, person: 900, clinic: 900, at })));

/** What is kept beside the product, as this says it. */
const kept = (over: Record<string, unknown>) => db.seed("connection_diagnostics", ACME_APP, { tenantId: "ten_acme", observedEvents: {}, observedTraits: {}, recentRejections: [], updatedAt: "x", ...over });
/** The brand's own record, with when it was stopped and started again. */
const stopped = (...stops: [from: string, to: string][]) => db.seed("tenants", "ten_acme", madeUpBrand("Acme", { stops: stops.map(([from, to]) => ({ from, to })) }));
const SINCE_JUNE = Object.fromEntries(["e:booking_made", "s:add_clinic"].map((key) => [key, { accounts: 10, day: "2026-06-12" }]));

beforeEach(() => {
  db = new FakeFirestore();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the periods", () => {
  it("takes whole months, once their last events have had time to arrive", () => {
    expect(wholeMonths(FIGURES_NOW, 1, 2)).toEqual(NOV);
    expect(wholeMonths(new Date("2026-12-02T10:00:00Z"), 1, 2)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(wholeMonths(new Date("2026-12-03T00:00:00Z"), 1, 2)).toEqual(NOV);
    expect(wholeMonths(new Date("2027-01-15T10:00:00Z"), 2, 9)).toEqual({ from: "2026-11-01", to: "2026-12-31" });
    expect(wholeMonths(new Date("2027-01-05T10:00:00Z"), 2, 9)).toEqual({ from: "2026-10-01", to: "2026-11-30" });
  });
});

describe("who did it, and how often", () => {
  it("offers nothing at 9 people and a total at 10", async () => {
    around("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 9, { clinics: false }));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "too_few", seen: 9, period: NOV });
    seedEvents(db, monthOf("report_shared", "2026-11", 1, { from: 50, clinics: false }));
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: true, value: 10, unit: "count", people: 10, thing: null, label: "Report shared", productName: "Acme app", period: NOV });
    expect(await read({ kind: "often", event: "report_shared" })).toMatchObject({ ok: true, value: 10, people: 10 });
  });

  it("many events from few people is still too few", async () => {
    around("report_shared");
    for (let i = 0; i < 20; i++) seedEvents(db, monthOf("report_shared", "2026-11", 9, { clinics: false }));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "too_few", seen: 9 });
  });

  it("counts someone who did it twice once, and how often it happened twice", async () => {
    around("report_shared");
    seedEvents(db, [...monthOf("report_shared", "2026-11", 12, { clinics: false }), ...monthOf("report_shared", "2026-11", 11, { clinics: false })]);
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ value: 12 });
    expect(await read({ kind: "often", event: "report_shared" })).toMatchObject({ value: 23, people: 12 });
  });

  it("keeps to the month's edges by when it happened, not when it arrived", async () => {
    around("report_shared");
    seedEvents(db, [
      ...monthOf("report_shared", "2026-11", 10, { clinics: false }),
      { event: "report_shared", person: 60, at: "2026-11-30T23:59:59.999Z", got: "2026-12-02T01:00:00.000Z" },
      { event: "report_shared", person: 61, at: "2026-12-01T00:00:00.000Z" },
      { event: "report_shared", person: 62, at: "2026-10-31T23:59:59.999Z", got: "2026-11-03T01:00:00.000Z" },
    ]);
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ value: 11 });
    expect(await read({ kind: "often", event: "report_shared" })).toMatchObject({ value: 11 });
  });

  it("counts the things an event names from 10 of them, and the people when there are fewer", async () => {
    around("booking_made");
    // 24 clinics, 2 people at each.
    seedEvents(db, [...monthOf("booking_made", "2026-11", 24), ...monthOf("booking_made", "2026-11", 24).map((e) => ({ ...e, person: e.person + 100 }))]);
    expect(await read({ kind: "who", event: "booking_made" })).toMatchObject({ ok: true, value: 24, thing: "clinics", thingKind: "clinic", people: 48 });
    // A group of 3 clinics, 12 people at them: how many clinics is never said.
    around("waiting_list.opened");
    seedEvents(db, monthOf("waiting_list.opened", "2026-11", 12).map((e) => ({ ...e, clinic: e.person % 3 })));
    expect(await read({ kind: "who", event: "waiting_list.opened" })).toMatchObject({ ok: true, value: 12, thing: null, thingKind: null, people: 12 });
    expect(await read({ kind: "often", event: "waiting_list.opened" })).toMatchObject({ ok: true, value: 12, people: 12 });
    seedEvents(db, monthOf("waiting_list.opened", "2026-11", 2).map((e) => ({ ...e, clinic: 0 })));
    expect(await read({ kind: "often", event: "waiting_list.opened" })).toMatchObject({ ok: false, gap: "few_left", seen: null });
  });

  it("offers how often only when it can't show how few happened again at the same clinic", async () => {
    around("booking_made");
    // 40 people, each once, 2 of them at one clinic.
    seedEvents(db, monthOf("booking_made", "2026-11", 40).map((e) => ({ ...e, clinic: e.person === 39 ? 0 : e.person })));
    expect(await read({ kind: "who", event: "booking_made" })).toMatchObject({ ok: true, value: 39, thing: "clinics" });
    expect(await read({ kind: "often", event: "booking_made" })).toMatchObject({ ok: false, gap: "few_left" });
  });

  it("counts people when some events name no clinic, and when 1 person has 24 clinics it is too few", async () => {
    around("booking_made");
    seedEvents(db, [...monthOf("booking_made", "2026-11", 12), { event: "booking_made", person: 70, clinic: null, at: "2026-11-09T09:00:00.000Z" }]);
    expect(await read({ kind: "who", event: "booking_made" })).toMatchObject({ value: 13, thing: null });
    around("waiting_list.opened");
    seedEvents(db, monthOf("waiting_list.opened", "2026-11", 24).map((e) => ({ ...e, person: 1 })));
    expect(await read({ kind: "who", event: "waiting_list.opened" })).toMatchObject({ ok: false, gap: "too_few", seen: 1 });
  });

  it("leaves out an event that may have started or stopped arriving part way through the month", async () => {
    const both = async () => [await read({ kind: "who", event: "report_shared" }), await read({ kind: "often", event: "report_shared" })];
    const staffAt = (day: string, n = 1) => Array.from({ length: n }, () => ({ event: "report_shared", person: 950, at: `${day}T10:00:00.000Z` }));
    seedUsers(db, [{ person: 950, excluded: "staff" }]);
    seedEvents(db, monthOf("report_shared", "2026-11", 30, { clinics: false }));
    // Staff trying it out show nothing about when people's own began to arrive.
    seedEvents(db, staffAt("2026-10-05", 40));
    for (const t of await both()) expect(t).toMatchObject({ ok: false, gap: "not_whole", period: NOV });
    seedEvents(db, [{ event: "report_shared", person: 3, at: "2026-10-06T10:00:00.000Z" }, ...staffAt("2026-12-05")]);
    for (const t of await both()) expect(t).toMatchObject({ ok: false, gap: "stopped", period: NOV });
    seedEvents(db, [{ event: "report_shared", person: 3, at: "2026-12-06T10:00:00.000Z" }]);
    for (const t of await both()) expect(t).toMatchObject({ ok: true, value: 30 });
  });

  it("takes one that only arrived after the month as no sign it was still happening", async () => {
    seedEvents(db, [{ event: "report_shared", person: 3, at: "2026-10-06T10:00:00.000Z" }, ...monthOf("report_shared", "2026-11", 20, { clinics: false })]);
    // It stopped on 10 November, and one from the 9th came in December.
    seedEvents(db, [{ event: "report_shared", person: 1, at: "2026-11-09T10:00:00.000Z", got: "2026-12-03T10:00:00.000Z" }]);
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: false, gap: "stopped" });
    // One dated next year is a mistake, not proof.
    seedEvents(db, [{ event: "report_shared", person: 1, at: "2027-11-09T10:00:00.000Z", got: "2026-12-04T10:00:00.000Z" }]);
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: false, gap: "stopped" });
  });

  it("finds December behind a product's own next day batch of November", async () => {
    vi.spyOn(TOTAL_LIMITS as { IDS: number }, "IDS", "get").mockReturnValue(5);
    const nextDay = (e: SeededEvent): SeededEvent => ({ ...e, got: new Date(Date.parse(e.at) + 14 * 60 * 60 * 1000).toISOString() });
    // More of 30 November's arrive on 1 December than are looked at before giving up.
    const last = Array.from({ length: 5 * TOTAL_LIMITS.LOOKS + 10 }, (_, i) => ({ event: "report_shared", person: i, at: "2026-11-30T12:00:00.000Z" }));
    seedEvents(db, [{ event: "report_shared", person: 1, at: "2026-10-06T10:00:00.000Z" }, ...last, { event: "report_shared", person: 1, at: "2026-12-02T12:00:00.000Z" }].map(nextDay));
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: true, value: last.length });
  });

  it("sees it before and since behind a weekly batch, or a launch's many tests", async () => {
    vi.spyOn(TOTAL_LIMITS as { IDS: number }, "IDS", "get").mockReturnValue(5);
    const many = 5 * TOTAL_LIMITS.LOOKS + 10;
    const some = (at: string, got: string, from = 0) => Array.from({ length: many }, (_, i) => ({ event: "report_shared", person: from + i, at, got }));
    // Staff tried it out in September and early October, before clinics did. November's last days came with December's first, weeks later.
    seedUsers(db, Array.from({ length: many }, (_, i) => ({ person: 700 + i, excluded: "staff" })));
    seedEvents(db, [
      ...some("2026-09-05T10:00:00.000Z", "2026-09-05T10:00:00.000Z", 700),
      ...some("2026-10-02T10:00:00.000Z", "2026-10-02T10:00:00.000Z", 700),
      ...some("2026-10-28T10:00:00.000Z", "2026-10-28T10:00:00.000Z"),
      ...some("2026-11-28T10:00:00.000Z", "2026-12-07T10:00:00.000Z"),
      ...some("2026-12-03T10:00:00.000Z", "2026-12-07T11:00:00.000Z"),
    ]);
    expect(await read({ kind: "who", event: "report_shared" }, { now: new Date("2026-12-08T10:00:00Z") })).toMatchObject({ ok: true, value: many });
  });

  it("counts what arrives up to 14 days late, and says how many happened in the month, not how many arrived", async () => {
    around("report_shared");
    const late = (n: number, from: number, got: string) => Array.from({ length: n }, (_, i) => ({ event: "report_shared", person: from + i, at: "2026-11-30T20:00:00.000Z", got }));
    seedEvents(db, [...late(7, 0, "2026-12-14T23:00:00.000Z"), ...late(20, 100, "2026-12-15T00:00:00.000Z")]);
    // 5 more reached YouGrow in November, about March.
    seedEvents(db, Array.from({ length: 5 }, (_, i) => ({ event: "report_shared", person: 200 + i, at: "2026-03-05T08:00:00.000Z", got: "2026-11-20T08:00:00.000Z" })));
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: false, gap: "too_few", seen: 7, seenOf: "events" });
    seedEvents(db, late(5, 50, "2026-12-14T23:59:59.000Z"));
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: true, value: 12 });
  });

  it("holds people to the floor, not accounts: one email address is one person", async () => {
    around("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 12, { clinics: false }));
    seedUsers(db, [...Array.from({ length: 12 }, (_, i) => ({ person: i, ...(i >= 9 ? { sameAs: 0 } : {}) }))]);
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: false, gap: "too_few", seen: 9, seenOf: "people" });
    seedEvents(db, monthOf("report_shared", "2026-11", 8, { from: 20, clinics: false }));
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: true, value: 17, people: 17 });
  });

  it("leaves out another account of someone the product leaves out", async () => {
    around("report_shared");
    seedUsers(db, [...Array.from({ length: 9 }, (_, i) => ({ person: i })), { person: 50, excluded: "staff" }, { person: 51, sameAs: 50 }]);
    seedEvents(db, [...monthOf("report_shared", "2026-11", 9, { clinics: false }), ...[50, 51].map((person) => ({ event: "report_shared", person, at: "2026-11-05T10:00:00.000Z" }))]);
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: false, gap: "too_few", seen: 9 });
  });

  it("offers how often only when who did it can't show how few did it again", async () => {
    around("report_shared");
    const again = async (n: number) => {
      seedEvents(db, monthOf("report_shared", "2026-11", n, { clinics: false }));
      return read({ kind: "often", event: "report_shared" });
    };
    expect(await again(20)).toMatchObject({ ok: true, value: 20, people: 20 });
    expect(await again(9)).toMatchObject({ ok: false, gap: "few_left", seen: null });
    expect(await again(1)).toMatchObject({ ok: true, value: 30, people: 20 });
  });

  it("reads every event across pages, and past its limit gives no figure at all", async () => {
    around("report_shared");
    vi.spyOn(TOTAL_LIMITS as { EVENT_PAGE: number }, "EVENT_PAGE", "get").mockReturnValue(7);
    // All at the same moment, so a page ends between two of them.
    seedEvents(db, Array.from({ length: 60 }, (_, i) => ({ event: "report_shared", person: i % 40, at: "2026-11-05T08:00:00.000Z" })));
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: true, value: 40 });
    expect(await read({ kind: "often", event: "report_shared" })).toMatchObject({ ok: true, value: 60, people: 40 });
    vi.spyOn(TOTAL_LIMITS as { EVENT_ROWS: number }, "EVENT_ROWS", "get").mockReturnValue(59);
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "too_many", seen: null });
  });

  it("leaves out an old batch sent in the month, however late in it the batch came", async () => {
    around("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 25, { clinics: false }));
    seedEvents(db, Array.from({ length: 300 }, (_, i) => ({ event: "report_shared", person: 100 + i, at: "2026-03-05T08:00:00.000Z", got: "2026-11-28T20:00:00.000Z" })));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: true, value: 25 });
  });

  it("gives no figure of a month the brand was stopped in, or stopped as its last events arrived", async () => {
    around("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 15, { clinics: false }));
    const both = async () => [await read({ kind: "who", event: "report_shared" }), await read({ kind: "often", event: "report_shared" })];
    const inIt: [string, string][] = [
      ["2026-11-10T08:00:00.000Z", "2026-11-12T08:00:00.000Z"],
      // From before it, until after it, and all through it.
      ["2026-10-20T08:00:00.000Z", "2026-11-01T00:00:00.000Z"],
      ["2026-11-30T23:00:00.000Z", "2026-12-04T08:00:00.000Z"],
      ["2026-09-01T08:00:00.000Z", "2026-12-20T08:00:00.000Z"],
      // Its last events have two more days to arrive.
      ["2026-12-02T23:00:00.000Z", "2026-12-04T08:00:00.000Z"],
    ];
    for (const stop of inIt) {
      stopped(stop);
      // How many it did see is never said: that count is too low.
      for (const r of await both()) expect(r, stop.join(" to ")).toMatchObject({ ok: false, gap: "brand_stopped", seen: null, period: NOV });
    }
    const outside: [string, string][] = [
      ["2026-10-20T08:00:00.000Z", "2026-10-31T23:59:59.999Z"],
      ["2026-12-03T00:00:00.001Z", "2026-12-04T08:00:00.000Z"],
    ];
    stopped(...outside);
    for (const r of await both()) expect(r).toMatchObject({ ok: true, value: 15 });
    // Whichever of them it is.
    for (const stops of [[...outside, inIt[0]!], [inIt[0]!, ...outside]]) {
      stopped(...stops);
      for (const r of await both()) expect(r).toMatchObject({ ok: false, gap: "brand_stopped" });
    }
  });

  it("gives none while it can't be told whether the brand was stopped", async () => {
    around("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 15, { clinics: false }));
    db.seed("tenants", "ten_acme", { ...madeUpBrand("Acme"), createdAt: 7 });
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: false, gap: "unreadable" });
  });

  it("leaves out people the product marks as excluded, in what they did and at the floor", async () => {
    around("report_shared");
    // Enough to be looked up in more than one read.
    seedEvents(db, monthOf("report_shared", "2026-11", 70, { clinics: false }));
    seedUsers(db, Array.from({ length: 70 }, (_, i) => ({ person: i, ...(i % 2 ? { excluded: "staff" } : {}) })));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: true, value: 35 });
    seedUsers(db, Array.from({ length: 61 }, (_, i) => ({ person: i, excluded: "test account" })));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "too_few", seen: 4 });
  });
});

describe("the first week", () => {
  /** `n` people who signed up in the cohort (October and November), `did` of them booking on day 3. */
  const cohort = (n: number, did: number, event = "booking_made"): SeededUser[] =>
    Array.from({ length: n }, (_, i) => ({ person: i, signedUpAt: "2026-11-10T09:00:00.000Z", ...(i < did ? { first: { [event]: "2026-11-13T09:00:00.000Z" } } : {}) }));
  /** A store that knows both have been arriving since June. */
  const arriving = () => {
    db = new FakeFirestore();
    kept({ arrivals: SINCE_JUNE });
    return db;
  };
  beforeEach(() => {
    arriving();
  });
  const veteran: SeededUser = { person: 9000, signedUpAt: "2026-06-01T09:00:00.000Z", first: { booking_made: "2026-06-02T09:00:00.000Z" }, steps: { add_clinic: "2026-06-02T09:00:00.000Z" } };
  /** Joined since the cohort and did both, so neither has stopped. */
  const newcomer: SeededUser = { person: 9001, signedUpAt: "2026-12-05T09:00:00.000Z", first: { booking_made: "2026-12-06T09:00:00.000Z" }, steps: { add_clinic: "2026-12-06T09:00:00.000Z" } };
  const others = [veteran, newcomer];

  it("gives a whole percent, with both of its counts", async () => {
    seedUsers(db, [...others, ...cohort(64, 24)]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({
      ok: true, value: 38, unit: "percent", part: 24, base: 64, people: 24, period: { from: "2026-10-01", to: "2026-11-30" },
    });
  });

  it("offers no share of months the brand was stopped in, or stopped in the 9 days after them", async () => {
    seedUsers(db, [...others, ...cohort(64, 24)]);
    const share = () => read({ kind: "first_week", event: "booking_made" });
    for (const stop of [["2026-10-05T08:00:00.000Z", "2026-10-06T08:00:00.000Z"], ["2026-12-09T23:00:00.000Z", "2026-12-12T08:00:00.000Z"]] as [string, string][]) {
      stopped(stop);
      expect(await share(), stop.join(" to ")).toMatchObject({ ok: false, gap: "brand_stopped", seen: null, period: { from: "2026-10-01", to: "2026-11-30" } });
    }
    stopped(["2026-09-20T08:00:00.000Z", "2026-09-30T23:59:59.999Z"], ["2026-12-10T00:00:00.001Z", "2026-12-12T08:00:00.000Z"]);
    expect(await share()).toMatchObject({ ok: true, value: 38 });
  });

  it("holds both sides of the share to the floor, so nobody can be worked out from its two counts", async () => {
    const of = async (n: number, did: number) => {
      db = arriving();
      seedUsers(db, [...others, ...cohort(n, did)]);
      return read({ kind: "first_week", event: "booking_made" });
    };
    expect(await of(9, 9)).toMatchObject({ ok: false, gap: "too_few", seen: 9, seenOf: "sign_ups" });
    expect(await of(20, 9)).toMatchObject({ ok: false, gap: "too_few", seen: 9 });
    expect(await of(20, 10)).toMatchObject({ ok: true, value: 50, part: 10, base: 20 });
    expect(await of(20, 11)).toMatchObject({ ok: false, gap: "few_left", seen: null });
    expect(await of(20, 20)).toMatchObject({ ok: false, gap: "few_left", seen: null });
  });

  it("leaves out what was done before they signed up, at a clinic they only joined, and anyone excluded", async () => {
    const signedUpAt = "2026-11-10T00:00:00.000Z";
    const did = (at: string) => ({ signedUpAt, first: { booking_made: at }, clinicSteps: { add_clinic: at } });
    seedUsers(db, [
      { ...veteran, clinicSteps: { add_clinic: "2026-06-02T09:00:00.000Z" } },
      newcomer,
      ...cohort(30, 0),
      ...Array.from({ length: 12 }, (_, i) => ({ person: 100 + i, ...did("2026-11-12T09:00:00.000Z") })),
      // Months before, then the evening before a sign up sent as a date with no time.
      { person: 200, ...did("2026-01-12T09:00:00.000Z") },
      { person: 201, ...did("2026-11-09T18:00:00.000Z") },
      { person: 202, signedUpAt, role: "invited", clinicSteps: { add_clinic: "2026-11-12T09:00:00.000Z" } },
      { person: 203, ...did("2026-11-12T09:00:00.000Z"), excluded: "staff" },
    ]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ part: 13, base: 45 });
    expect(await read({ kind: "first_week", step: "add_clinic" })).toMatchObject({ part: 13, base: 45 });
  });

  it("offers no share of sign ups YouGrow heard of long after, or with no date, and says how many are too many", async () => {
    // Connected on 25 November: only people who came back were ever sent.
    seedUsers(db, [...others, ...cohort(40, 25).map((u) => ({ ...u, heardAt: "2026-11-25T09:00:00.000Z" }))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "sign_ups_late", seen: null, period: { from: "2026-10-01", to: "2026-11-30" } });
    db = arriving();
    seedUsers(db, [...others, ...cohort(40, 25), ...Array.from({ length: 5 }, (_, i) => ({ person: 300 + i, signedUpAt: null, heardAt: "2026-10-20T09:00:00.000Z" }))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "sign_ups_late" });
    db = arriving();
    seedUsers(db, [...others, ...cohort(40, 25).map((u, i) => ({ ...u, ...(i < 4 ? { heardAt: "2026-11-25T09:00:00.000Z" } : {}) }))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, part: 25, base: 40 });
  });

  it("offers no share of months that began before it was connected, however few came back", async () => {
    // Connected on 15 November. 54 more signed up before it, and only 6 of them came back since.
    const back = cohort(6, 0).map((u) => ({ ...u, signedUpAt: "2026-10-20T09:00:00.000Z", heardAt: "2026-11-16T09:00:00.000Z" }));
    const live = cohort(60, 30).map((u) => ({ ...u, person: u.person + 100, signedUpAt: "2026-11-18T09:00:00.000Z", ...(u.first ? { first: { booking_made: "2026-11-19T09:00:00.000Z" } } : {}) }));
    const heard = { ...veteran, heardAt: "2026-11-15T09:00:00.000Z" };
    seedUsers(db, [heard, newcomer, ...back, ...live]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "heard_since" });
    // Somebody on the team who tried it out in September says nothing.
    seedUsers(db, [{ person: 9003, signedUpAt: "2026-09-02T09:00:00.000Z", excluded: "staff" }]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "heard_since" });
  });

  it("offers no share of a step the product began to send part way through those months, whatever it sent since", async () => {
    const share = () => read({ kind: "first_week", step: "invite_team" });
    const did = { steps: { invite_team: "2026-10-11T09:00:00.000Z" } };
    const old: SeededUser = { person: 9000, signedUpAt: "2026-06-01T09:00:00.000Z", lastSeenAt: "2026-09-10T09:00:00.000Z" };
    const now: SeededUser = { person: 9001, signedUpAt: "2026-12-05T09:00:00.000Z", lastSeenAt: "2026-12-06T09:00:00.000Z", steps: { invite_team: "2026-12-06T09:00:00.000Z" } };
    // A step done in June, sent in November: its date says nothing of when it began to arrive.
    const back = Array.from({ length: 12 }, (_, i): SeededUser => ({ person: 9100 + i, signedUpAt: "2026-06-01T09:00:00.000Z", lastSeenAt: "2026-11-20T09:00:00.000Z", steps: { invite_team: "2026-06-02T09:00:00.000Z" } }));
    // 60 people signed up on 10 October and 36 finished it the next day. The app sent steps from 20 November, when somebody came back: 12 did.
    const joined = (over: (i: number) => Partial<SeededUser>) =>
      Array.from({ length: 60 }, (_, i): SeededUser => ({ person: i, signedUpAt: "2026-10-10T09:00:00.000Z", lastSeenAt: "2026-10-11T09:00:00.000Z", ...over(i) }));
    db = new FakeFirestore();
    seedUsers(db, [old, now, ...back, ...joined((i) => (i < 12 ? { ...did, lastSeenAt: "2026-11-25T09:00:00.000Z" } : {}))]);
    kept({ arrivals: { "s:invite_team": { accounts: 10, day: "2026-11-21" } } });
    expect(await share()).toMatchObject({ ok: false, gap: "not_whole", period: { from: "2026-10-01", to: "2026-11-30" } });
    // A nightly job then sends something else about everyone, which makes every record look new.
    seedUsers(db, [{ ...old, lastSeenAt: "2026-12-27T01:00:00.000Z" }, ...joined((i) => ({ ...(i < 12 ? did : {}), lastSeenAt: "2026-12-27T01:00:00.000Z" }))]);
    expect(await share()).toMatchObject({ ok: false, gap: "not_whole" });
    // Two of the team tried it in September.
    kept({ arrivals: { "s:invite_team": { accounts: 2 } } });
    seedUsers(db, [1, 2].map((n) => ({ ...old, person: 9200 + n, steps: { invite_team: "2026-09-10T09:00:00.000Z" } })));
    expect(await share()).toMatchObject({ ok: false, gap: "not_whole" });
    // One it sent from the first day is whole, though only those who did it are ever seen again.
    kept({ arrivals: { "s:invite_team": { accounts: 10, day: "2026-09-30" } } });
    seedUsers(db, [old, ...joined((i) => (i < 36 ? { ...did, lastSeenAt: "2026-12-20T09:00:00.000Z" } : {}))]);
    expect(await share()).toMatchObject({ ok: true, value: 60, part: 36, base: 60 });
    kept({ arrivals: { "s:invite_team": { accounts: 10, day: "2026-10-01" } } });
    expect(await share()).toMatchObject({ ok: false, gap: "not_whole" });
  });

  it("finds the day of the tenth person when none was kept, and keeps it for when that is gone", async () => {
    vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
    const step = () => read({ kind: "first_week", step: "invite_team" });
    const event = () => read({ kind: "first_week", event: "report_shared" });
    const both = { first: { report_shared: "2026-06-02T09:00:00.000Z" }, steps: { invite_team: "2026-06-02T09:00:00.000Z" } };
    const joined = cohort(40, 24, "report_shared").map((u, i) => ({ ...u, ...(i < 24 ? { steps: { invite_team: "2026-11-11T09:00:00.000Z" } } : {}) }));
    const old = Array.from({ length: 12 }, (_, i): SeededUser => ({ person: 9100 + i, signedUpAt: "2026-06-01T09:00:00.000Z", ...both }));
    const none = { ok: false, gap: "not_whole" };
    const found = (day: string) => expect(db.raw("connection_diagnostics", ACME_APP)).toMatchObject({ arrivals: { "s:invite_team": { accounts: 10, day }, "e:report_shared": { accounts: 10, day } } });
    db = new FakeFirestore();
    seedUsers(db, [{ ...newcomer, first: { report_shared: "2026-12-06T09:00:00.000Z" }, steps: { invite_team: "2026-12-06T09:00:00.000Z" } }, ...old, { person: 9005, excluded: "staff" }, ...joined]);
    // Their records hold both and were last written in December. The days they were done say June.
    for (const ask of [step, event]) expect(await ask()).toMatchObject(none);
    found("2026-12-20");
    let n = 0;
    const sent = (person: number | null, payload: Record<string, unknown>, at = "2026-09-17T09:00:00.000Z") =>
      db.seed("product_events", `w${n++}`, { tenantId: "ten_acme", connectionId: ACME_APP, productUserId: person === null ? "" : `pu_ten_acme_${person}`, type: "identify", event: null, payload, timestamp: at, receivedAt: at, applied: true });
    const finished = { steps: { invite_team: "2026-06-02T09:00:00.000Z" } };
    // Two last heard of in September had both. In what it sent before October 7 more did, one of them twice, and staff.
    seedUsers(db, old.slice(0, 2).map((u) => ({ ...u, lastSeenAt: "2026-09-10T09:00:00.000Z" })));
    for (const p of [9100, 9102, 9103, 9104, 9105, 9106, 9107, 9108, 9108, 9005]) {
      sent(p, finished);
      seedEvents(db, [{ event: "report_shared", person: p, at: "2026-09-17T09:00:00.000Z" }]);
    }
    // Nothing of it in these, or not by then.
    sent(9109, { firstName: "Robin", steps: { add_clinic: "2026-09-17T09:00:00.000Z", invite_team: null } });
    sent(9109, { truncated: true, fields: ["steps"] });
    sent(null, {});
    sent(9109, finished, "2026-10-01T00:00:00.000Z");
    seedEvents(db, [{ event: "report_shared", person: 9109, at: "2026-10-01T00:00:00.000Z" }]);
    for (const ask of [step, event]) expect(await ask()).toMatchObject(none);
    found("2026-10-01");
    // A clinic she only joined says nothing of her. One she owns does, and she is the tenth.
    sent(9110, { entities: { clinic_9110: { kind: "clinic", ...finished } } });
    const hers = (role: "member" | "owner") => seedUsers(db, [{ ...old[10]!, clinicSteps: finished.steps, role }]);
    hers("member");
    expect(await step()).toMatchObject(none);
    hers("owner");
    expect(await step()).toMatchObject({ ok: true, part: 24, base: 40 });
    expect(await event()).toMatchObject(none);
    seedEvents(db, [{ event: "report_shared", person: 9110, at: "2026-09-02T09:00:00.000Z" }]);
    expect(await event()).toMatchObject({ ok: true, part: 24, base: 40 });
    found("2026-09-17");
    // Then what was sent is held no more, and nobody's record is that old.
    db = new FakeFirestore();
    seedUsers(db, [{ ...newcomer, first: { report_shared: "2026-12-06T09:00:00.000Z" }, steps: { invite_team: "2026-12-06T09:00:00.000Z" } }, ...old, ...joined]);
    expect(await step()).toMatchObject(none);
    kept({ arrivals: { "s:invite_team": { accounts: 10, day: "2026-09-17" } } });
    expect(await step()).toMatchObject({ ok: true, part: 24, base: 40 });
  });

  it("offers a share when customers come once, and nobody from before those months was seen again", async () => {
    const visit = (person: number, day: string, did: boolean): SeededUser => ({ person, signedUpAt: `${day}T09:00:00.000Z`, lastSeenAt: `${day}T15:00:00.000Z`, ...(did ? { first: { report_shared: `${day}T15:00:00.000Z` } } : {}) });
    db = new FakeFirestore();
    seedUsers(db, [
      ...Array.from({ length: 20 }, (_, i) => visit(100 + i, "2026-09-10", i < 12)),
      ...Array.from({ length: 40 }, (_, i) => visit(200 + i, "2026-11-10", i < 24)),
      visit(300, "2026-12-10", true),
    ]);
    expect(await read({ kind: "first_week", event: "report_shared" })).toMatchObject({ ok: true, value: 60, part: 24, base: 40 });
    // The newest of them are read, however many there are.
    vi.spyOn(TOTAL_LIMITS as { EARLIER: number }, "EARLIER", "get").mockReturnValue(5);
    seedUsers(db, Array.from({ length: 5 }, (_, i) => visit(400 + i, "2026-09-20", false)));
    expect(await read({ kind: "first_week", event: "report_shared" })).toMatchObject({ ok: false, gap: "not_whole" });
  });

  it("reads someone the product wrote while the others were being read", async () => {
    vi.spyOn(TOTAL_LIMITS as { USER_PAGE: number }, "USER_PAGE", "get").mockReturnValue(20);
    const everyone = [...others, ...cohort(60, 30)];
    seedUsers(db, everyone);
    const real = db.collection.bind(db);
    let reads = 0;
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      // After the first page, the daily sync writes everyone again.
      if (name === "product_users" && ++reads === 2) seedUsers(db, everyone.map((u) => ({ ...u, lastSeenAt: `2026-12-28T10:00:${String(u.person % 60).padStart(2, "0")}.000Z` })));
      return real(name);
    });
    // One the product says it saw next year is no place to begin again from: everyone else is behind it.
    seedUsers(db, [...everyone, { person: 9003, signedUpAt: "2026-06-01T09:00:00.000Z", lastSeenAt: "2027-12-01T09:00:00.000Z" }]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ part: 30, base: 60 });
  });

  it("counts only the first 7 days, and leaves out people who haven't had theirs", async () => {
    seedUsers(db, [
      ...others,
      ...cohort(20, 10),
      { person: 90, signedUpAt: "2026-11-10T09:00:00.000Z", first: { booking_made: "2026-11-17T09:00:00.000Z" } },
      { person: 91, signedUpAt: "2026-11-10T09:00:00.000Z", first: { booking_made: "2026-11-17T09:00:00.001Z" } },
      { person: 92, signedUpAt: "2026-12-24T09:00:00.000Z", first: { booking_made: "2026-12-25T09:00:00.000Z" } },
      { person: 93, signedUpAt: "2026-11-10T09:00:00.000Z", first: { booking_made: "2026-11-11T09:00:00.000Z" }, status: "deleted" },
    ]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ part: 11, base: 22 });
    // On 5 December November's last sign ups are still in their first week, so the months step back.
    expect(await read({ kind: "first_week", event: "booking_made" }, { now: new Date("2026-12-05T10:00:00Z") })).toMatchObject({ period: { from: "2026-09-01", to: "2026-10-31" } });
  });

  it("never says everyone when 10 people didn't", async () => {
    seedUsers(db, [...others, ...cohort(3000, 2990)]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ value: 99, base: 3000 });
  });

  it("never offers a share that rounds to nothing", async () => {
    seedUsers(db, [...others, ...cohort(2100, 10)]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "under_1", seen: null });
  });

  it("counts a step finished at any of their clinics", async () => {
    seedUsers(db, [
      { ...veteran, clinicSteps: { add_clinic: "2026-06-02T09:00:00.000Z" } },
      newcomer,
      ...cohort(30, 0).map((u, i) => ({ ...u, ...(i < 12 ? { clinicSteps: { add_clinic: "2026-11-12T09:00:00.000Z" } } : {}) })),
    ]);
    expect(await read({ kind: "first_week", step: "add_clinic" })).toMatchObject({ ok: true, value: 40, part: 12, base: 30, label: "Add a clinic", event: null });
  });

  it("leaves out something too few were seen doing before those months, or nobody since", async () => {
    const of = async (...more: SeededUser[]) => {
      db = arriving();
      seedUsers(db, [...cohort(40, 20), ...more]);
      return read({ kind: "first_week", event: "booking_made" });
    };
    expect(await of(veteran)).toMatchObject({ ok: false, gap: "stopped" });
    expect(await of(veteran, { ...newcomer, excluded: "staff" })).toMatchObject({ ok: false, gap: "stopped" });
    expect(await of({ ...veteran, last: { booking_made: "2026-12-03T09:00:00.000Z" } })).toMatchObject({ ok: true, part: 20 });
    expect(await of(veteran, { ...newcomer, first: { booking_made: "2036-12-06T09:00:00.000Z" } })).toMatchObject({ gap: "stopped" });
    // 10 who came until September. An empty date read as 1970 and one from before they joined are mistakes, not proof.
    const until = async (at: string, n = 10) => {
      db = new FakeFirestore();
      seedUsers(db, [...cohort(40, 20), newcomer, ...Array.from({ length: n }, (_, i): SeededUser => ({ person: 9100 + i, signedUpAt: "2026-06-01T09:00:00.000Z", lastSeenAt: "2026-09-10T09:00:00.000Z", first: { booking_made: at } }))]);
      return read({ kind: "first_week", event: "booking_made" });
    };
    expect(await until("2026-06-02T09:00:00.000Z")).toMatchObject({ ok: true, part: 20, base: 40 });
    expect(await until("2026-06-02T09:00:00.000Z", 9)).toMatchObject({ ok: false, gap: "not_whole" });
    for (const at of ["1970-01-01T00:00:00.000Z", "2026-01-02T09:00:00.000Z"]) expect(await until(at)).toMatchObject({ gap: "not_whole" });
  });

  it("counts one person for one email address, on both sides", async () => {
    // 12 accounts of 9 people did it.
    seedUsers(db, [...others, ...cohort(40, 12).map((u) => (u.person >= 9 && u.person < 12 ? { ...u, sameAs: 0 } : u))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "too_few", seen: 9 });
    seedUsers(db, cohort(40, 14).map((u) => (u.person >= 9 && u.person < 12 ? { ...u, sameAs: 0 } : u)));
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, part: 11, base: 37 });
  });

  it("offers no share when many of those accounts are deleted now", async () => {
    const gone = (n: number) => Array.from({ length: n }, (_, i): SeededUser => ({ person: 400 + i, signedUpAt: null, heardAt: "2026-11-12T09:00:00.000Z", status: "deleted" }));
    seedUsers(db, [...others, ...cohort(40, 25), ...gone(4)]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, base: 40 });
    seedUsers(db, gone(5));
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "sign_ups_late" });
  });

  it("still knows how many were deleted once their records are gone", async () => {
    const deleted = (deletedByMonth: Record<string, number>) => kept({ arrivals: SINCE_JUNE, deletedByMonth });
    seedUsers(db, [...others, ...cohort(40, 25)]);
    deleted({ "2026-12": 30, "2026-10": 2, "2026-11": 2, "2026-09": 30 });
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, base: 40 });
    deleted({ "2026-10": 2, "2026-11": 3 });
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "sign_ups_late" });
    // The ones whose records are still there are in the count kept: never both.
    db = arriving();
    seedUsers(db, [...others, ...cohort(40, 25), ...Array.from({ length: 3 }, (_, i): SeededUser => ({ person: 400 + i, signedUpAt: null, heardAt: "2026-11-12T09:00:00.000Z", status: "deleted" }))]);
    deleted({ "2026-11": 3 });
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, base: 40 });
  });

  it("leaves out another account of someone the product leaves out", async () => {
    seedUsers(db, [...others, ...cohort(40, 25), { person: 500, excluded: "staff", signedUpAt: "2026-06-01T09:00:00.000Z" }, { person: 501, sameAs: 500, signedUpAt: "2026-11-10T09:00:00.000Z", first: { booking_made: "2026-11-13T09:00:00.000Z" } }]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, part: 25, base: 40 });
  });

  it("says when the product sends no sign up date, and reads one sent as an event", async () => {
    seedUsers(db, cohort(20, 12).map((u) => ({ ...u, signedUpAt: null })));
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "no_sign_up_date" });
    db = arriving();
    seedUsers(db, [...others, ...cohort(24, 12).map((u) => ({ ...u, signedUpAt: null, first: { ...u.first, "user.signed_up": "2026-11-10T09:00:00.000Z" } }))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, part: 12, base: 24 });
  });

  it("reads everyone across pages, people seen at the same moment included, and stops past its limit", async () => {
    vi.spyOn(TOTAL_LIMITS as { USER_PAGE: number }, "USER_PAGE", "get").mockReturnValue(7);
    seedUsers(db, [...others, ...cohort(64, 24)]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ part: 24, base: 64 });
    vi.spyOn(TOTAL_LIMITS as { USERS: number }, "USERS", "get").mockReturnValue(60);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "too_many" });
  });
});

describe("how many use it", () => {
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    db.seed("product_connections", ACME_APP, acmeApp() as unknown as Record<string, unknown>);
    for (let i = 0; i < 25; i++) db.seed("contacts", `ct_${i}`, { tenantId: "ten_acme", memberOf: ["all", `product:${ACME_APP}`, ...(i < 9 ? [`active:${ACME_APP}`] : [])] });
  });

  it("gives the counts decks read, as of the day, held to the same floor", async () => {
    expect(await read({ kind: "signed_up" })).toMatchObject({ ok: true, value: 25, people: 25, label: "", period: { from: "2026-12-28", to: "2026-12-28" } });
    expect(await read({ kind: "active" })).toMatchObject({ ok: false, gap: "too_few", seen: 9 });
    db.seed("contacts", "ct_9", { tenantId: "ten_acme", memberOf: ["all", `product:${ACME_APP}`, `active:${ACME_APP}`] });
    expect(await read({ kind: "active" })).toMatchObject({ ok: true, value: 10, clockDays: 14 });
    // Beside how many signed up, this would say how few aren't active.
    for (let i = 10; i < 16; i++) db.seed("contacts", `ct_${i}`, { tenantId: "ten_acme", memberOf: ["all", `product:${ACME_APP}`, `active:${ACME_APP}`] });
    expect(await read({ kind: "active" })).toMatchObject({ ok: false, gap: "few_left", seen: null });
    expect(await read({ kind: "signed_up" })).toMatchObject({ ok: true, value: 25 });
  });

  it("counts nobody as active until every day it looks back over is one the brand was open", async () => {
    db.seed("contacts", "ct_9", { tenantId: "ten_acme", memberOf: ["all", `product:${ACME_APP}`, `active:${ACME_APP}`] });
    // Read on 28 December: 14 days back is the 14th.
    for (const to of ["2026-12-27T08:00:00.000Z", "2026-12-14T00:00:00.000Z"]) {
      stopped(["2026-12-10T08:00:00.000Z", to]);
      expect(await read({ kind: "active" }), to).toMatchObject({ ok: false, gap: "brand_stopped", seen: null, period: { from: "2026-12-28", to: "2026-12-28" } });
      // Everyone who ever signed up is still there.
      expect(await read({ kind: "signed_up" })).toMatchObject({ ok: true, value: 25 });
    }
    stopped(["2026-12-10T08:00:00.000Z", "2026-12-13T23:59:59.999Z"]);
    expect(await read({ kind: "active" })).toMatchObject({ ok: true, value: 10 });
  });

  it("says when the product sends no last active date, or the one People list is off", async () => {
    const quiet = acmeApp();
    quiet.catalog = { ...quiet.catalog!, facts: [] };
    db.seed("product_connections", ACME_APP, quiet as unknown as Record<string, unknown>);
    expect(await read({ kind: "active" }, { product: quiet })).toMatchObject({ ok: false, gap: "no_activity_date" });
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "false");
    expect(await read({ kind: "signed_up" })).toMatchObject({ ok: false, gap: "off" });
  });
});

describe("what is never counted", () => {
  it("a sandbox, a staging or a revoked product, whatever it holds", async () => {
    around("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 30, { clinics: false }));
    for (const over of [{ kind: "sandbox" as const }, { environment: "staging" as const }, { status: "revoked" as const }]) {
      expect(await read({ kind: "who", event: "report_shared" }, { product: acmeApp(over) })).toMatchObject({ ok: false, gap: "not_live" });
    }
  });

  it("an event the Catalog doesn't name, one that only says a state changed, or a mixed up ask", async () => {
    seedEvents(db, monthOf("secret_thing", "2026-11", 30, { clinics: false }));
    const asks: Array<Partial<TotalAsk> & Pick<TotalAsk, "kind">> = [
      { kind: "who", event: "secret_thing" }, { kind: "often", event: "user.signed_up" }, { kind: "who" }, { kind: "who", step: "add_clinic" },
      { kind: "first_week" }, { kind: "first_week", event: "booking_made", step: "add_clinic" }, { kind: "first_week", step: "nope" }, { kind: "signed_up", event: "booking_made" },
    ];
    for (const ask of asks) expect(await read(ask), JSON.stringify(ask)).toMatchObject({ ok: false, gap: "not_named" });
  });

  it("another brand's events or people", async () => {
    around("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 11, { clinics: false }));
    // The same connection id on another brand's rows: only the brand decides.
    seedEvents(db, monthOf("report_shared", "2026-11", 40, { clinics: false }), { tenantId: "ten_other" });
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ value: 11 });
  });

  it("answers hold no name, email or user id from the product", async () => {
    around("booking_made");
    seedEvents(db, monthOf("booking_made", "2026-11", 24));
    seedUsers(db, Array.from({ length: 24 }, (_, i) => ({ person: i, signedUpAt: "2026-11-10T09:00:00.000Z", first: { booking_made: "2026-11-12T09:00:00.000Z" } })));
    const t = totals();
    const all = await Promise.all((["who", "often", "first_week"] as const).map((kind) => t.read({ kind, event: "booking_made", step: null })));
    expect(JSON.stringify(all)).not.toMatch(/user-|pu_|example\.com|Robin|Made-up|clinic_/);
  });

  it("a look up that fails part way says so too, with nothing left hanging", async () => {
    around("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 95, { clinics: false }));
    const real = db.collection.bind(db);
    let looks = 0;
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "product_users" && ++looks > 2) throw new Error("down");
      return real(name);
    });
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "unreadable" });
  });

  it("a failed read says so, and never reads as nothing there", async () => {
    vi.spyOn(db, "collection").mockImplementation(() => {
      throw new Error("down");
    });
    for (const kind of ["who", "often", "first_week"] as const) expect(await read({ kind, event: "booking_made" })).toMatchObject({ ok: false, gap: "unreadable", seen: null, label: "Booking made" });
  });
});

describe("the events offered", () => {
  it("are the Catalog's own that have arrived, most frequent first", () => {
    const observed = { booking_made: { count: 5 }, report_shared: { count: 90 }, unnamed_thing: { count: 900 } };
    expect(countableEvents(acmeApp(), observed)).toEqual(["report_shared", "booking_made"]);
    expect(countableEvents({ catalog: undefined } as never, observed)).toEqual([]);
    expect(FIGURE_FLOOR).toBe(10);
  });
});
