import { describe, expect, it } from "vitest";
import type { DraftPart } from "@/lib/types/aiDraft";
import { draftMeasures, partChanges } from "./measure";

// How a team's version differs from the AI's, part by part (Work task 56). Made up parts.

const p = (key: string, text: string, kind = "body"): DraftPart => ({ key, kind, text });
const AT = "2026-12-22T09:00:00.000Z";
const LATER = "2026-12-22T09:45:00.000Z";

describe("partChanges", () => {
  it("marks each part kept, changed, moved, removed or added", () => {
    const ai = [p("a", "Welcome to Lumen."), p("b", "Here is your first note."), p("c", "Wait a day.", "wait"), p("d", "See you soon.")];
    const team = [p("a", "Welcome to Lumen."), p("c", "Wait a day.", "wait"), p("b", "Here is your very first note."), p("e", "Reply any time.")];
    expect(partChanges(ai, team)).toEqual([
      { key: "a", kind: "body", state: "kept" },
      { key: "b", kind: "body", state: "moved", wordsChanged: 1 },
      { key: "c", kind: "wait", state: "kept" },
      { key: "d", kind: "body", state: "removed" },
      { key: "e", kind: "body", state: "added" },
    ]);
  });

  it("reads a part with new words in place as changed, and the same parts as kept", () => {
    const ai = [p("a", "One two three."), p("b", "Four five.")];
    expect(partChanges(ai, [p("a", "One two four."), p("b", "Four five.")]).map((c) => c.state)).toEqual(["changed", "kept"]);
    expect(partChanges(ai, ai).every((c) => c.state === "kept")).toBe(true);
  });

  it("moves only the parts out of order with the rest", () => {
    const ai = ["a", "b", "c", "d", "e"].map((k) => p(k, k));
    const team = ["a", "b", "d", "e", "c"].map((k) => p(k, k));
    expect(partChanges(ai, team).filter((c) => c.state === "moved").map((c) => c.key)).toEqual(["c"]);
  });
});

describe("draftMeasures", () => {
  it("counts the parts, the words changed and the minutes to final", () => {
    const ai = [p("a", "Welcome to Lumen."), p("b", "Here is your first note."), p("d", "See you soon.")];
    const team = [p("a", "Welcome to Lumen."), p("b", "Here is your very first note."), p("e", "Reply any time you like.")];
    const { measures } = draftMeasures(ai, team, { originalAt: AT, finalAt: LATER, regenerations: 2 });
    expect(measures).toEqual({
      parts: 3,
      kept: 1,
      changed: 1,
      moved: 0,
      removed: 1,
      added: 1,
      words: 11,
      // 1 in b, 3 for the removed d, 5 for the added e.
      wordsChanged: 9,
      wordsChangedShare: 0.818,
      minutesToFinal: 45,
      regenerations: 2,
      keptAsMade: false,
    });
  });

  it("is kept as made when nothing changed, and reads an unknown time as null", () => {
    const ai = [p("a", "Welcome to Lumen.")];
    const { measures } = draftMeasures(ai, ai, { originalAt: "not a time", finalAt: LATER, regenerations: 0 });
    expect(measures).toMatchObject({ keptAsMade: true, wordsChanged: 0, wordsChangedShare: 0, minutesToFinal: null });
  });

  it("is not kept as made when a part only moved", () => {
    const ai = [p("a", "First."), p("b", "Second.")];
    const { measures } = draftMeasures(ai, [p("b", "Second."), p("a", "First.")], { originalAt: AT, finalAt: LATER, regenerations: 0 });
    expect(measures).toMatchObject({ moved: 1, wordsChanged: 0, keptAsMade: false });
  });
});
