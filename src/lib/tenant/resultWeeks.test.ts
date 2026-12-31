import { beforeEach, describe, expect, it } from "vitest";
import type { ResultNumber } from "@/lib/types/brandResult";
import type { ResultWeekWrite } from "./resultWeeks";
import { eraseResultWeeks, forTenant, readResultWeeks, resultWeekId, writeResultWeek, type TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "./testing/fakeFirestore";

const KILN: TenantContext = { tenantId: "ten_kiln", region: "eu", source: "system" };
const OTHER: TenantContext = { ...KILN, tenantId: "ten_other" };
const SIGNUPS: ResultNumber = { kind: "signups" };
const STRIPE: ResultNumber = { kind: "payments", connectionId: "dcn_stripe" };
const week = (over: Partial<ResultWeekWrite> = {}): ResultWeekWrite => ({
  week: "2026-W46",
  from: "2026-11-09",
  to: "2026-11-15",
  timeZone: "Europe/London",
  number: SIGNUPS,
  name: "Waitlist sign-ups",
  source: "YouGrow",
  state: "kept",
  waits: 0,
  retryAt: null,
  value: 19,
  missing: null,
  items: [],
  traced: 7,
  more: null,
  capped: false,
  ...over,
});
const AT = "2026-11-18T09:00:00.000Z";
const LATER = "2026-11-19T09:00:00.000Z";

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
});

describe("a week of a brand's number", () => {
  it("may wait, and once it is kept never changes", async () => {
    await writeResultWeek(KILN, week({ state: "waiting", value: null, retryAt: LATER, waits: 1 }), AT, db);
    expect(await writeResultWeek(KILN, week(), LATER, db)).toMatchObject({ state: "kept", value: 19, retryAt: null, createdAt: AT, updatedAt: LATER });
    expect(await writeResultWeek(KILN, week({ value: 3 }), "2026-11-20T09:00:00.000Z", db)).toMatchObject({ value: 19, updatedAt: LATER });
    expect(await writeResultWeek(KILN, week({ state: "waiting", value: null }), "2026-11-20T09:00:00.000Z", db)).toMatchObject({ state: "kept", value: 19 });
    expect(db.dump("result_weeks")).toHaveLength(1);
  });

  it("is one for each number, so a new pick never touches what the old one counted", async () => {
    await writeResultWeek(KILN, week(), AT, db);
    await writeResultWeek(KILN, week({ number: STRIPE, value: 1240 }), AT, db);
    await writeResultWeek(KILN, week({ week: "2026-W47", value: 21 }), LATER, db);
    const read = async (number: ResultNumber) => [...(await readResultWeeks(KILN, number, ["2026-W45", "2026-W46", "2026-W47"], db))].map(([w, row]) => [w, row.value]);
    expect(await read(SIGNUPS)).toEqual([["2026-W46", 19], ["2026-W47", 21]]);
    expect(await read(STRIPE)).toEqual([["2026-W46", 1240]]);
  });

  it("is this brand's alone", async () => {
    await writeResultWeek(KILN, week(), AT, db);
    await writeResultWeek(OTHER, week({ value: 2 }), AT, db);
    expect((await readResultWeeks(OTHER, SIGNUPS, ["2026-W46"], db)).get("2026-W46")).toMatchObject({ tenantId: "ten_other", value: 2 });
    expect(await forTenant(OTHER, db).resultWeeks.getById(resultWeekId("ten_kiln", "2026-W46", SIGNUPS))).toBeNull();
    expect(await forTenant(KILN, db).resultWeeks.count()).toBe(1);
  });

  it("goes with the connection it was counted from, and no other does", async () => {
    await writeResultWeek(KILN, week({ number: STRIPE }), AT, db);
    await writeResultWeek(KILN, week({ number: STRIPE, week: "2026-W47" }), AT, db);
    await writeResultWeek(KILN, week({ number: { kind: "payments", connectionId: "dcn_other" } }), AT, db);
    await writeResultWeek(KILN, week(), AT, db);
    await writeResultWeek(OTHER, week({ number: STRIPE }), AT, db);
    expect(await eraseResultWeeks(KILN, "dcn_stripe", "all", db)).toBe(2);
    expect((await forTenant(KILN, db).resultWeeks.find()).map((r) => r.number)).toEqual(expect.arrayContaining([SIGNUPS, { kind: "payments", connectionId: "dcn_other" }]));
    expect([await forTenant(KILN, db).resultWeeks.count(), await forTenant(OTHER, db).resultWeeks.count()]).toEqual([2, 1]);
  });

  it("goes with the account it was counted from, when its connection reads another now", async () => {
    const ORDERS: ResultNumber = { kind: "action", connectionId: "dcn_site", action: "order_placed" };
    for (const [w, gen] of [["2026-W44", 0], ["2026-W45", 1], ["2026-W46", 1], ["2026-W47", 2]] as const) await writeResultWeek(KILN, week({ number: ORDERS, week: w, gen }), AT, db);
    await writeResultWeek(KILN, week({ number: { ...ORDERS, connectionId: "dcn_other" }, gen: 1 }), AT, db);
    await writeResultWeek(OTHER, week({ number: ORDERS, gen: 1 }), AT, db);
    expect(await eraseResultWeeks(KILN, "dcn_site", [], db)).toBe(0);
    expect(await eraseResultWeeks(KILN, "dcn_site", [1, 0, 1], db)).toBe(3);
    expect([...(await readResultWeeks(KILN, ORDERS, ["2026-W44", "2026-W45", "2026-W46", "2026-W47"], db)).keys()]).toEqual(["2026-W47"]);
    expect([await forTenant(KILN, db).resultWeeks.count(), await forTenant(OTHER, db).resultWeeks.count()]).toEqual([2, 1]);
  });
});
