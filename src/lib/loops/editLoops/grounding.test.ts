import { describe, expect, it } from "vitest";
import { getPrompt, renderPrompt } from "@/lib/agents/prompts/registry";
import { currentText, groundLearnings, learningsFrom, pairsText } from "./grounding";

/** Keeping learnings open, and true (Work task 55): no steering in the prompt, evidence in code. */

describe("the learning prompt", () => {
  it("gives the model no list of things to look for and no example learnings", () => {
    const t = getPrompt("loops.edit_learnings").template.toLowerCase();
    // The intro prompt's old topics, and the usual ways of slipping one in.
    for (const steer of ["length", "how it opens", "tone", "what it asks for", "order of things", "for example", "e.g.", "such as shorter", "style only"]) expect(t, steer).not.toContain(steer);
    // The answer's shape is the only JSON in it, with no learning filled in.
    expect(t).toContain('{"learnings":[{"text":"...","pairs":[1,2]}]}');
  });

  it("asks for evidence, allows nothing, and fences the pairs as data", () => {
    const p = renderPrompt("loops.edit_learnings", { draft_words: "intros", current: currentText([]), pairs: pairsText([{ draft: "a b c", sent: "a c" }]), max_items: 8, max_chars: 200 });
    expect(p).toContain("at least 2 of the pairs");
    expect(p).toContain("return an empty list");
    expect(p).toContain("<pairs>\nPair 1\nYouGrow's draft:\na b c\nWhat the team used:\na c\n</pairs>");
    expect(p).toContain("At most 8 learnings");
    expect(p).toContain("under 200 characters");
    expect(p).toContain("(nothing yet)");
  });
});

describe("learningsFrom", () => {
  it("reads the learnings, drops anything else, and takes an empty list as an answer", () => {
    expect(learningsFrom(JSON.stringify({ learnings: [{ text: "  Cut the  last line. ", pairs: [1, 2, "3"] }], examples: ["Hi [name]"] }))).toEqual([{ text: "Cut the last line.", pairs: [1, 2] }]);
    expect(learningsFrom(JSON.stringify({ learnings: [] }))).toEqual([]);
    expect(learningsFrom(JSON.stringify({ learnings: [{ text: "", pairs: [1, 2] }, "loose", { text: "No pairs." }] }))).toEqual([{ text: "No pairs.", pairs: [] }]);
    expect(learningsFrom("not json")).toBeNull();
    expect(learningsFrom(JSON.stringify({ rules: ["Old shape."] }))).toBeNull();
    expect(learningsFrom(null)).toBeNull();
  });
});

describe("groundLearnings", () => {
  it("keeps a learning only when at least 2 different pairs shown bear it out, with how many", () => {
    const got = groundLearnings(
      [
        { text: "Seen in three.", pairs: [1, 2, 3] },
        { text: "Seen in one.", pairs: [2] },
        { text: "One pair named twice.", pairs: [4, 4] },
        { text: "Pairs never shown.", pairs: [7, 9] },
        { text: "One shown, one not.", pairs: [1, 9] },
        { text: "Seen in two.", pairs: [4, 1] },
      ],
      5,
    );
    expect(got).toEqual([
      { text: "Seen in three.", seen: { n: 3, of: 5 } },
      { text: "Seen in two.", seen: { n: 2, of: 5 } },
    ]);
    expect(groundLearnings([], 5)).toEqual([]);
    // Said twice, it stands once, with the first one's count.
    expect(groundLearnings([{ text: "Shorter openings.", pairs: [1, 2] }, { text: "shorter  openings.", pairs: [1, 2, 3] }], 5)).toEqual([{ text: "Shorter openings.", seen: { n: 2, of: 5 } }]);
  });
});
