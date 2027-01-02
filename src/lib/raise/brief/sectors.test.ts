import { describe, expect, it } from "vitest";
import { SECTOR_KEYS, type SectorKey } from "@/lib/types/raiseBrief";
import { verdictOf } from "./phrases";
import { SECTOR_LABEL } from "./labels";
import { readSectors, sectorsOf } from "./sectors";

const verdicts = (value: string, ...sectors: SectorKey[]) => sectors.map((s) => verdictOf(readSectors(value), [s]));
const named = (value: string) => [...readSectors(value).yes.keys()];

describe("the 24 sectors", () => {
  it("has a word for each, and each word reads as its own sector", () => {
    expect(Object.keys(SECTOR_LABEL).sort()).toEqual([...SECTOR_KEYS].sort());
    for (const k of SECTOR_KEYS) expect([k, named(SECTOR_LABEL[k])]).toEqual([k, [k]]);
  });
});

describe("a firm's sectors, in a list's words", () => {
  it.each<[string, SectorKey[]]>([
    ["Fintech, SaaS, AI/ML", ["money", "software", "ai"]],
    ["Food & Bev", ["food_drink"]],
    ["Homeware & interiors", ["home"]],
    ["HealthTech", ["health"]],
    ["Health Tech", ["health"]],
    ["Women's health", ["health"]],
    ["A.I.", ["ai"]],
    ["E-commerce", ["shops"]],
    ["Marketplaces", ["shops"]],
    ["Real Estate / Proptech", ["property"]],
    ["Sustainability, circular economy", ["climate"]],
    ["Industry 4.0", ["making"]],
    ["Kids & Family", ["family"]],
    ["Space and defence", ["science", "security"]],
    ["Non-profit", ["good_causes"]],
    ["No code tools", ["software"]],
    ["B2B SaaS", ["software"]],
    ["Sales and Marketing", ["software", "games_media"]],
    ["IT", ["software"]],
    ["Generative AI", ["ai"]],
    ["D2C brands, Fashion brands", ["food_drink", "home", "clothes", "beauty", "shops", "travel", "games_media", "sport", "family", "pets"]],
    ["Advanced manufacturing", ["making"]],
    ["Household goods, Furniture & lighting", ["home"]],
    ["Vegan & plant-based", ["food_drink"]],
  ])("reads %s", (value, sectors) => {
    expect(named(value)).toEqual(sectors);
    expect(readSectors(value).unread).toEqual([]);
  });

  it("fits a wide word to every sector in it, and a plain word beside it wins", () => {
    // Consumer finance is consumer too, so money isn't known, and never ruled out.
    expect(verdicts("Consumer", "home", "food_drink", "clothes", "money")).toEqual(["fits", "fits", "fits", "unknown"]);
    expect(verdicts("CPG", "home", "software")).toEqual(["fits", "out"]);
    expect(verdicts("Tech", "software", "home")).toEqual(["fits", "out"]);
    expect(verdicts("Consumer health", "health", "home")).toEqual(["fits", "out"]);
    expect(verdicts("Consumer and health", "health", "home")).toEqual(["fits", "fits"]);
  });

  it("reads Brands as everyday products only when it stands alone", () => {
    expect(verdicts("Brands", "home", "clothes", "software")).toEqual(["fits", "fits", "out"]);
    expect(verdicts("Food brands", "food_drink", "home")).toEqual(["fits", "out"]);
    expect(verdicts("Fintech, Brands", "home", "money")).toEqual(["fits", "fits"]);
    // A firm that backs tools for small brands, which backs none of them.
    expect(verdicts("Tools for small brands", "home")).toEqual(["unknown"]);
  });

  it("fits any sector to every business, but not beside a wide word", () => {
    for (const any of ["Sector agnostic", "Sector-agnostic", "Agnostic", "Generalist", "Any", "All sectors", "Various", "Multiple sectors", "No specific focus", "Not sector specific", "No restriction"]) expect([any, verdicts(any, "home", "money")]).toEqual([any, ["fits", "fits"]]);
    expect(verdicts("Sector agnostic, with a focus on climate", "home")).toEqual(["fits"]);
    expect(verdicts("Generalist tech fund", "software", "home")).toEqual(["fits", "unknown"]);
  });

  it("leaves out what a list says it leaves out", () => {
    expect(verdicts("Any sector except fintech", "home", "money")).toEqual(["fits", "out"]);
    expect(verdicts("Consumer, no food", "home", "food_drink")).toEqual(["fits", "out"]);
    expect(verdicts("Everything except gambling", "home")).toEqual(["fits"]);
  });

  it("never rules a firm out by a word it doesn't know", () => {
    expect(verdicts("Bitcoin", "home")).toEqual(["unknown"]);
    expect(verdicts("Fintech, Gesundheit", "home", "money")).toEqual(["unknown", "fits"]);
    expect(verdicts("Diverse founders", "home")).toEqual(["unknown"]);
    for (const none of ["", "-", "n/a", "Unknown"]) expect([none, verdicts(none, "home")]).toEqual([none, ["unknown"]]);
  });

  it("reads an everyday word only when it stands by itself", () => {
    expect(named("in the health space")).toEqual(["health"]);
    expect(named("We like founders who work on the future of healthcare")).toEqual(["health"]);
    expect(named("Space, Water")).toEqual(["science", "climate"]);
  });

  it("shows the sector's own word when it is named, and the list's when a wider word covers it", () => {
    expect(readSectors("Homeware").yes.get("home")).toBe("Home");
    expect(readSectors("Consumer goods").yes.get("home")).toBe("Consumer goods");
  });

  it("shows the sector's own word wherever the list says it", () => {
    expect([readSectors("Consumer, Home").yes.get("home"), readSectors("Consumer, Home").yes.get("food_drink")]).toEqual(["Home", "Consumer"]);
    expect(readSectors("Homeware, Consumer").yes.get("home")).toBe("Home");
  });
});

describe("a brand's own category", () => {
  it.each<[string, SectorKey[]]>([
    ["Home refill delivery", ["home"]],
    ["Dental clinic", ["health"]],
    ["Vegan bakery", ["food_drink"]],
    ["Physiotherapy clinic software", ["health", "software"]],
    ["Second hand clothes marketplace", ["clothes", "shops"]],
    ["Project management software", ["software"]],
    ["Yoga studio", ["sport"]],
    ["Electric bikes", ["transport"]],
    // Nothing plain to go on: the founder picks.
    ["Growth platform", []],
    ["Family law firm", []],
    ["Consumer goods", []],
    ["Marketing agency", []],
  ])("starts %s at its sectors", (category, sectors) => {
    expect(sectorsOf(category, 3)).toEqual(sectors);
  });

  it("starts at no more than it is asked for", () => {
    expect(sectorsOf("Food, home and clothes shop for pets", 3)).toHaveLength(3);
  });
});
