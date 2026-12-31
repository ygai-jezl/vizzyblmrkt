import { afterEach, describe, expect, it, vi } from "vitest";
import { isIdeaStartEnabled } from "./flags";

afterEach(() => vi.unstubAllEnvs());

/** What the page editor needs on, SITES_EDITOR_ENABLED itself first. */
const EDITOR = ["SITES_EDITOR_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"];
const on = (...names: string[]) => names.forEach((name) => vi.stubEnv(name, "true"));

describe("What are you making?", () => {
  it("is asked with its switch and the page editor both on", () => {
    on("IDEA_START_ENABLED", ...EDITOR);
    expect(isIdeaStartEnabled()).toBe(true);
  });

  it("isn't with its switch off, or on as anything but true", () => {
    on(...EDITOR);
    expect(isIdeaStartEnabled()).toBe(false);
    vi.stubEnv("IDEA_START_ENABLED", "1");
    expect(isIdeaStartEnabled()).toBe(false);
  });

  it("isn't where there is no page editor to write on", () => {
    on("IDEA_START_ENABLED", ...EDITOR);
    for (const name of EDITOR) {
      vi.stubEnv(name, "");
      expect(isIdeaStartEnabled(), name).toBe(false);
      vi.stubEnv(name, "true");
    }
  });
});
