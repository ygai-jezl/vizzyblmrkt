import { afterEach, expect, it, vi } from "vitest";
import { hasNoWebsite } from "./noWebsite";

afterEach(() => vi.unstubAllEnvs());

it("knows it only of a founder who left it empty, until they have a Primary domain", () => {
  for (const name of ["IDEA_START_ENABLED", "SITES_EDITOR_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"]) vi.stubEnv(name, "true");
  const signupLink = { id: "sul_abcdefghijklmnopqrst" };
  for (const none of ["", "  "]) expect(hasNoWebsite({ signupLink, rootDomain: none })).toBe(true);
  expect(hasNoWebsite({ signupLink, rootDomain: "fernlane.example" })).toBe(false);
  // Nobody can tell from a brand made any other way: it may have a site and no Primary domain.
  expect(hasNoWebsite({ rootDomain: "" })).toBe(false);
  expect(hasNoWebsite(null)).toBe(false);
  vi.stubEnv("IDEA_START_ENABLED", "");
  expect(hasNoWebsite({ signupLink, rootDomain: "" })).toBe(false);
});
