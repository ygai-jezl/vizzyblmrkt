import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import {
  ENTRY_STATUS,
  NEXT_UP_CHANGED_EVENT,
  PLAN_APPROVED_EVENT,
  PLAN_ENTRY_CHANGED_EVENT,
  PLAN_ERRORS,
  SHOW_TAB_EVENT,
  STATUS_TONE,
  hubLine,
  madeNote,
  newerPlan,
} from "./contentPlanMessages";

describe("what the Content plan says", () => {
  it("names a pillar's hub the way Vizzy does, a planned one included", () => {
    expect(hubLine({ hub: null })).toBe("hub: none yet");
    expect(hubLine({ hub: { kind: "home", url: "https://a.example.com/guide" } })).toBe("hub: your page");
    expect(hubLine({ hub: { kind: "slot", title: "AI visibility tracking, explained", live: true } })).toBe("hub: AI visibility tracking, explained");
    expect(hubLine({ hub: { kind: "slot", title: "AI visibility tracking, explained", live: false } })).toBe("hub to write first: AI visibility tracking, explained");
  });

  it("shows a plan read in the background only when it is no older than the one on screen", () => {
    const shown = { rev: 4, at: "shown" };
    expect(newerPlan(null, { rev: 1, at: "read" })).toEqual({ rev: 1, at: "read" });
    expect(newerPlan(shown, { rev: 4, at: "read" })).toEqual({ rev: 4, at: "read" });
    expect(newerPlan(shown, { rev: 5, at: "read" })).toEqual({ rev: 5, at: "read" });
    expect(newerPlan(shown, { rev: 3, at: "read" })).toBe(shown);
  });

  it("marks every status as to do, under way, done or out", () => {
    expect(Object.keys(STATUS_TONE).sort()).toEqual(Object.keys(ENTRY_STATUS).sort());
    expect(STATUS_TONE.to_write).toBe("todo");
    expect(STATUS_TONE.writing).toBe("doing");
    expect(STATUS_TONE.live).toBe("done");
    expect(STATUS_TONE.combined).toBe("done");
    expect(STATUS_TONE.gone).toBe("out");
  });

  it("gives each window event its own name", () => {
    const names = [PLAN_APPROVED_EVENT, SHOW_TAB_EVENT, NEXT_UP_CHANGED_EVENT, PLAN_ENTRY_CHANGED_EVENT];
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^yougrow:/);
  });

  it("keeps to house style", () => {
    const all = [...Object.values(PLAN_ERRORS), madeNote({ lookupsAsked: 2, byMeaning: false, leftOut: 3 })].join("\n");
    expect(dashesIn(all)).toEqual([]);
    expect(aiTellsIn(all)).toEqual([]);
  });
});
