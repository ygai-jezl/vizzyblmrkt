import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME_APP, FIGURES_NOW, acmeApp, monthOf, seedEvents, seedUsers, type SeededUser } from "@/lib/brandFigures/testing/product";
import type { TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { ProductConnection } from "@/lib/types/productConnection";
import { FIGURE_FLOOR, TOTAL_LIMITS, countableEvents, productTotals, wholeMonths, type TotalAsk } from "./productTotals";

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };

let db: FakeFirestore;
const totals = (o: { product?: ProductConnection; now?: Date } = {}) => productTotals(ACME, o.product ?? acmeApp(), { db, now: () => o.now ?? FIGURES_NOW });
const read = (ask: Partial<TotalAsk> & Pick<TotalAsk, "kind">, o: Parameters<typeof totals>[0] = {}) => totals(o).read({ event: null, step: null, ...ask });
const NOV = { from: "2026-11-01", to: "2026-11-30" };
/** One earlier event, so the month is known to be whole. */
const before = (event: string) => seedEvents(db, [{ event, person: 900, clinic: 900, at: "2026-10-05T10:00:00.000Z" }]);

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
    before("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 9, { clinics: false }));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "too_few", seen: 9, period: NOV });
    seedEvents(db, monthOf("report_shared", "2026-11", 1, { from: 50, clinics: false }));
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: true, value: 10, unit: "count", people: 10, thing: null, label: "Report shared", productName: "Acme app", period: NOV });
    expect(await read({ kind: "often", event: "report_shared" })).toMatchObject({ ok: true, value: 10, people: 10 });
  });

  it("many events from few people is still too few", async () => {
    before("report_shared");
    for (let i = 0; i < 20; i++) seedEvents(db, monthOf("report_shared", "2026-11", 9, { clinics: false }));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "too_few", seen: 9 });
  });

  it("counts someone who did it twice once, and how often it happened twice", async () => {
    before("report_shared");
    seedEvents(db, [...monthOf("report_shared", "2026-11", 12, { clinics: false }), ...monthOf("report_shared", "2026-11", 5, { clinics: false })]);
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ value: 12 });
    expect(await read({ kind: "often", event: "report_shared" })).toMatchObject({ value: 17, people: 12 });
  });

  it("keeps to the month's edges by when it happened, not when it arrived", async () => {
    before("report_shared");
    seedEvents(db, [
      ...monthOf("report_shared", "2026-11", 10, { clinics: false }),
      { event: "report_shared", person: 60, at: "2026-11-30T23:59:59.999Z", got: "2026-12-02T01:00:00.000Z" },
      { event: "report_shared", person: 61, at: "2026-12-01T00:00:00.000Z" },
      { event: "report_shared", person: 62, at: "2026-10-31T23:59:59.999Z", got: "2026-11-03T01:00:00.000Z" },
    ]);
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ value: 11 });
    expect(await read({ kind: "often", event: "report_shared" })).toMatchObject({ value: 11 });
  });

  it("counts the things an event names, and holds both things and people to the floor", async () => {
    before("booking_made");
    // 24 clinics, 2 people at each.
    seedEvents(db, [...monthOf("booking_made", "2026-11", 24), ...monthOf("booking_made", "2026-11", 24).map((e) => ({ ...e, person: e.person + 100 }))]);
    expect(await read({ kind: "who", event: "booking_made" })).toMatchObject({ ok: true, value: 24, thing: "clinics", people: 48 });
    // 12 people at 3 clinics: enough people, too few clinics.
    before("waiting_list.opened");
    seedEvents(db, monthOf("waiting_list.opened", "2026-11", 12).map((e) => ({ ...e, clinic: e.person % 3 })));
    expect(await read({ kind: "who", event: "waiting_list.opened" })).toMatchObject({ ok: false, gap: "too_few", seen: 3, thing: "clinics" });
    expect(await read({ kind: "often", event: "waiting_list.opened" })).toMatchObject({ ok: true, value: 12, people: 12 });
  });

  it("counts people when some events name no clinic, and when 1 person has 24 clinics it is too few", async () => {
    before("booking_made");
    seedEvents(db, [...monthOf("booking_made", "2026-11", 12), { event: "booking_made", person: 70, clinic: null, at: "2026-11-09T09:00:00.000Z" }]);
    expect(await read({ kind: "who", event: "booking_made" })).toMatchObject({ value: 13, thing: null });
    before("waiting_list.opened");
    seedEvents(db, monthOf("waiting_list.opened", "2026-11", 24).map((e) => ({ ...e, person: 1 })));
    expect(await read({ kind: "who", event: "waiting_list.opened" })).toMatchObject({ ok: false, gap: "too_few", seen: 1 });
  });

  it("leaves out an event that may have started arriving part way through the month", async () => {
    seedEvents(db, monthOf("report_shared", "2026-11", 30, { clinics: false }));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "not_whole", period: NOV });
  });

  it("reads every event across pages, and past its limit gives no figure at all", async () => {
    before("report_shared");
    vi.spyOn(TOTAL_LIMITS as { EVENT_PAGE: number }, "EVENT_PAGE", "get").mockReturnValue(7);
    // All at the same moment, so a page ends between two of them.
    seedEvents(db, Array.from({ length: 60 }, (_, i) => ({ event: "report_shared", person: i % 40, at: "2026-11-05T08:00:00.000Z" })));
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ ok: true, value: 40 });
    expect(await read({ kind: "often", event: "report_shared" })).toMatchObject({ ok: true, value: 60, people: 40 });
    vi.spyOn(TOTAL_LIMITS as { EVENT_ROWS: number }, "EVENT_ROWS", "get").mockReturnValue(59);
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: false, gap: "too_many", seen: null });
  });

  it("leaves out an old batch sent in the month, however late in it the batch came", async () => {
    before("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 25, { clinics: false }));
    seedEvents(db, Array.from({ length: 300 }, (_, i) => ({ event: "report_shared", person: 100 + i, at: "2026-03-05T08:00:00.000Z", got: "2026-11-28T20:00:00.000Z" })));
    for (const kind of ["who", "often"] as const) expect(await read({ kind, event: "report_shared" })).toMatchObject({ ok: true, value: 25 });
  });

  it("leaves out people the product marks as excluded, in what they did and at the floor", async () => {
    before("report_shared");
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
  const veteran: SeededUser = { person: 9000, signedUpAt: "2026-06-01T09:00:00.000Z", first: { booking_made: "2026-06-02T09:00:00.000Z" }, steps: { add_clinic: "2026-06-02T09:00:00.000Z" } };

  it("gives a whole percent, with both of its counts", async () => {
    seedUsers(db, [veteran, ...cohort(64, 24)]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({
      ok: true, value: 38, unit: "percent", part: 24, base: 64, people: 24, period: { from: "2026-10-01", to: "2026-11-30" },
    });
  });

  it("holds both sides of the share to the floor, so nobody can be worked out from its two counts", async () => {
    const of = async (n: number, did: number) => {
      db = new FakeFirestore();
      seedUsers(db, [veteran, ...cohort(n, did)]);
      return read({ kind: "first_week", event: "booking_made" });
    };
    expect(await of(9, 9)).toMatchObject({ ok: false, gap: "too_few", seen: 9, seenOf: "sign_ups" });
    expect(await of(20, 9)).toMatchObject({ ok: false, gap: "too_few", seen: 9 });
    expect(await of(20, 10)).toMatchObject({ ok: true, value: 50, part: 10, base: 20 });
    expect(await of(20, 11)).toMatchObject({ ok: false, gap: "few_left", seen: 9 });
    expect(await of(20, 20)).toMatchObject({ ok: false, gap: "few_left", seen: 0 });
  });

  it("leaves out what was done before they signed up, at a clinic they only joined, and anyone excluded", async () => {
    const signedUpAt = "2026-11-10T00:00:00.000Z";
    const did = (at: string) => ({ signedUpAt, first: { booking_made: at }, clinicSteps: { add_clinic: at } });
    seedUsers(db, [
      { ...veteran, clinicSteps: { add_clinic: "2026-06-02T09:00:00.000Z" } },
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
    seedUsers(db, [veteran, ...cohort(40, 25).map((u) => ({ ...u, heardAt: "2026-11-25T09:00:00.000Z" }))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "sign_ups_late", seen: null, period: { from: "2026-10-01", to: "2026-11-30" } });
    db = new FakeFirestore();
    seedUsers(db, [veteran, ...cohort(40, 25), ...Array.from({ length: 5 }, (_, i) => ({ person: 300 + i, signedUpAt: null, heardAt: "2026-10-20T09:00:00.000Z" }))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "sign_ups_late" });
    db = new FakeFirestore();
    seedUsers(db, [veteran, ...cohort(40, 25).map((u, i) => ({ ...u, ...(i < 4 ? { heardAt: "2026-11-25T09:00:00.000Z" } : {}) }))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, part: 25, base: 40 });
  });

  it("reads someone the product wrote while the others were being read", async () => {
    vi.spyOn(TOTAL_LIMITS as { USER_PAGE: number }, "USER_PAGE", "get").mockReturnValue(20);
    const everyone = [veteran, ...cohort(60, 30)];
    seedUsers(db, everyone);
    const real = db.collection.bind(db);
    let reads = 0;
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      // After the first page, the daily sync writes everyone again.
      if (name === "product_users" && ++reads === 2) seedUsers(db, everyone.map((u) => ({ ...u, lastSeenAt: `2026-12-28T10:00:${String(u.person % 60).padStart(2, "0")}.000Z` })));
      return real(name);
    });
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ part: 30, base: 60 });
  });

  it("counts only the first 7 days, and leaves out people who haven't had theirs", async () => {
    seedUsers(db, [
      veteran,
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
    seedUsers(db, [veteran, ...cohort(3000, 2990)]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ value: 99, base: 3000 });
  });

  it("never offers a share that rounds to nothing", async () => {
    seedUsers(db, [veteran, ...cohort(2100, 10)]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "under_1", seen: null });
  });

  it("counts a step finished at any of their clinics", async () => {
    seedUsers(db, [
      { ...veteran, clinicSteps: { add_clinic: "2026-06-02T09:00:00.000Z" } },
      ...cohort(30, 0).map((u, i) => ({ ...u, ...(i < 12 ? { clinicSteps: { add_clinic: "2026-11-12T09:00:00.000Z" } } : {}) })),
    ]);
    expect(await read({ kind: "first_week", step: "add_clinic" })).toMatchObject({ ok: true, value: 40, part: 12, base: 30, label: "Add a clinic", event: null });
  });

  it("leaves out something nobody was seen doing before those months", async () => {
    seedUsers(db, cohort(40, 20));
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "not_whole" });
  });

  it("says when the product sends no sign up date, and reads one sent as an event", async () => {
    seedUsers(db, cohort(20, 12).map((u) => ({ ...u, signedUpAt: null })));
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: false, gap: "no_sign_up_date" });
    db = new FakeFirestore();
    seedUsers(db, [veteran, ...cohort(24, 12).map((u) => ({ ...u, signedUpAt: null, first: { ...u.first, "user.signed_up": "2026-11-10T09:00:00.000Z" } }))]);
    expect(await read({ kind: "first_week", event: "booking_made" })).toMatchObject({ ok: true, part: 12, base: 24 });
  });

  it("reads everyone across pages, people seen at the same moment included, and stops past its limit", async () => {
    vi.spyOn(TOTAL_LIMITS as { USER_PAGE: number }, "USER_PAGE", "get").mockReturnValue(7);
    seedUsers(db, [veteran, ...cohort(64, 24)]);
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
    before("report_shared");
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
    before("report_shared");
    seedEvents(db, monthOf("report_shared", "2026-11", 11, { clinics: false }));
    // The same connection id on another brand's rows: only the brand decides.
    seedEvents(db, monthOf("report_shared", "2026-11", 40, { clinics: false }), { tenantId: "ten_other" });
    expect(await read({ kind: "who", event: "report_shared" })).toMatchObject({ value: 11 });
  });

  it("answers hold no name, email or user id from the product", async () => {
    before("booking_made");
    seedEvents(db, monthOf("booking_made", "2026-11", 24));
    seedUsers(db, Array.from({ length: 24 }, (_, i) => ({ person: i, signedUpAt: "2026-11-10T09:00:00.000Z", first: { booking_made: "2026-11-12T09:00:00.000Z" } })));
    const t = totals();
    const all = await Promise.all((["who", "often", "first_week"] as const).map((kind) => t.read({ kind, event: "booking_made", step: null })));
    expect(JSON.stringify(all)).not.toMatch(/user-|pu_|example\.com|Robin|Made-up|clinic_/);
  });

  it("a failed read says so, and never reads as nothing there", async () => {
    vi.spyOn(db, "collection").mockImplementation(() => {
      throw new Error("down");
    });
    for (const kind of ["who", "often", "first_week"] as const) expect(await read({ kind, event: "booking_made" })).toMatchObject({ ok: false, gap: "unreadable", seen: null, label: "Booking made" });
  });
});

describe("the events offered", () => {
  it("are the Catalog's own that have arrived, most frequent first, at most 12", () => {
    const observed = { booking_made: { count: 5 }, report_shared: { count: 90 }, unnamed_thing: { count: 900 } };
    expect(countableEvents(acmeApp(), observed)).toEqual(["report_shared", "booking_made"]);
    const events = Array.from({ length: 20 }, (_, i) => ({ name: `event_${i}`, label: "", description: "", kind: null }));
    const many = acmeApp({ catalog: { ...acmeApp().catalog!, events } });
    expect(countableEvents(many, Object.fromEntries(events.map((e, i) => [e.name, { count: i + 1 }])))).toHaveLength(12);
    expect(countableEvents({ catalog: undefined } as never, observed)).toEqual([]);
    expect(FIGURE_FLOOR).toBe(10);
  });
});
