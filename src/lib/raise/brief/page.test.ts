import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ADMIN, foundFirmsSwitches } from "@/lib/raise/find/testing/world";
import { investorsPage } from "./page";

/** Who gets Find investors' own page, and which of its buttons the brand's plan has. Every brand is made up. */

const inPlan = { granted: async () => true };
beforeEach(() => {
  foundFirmsSwitches((k, v) => vi.stubEnv(k, v));
  for (const k of ["RAISE_BRIEF_ENABLED", "RAISE_KIT_ENABLED", "RAISE_REASONS_ENABLED", "RAISE_APPLICATIONS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

it("is for an admin on an investor board, on every plan", async () => {
  expect(await investorsPage(ADMIN, "raising", inPlan)).toEqual({ kit: true, programmes: true });
  expect(await investorsPage(ADMIN, "raising", { granted: async () => false })).toEqual({ kit: false, programmes: false });
  // A plan that can't be read never takes the page away.
  expect(await investorsPage(ADMIN, "raising", { granted: async () => Promise.reject(new Error("down")) })).toEqual({ kit: false, programmes: false });
});

it("isn't there for a member, on a funding board or with its switch off", async () => {
  expect(await investorsPage({ ...ADMIN, role: "member" }, "raising", inPlan)).toBeNull();
  expect(await investorsPage(ADMIN, "funding", inPlan)).toBeNull();
  vi.stubEnv("RAISE_BRIEF_ENABLED", "false");
  expect(await investorsPage(ADMIN, "raising", inPlan)).toBeNull();
});

it("leaves out what is switched off, whatever the plan", async () => {
  vi.stubEnv("RAISE_REASONS_ENABLED", "false");
  expect(await investorsPage(ADMIN, "raising", inPlan)).toEqual({ kit: false, programmes: true });
  vi.stubEnv("RAISE_REASONS_ENABLED", "true");
  vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "false");
  expect(await investorsPage(ADMIN, "raising", inPlan)).toEqual({ kit: true, programmes: false });
});
