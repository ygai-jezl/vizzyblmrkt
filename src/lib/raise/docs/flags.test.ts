import { afterEach, describe, expect, it, vi } from "vitest";
import { isRaiseKitEnabled, isRaiseNumbersEnabled, isRaiseScriptsEnabled, isVizzyRaiseEnabled, scriptsForVizzy } from "./flags";

afterEach(() => vi.unstubAllEnvs());

describe("the Raise kit's switches", () => {
  it("are off unless exactly \"true\"", () => {
    for (const v of ["", "false", "TRUE", "1", "yes"]) {
      vi.stubEnv("RAISE_KIT_ENABLED", v);
      vi.stubEnv("VIZZY_RAISE_ENABLED", v);
      expect(isRaiseKitEnabled(), v).toBe(false);
      expect(isVizzyRaiseEnabled(), v).toBe(false);
    }
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    expect(isRaiseKitEnabled()).toBe(true);
  });

  it("turn Vizzy's decks on only with the kit", () => {
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    expect(isVizzyRaiseEnabled()).toBe(false);
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    expect(isVizzyRaiseEnabled()).toBe(true);
  });

  it("turn real numbers on only with the kit, and only on exactly \"true\"", () => {
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "true");
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    expect(isRaiseNumbersEnabled()).toBe(false);
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    expect(isRaiseNumbersEnabled()).toBe(true);
    for (const v of ["", "false", "TRUE", "1"]) {
      vi.stubEnv("RAISE_NUMBERS_ENABLED", v);
      expect(isRaiseNumbersEnabled(), v).toBe(false);
    }
  });

  it("turn pitch scripts on only with the kit, and tell Vizzy only while its deck tools are on", () => {
    vi.stubEnv("RAISE_SCRIPTS_ENABLED", "true");
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    expect(isRaiseScriptsEnabled()).toBe(false);
    expect(scriptsForVizzy()).toBeUndefined();
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    expect(isRaiseScriptsEnabled()).toBe(true);
    expect(scriptsForVizzy()).toBeUndefined();
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    expect(scriptsForVizzy()).toBe("1");
    for (const v of ["", "false", "TRUE", "1"]) {
      vi.stubEnv("RAISE_SCRIPTS_ENABLED", v);
      expect(isRaiseScriptsEnabled(), v).toBe(false);
      expect(scriptsForVizzy(), v).toBe("");
    }
  });
});
