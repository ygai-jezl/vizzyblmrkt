import { describe, expect, it } from "vitest";
import { countryCodes, countryOfZone } from "./countries";

describe("the country a time zone is in", () => {
  it.each([
    ["Europe/London", "GB"],
    ["America/New_York", "US"],
    ["America/Toronto", "CA"],
    ["Asia/Kolkata", "IN"],
    ["Asia/Calcutta", "IN"],
    ["Australia/Sydney", "AU"],
    ["Pacific/Auckland", "NZ"],
    ["Europe/Kyiv", "UA"],
    ["UTC", null],
    ["Etc/GMT+3", null],
    ["Not/AZone", null],
    ["", null],
    [null, null],
    [undefined, null],
  ])("%s is %s", (zone, country) => {
    expect(countryOfZone(zone)).toBe(country);
  });

  it("knows every country's code, and nothing that isn't one", () => {
    const codes = countryCodes();
    expect(codes.size).toBeGreaterThan(240);
    for (const c of ["GB", "US", "IE", "XK"]) expect([c, codes.has(c)]).toEqual([c, true]);
    for (const c of ["UK", "EU", "UN", "ZZ"]) expect([c, codes.has(c)]).toEqual([c, false]);
  });
});
