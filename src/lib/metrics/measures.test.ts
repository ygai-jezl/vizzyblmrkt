import { describe, expect, it } from "vitest";
import { allConnectors } from "@/lib/connectors/catalog";
import { USES } from "@/lib/connectors/manifest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as claims from "@/lib/raise/docs/claims";
import { MEANINGS, type Meaning } from "./meanings";
import { MEASURE_KEYS, MEASURE_WINDOWS, MEASURES, bandOf, canType, connectedSource, isMeasureKey, measureOf, ownSource, readsOf, trendOf, typedOnlyMeasure, windowsAt } from "./measures";
import { givesSource } from "./outcomes";

// The measure registry: every number a Raise kit deck can show. Pure, so no data is read.
const all = MEANINGS as Record<string, Meaning>;
/** The numbers the Raise kit read before the registry, and the connected ones How it went reads. */
const EXISTING = ["waitlistSignups", "signupGrowth", "launchSignups", "ga4Sessions", "cfVisits", "searchClicks", "ga4KeyEvents"];

describe("the measure registry", () => {
  it("has one entry for each key, in order, and every key is a meaning", () => {
    expect(MEASURES.map((m) => m.key)).toEqual([...MEASURE_KEYS]);
    expect(new Set(MEASURE_KEYS).size).toBe(MEASURE_KEYS.length);
    for (const k of MEASURE_KEYS) expect(all[k], k).toBeDefined();
    expect(MEASURE_KEYS).toHaveLength(28);
    expect(isMeasureKey("mrr")).toBe(true);
    expect(isMeasureKey("ga4ActiveUsers")).toBe(false);
    expect(measureOf("cfVisits").windows).toEqual({ days: [28] });
  });

  it("agrees with each meaning's unit, and says flow or level", () => {
    const unitOf = { count: "count", money: "money", share: "percent", change: "percent" } as const;
    for (const m of MEASURES) {
      expect([m.key, all[m.key]!.unit]).toEqual([m.key, unitOf[m.unit]]);
      expect(["flow", "level"], m.key).toContain(m.kind);
      expect(m.grains.length, m.key).toBeGreaterThan(0);
    }
    // Users never add up across days, so active users from a tool stay out.
    expect(MEASURE_KEYS).not.toContain("ga4ActiveUsers");
  });

  it("gives plain nouns, none for money, and users only for a product's people", () => {
    for (const m of MEASURES) {
      for (const word of [m.noun ?? "", ...(m.nouns ?? [])]) {
        expect(dashesIn(word), `${m.key}: ${word}`).toEqual([]);
        expect(aiTellsIn(word), `${m.key}: ${word}`).toEqual([]);
        expect(word, m.key).toMatch(/^[a-z][a-z -]*$|^$/);
      }
      if (m.unit === "money") expect(m.noun, m.key).toBeNull();
      if ([m.noun, ...(m.nouns ?? [])].some((w) => w === "users" || w === "user")) expect(m.scope, m.key).toBe("product");
    }
    expect(measureOf("launchSignups")).toMatchObject({ noun: "people", scope: "launch" });
    expect(measureOf("waitlistSignups").noun).toBe("sign-ups");
  });

  it("sets no family on any new meaning, so Work and the learning loops never offer them", () => {
    const fresh = MEASURE_KEYS.filter((k) => !EXISTING.includes(k));
    expect(fresh).toHaveLength(21);
    for (const k of fresh) expect(all[k]!.family, k).toBeUndefined();
  });

  it("reads connected numbers by day through a use in USES, but churn and net retention by month, and this build has a tool for each", () => {
    const catalog = allConnectors();
    const monthOnly = ["customerChurn", "netRevenueRetention"];
    for (const m of MEASURES) {
      const s = connectedSource(m);
      if (!s) continue;
      expect(USES, m.key).toContain(s.use);
      expect([m.key, s.by, s.measures]).toEqual([m.key, monthOnly.includes(m.key) ? "month" : "day", [m.key]]);
      // A number only a month has needs the month reads' switch too.
      expect([m.key, m.needs]).toEqual([m.key, monthOnly.includes(m.key) ? ["connectors", "months"] : ["connectors"]]);
      expect(catalog.some((c) => givesSource(c, s)), m.key).toBe(true);
    }
    expect(connectedSource(measureOf("mrr"))?.use).toBe("signals.revenue");
    expect(connectedSource(measureOf("cfVisits"))?.siteOnly).toBe(true);
  });

  it("keeps typed last, and typed only numbers need no switch", () => {
    for (const m of MEASURES) {
      const at = m.from.findIndex((f) => "typed" in f);
      if (at >= 0) expect(at, m.key).toBe(m.from.length - 1);
      if (typedOnlyMeasure(m)) expect([m.key, m.needs]).toEqual([m.key, []]);
      expect(m.from.length, m.key).toBeGreaterThan(0);
    }
    expect(MEASURES.filter(typedOnlyMeasure).map((m) => m.key)).toEqual(["retainedShare", "grossMargin", "netBurn", "runwayMonths", "netProfit12m", "debtRepayments", "cashFlowForecast", "salesForecast"]);
    expect((["mrr", "monthlyRevenue", "payingCustomers", "arr"] as const).every((k) => canType(measureOf(k)))).toBe(true);
    for (const k of ["ga4Sessions", "customerChurn", "netRevenueRetention"] as const) expect(canType(measureOf(k)), k).toBe(false);
  });

  it("shows a month's churn only beside how many customers the month started with, and no other number has such a base", () => {
    expect(MEASURES.filter((m) => m.base).map((m) => [m.key, m.base])).toEqual([["customerChurn", "payingCustomers"]]);
    const churn = measureOf("customerChurn");
    // The base comes from the same read: the tool that gives one gives the other, by month.
    const both = { use: connectedSource(churn)!.use, measures: [churn.key, churn.base!], by: "month" as const, siteOnly: false };
    expect(allConnectors().some((c) => givesSource(c, both))).toBe(true);
    // One figure each, for one finished month: never a chart, never a window.
    for (const k of ["customerChurn", "netRevenueRetention"] as const) expect(measureOf(k), k).toMatchObject({ kind: "level", grains: ["total"], windows: null });
  });

  it("names only windows a reader can read, and own reads with their switches", () => {
    for (const m of MEASURES) {
      for (const [kind, list] of Object.entries(m.windows ?? {})) for (const v of list as number[]) expect((MEASURE_WINDOWS as Record<string, readonly number[]>)[kind], `${m.key} ${kind}`).toContain(v);
      if (m.grains.includes("week") && m.windows) expect(m.windows.weeks?.length, m.key).toBeGreaterThan(0);
      const own = ownSource(m);
      if (own?.kind === "tag") expect(own.tag).not.toBe("all");
      if (own && own.kind !== "signups") expect(m.needs.length, m.key).toBe(1);
    }
    expect(measureOf("waitlistSignups").windows).toEqual({ weeks: [4, 8, 12], months: [3, 6, 12] });
    expect(ownSource(measureOf("reachablePeople"))).toEqual({ kind: "tag", tag: "launch:any", canEmail: true });
    expect(measureOf("activeProductUsers").needs).toEqual(["oneView"]);
    expect(measureOf("inviteSignupRate").needs).toEqual(["invites"]);
  });
});

describe("a tool's month rows (CONNECTOR_MONTHS_ENABLED)", () => {
  it("add months and a chart by month only to the payments numbers, and only with the switch the caller passes", () => {
    for (const m of MEASURES) expect(readsOf(m, false), m.key).toEqual({ grains: m.grains, windows: m.windows });
    expect(MEASURES.filter((m) => m.byMonth).map((m) => m.key)).toEqual(["mrr", "monthlyRevenue", "payingCustomers", "arr"]);
    expect(readsOf(measureOf("monthlyRevenue"), true)).toEqual({ grains: ["total", "month"], windows: { months: [3, 6, 12] } });
    expect(readsOf(measureOf("mrr"), true)).toEqual({ grains: ["total", "month"], windows: { months: [3, 6, 12] } });
    expect(readsOf(measureOf("payingCustomers"), true)).toEqual({ grains: ["total", "month"], windows: { months: [3, 6, 12] } });
    expect(readsOf(measureOf("arr"), true)).toEqual({ grains: ["total", "month"], windows: { months: [3, 6, 12] } });
    // Its own windows are unchanged, so every default stays the same.
    expect(measureOf("monthlyRevenue").windows).toEqual({ months: [3] });
    expect(measureOf("mrr").windows).toBeNull();
    for (const m of MEASURES.filter((x) => x.byMonth)) {
      expect(connectedSource(m)?.use, m.key).toBe("signals.revenue");
      for (const v of m.byMonth!.months) expect(MEASURE_WINDOWS.months, m.key).toContain(v);
    }
    for (const m of MEASURES.filter((x) => !x.byMonth)) expect(readsOf(m, true), m.key).toEqual({ grains: m.grains, windows: m.windows });
  });

  it("gives a level its months only month by month, never as one figure over months", () => {
    for (const key of ["mrr", "payingCustomers", "arr"] as const) {
      const e = measureOf(key);
      expect(windowsAt(e, true, "month"), key).toEqual({ months: [3, 6, 12] });
      expect(windowsAt(e, true, "total"), key).toBeNull();
      expect(windowsAt(e, false, "total"), key).toBeNull();
    }
    // A flow's months are a total or a chart alike.
    expect(windowsAt(measureOf("monthlyRevenue"), true, "total")).toEqual({ months: [3, 6, 12] });
    expect(windowsAt(measureOf("monthlyRevenue"), false, "total")).toEqual({ months: [3] });
    expect(windowsAt(measureOf("waitlistSignups"), true, "week")).toEqual({ weeks: [4, 8, 12], months: [3, 6, 12] });
    // Every other number reads as readsOf says, at every grain.
    for (const m of MEASURES.filter((x) => !x.byMonth)) for (const g of m.grains) expect(windowsAt(m, true, g), `${m.key} ${g}`).toEqual(m.windows);
  });
});

describe("size and trend", () => {
  it("are the ones the claim check uses", () => {
    expect(claims.bandOf).toBe(bandOf);
    expect(claims.trendOf).toBe(trendOf);
    expect([bandOf(6), bandOf(41), bandOf(312), bandOf(1180), bandOf(null)]).toEqual(["under_10", "tens", "hundreds", "thousands", null]);
    expect([trendOf([5, 5, 7, 7]), trendOf([1, 1, 9, 9]), trendOf([10, 10, 5, 5]), trendOf([10, 10, 10, 10])]).toEqual(["rising", "too_few", "falling", "flat"]);
  });
});
