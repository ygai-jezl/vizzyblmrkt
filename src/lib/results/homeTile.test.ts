import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resultWeekId, writeResultWeek, type ResultWeekWrite, type TenantContext } from "@/lib/tenant";
import { failingDocReads } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { ResultPick } from "@/lib/types/brandResult";
import { numberTile, RESULT_HREF } from "./homeTile";
import { BOOKINGS, CLUB, KILN, ORDERS, OTHER, seedApp } from "./testing/kiln";
import { oneNumberOn } from "./testing/on";
import { weekOf } from "./week";
import { RESULT_WORDS as W } from "./words";

/** The number on Home: the same week the card on Insights shows, by its own dates, and never a zero that isn't one. */
const PICK: ResultPick = { ...BOOKINGS, at: "2026-10-05T09:00:00.000Z" };
const BRAND = { createdAt: "2026-09-01T00:00:00.000Z", timeZone: "Europe/London", resultPick: PICK };
/** Wednesday 18 November: the week of 9 to 15 November is ready. */
const NOW = new Date("2026-11-18T09:00:00.000Z");
const MEMBER: TenantContext = { ...KILN, userId: "usr_sam", role: "member" };

let db: FakeFirestore;
beforeEach(() => {
  oneNumberOn();
  db = new FakeFirestore();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function week(name: string, value: number | null, over: Partial<ResultWeekWrite> = {}, ctx: TenantContext = KILN) {
  const { from, to, timeZone } = weekOf(name, "Europe/London");
  await writeResultWeek(ctx, { week: name, from, to, timeZone, number: PICK.number, name: PICK.name, source: PICK.source, state: "kept", waits: 0, retryAt: null, value, missing: null, items: [], traced: 0, more: null, capped: false, ...over }, NOW.toISOString(), db);
}
const tile = (over: Partial<typeof BRAND> | null = {}, ctx: TenantContext = KILN, now = NOW) => numberTile(ctx, over && { ...BRAND, ...over }, { db, now });

describe("the number on Home", () => {
  it("is the newest week that is in, with its dates and what changed, and leads to Insights", async () => {
    await week("2026-W46", 19);
    expect(await tile()).toEqual({ label: "Workshop bookings", value: "19", hint: "9 to 15 November", href: "/admin/analytics" });
    await week("2026-W45", 14);
    expect(await tile()).toMatchObject({ value: "19", hint: "9 to 15 November. 5 more than the week before" });
    // A member sees the same.
    expect(await tile({}, MEMBER)).toEqual(await tile());
  });

  it("says a week with none came to none", async () => {
    await week("2026-W46", 0);
    expect(await tile()).toMatchObject({ value: "0", hint: "9 to 15 November" });
  });

  it("is money, in its currency, for payments", async () => {
    const taken: ResultPick = { number: { kind: "payments", connectionId: "dcn_stripe" }, name: "Payments taken", source: "Stripe", at: PICK.at };
    await week("2026-W45", 640, { number: taken.number, currency: "GBP" });
    await week("2026-W46", 700.5, { number: taken.number, currency: "GBP" });
    expect(await tile({ resultPick: taken })).toMatchObject({ label: "Payments taken", value: "£700.50", hint: "9 to 15 November. £60.50 more than the week before" });
  });

  it("says why a week has no number, and never shows a zero for it", async () => {
    await week("2026-W46", null, { missing: { tool: "Kiln Club", why: "failed", since: "2026-11-10T09:00:00.000Z", href: "/admin/products/pcn_club", at: NOW.toISOString() } });
    expect(await tile()).toMatchObject({ value: "—", hint: "9 to 15 November. When we looked on 18 November, we couldn't read Kiln Club. It hadn't worked since 10 November." });
  });

  it("says when a week was only counted from part way through, so nobody takes it for a whole one", async () => {
    await week("2026-W46", 3, { countedFrom: "2026-11-12" });
    expect(await tile()).toMatchObject({ value: "3", hint: "9 to 15 November. Counted from Thursday 12 November" });
  });

  it("says when a week isn't exact, and sets it beside no other", async () => {
    const orders: ResultPick = { ...ORDERS, at: PICK.at };
    await week("2026-W45", 190, { number: orders.number });
    await week("2026-W46", 210, { number: orders.number, source: orders.source, inexact: true });
    expect(await tile({ resultPick: orders })).toMatchObject({ value: "210", hint: "9 to 15 November. Google Analytics 4 says this number isn't exact." });
  });

  it("says what is to come while no week is in", async () => {
    expect(await tile()).toMatchObject({ label: "Workshop bookings", value: "—", hint: "We're counting the week of 9 to 15 November now. It shows here soon." });
    // The app was connected on the Monday: its first week ends that Sunday.
    seedApp(db, CLUB, { createdAt: "2026-11-16T09:00:00.000Z" });
    expect(await tile()).toMatchObject({ value: "—", hint: "Your first week ends on Sunday 22 November. It shows here on Wednesday 25 November." });
  });

  it("is this brand's and this number's only", async () => {
    await week("2026-W46", 50, {}, OTHER);
    await week("2026-W46", 7, { number: { kind: "signups" } });
    expect(await tile()).toMatchObject({ value: "—", hint: "We're counting the week of 9 to 15 November now. It shows here soon." });
  });

  it("says so when it can't be read, and never breaks Home", async () => {
    await week("2026-W46", 19);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = failingDocReads(db, "result_weeks", [resultWeekId(KILN.tenantId, "2026-W46", PICK.number)]);
    expect(await numberTile(KILN, BRAND, { db: failing, now: NOW })).toEqual({ label: "Workshop bookings", value: "—", hint: W.homeUnread, href: RESULT_HREF });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("before a number is picked", () => {
  it("points an admin to the question, and leaves a member's Home as it was", async () => {
    expect(await tile({ resultPick: undefined })).toEqual({ label: "Pick one number", value: "—", hint: "See it here every week", href: "/admin/analytics" });
    expect(await tile({ resultPick: undefined }, MEMBER)).toBeNull();
  });

  it("is nothing for a brand whose record couldn't be read: nobody is asked twice", async () => {
    expect(await tile(null)).toBeNull();
  });
});

it("is nothing with the switch off, picked or not, and reads nothing", async () => {
  vi.stubEnv("BRAND_RESULT_ENABLED", "false");
  await week("2026-W46", 19);
  const before = db.collectionCalls("result_weeks");
  expect([await tile(), await tile({ resultPick: undefined })]).toEqual([null, null]);
  expect(db.collectionCalls("result_weeks")).toBe(before);
});
