import { afterEach, describe, expect, it, vi } from "vitest";
import { isPlansEnabled, isPlansUiEnabled, isWatchLimitsEnabled, newOrganisationPlan, watchLimitsSwitch } from "./flags";

describe("plans flags", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("are off unless exactly true", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    vi.stubEnv("NEXT_PUBLIC_PLANS_ENABLED", "TRUE");
    expect(isPlansEnabled()).toBe(false);
    expect(isPlansUiEnabled()).toBe(false);
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_PLANS_ENABLED", "true");
    expect(isPlansEnabled()).toBe(true);
    expect(isPlansUiEnabled()).toBe(true);
  });

  it("starts new organisations on Self-hosted unless a known plan is set", () => {
    vi.stubEnv("PLANS_NEW_ORGANISATION_PLAN", "");
    expect(newOrganisationPlan()).toBe("self_hosted");
    vi.stubEnv("PLANS_NEW_ORGANISATION_PLAN", "platinum");
    expect(newOrganisationPlan()).toBe("self_hosted");
    vi.stubEnv("PLANS_NEW_ORGANISATION_PLAN", "free");
    expect(newOrganisationPlan()).toBe("free");
    vi.stubEnv("PLANS_NEW_ORGANISATION_PLAN", " Pro ");
    expect(newOrganisationPlan()).toBe("pro");
  });

  it("starts new organisations on Self-hosted when the setting is missing", () => {
    vi.stubEnv("PLANS_NEW_ORGANISATION_PLAN", undefined as unknown as string);
    expect(newOrganisationPlan()).toBe("self_hosted");
  });

  it("turns the watch limits on only with exactly true, and only with plans on", () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    expect(isWatchLimitsEnabled()).toBe(false);
    expect(watchLimitsSwitch()).toBe(false);
    vi.stubEnv("WATCH_LIMITS_ENABLED", "TRUE");
    expect(isWatchLimitsEnabled()).toBe(false);
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(isWatchLimitsEnabled()).toBe(true);
    // Without plans the switch does nothing in the app; the dry runs still read it on its own.
    vi.stubEnv("PLANS_ENABLED", "false");
    expect(isWatchLimitsEnabled()).toBe(false);
    expect(watchLimitsSwitch()).toBe(true);
  });
});
