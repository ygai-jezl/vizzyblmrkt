import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { growthOptions } from "./growthOptions";

// One answer for Home, the sidebar's dots, Vizzy and Your next action to what the brand runs.

beforeEach(() => {
  vi.stubEnv("ONBOARDING_ENABLED", "true");
  vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("what computeGrowth is told", () => {
  it("is what the brand told Vizzy first, then what its ideas agree on, then nothing", () => {
    expect(growthOptions({ ideasRun: "shop" }, { run: "app" }).run).toBe("app");
    expect(growthOptions({ ideasRun: "shop" }, { who: "solo" }).run).toBe("shop");
    expect(growthOptions({ ideasRun: "shop" }, null).run).toBe("shop");
    expect(growthOptions({}, undefined)).toEqual({ ideas: false });
  });

  it("doesn't use answers while getting to know you is off, since not every caller reads them then", () => {
    vi.stubEnv("ONBOARDING_ENABLED", "");
    expect(growthOptions({ ideasRun: "shop" }, { run: "app" }).run).toBe("shop");
  });

  it("says nothing of it while the switch is off, whatever the brand answered", () => {
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    expect(growthOptions({ ideasRun: "shop" }, { run: "service" })).toEqual({ ideas: false });
  });
});
