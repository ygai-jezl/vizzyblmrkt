import { afterEach, describe, expect, it, vi } from "vitest";
import { SWITCH_NAMES } from "@/lib/switches/names";
import { isSuggestAngleEnabled } from "./flags";

afterEach(() => vi.unstubAllEnvs());

describe("the Suggest an angle switch", () => {
  it("is on only when set to true", () => {
    expect(isSuggestAngleEnabled()).toBe(false);
    vi.stubEnv("CREATE_SUGGEST_ANGLE_ENABLED", "1");
    expect(isSuggestAngleEnabled()).toBe(false);
    vi.stubEnv("CREATE_SUGGEST_ANGLE_ENABLED", "true");
    expect(isSuggestAngleEnabled()).toBe(true);
  });

  it("is in the switch list, off until a deployment turns it on, like every switch", () => {
    expect(SWITCH_NAMES).toContain("CREATE_SUGGEST_ANGLE_ENABLED");
  });
});
