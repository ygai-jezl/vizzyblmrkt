import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openFont, type SlideFont } from "./draw/fonts";
import { ruler } from "./measure";

/** Every letter and space is half as wide as the size, so at size 20 a line of 100 holds ten. */
const even: SlideFont = {
  ascent: 0.8,
  descent: 0.2,
  width: (text, size, tracking = 0) => size * (0.5 * [...text].length + Math.max(0, [...text].length - 1) * tracking),
  paths: () => [],
  missing: () => [],
};
const lines = (text: string, letters = 10) => ruler(even).lines(text, 20, letters * 10);

describe("measuring words for a slide", () => {
  it("breaks a line at the last space that fits, and keeps the breaks a person made", () => {
    expect(lines("one two three four")).toEqual(["one two", "three four"]);
    expect(lines("one\ntwo three")).toEqual(["one", "two three"]);
    expect(lines("exactly 10 x", 10)).toEqual(["exactly 10", "x"]);
  });

  it("reads extra spaces as one, and never breaks at a space that holds two words together", () => {
    expect(lines("  one   two  ")).toEqual(["one two"]);
    expect(lines("four 10\u00a0km")).toEqual(["four 10\u00a0km"]);
    expect(lines("fourth 10\u00a0km")).toEqual(["fourth", "10\u00a0km"]);
  });

  it("breaks a word only when it is wider than a line, and never loses a letter", () => {
    expect(lines("a Donaudampfschiff ab")).toEqual(["a", "Donaudampf", "schiff ab"]);
    for (const text of ["x".repeat(95), "yougrow.ai/waitlist/agentic-growth-loop", "🙂".repeat(23)]) {
      const broken = lines(text);
      expect(broken.join("")).toBe(text);
      expect(broken.every((l) => [...l].length <= 10 && l)).toBe(true);
    }
  });

  it("breaks an address or a joined word after its hyphen or slash", () => {
    expect(lines("mother-in-law's")).toEqual(["mother-in-", "law's"]);
    expect(lines("self-employed")).toEqual(["self-", "employed"]); // though "self-emplo" would fit
    expect(lines("shop.test/bread")).toEqual(["shop.test/", "bread"]);
    expect(lines("-abcdefghijkl")).toEqual(["-abcdefghi", "jkl"]);
  });

  it("still breaks when not even one letter fits", () => {
    expect(ruler(even).lines("abc", 20, 5)).toEqual(["a", "b", "c"]);
  });

  it("evens lines out without adding one, or breaking a word to do it", () => {
    const { evenLines } = ruler(even);
    expect(lines("the first people to use", 18)).toEqual(["the first people", "to use"]);
    expect(evenLines("the first people to use", 20, 180)).toEqual(["the first", "people to use"]);
    expect(evenLines("short", 20, 180)).toEqual(["short"]);
    expect(evenLines("a gigantically b", 20, 150)).toEqual(["a gigantically", "b"]);
    expect(evenLines("a Donaudampfschiff", 20, 100)).toEqual(["a", "Donaudampf", "schiff"]);
  });

  it("counts the space between letters", () => {
    const loose = ruler(even, 0.5);
    expect(loose.width("abc", 20)).toBe(50);
    expect(loose.lines("ab cd", 20, 89)).toEqual(["ab", "cd"]);
    expect(loose.lines("ab cd", 20, 90)).toEqual(["ab cd"]);
  });

  it("agrees with the real font at every size", () => {
    const font = openFont(readFileSync(join(process.cwd(), "public/email-fonts/lora-700.v1.woff")))!;
    const words = "Watch real people arrive.";
    const { width, widestWord } = ruler(font, -0.03);
    for (const size of [31, 74, 84]) expect(width(words, size)).toBeCloseTo(font.width(words, size, -0.03), 6);
    expect(widestWord(words, 74)).toBeCloseTo(font.width("people", 74, -0.03), 6);
  });
});
