import { describe, expect, it } from "vitest";
import { readMarks } from "./typeset";

/** The text with its marked letters in brackets. */
const read = (raw: string, lost?: string[]) => {
  const { text, marked } = readMarks(raw, lost);
  expect(marked).toHaveLength(text.length);
  return [...text].map((c, i) => (marked[[...text].slice(0, i).join("").length] ? `[${c}]` : c)).join("").replaceAll("][", "");
};

describe("reading which words of a headline are marked", () => {
  it("takes the stars out and remembers what was between them", () => {
    expect(read("Bake *fresh* daily")).toBe("Bake [fresh] daily");
    expect(read("*All of it*")).toBe("[All of it]");
    expect(read("*One* and *two*")).toBe("[One] and [two]");
    expect(read("5* rated")).toBe("5* rated");
    expect(read("Nothing")).toBe("Nothing");
  });

  it("reads extra spaces as one and drops empty lines, so that letters and lines still match", () => {
    expect(read("  A  *b*   c ")).toBe("A [b] c");
    expect(read("A \n\n *b*")).toBe("A\n[b]");
    expect(read("A * b * c")).toBe("A [b ]c");
    expect(read("10\u00a0km  away")).toBe("10\u00a0km away");
    expect(read(" \n ")).toBe("");
  });

  it("leaves out letters the font can't draw without moving the marks", () => {
    expect(read("A 🥐 *fresh* one", ["🥐"])).toBe("A [fresh] one");
    expect(read("🙂 *hi*")).toBe("🙂 [hi]");
    expect(read("*🥐*", ["🥐"])).toBe("");
  });
});
