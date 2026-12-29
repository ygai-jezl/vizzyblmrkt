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
    ["America/Los_Angeles", "us"],
  ])("%s is nearest %s", (zone, region) => {
    expect(regionForTimeZone(zone, ALL)).toBe(region);
  });

  it.each([["UTC"], ["Etc/GMT+5"], ["Antarctica/Troll"], ["constructor"], [""], [undefined]])("picks nothing from %s, which says nothing of where they are", (zone) => {
    expect(regionForTimeZone(zone, ALL)).toBeNull();
  });

  it("picks nothing when the nearest region isn't one this copy keeps data in", () => {
    expect(regionForTimeZone("Europe/London", ["us"])).toBeNull();
    expect(regionForTimeZone("Asia/Tokyo", ["eu", "us"])).toBeNull();
    expect(regionForTimeZone("Europe/London", ["us", "eu"])).toBe("eu");
  });

  it("knows where every time zone this machine names for a place is, but for a few far islands", () => {
    const unknown = Intl.supportedValuesOf("timeZone").filter((zone) => zone.includes("/") && !/^(Etc|Antarctica)\//.test(zone) && !regionForTimeZone(zone, ALL));
    expect(unknown).toEqual(["Atlantic/Cape_Verde", "Atlantic/South_Georgia", "Atlantic/St_Helena", "Atlantic/Stanley"]);
  });
});
