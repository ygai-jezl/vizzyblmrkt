import { describe, expect, it } from "vitest";
import type { RepeatPair } from "@/lib/types/autopilot";
import { repeatsNotPicked } from "./AutopilotPanel";

/** Next up's "Two live articles answer one question" notice: a pair already picked as a combine shows once, on its pick. A made-up physio clinic. */

const page = (planId: string | null, url: string | null) => ({ title: planId ?? url ?? "Untitled", url, planId, workspaceId: planId ? "ws1" : null });
const knee: RepeatPair = { question: "How long does runner's knee take to heal?", pages: [page("plan_1", "https://physio.example/a"), page("plan_2", "https://physio.example/b")], sim: 0.97 };
const stairs: RepeatPair = { question: "Why does my knee hurt on stairs?", pages: [page(null, "https://physio.example/c"), page(null, "https://physio.example/d")], sim: 0.95 };

describe("the repeats notice under Next up's picks", () => {
  it("leaves out a pair a combine pick already shows, and keeps the others", () => {
    const picks = [{ combine: { pages: [page("plan_2", null), page("plan_1", null)] } }, {}];
    expect(repeatsNotPicked([knee, stairs], picks)).toEqual([stairs]);
  });

  it("matches pages by address when they weren't written here", () => {
    expect(repeatsNotPicked([stairs], [{ combine: { pages: stairs.pages } }])).toEqual([]);
  });

  it("keeps a pair when no pick combines both of its articles", () => {
    expect(repeatsNotPicked([knee], [{ combine: { pages: [page("plan_1", null), page("plan_9", null)] } }])).toEqual([knee]);
    expect(repeatsNotPicked([knee], [])).toEqual([knee]);
    expect(repeatsNotPicked([], [{ combine: { pages: knee.pages } }])).toEqual([]);
  });
});
