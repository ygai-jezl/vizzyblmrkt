import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UseDeps } from "@/lib/connectors/byUse";
import { seedSite, siteCatalog, siteLive } from "@/lib/connectors/testing/siteActions";
import { STRIPE_CONNECTION, seedStripe, stripeCatalog, stripeLive } from "@/lib/connectors/testing/stripeMonths";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { CountDeps } from "./count";
import { lastWeekInWords } from "./lastWeek";
import type { ResultOption } from "./options";
import { BOOKINGS, KILN, ORDERS, seedApp, seedKiln } from "./testing/kiln";
import { seedBooking, seedSignup } from "./testing/week";

// Monday 16 November: the week of 9 to 15 November ended an hour ago, and isn't ready to be kept until the Wednesday.
const NOW = new Date("2026-11-16T01:00:00.000Z");
const BRAND = { createdAt: "2026-09-01T00:00:00.000Z", timeZone: "Europe/London" };
const SIGNUPS: ResultOption = { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow" };
const PAYMENTS: ResultOption = { number: { kind: "payments", connectionId: STRIPE_CONNECTION }, name: "Payments taken", source: "Stripe" };

let db: FakeFirestore;
const said = (option: ResultOption, over: CountDeps = {}, brand: Partial<typeof BRAND> = {}) =>
  lastWeekInWords(KILN, { ...BRAND, ...brand }, option, { db, now: NOW, catalog: stripeCatalog, live: stripeLive({ now: NOW }) as UseDeps["live"], ...over });

beforeEach(() => {
  db = new FakeFirestore();
  seedKiln(db);
  seedApp(db);
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
  vi.stubEnv("LIFECYCLE_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what a number came to last week", () => {
  it("is the last whole week, ready to be kept or not", async () => {
    seedSignup(db, "ana");
    seedSignup(db, "bo", { createdAt: "2026-11-15T23:59:59.000Z" });
    seedSignup(db, "cy", { createdAt: "2026-11-16T00:00:00.000Z" });
    seedBooking(db, "b0", "pu_1", "2026-10-20T12:00:00.000Z");
    seedBooking(db, "b1", "pu_1");
    expect(await said(SIGNUPS)).toBe("2 last week");
    expect(await said(BOOKINGS)).toBe("1 last week");
    expect(await said(SIGNUPS, {}, { timeZone: "Pacific/Auckland" })).toBe("1 last week");
    expect(db.dump("result_weeks")).toEqual([]);
  });

  it("is money for payments", async () => {
    await seedStripe(KILN, db);
    expect(await said(PAYMENTS)).toBe("£700 last week");
  });

  it("is why there is none when the tool can't be read, and never a zero", async () => {
    await seedStripe(KILN, db);
    expect(await said(PAYMENTS, { live: (async () => ({ ok: false, status: 502, error: "provider_error" })) as unknown as UseDeps["live"] })).toBe("We couldn't read Stripe.");
  });

  it("isn't all in yet while the tool is on its last day, and that is nothing to put right", async () => {
    await seedStripe(KILN, db);
    /** Stripe without one of its days, asked at a moment. */
    const without = (day: string, iso: string): CountDeps => {
      const now = new Date(iso);
      const live = async (...args: Parameters<ReturnType<typeof stripeLive>>) => {
        const answer = await stripeLive({ now })(...args);
        return answer.ok ? { ...answer, value: { ...answer.value, rows: answer.value.rows.filter((r) => r.day !== day) } } : answer;
      };
      return { now, live: live as unknown as UseDeps["live"] };
    };
    const auckland = (deps: CountDeps) => said(PAYMENTS, deps, { timeZone: "Pacific/Auckland" });
    // Monday morning there is still Sunday in UTC, so Stripe has told of every day up to the Saturday.
    expect(await auckland(without("2026-11-15", "2026-11-15T20:30:00.000Z"))).toBe("Last week isn't all in yet");
    // From the Wednesday, when a week is counted, a day that isn't there is one the tool left out.
    expect(await auckland(without("2026-11-12", "2026-11-17T10:30:00.000Z"))).toBe("Last week isn't all in yet");
    expect(await auckland(without("2026-11-12", "2026-11-17T11:30:00.000Z"))).toBe("Stripe answered, but not with every day of the week.");
  });

  it("is what there is so far for something done on the site, until the week is ready", async () => {
    await seedSite(KILN, db);
    const orders = (iso: string) => {
      const now = new Date(iso);
      return said(ORDERS, { now, catalog: siteCatalog, live: siteLive([{ action: "order_placed", on: "2026-11-12", times: 14 }], { now }) });
    };
    // Google Analytics goes on adding to a day for up to two after it.
    expect(await orders("2026-11-17T23:59:00.000Z")).toBe("14 last week so far");
    expect(await orders("2026-11-18T00:00:00.000Z")).toBe("14 last week");
    // Nothing else is counted that way: what YouGrow holds is all there.
    seedSignup(db, "ana");
    expect(await said(SIGNUPS)).toBe("1 last week");
  });

  it("is why there is none for an action the app has never sent, and nothing for one it first sent since", async () => {
    expect(await said(BOOKINGS)).toBe("Kiln Club hasn't sent this yet, so there's nothing to count.");
    seedBooking(db, "b1", "pu_1", "2026-11-16T00:30:00.000Z");
    expect(await said(BOOKINGS)).toBeNull();
  });

  it("is nothing for a brand that came since, and 0 for one that was here and got none", async () => {
    expect(await said(SIGNUPS, {}, { createdAt: "2026-11-16T00:30:00.000Z" })).toBeNull();
    expect(await said(SIGNUPS)).toBe("0 last week");
  });

  it("throws when it is our own records that can't be read", async () => {
    await expect(said(SIGNUPS, { db: failingFirestore(db, { counts: true }) })).rejects.toThrow();
  });
});
