import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isSignalCutoffLearningEnabled } from "../flags";
import { comparedNumber, cutoffNow, heldBack, OWN_CUTOFF } from "./rules";

// A brand's own cut offs: the number in use, the number of a suggestion held beside it, and which stay back.
const shown = `dsg_${"0".repeat(24)}`;
const other = `dsg_${"0".repeat(23)}1`;
const none = new Set<string>();

describe("a brand's own cut off", () => {
  it("is YouGrow's own until an admin accepts another, and never lower than it", () => {
    expect(OWN_CUTOFF).toEqual({ rising_search: 50, losing_page: 20, within_reach: 100 });
    expect(cutoffNow("rising_search", null)).toBe(50);
    expect(cutoffNow("rising_search", { losing_page: 80 })).toBe(50);
    expect(cutoffNow("rising_search", { rising_search: 200 })).toBe(200);
    expect(cutoffNow("rising_search", { rising_search: 10 })).toBe(50);
  });

  it("holds impressions beside it, or for a page the clicks it lost", () => {
    expect(comparedNumber({ rule: "rising_search", numbers: { searchImpressions: 260, searchClicks: 9 }, before: { searchImpressions: 40 } })).toBe(260);
    expect(comparedNumber({ rule: "within_reach", numbers: { searchImpressions: 1900, searchPosition: 8.6 } })).toBe(1900);
    expect(comparedNumber({ rule: "losing_page", numbers: { searchClicks: 41 }, before: { searchClicks: 96 } })).toBe(55);
    expect(comparedNumber({ rule: "losing_page", numbers: { searchClicks: 41 } })).toBeNull();
    expect(comparedNumber({ rule: "rising_search", numbers: null })).toBeNull();
  });

  it("holds back a smaller one, but not 1 in 5 of them and never one already waiting", () => {
    const numbers = { rising_search: 200 };
    expect(heldBack({ id: other, rule: "rising_search", at: 199 }, numbers, none)).toBe(true);
    expect(heldBack({ id: other, rule: "rising_search", at: 200 }, numbers, none)).toBe(false);
    expect(heldBack({ id: other, rule: "within_reach", at: 120 }, numbers, none)).toBe(false);
    expect(heldBack({ id: shown, rule: "rising_search", at: 199 }, numbers, none)).toBe(false);
    expect(heldBack({ id: other, rule: "rising_search", at: 199 }, numbers, new Set([other]))).toBe(false);
  });
});

describe("the switch", () => {
  const ALL = ["CONNECTORS_ENABLED", "CONNECTORS_COLLECT_ENABLED", "CONNECTOR_SIGNALS_ENABLED", "PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "SIGNAL_CUTOFF_LEARNING_ENABLED"];
  beforeEach(() => ALL.forEach((s) => vi.stubEnv(s, "true")));
  afterEach(() => vi.unstubAllEnvs());

  it("needs suggestions, picks and rules' results on beside its own", () => {
    expect(isSignalCutoffLearningEnabled()).toBe(true);
    for (const s of ALL) {
      vi.stubEnv(s, "");
      expect(isSignalCutoffLearningEnabled(), s).toBe(false);
      vi.stubEnv(s, "true");
    }
  });
});
