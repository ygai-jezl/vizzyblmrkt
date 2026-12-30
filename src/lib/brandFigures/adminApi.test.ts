import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dashesIn } from "@/lib/content/writingRules";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { BRAND_FIGURE_LIMITS, type BrandFigure } from "@/lib/types/brandFigure";
import { deleteFigure, getFigures, postFigure } from "./adminApi";
import type { NoTotal, ProductTotal } from "@/lib/metrics/productTotals";
import { figuresHref, forgetTotals, whyNot, type FigureOffer, type FigureOffers } from "./offers";
import { approveFigure, figureId, holdsFigures, listFigures, usableFigures, usableUntil, withdrawFigure } from "./store";
import { ACME_APP, FIGURES_NOW, acmeApp, madeUpBrand, monthOf, seedEvents, seedFigure, seedUsers } from "./testing/product";

const ADMIN: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const MEMBER: TenantContext = { ...ADMIN, userId: "usr_member", role: "member" };
const OTHER: TenantContext = { ...ADMIN, tenantId: "ten_other", userId: "usr_other" };
const lookup = async (uids: string[]) => uids.map((uid) => ({ uid, displayName: uid === "usr_admin" ? "Sam Admin" : null, email: `${uid}@example.com`, tenantId: "ten_acme" }));

let db: FakeFirestore;
let now: Date;
const deps = () => ({ db, now: () => now, lookup });
type Tab = FigureOffers & { canApprove: boolean };
const tab = async (ctx = ADMIN) => (await getFigures(ctx, ACME_APP, deps())).body as Tab;
const bodyOf = (o: FigureOffer, words = o.words) => ({ kind: o.kind, event: o.event, step: o.step, value: o.value, part: o.part, base: o.base, thing: o.thing, from: o.from, to: o.to, words, last: o.last });
const approve = (o: FigureOffer, words?: string, ctx = ADMIN) => postFigure(ctx, ACME_APP, bodyOf(o, words), deps());
const offered = (t: Tab, kind: string, event: string | null) => t.waiting.find((w) => w.kind === kind && w.event === event);

beforeEach(() => {
  db = new FakeFirestore();
  now = FIGURES_NOW;
  forgetTotals();
  db.seed("tenants", "ten_acme", madeUpBrand("Acme"));
  db.seed("tenants", "ten_other", madeUpBrand("Other"));
  db.seed("product_connections", ACME_APP, acmeApp() as unknown as Record<string, unknown>);
  db.seed("connection_diagnostics", ACME_APP, { tenantId: "ten_acme", observedEvents: { booking_made: { count: 90, lastAt: "x" }, "waiting_list.opened": { count: 7, lastAt: "x" }, report_shared: { count: 30, lastAt: "x" } }, arrivals: { "e:booking_made": { accounts: 10, day: "2026-06-12" } } });
  seedEvents(db, [
    { event: "booking_made", person: 900, clinic: 900, at: "2026-10-05T10:00:00.000Z" },
    { event: "report_shared", person: 900, at: "2026-10-05T10:00:00.000Z" },
    { event: "waiting_list.opened", person: 900, clinic: 900, at: "2026-10-05T10:00:00.000Z" },
    { event: "booking_made", person: 0, clinic: 0, at: "2026-12-05T10:00:00.000Z" },
    { event: "report_shared", person: 0, at: "2026-12-05T10:00:00.000Z" },
    ...monthOf("booking_made", "2026-11", 24),
    ...monthOf("booking_made", "2026-11", 24),
    ...monthOf("report_shared", "2026-11", 15, { clinics: false }),
    ...monthOf("waiting_list.opened", "2026-11", 7),
  ]);
  seedUsers(db, [
    { person: 900, signedUpAt: "2026-06-01T09:00:00.000Z", first: { booking_made: "2026-06-02T09:00:00.000Z" }, last: { booking_made: "2026-12-05T10:00:00.000Z" } },
    ...Array.from({ length: 24 }, (_, i) => ({ person: i, signedUpAt: "2026-11-10T09:00:00.000Z", ...(i < 12 ? { first: { booking_made: "2026-11-12T09:00:00.000Z" } } : {}) })),
  ]);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("what the tab lists", () => {
  it("offers figures most frequent first, says how each was counted, and why others wait", async () => {
    const t = await tab();
    expect(t.product).toBe("Acme app");
    expect(t.approved).toEqual([]);
    expect(t.waiting.map((w) => [w.kind, w.event, w.number])).toEqual([
      ["who", "booking_made", "24"],
      ["often", "booking_made", "48"],
      ["first_week", "booking_made", "50%"],
      ["who", "report_shared", "15"],
    ]);
    expect(t.waiting[0]).toMatchObject({
      line: "24 clinics did “Booking made” in November 2026",
      counted: "Different clinics with a booking_made event, 1 to 30 November 2026 (UTC). Deleted accounts aren't counted.",
      note: "Acme's own data, November 2026",
      thing: "clinics",
    });
    expect(t.notYet[0]).toEqual({ key: `${ACME_APP}|who|waiting_list.opened|`, name: "“Waiting list opened”", tooFew: true, why: "It happened only 7 times in November 2026. YouGrow offers a figure from 10." });
    // One line an event, never one for each of its figures.
    expect(t.notYet.filter((n) => n.name === "“Waiting list opened”")).toHaveLength(1);
    expect(t.failed).toBe(false);
    expect(t).toMatchObject({ canApprove: true, approvedCount: 0, max: 20 });
  });

  it("holds nobody: no name, email or user id from the product, and no dash", async () => {
    await approve(offered(await tab(), "who", "booking_made")!);
    const t = await tab();
    const text = JSON.stringify(t);
    expect(text).not.toMatch(/user-\d|pu_|example\.com|Robin|Made-up|clinic_\d/);
    expect(JSON.stringify(db.dump("brand_figures"))).not.toMatch(/user-\d|pu_|@|Robin|Made-up|clinic_\d/);
    for (const line of [...t.waiting.flatMap((w) => [w.line, w.counted]), ...t.notYet.map((n) => n.why), ...t.notes]) expect(dashesIn(line), line).toEqual([]);
  });

  it("says what the product doesn't send once, and that a read failed instead of listing nothing", async () => {
    seedUsers(db, Array.from({ length: 24 }, (_, i) => ({ person: i, signedUpAt: null })));
    seedUsers(db, [{ person: 900, signedUpAt: null }]);
    expect((await tab()).notes).toContain("Acme app sends no sign up date, so YouGrow can't count what people do in their first week.");
    forgetTotals();
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "product_events") throw new Error("down");
      return real(name);
    });
    const down = await tab();
    expect(down).toMatchObject({ failed: true, waiting: [] });
    // A failed read is never kept: the next open tries again.
    vi.restoreAllMocks();
    expect((await tab()).failed).toBe(false);
  });

  it("keeps the counts 10 minutes, and counts again when the Catalog changes", async () => {
    await tab();
    seedEvents(db, monthOf("booking_made", "2026-11", 5, { from: 300 }));
    expect(offered(await tab(), "who", "booking_made")!.value).toBe(24);
    const renamed = acmeApp();
    renamed.catalog.events[0]!.label = "Booking taken";
    db.seed("product_connections", ACME_APP, renamed as unknown as Record<string, unknown>);
    expect(offered(await tab(), "who", "booking_made")!.value).toBe(29);
    seedEvents(db, monthOf("booking_made", "2026-11", 1, { from: 400 }));
    now = new Date(FIGURES_NOW.getTime() + 11 * 60 * 1000);
    expect(offered(await tab(), "who", "booking_made")!.value).toBe(30);
  });

  it("offers something only for a live product of this brand", async () => {
    expect((await getFigures(OTHER, ACME_APP, deps())).status).toBe(404);
    for (const over of [{ kind: "sandbox" as const }, { environment: "staging" as const }, { status: "revoked" as const }]) {
      db.seed("product_connections", ACME_APP, acmeApp(over) as unknown as Record<string, unknown>);
      const r = await getFigures(ADMIN, ACME_APP, deps());
      if (over.kind) expect(r.status).toBe(404);
      else expect(r).toMatchObject({ status: 200, body: { live: false, waiting: [], notYet: [], approved: [] } });
      expect((await postFigure(ADMIN, ACME_APP, { kind: "who", event: "booking_made", step: null, value: 24, part: null, base: null, thing: "clinics", from: "2026-11-01", to: "2026-11-30", words: "clinics took a booking", last: null }, deps())).status).toBe(404);
    }
  });
});

describe("why a figure waits", () => {
  const gap = (over: Partial<NoTotal>): NoTotal => ({ ok: false, kind: "who", event: "booking_made", step: null, label: "Booking made", thing: null, thingKind: null, productName: "Acme app", gap: "too_few", seen: 7, seenOf: "people", period: { from: "2026-11-01", to: "2026-11-30" }, ...over });
  const cohort = { from: "2026-10-01", to: "2026-11-30" };

  it("is said in plain words, one and none included", () => {
    const lines: Array<[Partial<NoTotal>, string | null]> = [
      [{}, "Only 7 people in November 2026. YouGrow offers a figure from 10."],
      [{ seen: 1 }, "Only 1 person in November 2026. YouGrow offers a figure from 10."],
      [{ seenOf: "events", seen: 1 }, "It happened only once in November 2026. YouGrow offers a figure from 10."],
      [{ seenOf: "events", seen: 0 }, "It didn't happen in November 2026. YouGrow offers a figure from 10."],
      [{ kind: "first_week", period: cohort, seenOf: "sign_ups", seen: 0 }, "Nobody signed up in October and November 2026. YouGrow offers a figure from 10."],
      [{ kind: "first_week", period: cohort, seen: 9 }, "Only 9 of the people who signed up in October and November 2026 did it in their first week. YouGrow offers a figure from 10."],
      [{ kind: "active", seen: 0 }, "Nobody yet. YouGrow offers a figure from 10."],
      [{ gap: "not_whole", seen: null }, "YouGrow can't see that it was arriving before November 2026, so the month may not be whole."],
      [{ kind: "first_week", gap: "not_whole", period: cohort, seen: null }, "YouGrow can't see that it was arriving from 10 people before October 2026, so the months may not be whole."],
      [{ gap: "too_many", seen: null }, "More than 15,000 arrived in and just after November 2026, the most YouGrow counts."],
      [{ gap: "stopped", seen: null }, "YouGrow can't see that it was still arriving after November 2026, so the month may not be whole."],
      [{ kind: "first_week", gap: "stopped", period: cohort, seen: null }, "YouGrow can't see that it was still arriving after November 2026, so the months may not be whole."],
      [{ gap: "brand_stopped", seen: null }, "This brand was stopped for a time in or just after November 2026, and what Acme app sent then wasn't kept. A count of that month would be too low, so YouGrow offers none."],
      [{ kind: "first_week", gap: "brand_stopped", period: cohort, seen: null }, "This brand was stopped for a time in or just after October and November 2026, and what Acme app sent then wasn't kept. A share of those months would be wrong, so YouGrow offers none."],
      [{ kind: "active", gap: "brand_stopped", seen: null }, "This brand was stopped lately, and what Acme app sent then wasn't kept. A count of the people using it now could be too low, so YouGrow offers none yet."],
      [{ kind: "first_week", gap: "few_left", period: cohort, seen: null }, "Fewer than 10 of the people who signed up in October and November 2026 didn't do it in their first week. YouGrow offers a share with 10 or more on each side, so it never gives away who didn't."],
      [{ kind: "active", gap: "few_left", seen: null }, "Fewer than 10 of the people signed up to Acme app aren't active. YouGrow offers this with 10 or more on each side, so it never gives away who isn't."],
      [{ kind: "often", gap: "few_left", seen: null }, null],
      [{ kind: "first_week", gap: "under_1", period: cohort, seen: null }, "Fewer than 1 in 100 of the people who signed up in October and November 2026 did it in their first week."],
      [{ kind: "first_week", gap: "sign_ups_late", period: cohort, seen: null }, null],
      // Said once in the notes, or as a failed read, never as a row of its own.
      [{ gap: "no_sign_up_date" }, null], [{ gap: "off" }, null], [{ gap: "unreadable" }, null],
    ];
    for (const [over, line] of lines) expect(whyNot(gap(over)), JSON.stringify(over)).toBe(line);
  });
});

describe("approving", () => {
  it("keeps the number, the period, the words, who and when", async () => {
    const r = await approve(offered(await tab(), "who", "booking_made")!, " clinics took a booking. ");
    expect(r.status).toBe(200);
    const [f] = await listFigures(ADMIN, deps());
    expect(f).toMatchObject({
      connectionId: ACME_APP, kind: "who", event: "booking_made", value: 24, unit: "count", people: 24, thing: "clinics", words: "clinics took a booking",
      period: { from: "2026-11-01", to: "2026-11-30" }, status: "approved", approvedBy: "usr_admin", approvedAt: FIGURES_NOW.toISOString(), articles: [],
    });
    const t = await tab(MEMBER);
    expect(t.approved[0]).toMatchObject({ line: "24 clinics took a booking in November 2026", approvedBy: "Sam Admin", until: "2027-11-30", tooOld: false, newer: null });
    expect(offered(t, "who", "booking_made")).toBeUndefined();
    expect(t).toMatchObject({ canApprove: false, approvedCount: 1 });
  });

  it("approves nothing when the number moved, and gives the new one to look at first", async () => {
    const seen = offered(await tab(), "who", "booking_made")!;
    seedEvents(db, monthOf("booking_made", "2026-11", 1, { from: 300 }));
    const r = await approve(seen, "clinics took a booking");
    expect(r).toMatchObject({ status: 409, body: { error: "figure_changed", offer: { value: 25, words: "clinics took a booking" } } });
    expect(await listFigures(ADMIN, deps())).toEqual([]);
    expect(offered(await tab(), "who", "booking_made")!.value).toBe(25);
  });

  it("starts the words again when it counts people now, not clinics", async () => {
    const seen = offered(await tab(), "who", "booking_made")!;
    seedEvents(db, [{ event: "booking_made", person: 300, clinic: null, at: "2026-11-09T09:00:00.000Z" }]);
    expect((await approve(seen, "clinics took a booking")).body).toMatchObject({ error: "figure_changed", offer: { value: 25, thing: null, words: "people did “Booking made”", counted: "Different people with a booking_made event, 1 to 30 November 2026 (UTC). Deleted accounts aren't counted." } });
  });

  it("never takes a number the browser made up, a figure under the floor, or bad input", async () => {
    const o = offered(await tab(), "who", "booking_made")!;
    expect((await postFigure(ADMIN, ACME_APP, { ...bodyOf(o), value: 9000 }, deps())).body).toMatchObject({ error: "figure_changed", offer: { value: 24 } });
    const few = { ...bodyOf(o), event: "waiting_list.opened", value: 7 };
    expect((await postFigure(ADMIN, ACME_APP, few, deps())).body).toMatchObject({ error: "figure_gone", why: expect.stringContaining("only 7 times") });
    for (const bad of [null, {}, { ...bodyOf(o), words: "" }, { ...bodyOf(o), value: 1.5 }, { ...bodyOf(o), tenantId: "ten_other" }, { ...bodyOf(o), kind: "revenue" }]) {
      expect((await postFigure(ADMIN, ACME_APP, bad, deps())).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await listFigures(ADMIN, deps())).toEqual([]);
  });

  it("refuses the 21st, but a newer month of one it has is still fine", async () => {
    const o = offered(await tab(), "who", "booking_made")!;
    await approve(o);
    const [first] = await listFigures(ADMIN, deps());
    for (let i = 1; i < BRAND_FIGURE_LIMITS.MAX_APPROVED; i++) {
      const { id: _i, tenantId: _t, ...rest } = first!;
      await forTenant(ADMIN, db).brandFigures.create(`bfg_more_${i}`, { ...rest, event: `made_up_${i}` });
    }
    const r = await approve(offered(await tab(), "who", "report_shared")!);
    expect(r).toEqual({ status: 409, body: { error: "too_many_figures" } });
    const { id: _i, tenantId: _t, ...rest } = first!;
    await forTenant(ADMIN, db).brandFigures.update(first!.id, { ...rest, period: { from: "2026-10-01", to: "2026-10-31" } });
    expect((await approve({ ...o, last: first!.approvedAt })).status).toBe(200);
  });

  it("never undoes a decision made after the page was opened", async () => {
    const seen = offered(await tab(), "who", "booking_made")!;
    expect(seen.last).toBeNull();
    await approve(seen, "clinics took a booking");
    const [f] = await listFigures(ADMIN, deps());
    now = new Date(FIGURES_NOW.getTime() + 60_000);
    await deleteFigure(ADMIN, ACME_APP, { id: f!.id }, deps());
    // Someone else's page still shows it waiting, as it was before the first yes.
    expect(await approve(seen, "clinics sent a booking", { ...ADMIN, userId: "usr_two" })).toEqual({ status: 409, body: { error: "figure_decided" } });
    expect((await listFigures(ADMIN, deps())).map((x) => [x.status, x.words])).toEqual([["withdrawn", "clinics took a booking"]]);
    const again = offered(await tab(), "who", "booking_made")!;
    expect(again.last).toBe(now.toISOString());
    expect((await approve(again)).status).toBe(200);
  });

  it("holds back a figure that gives away a small group beside one already said, on the tab and when approved", async () => {
    const seen = offered(await tab(), "who", "report_shared")!;
    expect(seen.value).toBe(15);
    // 18 people signed up, said already: 3 of them didn't share a report.
    const all = seedFigure(db, { id: `bfg_${"a".repeat(32)}`, kind: "signed_up", event: null, label: "", thing: null, thingKind: null, words: "people signed up", value: 18, people: 18, period: { from: "2026-12-20", to: "2026-12-20" } });
    const why = "You have already said “18 people signed up, 20 December 2026”. Beside that, this one could give away a group of fewer than 10 people.";
    expect(await approve(seen)).toEqual({ status: 409, body: { error: "figure_gone", why } });
    const t = await tab();
    expect(offered(t, "who", "report_shared")).toBeUndefined();
    expect(t.notYet).toContainEqual({ key: `${ACME_APP}|who|report_shared|`, name: "“Report shared”", tooFew: false, why });
    // Clinics and times are of something else, and the 24 of the share signed up beside others.
    expect(t.waiting.map((w) => w.kind)).toEqual(["who", "often", "first_week"]);
    // Withdrawn, and in no article: nobody reads it any more.
    expect((await deleteFigure(ADMIN, ACME_APP, { id: all.id }, deps())).status).toBe(200);
    expect((await approve(offered(await tab(), "who", "report_shared")!)).status).toBe(200);
  });

  it("never leaves both standing when two people decide in the same moment", async () => {
    const setUp = async () => {
      db = new FakeFirestore();
      db.seed("tenants", "ten_acme", madeUpBrand("Acme"));
      const count = (o: Partial<ProductTotal>): ProductTotal => ({ ok: true, kind: "who", event: "report_shared", step: null, label: "Report shared", thing: null, thingKind: null, productName: "Acme app", value: 97, unit: "count", part: null, base: null, people: 97, clockDays: null, period: { from: "2026-11-01", to: "2026-11-30" }, ...o });
      return { did: count({}), everyone: count({ kind: "signed_up", event: null, label: "", value: 100, people: 100, period: { from: "2026-12-28", to: "2026-12-28" } }), newer: count({ value: 120, people: 120, period: { from: "2026-12-01", to: "2026-12-31" } }) };
    };
    const after = async <T,>(ticks: number, run: () => Promise<T>) => {
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      return run();
    };
    const say = (total: ProductTotal, last: string | null, userId = "usr_admin") => approveFigure({ ...ADMIN, userId }, ACME_APP, total, { words: "people did it", last }, deps());
    let stopped = 0;
    for (let ticks = 0; ticks < 60; ticks++) {
      const { did, everyone, newer } = await setUp();
      const two = await Promise.all([say(did, null), after(ticks, () => say(everyone, null, "usr_two"))]);
      const kept = (await listFigures(ADMIN, deps())).filter((f) => f.status === "approved");
      expect([ticks, kept.length <= 1, kept.length]).toEqual([ticks, true, two.filter((r) => r.ok).length]);
      stopped += two.filter((r) => !r.ok).length;

      // One withdraws the figure as another approves its newer month: it stays withdrawn, or the yes came after.
      const { did: first } = await setUp().then((s) => s);
      const nov = await say(first, null);
      if (!nov.ok) throw new Error("not approved");
      const [yes] = await Promise.all([say(newer, nov.figure.approvedAt, "usr_two"), after(ticks, () => withdrawFigure(ADMIN, ACME_APP, nov.figure.id, deps()))]);
      const all = await listFigures(ADMIN, deps());
      expect([ticks, all.filter((f) => f.status !== "withdrawn").length]).toEqual([ticks, 0]);
      if (!yes.ok) stopped += 1;
    }
    expect(stopped).toBeGreaterThan(60);
  });

  it("says why no newer month is offered: one held back, or one that can't be counted", async () => {
    await approve(offered(await tab(), "who", "report_shared")!, "people shared a report");
    now = new Date("2027-01-04T10:00:00.000Z");
    // Nobody shared one in December but one.
    expect((await tab()).approved[0]).toMatchObject({ value: 15, newer: null, noNewer: "It happened only once in December 2026. YouGrow offers a figure from 10." });
    forgetTotals();
    seedEvents(db, [...monthOf("report_shared", "2026-12", 16, { clinics: false }), { event: "report_shared", person: 0, at: "2027-01-02T09:00:00.000Z" }]);
    expect((await tab()).approved[0]).toMatchObject({ newer: { value: 16 }, noNewer: null });
    seedFigure(db, { id: `bfg_${"a".repeat(32)}`, kind: "signed_up", event: null, label: "", thing: null, thingKind: null, words: "people signed up", value: 18, people: 18, period: { from: "2026-12-20", to: "2026-12-20" } });
    expect((await tab()).approved.find((f) => f.kind === "who")).toMatchObject({ newer: null, noNewer: expect.stringContaining("You have already said “18 people signed up, 20 December 2026”.") });
  });

  it("offers nothing of a month the brand was stopped in, and says why once", async () => {
    const clinics = offered(await tab(), "who", "booking_made")!;
    await approve(clinics, "clinics took a booking");
    const stopped = (from: string, to: string) => {
      db.seed("tenants", "ten_acme", madeUpBrand("Acme", { stops: [{ from, to }] }));
      forgetTotals();
    };
    const waiting = (t: Tab) => t.waiting.filter((w) => ["who", "often", "first_week"].includes(w.kind));

    // In November: neither the month nor the first weeks are whole, and what was read a moment ago can't be approved.
    const people = offered(await tab(), "who", "report_shared")!;
    stopped("2026-11-10T08:00:00.000Z", "2026-11-12T08:00:00.000Z");
    const t = await tab();
    expect(waiting(t)).toEqual([]);
    const [month, weeks] = ["A count of that month would be too low", "A share of those months would be wrong"];
    expect(t.notes.filter((n) => n.includes("was stopped"))).toEqual([expect.stringContaining(month), expect.stringContaining(weeks)]);
    expect(t.notYet.filter((n) => n.why.includes("was stopped"))).toEqual([]);
    // The one approved before it stays as it was said.
    expect(t.approved).toMatchObject([{ value: 24, newer: null, noNewer: null }]);
    expect(await approve(people)).toMatchObject({ status: 409, body: { error: "figure_gone", why: expect.stringContaining(month) } });
    expect((await listFigures(ADMIN, deps())).map((f) => f.value)).toEqual([24]);

    // In December only: once that month is the newest, the approved one says why it has no newer one.
    stopped("2026-12-10T08:00:00.000Z", "2026-12-12T08:00:00.000Z");
    expect(waiting(await tab()).map((w) => w.number)).toEqual(["48", "50%", "15"]);
    seedEvents(db, [...monthOf("booking_made", "2026-12", 28), { event: "booking_made", person: 0, clinic: 0, at: "2027-01-02T09:00:00.000Z" }]);
    now = new Date("2027-01-04T10:00:00.000Z");
    expect((await tab()).approved[0]).toMatchObject({
      value: 24,
      newer: null,
      noNewer: "This brand was stopped for a time in or just after December 2026, and what Acme app sent then wasn't kept. A count of that month would be too low, so YouGrow offers none.",
    });
  });

  it("offers a newer month beside the approved one, keeps the old until it is approved, then replaces it", async () => {
    await approve(offered(await tab(), "who", "booking_made")!, "clinics took a booking");
    seedEvents(db, [...monthOf("booking_made", "2026-12", 28), { event: "booking_made", person: 0, clinic: 0, at: "2027-01-02T09:00:00.000Z" }]);
    now = new Date("2027-01-04T10:00:00.000Z");
    const t = await tab();
    expect(t.approved[0]).toMatchObject({ line: "24 clinics took a booking in November 2026", newer: { value: 28, words: "clinics took a booking", line: "28 clinics took a booking in December 2026" } });
    expect((await usableFigures(ADMIN, deps())).map((f) => f.value)).toEqual([24]);
    expect((await approve(t.approved[0]!.newer!)).status).toBe(200);
    const all = await listFigures(ADMIN, deps());
    expect(all.map((f) => [f.value, f.status])).toEqual([[28, "approved"], [24, "replaced"]]);
    expect(all[1]!.replacedBy).toBe(all[0]!.id);
    expect((await usableFigures(ADMIN, deps())).map((f) => f.value)).toEqual([28]);
  });
});

describe("a month counted in people after one counted in clinics", () => {
  it("is a figure of its own: no newer month, no words of the other, and withdrawn apart", async () => {
    await approve(offered(await tab(), "who", "booking_made")!, "clinics took a booking");
    // One booking in December names no clinic, so December is counted in people.
    seedEvents(db, [...monthOf("booking_made", "2026-12", 60).map((e) => ({ ...e, clinic: e.person % 12 })), { event: "booking_made", person: 70, clinic: null, at: "2026-12-09T09:00:00.000Z" }, { event: "booking_made", person: 0, clinic: 0, at: "2027-01-02T09:00:00.000Z" }]);
    now = new Date("2027-01-04T10:00:00.000Z");
    const t = await tab();
    expect(t.approved).toMatchObject([{ line: "24 clinics took a booking in November 2026", newer: null }]);
    const people = offered(t, "who", "booking_made")!;
    expect(people).toMatchObject({ value: 61, thing: null, line: "61 people did “Booking made” in December 2026" });
    expect((await approve(people, "people took a booking")).status).toBe(200);
    expect((await usableFigures(ADMIN, deps())).map((f) => [f.value, f.words])).toEqual([[24, "clinics took a booking"], [61, "people took a booking"]]);
  });
});

describe("a Catalog that changed", () => {
  const save = (change: (c: NonNullable<ReturnType<typeof acmeApp>["catalog"]>) => void) => {
    const app = acmeApp();
    change(app.catalog!);
    db.seed("product_connections", ACME_APP, app as unknown as Record<string, unknown>);
  };

  it("keeps a figure when its clinics are called practices now", async () => {
    await approve(offered(await tab(), "who", "booking_made")!, "clinics took a booking");
    save((c) => (c.entityKinds[0]!.plural = "practices"));
    expect(offered(await tab(), "who", "booking_made")).toBeUndefined();
    seedEvents(db, [...monthOf("booking_made", "2026-12", 28), { event: "booking_made", person: 0, clinic: 0, at: "2027-01-02T09:00:00.000Z" }]);
    now = new Date("2027-01-04T10:00:00.000Z");
    const [f] = (await tab()).approved;
    expect(f!.newer).toMatchObject({ value: 28, thing: "practices" });
    expect((await approve(f!.newer!)).status).toBe(200);
    expect((await listFigures(ADMIN, deps())).map((x) => [x.thing, x.status])).toEqual([["practices", "approved"], ["clinics", "replaced"]]);
  });

  it("asks about the 12 events that happen most and any with an approved figure, and says there are more", async () => {
    await approve(offered(await tab(), "who", "booking_made")!, "clinics took a booking");
    expect((await tab()).notes).toEqual([]);
    const busier = Array.from({ length: 14 }, (_, i) => `busy_${i}`);
    save((c) => c.events.push(...busier.map((name) => ({ name, label: name, description: "", kind: null }))));
    const counts = Object.fromEntries([...busier.map((e, i) => [e, 900 - i]), ["booking_made", 90], ["report_shared", 30]].map(([e, count]) => [e, { count, lastAt: "x" }]));
    db.seed("connection_diagnostics", ACME_APP, { tenantId: "ten_acme", observedEvents: counts });
    const t = await tab();
    const asked = [...t.waiting, ...t.notYet.map((r) => ({ event: r.key.split("|")[2]! }))].map((r) => r.event);
    expect(new Set(asked)).toEqual(new Set([...busier.slice(0, 12), "booking_made", "", null].filter((e) => asked.includes(e as string))));
    expect(asked).toContain("busy_11");
    expect(asked).toContain("booking_made");
    expect(asked).not.toContain("busy_12");
    expect(asked).not.toContain("report_shared");
    expect(t.notes).toContain("YouGrow counts the 12 things that happen most in Acme app, and any you have approved a figure of.");
  });

  it("gives an event and a step of one name a row each, and a long name words that fit", async () => {
    const long = "A very long name for one thing people do ".repeat(3).trim().slice(0, 120);
    save((c) => {
      c.onboardingSteps[0]!.label = "Report shared";
      c.events[0]!.label = long;
    });
    const t = await tab();
    expect(t.notYet.map((r) => r.name)).toEqual(expect.arrayContaining(["“Report shared” in the first week", "The step “Report shared” in the first week"]));
    expect(new Set(t.notYet.map((r) => r.key)).size).toBe(t.notYet.length);
    for (const o of t.waiting) expect((await approve(o)).status, o.words).toBe(200);
  });
});

describe("leaving new articles", () => {
  const approved = async (): Promise<BrandFigure> => {
    await approve(offered(await tab(), "who", "booking_made")!, "clinics took a booking");
    return (await listFigures(ADMIN, deps()))[0]!;
  };

  it("when withdrawn, by whom and when, older months of it too", async () => {
    const f = await approved();
    const { id: _i, tenantId: _t, ...rest } = f;
    const older = figureId({ ...f, period: { from: "2026-10-01", to: "2026-10-31" } });
    await forTenant(ADMIN, db).brandFigures.create(older, { ...rest, status: "replaced", period: { from: "2026-10-01", to: "2026-10-31" }, articles: [{ ref: "ws_1/cp_1", title: "Empty slots", at: "2026-11-09T10:00:00.000Z" }] });
    expect((await tab()).approved[0]!.articles).toEqual([{ ref: "ws_1/cp_1", title: "Empty slots", at: "2026-11-09T10:00:00.000Z" }]);
    expect((await deleteFigure(ADMIN, ACME_APP, { id: f.id }, deps())).status).toBe(200);
    expect((await listFigures(ADMIN, deps())).map((x) => [x.status, x.withdrawnBy, x.withdrawnAt])).toEqual(Array(2).fill(["withdrawn", "usr_admin", FIGURES_NOW.toISOString()]));
    expect(await usableFigures(ADMIN, deps())).toEqual([]);
    // Offered again with the words they gave it.
    expect(offered(await tab(), "who", "booking_made")).toMatchObject({ value: 24, words: "clinics took a booking" });
    expect((await approve(offered(await tab(), "who", "booking_made")!)).status).toBe(200);
    expect((await usableFigures(ADMIN, deps())).map((x) => x.withdrawnBy)).toEqual([null]);
  });

  it("keeps naming the articles that state a withdrawn one, each on its own number's row, until none does", async () => {
    const f = await approved();
    const slots = { ref: "ws_1/cp_1", title: "Empty slots", at: "2026-12-09T10:00:00.000Z" };
    const shows = { ref: "ws_1/cp_2", title: "No shows", at: "2026-12-10T10:00:00.000Z" };
    const stated = (articles: BrandFigure["articles"]) => forTenant(ADMIN, db).brandFigures.update(f.id, { articles });
    expect((await tab()).withdrawn).toEqual([]);
    await stated([slots, shows]);
    await deleteFigure(ADMIN, ACME_APP, { id: f.id }, deps());
    const t = await tab();
    expect(t.approved).toEqual([]);
    expect(t.withdrawn).toEqual([
      {
        id: f.id, kind: "who", event: "booking_made", step: null, line: "24 clinics took a booking in November 2026",
        counted: "Different clinics with a booking_made event, 1 to 30 November 2026 (UTC). Deleted accounts aren't counted.",
        withdrawnBy: "Sam Admin", withdrawnAt: FIGURES_NOW.toISOString(), articles: [shows, slots],
      },
    ]);
    // The same number on offer again, in the same words, so the tab can show the two as one row.
    expect(offered(t, "who", "booking_made")!.line).toBe(t.withdrawn[0]!.line);
    // A newer month approved since isn't what they state: they stay on the old number's row.
    seedEvents(db, [...monthOf("booking_made", "2026-12", 28), { event: "booking_made", person: 0, clinic: 0, at: "2027-01-02T09:00:00.000Z" }]);
    now = new Date("2027-01-04T10:00:00.000Z");
    expect((await approve(offered(await tab(), "who", "booking_made")!)).status).toBe(200);
    expect(await tab()).toMatchObject({ approved: [{ value: 28, articles: [] }], withdrawn: [{ id: f.id, articles: [shows, slots] }] });
    await stated([]);
    expect((await tab()).withdrawn).toEqual([]);
  });

  it("puts a withdrawn one's articles back on it when the same number is approved again", async () => {
    const f = await approved();
    const slots = { ref: "ws_1/cp_1", title: "Empty slots", at: "2026-12-09T10:00:00.000Z" };
    await forTenant(ADMIN, db).brandFigures.update(f.id, { articles: [slots] });
    await deleteFigure(ADMIN, ACME_APP, { id: f.id }, deps());
    expect((await approve(offered(await tab(), "who", "booking_made")!)).status).toBe(200);
    expect(await tab()).toMatchObject({ approved: [{ id: f.id, articles: [slots] }], withdrawn: [] });
  });

  it("when its product is disconnected, and it can still be withdrawn then", async () => {
    const f = await approved();
    db.seed("product_connections", ACME_APP, acmeApp({ status: "revoked" }) as unknown as Record<string, unknown>);
    expect(await usableFigures(ADMIN, deps())).toEqual([]);
    const t = await tab();
    expect(t).toMatchObject({ live: false, approved: [{ id: f.id, newer: null }], waiting: [], notes: ["Acme app isn't connected as your live product now, so new articles don't use its figures. You can still withdraw one."] });
    expect(await holdsFigures(ADMIN, ACME_APP, deps())).toBe(true);
    const slots = { ref: "ws_1/cp_1", title: "Empty slots", at: "2026-12-09T10:00:00.000Z" };
    await forTenant(ADMIN, db).brandFigures.update(f.id, { articles: [slots] });
    expect((await deleteFigure(ADMIN, ACME_APP, { id: f.id }, deps())).status).toBe(200);
    // Withdrawn, the tab stays while an article still states it.
    expect(await holdsFigures(ADMIN, ACME_APP, deps())).toBe(true);
    expect(await holdsFigures(OTHER, ACME_APP, deps())).toBe(false);
    expect(await tab()).toMatchObject({ approved: [], withdrawn: [{ id: f.id, articles: [slots] }], notes: ["Acme app isn't connected as your live product now, so new articles don't use its figures."] });
    await forTenant(ADMIN, db).brandFigures.update(f.id, { articles: [] });
    expect(await holdsFigures(ADMIN, ACME_APP, deps())).toBe(false);
  });

  it("12 months after its period", async () => {
    const f = await approved();
    expect(usableUntil(f)).toBe("2027-11-30");
    now = new Date("2027-11-30T23:00:00.000Z");
    expect(await usableFigures(ADMIN, deps())).toHaveLength(1);
    now = new Date("2027-12-01T00:00:00.000Z");
    expect(await usableFigures(ADMIN, deps())).toEqual([]);
    expect(usableUntil({ period: { from: "2027-02-01", to: "2027-02-28" } })).toBe("2028-02-28");
    expect(usableUntil({ period: { from: "2028-02-01", to: "2028-02-29" } })).toBe("2029-02-28");
  });

  it("another brand can't withdraw, read or use it, and a figure of another product isn't found", async () => {
    const f = await approved();
    db.seed("product_connections", "pcn_other", { ...acmeApp(), id: "pcn_other", tenantId: "ten_other" } as unknown as Record<string, unknown>);
    expect((await deleteFigure(OTHER, ACME_APP, { id: f.id }, deps())).status).toBe(404);
    expect((await deleteFigure(ADMIN, "pcn_elsewhere", { id: f.id }, deps())).status).toBe(404);
    expect((await deleteFigure(ADMIN, ACME_APP, { id: "bfg_nope" }, deps())).status).toBe(400);
    expect(await usableFigures(OTHER, deps())).toEqual([]);
    expect((await listFigures(ADMIN, deps()))[0]!.status).toBe("approved");
  });
});

describe("the line under the Proof box", () => {
  it("points to the one live product, to Products when there are several, and is left out otherwise", async () => {
    vi.stubEnv("BRAND_FIGURES_ENABLED", "false");
    expect(await figuresHref(ADMIN, deps())).toBeNull();
    vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
    expect(await figuresHref(ADMIN, deps())).toBe(`/admin/products/${ACME_APP}?tab=figures`);
    db.seed("product_connections", "pcn_two", acmeApp({ name: "Acme desk" }) as unknown as Record<string, unknown>);
    expect(await figuresHref(ADMIN, deps())).toBe("/admin/products");
    expect(await figuresHref(OTHER, deps())).toBeNull();
    vi.unstubAllEnvs();
  });
});
