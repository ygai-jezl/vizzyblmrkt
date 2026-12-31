import { beforeEach, describe, expect, it } from "vitest";
import { resultWeekId, writeResultWeek, type ResultWeekWrite, type TenantContext } from "@/lib/tenant";
import { failingDocReads } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { ResultPick } from "@/lib/types/brandResult";
import { BOOKINGS, CLUB, KILN, OTHER, seedApp } from "./testing/kiln";
import { seedBooking } from "./testing/week";
import { readResultView } from "./view";
import { weekOf, WEEKS_SHOWN, weeksTo } from "./week";

const at = "2026-10-05T09:00:00.000Z";
const SIGNUPS: ResultPick = { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow", at };
const EVENT: ResultPick = { ...BOOKINGS, at };
const STRIPE: ResultPick = { number: { kind: "payments", connectionId: "dcn_stripe" }, name: "Payments taken", source: "Stripe", at };
const BRAND = { createdAt: "2026-09-01T00:00:00.000Z", timeZone: "Europe/London", resultPick: SIGNUPS };
/** Wednesday 18 November: the week of 9 to 15 November is ready. */
const NOW = new Date("2026-11-18T09:00:00.000Z");
const MISSING = { tool: "Stripe", why: "failed" as const, since: "2026-11-09T10:00:00.000Z", href: "/admin/account/connections", at: NOW.toISOString() };

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
});

/** Keeps a week with this number, unless told otherwise. */
async function week(name: string, value: number | null, over: Partial<ResultWeekWrite> = {}, ctx: TenantContext = KILN) {
  const { from, to, timeZone } = weekOf(name, "Europe/London");
  await writeResultWeek(ctx, { week: name, from, to, timeZone, number: SIGNUPS.number, name: "Waitlist sign-ups", source: "YouGrow", state: "kept", waits: 0, retryAt: null, value, missing: null, items: [], traced: 0, more: null, capped: false, ...over }, NOW.toISOString(), db);
}
const view = (over: Partial<Parameters<typeof readResultView>[1]> = {}, now = NOW) => readResultView(KILN, { ...BRAND, ...over }, { db, now });

describe("a brand's weeks", () => {
  it("are nothing while it has picked no number", async () => {
    expect(await view({ resultPick: undefined })).toBeNull();
  });

  it("are the newest that is in, set beside the one right before it, and up to 12 to look back over", async () => {
    const names = weeksTo("2026-W46", 14);
    for (const [i, name] of names.entries()) await week(name, i + 1);
    const v = (await view())!;
    expect(v).toMatchObject({ pick: SIGNUPS, timeZone: "Europe/London", week: { week: "2026-W46", value: 14 }, change: 1, next: null });
    expect(v.weeks).toHaveLength(WEEKS_SHOWN);
    expect([v.weeks[0], v.weeks.at(-1)]).toEqual([
      { week: "2026-W35", from: "2026-08-24", value: 3 },
      { week: "2026-W46", from: "2026-11-09", value: 14 },
    ]);
  });

  it("start with the first there is, and show a week that is missing as one with no number", async () => {
    await week("2026-W43", 4);
    await week("2026-W45", 6);
    await week("2026-W46", 9);
    expect((await view())!.weeks.map((w) => w.value)).toEqual([4, null, 6, 9]);
  });

  it("are only this brand's, and only this number's", async () => {
    await week("2026-W46", 9);
    await week("2026-W45", 50, {}, OTHER);
    await week("2026-W45", 1240, { number: STRIPE.number });
    expect(await view()).toMatchObject({ week: { value: 9 }, change: null });
    expect((await view({ resultPick: STRIPE }))!.week).toMatchObject({ week: "2026-W45", value: 1240 });
  });

  it("throw when they can't be read, and never read as none", async () => {
    await week("2026-W46", 9);
    const id = resultWeekId(KILN.tenantId, "2026-W46", SIGNUPS.number);
    await expect(readResultView(KILN, BRAND, { db: failingDocReads(db, "result_weeks", [id]), now: NOW })).rejects.toThrow(id);
  });
});

describe("a week set beside the one before it", () => {
  const change = async () => (await view())!.change;
  it.each<[string, () => Promise<void>, number | null]>([
    ["more", () => week("2026-W45", 6), 3],
    ["fewer", () => week("2026-W45", 12), -3],
    ["the same", () => week("2026-W45", 9), 0],
    ["there is none", async () => {}, null],
    ["it was two weeks before", () => week("2026-W44", 6), null],
    ["its tool couldn't be read", () => week("2026-W45", null, { missing: MISSING }), null],
    ["it still waits", () => week("2026-W45", null, { state: "waiting", retryAt: at }), null],
    ["it was only counted from its Wednesday", () => week("2026-W45", 6, { countedFrom: "2026-11-04" }), null],
    ["its tool says it isn't exact", () => week("2026-W45", 6, { inexact: true }), null],
  ])("%s", async (_name, before, expected) => {
    await before();
    await week("2026-W46", 9);
    expect(await change()).toBe(expected);
  });

  it.each<[string, number | null, Partial<ResultWeekWrite>]>([
    ["was only counted from part way through", 9, { countedFrom: "2026-11-11" }],
    ["isn't exact", 9, { inexact: true }],
    ["has no number itself", null, { missing: MISSING }],
  ])("isn't, when it %s", async (_how, value, over) => {
    await week("2026-W45", 6);
    await week("2026-W46", value, over);
    expect(await change()).toBeNull();
  });

  it("is only in the same money, and never carries what subtracting leaves", async () => {
    const stripe = { number: STRIPE.number, name: "Payments taken", source: "Stripe" };
    await week("2026-W44", 5, { ...stripe, currency: "USD" });
    await week("2026-W45", 0.1, { ...stripe, currency: "GBP" });
    await week("2026-W46", 0.3, { ...stripe, currency: "GBP" });
    const v = (await view({ resultPick: STRIPE }))!;
    expect(v.change).toBe(0.2);
    // Each says its own money, and which of them can be drawn beside each other.
    expect([v.currency, v.weeks.map((w) => [w.value, w.currency])]).toEqual(["GBP", [[5, "USD"], [0.1, "GBP"], [0.3, "GBP"]]]);
    await week("2026-W47", 7, { ...stripe, currency: "USD" });
    expect((await view({ resultPick: STRIPE }, new Date("2026-11-25T09:00:00.000Z")))!.change).toBeNull();
  });
});

describe("the weeks to look back over", () => {
  it("are all still there when the newest has no number, in the money of the last that has one", async () => {
    const stripe = { number: STRIPE.number, name: "Payments taken", source: "Stripe" };
    await week("2026-W44", 820, { ...stripe, currency: "GBP" });
    await week("2026-W45", 700, { ...stripe, currency: "GBP" });
    await week("2026-W46", null, { ...stripe, missing: MISSING });
    const v = (await view({ resultPick: STRIPE }))!;
    expect([v.week!.week, v.currency, v.weeks.map((w) => w.value)]).toEqual(["2026-W46", "GBP", [820, 700, null]]);
  });

  it("say which was only counted from part way through, or isn't exact, also once it isn't the newest", async () => {
    await week("2026-W44", 7, { inexact: true });
    await week("2026-W45", 2, { countedFrom: "2026-11-05" });
    await week("2026-W46", 9);
    expect((await view())!.weeks).toEqual([
      { week: "2026-W44", from: "2026-10-26", value: 7, inexact: true },
      { week: "2026-W45", from: "2026-11-02", value: 2, countedFrom: "2026-11-05" },
      { week: "2026-W46", from: "2026-11-09", value: 9 },
    ]);
  });
});

describe("while the newest week isn't in", () => {
  it("the one before it is shown, with as many weeks behind it", async () => {
    for (const [i, name] of weeksTo("2026-W45", 14).entries()) await week(name, i + 1);
    const v = (await view())!;
    expect(v).toMatchObject({ week: { week: "2026-W45", value: 14 }, change: 1, next: { state: "counting", from: "2026-11-09", to: "2026-11-15" } });
    expect(v.weeks).toHaveLength(WEEKS_SHOWN);
  });

  it("it says which tool it waits for and when it is looked at again, where the brand is", async () => {
    await week("2026-W46", null, { state: "waiting", waits: 1, retryAt: "2026-11-19T23:30:00.000Z", missing: MISSING, number: STRIPE.number });
    expect(await view({ resultPick: STRIPE })).toMatchObject({ week: null, weeks: [], change: null });
    const next = async (timeZone: string) => (await view({ resultPick: STRIPE, timeZone }))!.next;
    expect(await next("Europe/London")).toEqual({ state: "waiting", from: "2026-11-09", to: "2026-11-15", missing: MISSING, again: "2026-11-19" });
    expect(await next("Europe/Berlin")).toMatchObject({ again: "2026-11-20" });
  });

  it("it says when the number is in and only what brought it isn't, and never shows it early", async () => {
    await week("2026-W46", null, { state: "waiting", waits: 1, retryAt: "2026-11-19T09:30:00.000Z", missing: MISSING, held: { value: 14 }, number: STRIPE.number });
    const v = (await view({ resultPick: STRIPE }))!;
    expect(v).toMatchObject({ week: null, next: { state: "waiting", numberIn: true, again: "2026-11-19" } });
    expect(JSON.stringify(v)).not.toContain("14}");
  });

  it("it is being counted when it is our own look that failed, or none was made yet", async () => {
    expect((await view())!).toEqual({ pick: SIGNUPS, timeZone: "Europe/London", week: null, change: null, weeks: [], currency: null, next: { state: "counting", from: "2026-11-09", to: "2026-11-15" } });
    await week("2026-W46", null, { state: "waiting", retryAt: "2026-11-18T10:00:00.000Z" });
    expect((await view())!.next).toEqual({ state: "counting", from: "2026-11-09", to: "2026-11-15" });
  });

  it("a brand that came after it is told its own first week, and the day it shows", async () => {
    // Came on a Tuesday evening, which was already Wednesday in Berlin: the week is the same one.
    const first = { state: "first", from: "2026-11-16", to: "2026-11-22", on: "2026-11-25" };
    expect((await view({ createdAt: "2026-11-17T23:30:00.000Z" }))!.next).toEqual(first);
    // Came at the end of Sunday in UTC, so on the Monday in Berlin.
    expect((await view({ createdAt: "2026-11-15T23:30:00.000Z", timeZone: "Europe/Berlin" }))!.next).toEqual(first);
    // In London that was still the Sunday, so there is half an hour of the week before to count.
    expect((await view({ createdAt: "2026-11-15T23:30:00.000Z" }))!.next).toMatchObject({ state: "counting" });
    expect((await view({ createdAt: "not a date" }))!.next).toMatchObject({ state: "counting" });
  });

  it("a first week that is over says so until it shows, by the day it is where the brand is", async () => {
    const next = async (iso: string, timeZone = "Europe/London") => (await view({ createdAt: "2026-11-12T09:00:00.000Z", timeZone }, new Date(iso)))!.next;
    const first = { state: "first", from: "2026-11-09", to: "2026-11-15", on: "2026-11-18" };
    expect([await next("2026-11-15T23:30:00.000Z"), await next("2026-11-15T23:30:00.000Z", "Europe/Berlin")]).toEqual([first, { ...first, over: true }]);
    expect(await next("2026-11-17T23:30:00.000Z")).toEqual({ ...first, over: true });
    expect(await next("2026-11-18T00:30:00.000Z")).toMatchObject({ state: "counting" });
  });

  it("an app connected after it is told the same, by when it was connected", async () => {
    seedApp(db, CLUB, { createdAt: "2026-11-17T09:00:00.000Z" });
    expect((await view({ resultPick: EVENT }))!.next).toEqual({ state: "first", from: "2026-11-16", to: "2026-11-22", on: "2026-11-25" });
    seedApp(db, CLUB, { createdAt: "2026-10-01T09:00:00.000Z" });
    expect((await view({ resultPick: EVENT }))!.next).toMatchObject({ state: "counting" });
    // Connected before it, but its first booking only came after.
    seedBooking(db, "b1", "pu_1", "2026-11-17T09:00:00.000Z");
    expect((await view({ resultPick: EVENT }))!.next).toEqual({ state: "first", from: "2026-11-16", to: "2026-11-22", on: "2026-11-25" });
    // Payments go back as far as the tool does, whenever it was connected.
    expect((await view({ resultPick: STRIPE, createdAt: "2026-11-17T09:00:00.000Z" }))!.next).toMatchObject({ state: "counting" });
  });

  it("nothing is said of a first week once there is one", async () => {
    await week("2026-W45", 3);
    expect((await view({ createdAt: "2026-11-17T09:00:00.000Z" }))!.next).toMatchObject({ state: "counting" });
  });

  it("the weeks an app hadn't sent it yet aren't a first one", async () => {
    seedApp(db, CLUB);
    const missing = { tool: "Kiln Club", why: "never_sent" as const, since: null, href: "/admin/products/pcn_club", at: "2026-11-11T09:00:00.000Z" };
    await week("2026-W45", null, { number: EVENT.number, missing });
    expect(await view({ resultPick: EVENT })).toMatchObject({ week: { week: "2026-W45", missing }, next: { state: "counting" } });
    seedBooking(db, "b1", "pu_1", "2026-11-17T09:00:00.000Z");
    expect((await view({ resultPick: EVENT }))!.next).toMatchObject({ state: "first", on: "2026-11-25" });
  });
});
