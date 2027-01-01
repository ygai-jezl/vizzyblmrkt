import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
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

  it.each([
    // Endings and particles stay with their word, punctuation with what it ends, and a number with what it counts.
    ["毎朝四時に起きて、焼きたてのパンをお届けします。", "毎朝 | 四時に | 起きて、 | 焼きたての | パンを | お届けします。"],
    ["三か月で3.5倍になった理由を", "三か月で | 3.5倍になった | 理由を"],
    ["受付は2026/12/31まで…", "受付は | 2026/12/31まで…"],
    ["はい、そうです。", "はい、 | そうです。"],
    ["¥12.50起，满100元", "¥12.50起， | 满 | 100元"],
    ["19時〜21時に開催", "19時〜 | 21時に | 開催"],
    ["第3回 #パン祭り @焼きたて", "第3回 | #パン | 祭り | @焼きたて"],
    ["人気★約30%増", "人気 | ★約30% | 増"],
    ["何度でも予約フォーム", "何度でも | 予約 | フォーム"],
    ["Every loaf 焼きたて", "Every | loaf | 焼きたて"],
    ["mother-in-law's 10\u00a0km", "mother-in-law's | 10\u00a0km"],
  ])("knows where a line may end in %s", (text, pieces) => {
    const { words } = ruler(even);
    expect(words(text).join(" | ")).toBe(pieces);
    // Every line ends after one of them, and none of the text is lost.
    for (const letters of [15, 18]) {
      const left = words(text);
      for (const line of lines(text, letters).map((l) => l.replaceAll(" ", ""))) {
        let said = "";
        while (said.length < line.length) said += left.shift();
        expect(said).toBe(line);
      }
      expect(left).toEqual([]);
    }
  });

  it("lets a long run of endings go on to the next line in the end", () => {
    // More than eight in a row aren't endings any more.
    const run = "焼いてくださいますようにとのことでした";
    expect(ruler(even).words(run).length).toBeGreaterThan(1);
    expect(ruler(even).words(run).every((word) => word.length <= 9)).toBe(true);
    expect(ruler(even).words(run).join("")).toBe(run);
  });

  it("asks the dictionary once for a text, however many sizes are tried", () => {
    const { lines: at, widestWord } = ruler(even);
    const asked = vi.spyOn(Intl.Segmenter.prototype, "segment");
    for (const size of [20, 19, 18]) {
      at("毎朝四時に起きて", size, 100);
      widestWord("毎朝四時に起きて", size);
    }
    expect(asked).toHaveBeenCalledTimes(1);
    asked.mockRestore();
  });

  it("puts a space between two lines' words only where the text has one", () => {
    expect(lines("焼きたてのパンを毎朝", 20)).toEqual(["焼きたてのパンを毎朝"]);
    expect(lines("Acme 焼きたて bread", 20)).toEqual(["Acme 焼きたて bread"]);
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
