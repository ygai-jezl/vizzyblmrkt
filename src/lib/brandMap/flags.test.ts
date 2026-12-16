import { afterEach, describe, expect, it, vi } from "vitest";
import { SWITCH_NAMES } from "@/lib/switches/names";
import { isBrandMapImportEnabled, isBrandMapScaleEnabled, isBrandMapSituationAskEnabled, isBrandMapSituationsEnabled } from "./flags";

afterEach(() => vi.unstubAllEnvs());

describe("the brand map's switches for size, buying situations and research from a PDF", () => {
  it("each needs the map, and situations and imports need the map at any size", () => {
    vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_SITUATIONS_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_IMPORT_ENABLED", "true");
    expect([isBrandMapScaleEnabled(), isBrandMapSituationsEnabled(), isBrandMapImportEnabled()]).toEqual([false, false, false]);
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    expect([isBrandMapScaleEnabled(), isBrandMapSituationsEnabled(), isBrandMapImportEnabled()]).toEqual([true, true, true]);
    vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "false");
    expect([isBrandMapScaleEnabled(), isBrandMapSituationsEnabled(), isBrandMapImportEnabled()]).toEqual([false, false, false]);
  });

  it("are in the switch list, off until a deployment turns them on, like every switch", () => {
    for (const v of ["BRAND_MAP_SCALE_ENABLED", "BRAND_MAP_SITUATIONS_ENABLED", "BRAND_MAP_IMPORT_ENABLED"]) {
      expect(SWITCH_NAMES, v).toContain(v);
    }
  });
});

describe("the switch for finding what people in one buying situation ask", () => {
  it("needs buying situations and research", () => {
    vi.stubEnv("BRAND_MAP_SITUATION_ASK_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_SITUATIONS_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_RESEARCH_ENABLED", "false");
    expect(isBrandMapSituationAskEnabled()).toBe(false);
    vi.stubEnv("BRAND_MAP_RESEARCH_ENABLED", "true");
    expect(isBrandMapSituationAskEnabled()).toBe(true);
    vi.stubEnv("BRAND_MAP_SITUATIONS_ENABLED", "false");
    expect(isBrandMapSituationAskEnabled()).toBe(false);
    vi.stubEnv("BRAND_MAP_SITUATIONS_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_SITUATION_ASK_ENABLED", "false");
    expect(isBrandMapSituationAskEnabled()).toBe(false);
  });

  it("is in the switch list with its help page twin, off until a deployment turns it on", () => {
    for (const v of ["BRAND_MAP_SITUATION_ASK_ENABLED", "NEXT_PUBLIC_BRAND_MAP_SITUATION_ASK_ENABLED"]) {
      expect(SWITCH_NAMES, v).toContain(v);
    }
  });
});
