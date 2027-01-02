import { describe, expect, it } from "vitest";
import { fundMomentumManifest } from "@/lib/connectors/manifests/fundMomentum";
import { firmsStreamOf, parseManifest } from "@/lib/connectors/manifest";
import { allCountries } from "@/lib/raise/find/find";
import type { RaiseBriefAnswers, SectorKey } from "@/lib/types/raiseBrief";
import { toolStart } from "./toolStart";

/** Where a connected tool's search starts, against the words a real tool's filters have. */

const filters = firmsStreamOf(parseManifest(fundMomentumManifest))!.find!.filters;
const TOOL = { stages: [...filters.stage!.choices], sectors: [...filters.sector!.choices], regions: [...filters.region!.choices], countries: allCountries() };
const brief = (over: Partial<RaiseBriefAnswers> = {}): RaiseBriefAnswers => ({ round: "seed", amount: 500_000, currency: "GBP", sectors: ["food_drink"], country: "GB", stage: "running", ...over });
const sectorOf = (...sectors: SectorKey[]) => {
  const s = toolStart(TOOL, brief({ sectors }));
  return s.sector?.label ?? `none: ${s.noSector.join(", ")}`;
};

describe("where a tool's search starts", () => {
  it("is each answer in the tool's own words", () => {
    expect(toolStart(TOOL, brief())).toEqual({
      stage: { value: "seed", label: "Seed" },
      sector: { value: "food_beverage", label: "Food and drink" },
      where: { value: "country:GB", label: "United Kingdom" },
      noSector: [],
    });
  });

  it("leaves out a round several of its stages mean", () => {
    expect(toolStart(TOOL, brief({ round: "series_a" })).stage?.label).toBe("Series A");
    expect(toolStart(TOOL, brief({ round: "later" })).stage).toBeNull();
    expect(toolStart({ ...TOOL, stages: [{ value: "late", label: "Late stage" }, { value: "seed", label: "Seed" }] }, brief({ round: "later" })).stage?.value).toBe("late");
  });

  it("takes a sector by its name, or by the only word that means it, and never a wider one or one of several", () => {
    expect([sectorOf("travel"), sectorOf("clothes"), sectorOf("farming")]).toEqual(["Travel", "Fashion", "Agriculture technology"]);
    // "Consumer commerce" covers homeware too, and seven of its sectors are health.
    expect([sectorOf("home"), sectorOf("health")]).toEqual(["none: Home", "none: Health"]);
    // The first of the brand's that it has.
    expect([sectorOf("home", "travel"), sectorOf("home", "pets")]).toEqual(["Travel", "none: Home, Pets"]);
  });

  it("takes a region of the country's name where a tool has no countries, and no place where it has neither", () => {
    expect(toolStart({ ...TOOL, countries: [] }, brief()).where).toEqual({ value: "region:UK", label: "United Kingdom" });
    expect(toolStart({ ...TOOL, countries: [] }, brief({ country: "KE" })).where).toBeNull();
    expect(toolStart({ stages: [], sectors: [], regions: [], countries: [] }, brief())).toEqual({ stage: null, sector: null, where: null, noSector: [] });
  });
});
