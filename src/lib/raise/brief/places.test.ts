import { describe, expect, it } from "vitest";
import { verdictOf } from "./phrases";
import { readPlaces, type PlaceOptions } from "./places";

const at = (value: string, country: string) => verdictOf(readPlaces(value), [country]);
const only = (value: string, options?: PlaceOptions) => [...readPlaces(value, options).yes.keys()];

describe("the places a list names", () => {
  it.each<[string, string[]]>([
    ["UK", ["GB"]],
    ["United Kingdom", ["GB"]],
    ["England", ["GB"]],
    ["London", ["GB"]],
    ["Leeds, United Kingdom", ["GB"]],
    ["Austin, TX", ["US"]],
    ["San Francisco, CA", ["US"]],
    ["Cambridge, MA", ["US"]],
    ["Boise, ID", ["US"]],
    ["Paris, TX", ["US"]],
    ["Washington, DC", ["US"]],
    ["New York, NY", ["US"]],
    ["Bay Area", ["US"]],
    ["Toronto, CA", ["CA"]],
    ["Berlin, DE", ["DE"]],
    ["Sydney, NSW", ["AU"]],
    ["Bangalore, IN", ["IN"]],
    ["The Netherlands", ["NL"]],
    ["Czech Republic", ["CZ"]],
    ["Zürich", ["CH"]],
    ["Côte d'Ivoire", ["CI"]],
    ["UK, DE, FR", ["GB", "DE", "FR"]],
    ["UK & Ireland", ["GB", "IE"]],
    ["London, New York, Berlin", ["GB", "US", "DE"]],
    ["London, New York, USA", ["GB", "US"]],
    ["UK-based companies", ["GB"]],
    ["UK-wide", ["GB"]],
    ["Pan India", ["IN"]],
    ["North of England", ["GB"]],
    ["GB & IE", ["GB", "IE"]],
    ["San Francisco, California, United States", ["US"]],
    ["London, Toronto, Ontario", ["GB", "CA"]],
  ])("reads %s", (value, countries) => {
    expect(only(value)).toEqual(countries);
    expect(readPlaces(value).unread).toEqual([]);
  });

  it("knows the countries in a part of the world", () => {
    expect([at("Europe", "GB"), at("Europe", "DE"), at("Europe", "US")]).toEqual(["fits", "fits", "out"]);
    expect([at("Nordics", "SE"), at("Nordics", "GB")]).toEqual(["fits", "out"]);
    expect([at("North America", "US"), at("North America", "GB")]).toEqual(["fits", "out"]);
    expect([at("Middle East, North Africa", "EG"), at("Middle East, North Africa", "KE")]).toEqual(["fits", "out"]);
    expect([at("APAC", "AU"), at("LATAM", "BR"), at("EMEA", "GB")]).toEqual(["fits", "fits", "fits"]);
    expect(at("Worldwide", "GB")).toBe("fits");
    expect(at("Global, with a focus on Europe", "US")).toBe("fits");
  });

  it("leaves out what a list says it leaves out", () => {
    expect([at("Europe ex UK", "GB"), at("Europe ex UK", "DE")]).toEqual(["out", "fits"]);
    expect([at("Global except US", "US"), at("Global except US", "GB")]).toEqual(["out", "fits"]);
    expect([at("Anywhere outside the US", "US"), at("Anywhere outside the US", "GB")]).toEqual(["out", "fits"]);
  });

  it("reads CA by the column's heading, and Georgia as a state only under one for states", () => {
    expect([only("CA"), only("CA", { heading: "state" }), only("CA", { heading: "country" })]).toEqual([[], ["US"], ["CA"]]);
    expect([only("Georgia"), only("Georgia", { heading: "state" })]).toEqual([["GE"], ["US"]]);
  });

  it("reads a city and what is after it as one place where a column holds one, and as two on a list of places", () => {
    expect([only("London, Ontario", { one: true }), only("London, Ontario")]).toEqual([["CA"], ["GB", "CA"]]);
    expect(only("Birmingham, United States", { one: true })).toEqual(["US"]);
  });

  it("takes a country after a place it doesn't know, and rules no other country out", () => {
    for (const place of ["Yorkshire, UK", "Cambridge, UK"]) expect([place, at(place, "GB"), at(place, "US")]).toEqual([place, "fits", "unknown"]);
  });

  it("never rules a country out by a word it doesn't know, or by EU alone", () => {
    for (const none of ["", "-", "Remote", "Atlantis", "Cambridge"]) expect([none, at(none, "GB")]).toEqual([none, "unknown"]);
    expect(at("Germany, Atlantis", "GB")).toBe("unknown");
    expect([at("EU", "FR"), at("EU", "GB")]).toEqual(["fits", "unknown"]);
  });

  it("shows the country's name, or the part of the world the list gives", () => {
    expect(readPlaces("United Kingdom").yes.get("GB")).toBe("United Kingdom");
    expect(readPlaces("England, Leeds").yes.get("GB")).toBe("England, Leeds");
    expect(readPlaces("Europe").yes.get("GB")).toBe("Europe");
    expect(readPlaces("Europe, UK").yes.get("GB")).toBe("United Kingdom");
  });
});
