import { describe, expect, it } from "vitest";
import type { Region } from "@/lib/types/tenant";
import { regionForTimeZone } from "./region";

const ALL: Region[] = ["us", "eu", "asia"];

describe("regionForTimeZone", () => {
  it.each<[string, Region]>([
    ["Europe/London", "eu"],
    ["Africa/Lagos", "eu"],
    ["Atlantic/Canary", "eu"],
    ["Asia/Nicosia", "eu"],
    ["Asia/Kolkata", "asia"],
    ["Australia/Sydney", "asia"],
    ["Pacific/Auckland", "asia"],
    ["America/Sao_Paulo", "us"],
    ["Pacific/Honolulu", "us"],
    ["Atlantic/Bermuda", "us"],
    ["UTC", "us"],
  ])("%s is nearest %s", (zone, region) => {
    expect(regionForTimeZone(zone, ALL)).toBe(region);
  });

  it("never offers a region this copy keeps no data in, and copes with a browser that names no zone", () => {
    expect(regionForTimeZone("Europe/London", ["us"])).toBe("us");
    expect(regionForTimeZone("Asia/Tokyo", ["eu", "us"])).toBe("eu");
    expect(regionForTimeZone(undefined, ALL)).toBe("us");
    expect(regionForTimeZone("", ALL)).toBe("us");
  });

  it("knows every time zone this machine does", () => {
    for (const zone of Intl.supportedValuesOf("timeZone")) expect(ALL, zone).toContain(regionForTimeZone(zone, ALL));
  });
});
