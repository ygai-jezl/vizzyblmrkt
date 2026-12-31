import { describe, expect, it } from "vitest";
import { addDays, todayIn } from "@/lib/connectors/period";
import { lastWeek, readyOn, readyWeek, weekOf, weeksTo, zoneOf } from "./week";

const HOUR = 3_600_000;
const hours = (w: { start: string; end: string }) => (Date.parse(w.end) - Date.parse(w.start)) / HOUR;

describe("a week", () => {
  it("runs from the first moment of Monday to the first moment of the next one, where the brand is", () => {
    expect(weekOf("2026-W50", "Europe/London")).toEqual({ week: "2026-W50", from: "2026-12-07", to: "2026-12-13", start: "2026-12-07T00:00:00.000Z", end: "2026-12-14T00:00:00.000Z", timeZone: "Europe/London" });
    expect(weekOf("2026-W50", "America/Los_Angeles")).toMatchObject({ from: "2026-12-07", start: "2026-12-07T08:00:00.000Z", end: "2026-12-14T08:00:00.000Z" });
    expect(weekOf("2026-W50", "Pacific/Auckland")).toMatchObject({ from: "2026-12-07", start: "2026-12-06T11:00:00.000Z", end: "2026-12-13T11:00:00.000Z" });
    expect(weekOf("2026-W50", "Asia/Kolkata")).toMatchObject({ start: "2026-12-06T18:30:00.000Z", end: "2026-12-13T18:30:00.000Z" });
  });

  it("is an hour longer when the clocks go back, and an hour shorter when they go forward", () => {
    const back = weekOf("2026-W43", "Europe/London");
    expect(back).toMatchObject({ from: "2026-10-19", to: "2026-10-25", start: "2026-10-18T23:00:00.000Z", end: "2026-10-26T00:00:00.000Z" });
    expect(hours(back)).toBe(7 * 24 + 1);
    const forward = weekOf("2027-W12", "Europe/London");
    expect(forward).toMatchObject({ from: "2027-03-22", to: "2027-03-28", start: "2027-03-22T00:00:00.000Z", end: "2027-03-28T23:00:00.000Z" });
    expect(hours(forward)).toBe(7 * 24 - 1);
    // Where the clocks change at midnight, a day can start at one in the morning.
    expect(hours(weekOf("2027-W16", "Africa/Cairo"))).toBe(7 * 24);
    expect(hours(weekOf("2027-W17", "Africa/Cairo"))).toBe(7 * 24 - 1);
  });

  it("goes over the end of a year, also one with 53 weeks", () => {
    expect(weekOf("2026-W53", "Europe/London")).toMatchObject({ from: "2026-12-28", to: "2027-01-03" });
    expect(weekOf("2027-W01", "Europe/London")).toMatchObject({ from: "2027-01-04", to: "2027-01-10" });
  });

  it("starts exactly when the one before it ends, all year round and everywhere", () => {
    for (const zone of ["Europe/London", "Pacific/Auckland", "America/Santiago"]) {
      let last = weekOf("2026-W01", zone);
      for (let n = 2; n <= 53; n++) {
        const next = weekOf(`2026-W${String(n).padStart(2, "0")}`, zone);
        expect(next.start, `${zone} ${next.week}`).toBe(last.end);
        expect(next.from).toBe(addDays(last.to, 1));
        last = next;
      }
    }
  });
});

describe("the week that is ready", () => {
  it("is last week from the Wednesday after it, by the brand's own day", () => {
    expect(readyWeek(new Date("2026-12-15T23:59:59.000Z"), "Europe/London").week).toBe("2026-W49");
    expect(readyWeek(new Date("2026-12-16T00:00:00.000Z"), "Europe/London").week).toBe("2026-W50");
    // Wednesday comes first in Auckland, and last in Los Angeles.
    expect(readyWeek(new Date("2026-12-15T11:00:00.000Z"), "Pacific/Auckland").week).toBe("2026-W50");
    expect(readyWeek(new Date("2026-12-16T07:59:00.000Z"), "America/Los_Angeles").week).toBe("2026-W49");
    expect(readyWeek(new Date("2026-12-16T08:00:00.000Z"), "America/Los_Angeles").week).toBe("2026-W50");
  });

  it("stays the same until the next Wednesday, and never leaves a week out", () => {
    // Over a new year in each place, a look every 11 hours, so every hour of the day comes up.
    for (const zone of ["Europe/London", "America/Los_Angeles", "Pacific/Auckland"]) {
      const seen: string[] = [];
      for (let t = Date.parse("2026-12-01T00:30:00.000Z"); t < Date.parse("2027-01-25T00:00:00.000Z"); t += 11 * HOUR) {
        const w = readyWeek(new Date(t), zone);
        const today = todayIn(new Date(t), zone);
        // Its Sunday was three to nine days ago.
        expect(today >= addDays(w.to, 3) && today <= addDays(w.to, 9), `${zone} ${today} ${w.week}`).toBe(true);
        if (seen.at(-1) !== w.from) seen.push(w.from);
      }
      expect(seen.length).toBeGreaterThan(7);
      seen.slice(1).forEach((from, i) => expect(from, zone).toBe(addDays(seen[i]!, 7)));
    }
  });
});

describe("around a week", () => {
  it("the day it shows is the first day it is ready, everywhere", () => {
    for (const zone of ["Europe/London", "America/Los_Angeles", "Pacific/Auckland"]) {
      const w = weekOf("2026-W50", zone);
      expect(readyOn(w)).toBe("2026-12-16");
      const shows = Date.parse(weekOf("2026-W51", zone).start) + 2 * 24 * HOUR;
      expect(readyWeek(new Date(shows - 1), zone).week, zone).toBe("2026-W49");
      expect(readyWeek(new Date(shows), zone).week, zone).toBe("2026-W50");
    }
  });

  it("last week is the last whole one from its first moment, ready or not", () => {
    expect(lastWeek(new Date("2026-12-13T23:59:59.000Z"), "Europe/London").week).toBe("2026-W49");
    expect(lastWeek(new Date("2026-12-14T00:00:00.000Z"), "Europe/London").week).toBe("2026-W50");
    expect(lastWeek(new Date("2026-12-13T11:00:00.000Z"), "Pacific/Auckland").week).toBe("2026-W50");
    expect(lastWeek(new Date("2027-01-04T09:00:00.000Z"), "Europe/London").week).toBe("2026-W53");
  });

  it("the weeks up to it are every week, oldest first, over a year's end too", () => {
    expect(weeksTo("2027-W02", 4)).toEqual(["2026-W52", "2026-W53", "2027-W01", "2027-W02"]);
    expect(weeksTo("2026-W50", 1)).toEqual(["2026-W50"]);
  });
});

describe("the brand's time zone", () => {
  it("is its own when it is a real one, else UTC", () => {
    expect(zoneOf("Asia/Tokyo")).toBe("Asia/Tokyo");
    for (const z of [undefined, null, "", "Mars/Olympus", "x".repeat(80)]) expect(zoneOf(z)).toBe("UTC");
  });
});
