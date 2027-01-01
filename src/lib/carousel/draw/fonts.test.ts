import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { glyphLookup, readTables } from "@/lib/content/imageStyle/render/sfntInfo";
import { openFont } from "./fonts";
import { composite, fontFile, outline, program, UNITS, type TestFile, type TestPart } from "./testing/fontFile";

// The open licence fonts we already ship for emails.
const bundled = (name: string) => readFileSync(join(process.cwd(), "public/email-fonts", `${name}.v1.woff`));

/** The box round every point of a path, the ones that bend a curve too, as a font file measures its letters. */
function extent(d: string) {
  const numbers = (d.match(/-?[\d.]+/g) ?? []).map(Number);
  const [xs, ys] = [0, 1].map((axis) => numbers.filter((_, i) => i % 2 === axis)) as [number[], number[]];
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

const square = outline([[0, 0, true], [0, 100, true], [100, 100, true], [100, 0, true]]);
/** So many different characters, none of them Latin. */
const characters = (count: number) => Array.from({ length: count }, (_, i) => String.fromCodePoint(0x4e00 + i));

describe("a brand's font file, opened for drawing", () => {
  const families = ["inter", "lora", "montserrat", "nunito", "playfair-display", "poppins"];
  it.each(families.flatMap((f) => [`${f}-400`, `${f}-700`]))("%s: every letter fills the box the file gives for it", (name) => {
    const bytes = bundled(name);
    const font = openFont(bytes)!;
    const tables = readTables(bytes)!;
    const [head, glyf, loca, glyphOf] = [tables.get("head")!, tables.get("glyf")!, tables.get("loca")!, glyphLookup(tables.get("cmap")!)!];
    const size = head.getUint16(18); // so a pixel is a unit of the font
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789éüñç&@%?!.,"];
    expect(font.missing(letters.join(""))).toEqual([]);
    for (const letter of letters) {
      const glyph = glyphOf(letter.codePointAt(0)!);
      const at = head.getInt16(50) === 1 ? loca.getUint32(glyph * 4) : loca.getUint16(glyph * 2) * 2;
      const [left, bottom, right, top] = [2, 4, 6, 8].map((i) => glyf.getInt16(at + i));
      const box = extent(font.paths([letter], size, 0, 0)[0]!);
      const apart = [box.left - left!, -box.top - top!, box.right - right!, -box.bottom - bottom!].map(Math.abs);
      expect(Math.max(...apart), letter).toBeLessThanOrEqual(1);
    }
  });

  it("puts each letter where the one before it ends", () => {
    const font = openFont(bundled("inter-400"))!;
    const [one, two] = [font.paths(["H"], 100, 20, 200)[0]!, font.paths(["HH"], 100, 20, 200)[0]!];
    expect(two.startsWith(one)).toBe(true);
    const second = extent(two.slice(one.length));
    expect(second.left - extent(one).left).toBeCloseTo(font.width("H", 100), 1);
    expect(extent(one)).toMatchObject({ bottom: 200 }); // it stands on the line
  });

  it("counts the space between letters, not after the last, so a line ends where it should", () => {
    const font = openFont(bundled("lora-400"))!;
    expect(font.width("ab", 100, 0.1)).toBeCloseTo(font.width("a", 100) + 10 + font.width("b", 100), 5);
    expect(font.width("a", 100, 0.1)).toBeCloseTo(font.width("a", 100), 5);
    expect(font.width("", 100, 0.1)).toBe(0);
  });

  it("draws a line in several colours as it draws it in one", () => {
    const font = openFont(bundled("poppins-700"))!;
    const whole = font.paths(["Bring sign-ups."], 84, 72, 300, -0.03);
    expect(font.paths(["Bring ", "sign", "-ups."], 84, 72, 300, -0.03).join("")).toBe(whole[0]);
  });

  it("reads an accent typed as two characters as the one letter, and skips marks with no look", () => {
    const font = openFont(bundled("inter-400"))!;
    expect(font.paths(["cafe\u0301"], 50, 0, 0)).toEqual(font.paths(["café"], 50, 0, 0));
    expect(font.missing("©\ufe0f so\u00adft")).toEqual([]);
    expect(font.width("©\ufe0f", 50)).toBe(font.width("©", 50));
  });

  it("says which characters it can't draw", () => {
    expect(openFont(bundled("inter-400"))!.missing("Ship it 🚀 日本")).toEqual(["🚀", "日", "本"]);
  });

  it("draws scripts that read right letter by letter, and no others, even when it has their shapes", () => {
    const [right, wrong] = [["a", "é", "λ", "ж", "ա", "ა", "漢", "ひ", "カ", "한", "7", "€", "→"], ["ب", "ש", "क", "ก", "ᠠ"]];
    const font = openFont(fontFile("TrueType", [...right, ...wrong].map((character) => ({ character, advance: 500, outline: square }))))!;
    expect(font.missing([...right, ...wrong].join(""))).toEqual(wrong);
  });

  it("says a character is missing when the font lists it and holds nothing for it", () => {
    const letters = [{ character: "a", advance: 600, outline: square }, { character: "b", advance: 600, outline: Buffer.alloc(0) }];
    expect(openFont(fontFile("TrueType", letters))!.missing("a b")).toEqual(["b"]);
  });

  it("says how tall its letters are, from the Windows table only when the usual one is empty", () => {
    const letters = [{ character: "a", advance: 600, outline: square }];
    expect(openFont(fontFile("TrueType", letters, { tall: [900, -250], windows: [700, -100] }))).toMatchObject({ ascent: 0.9, descent: 0.25 });
    expect(openFont(fontFile("TrueType", letters, { tall: [0, 0], windows: [700, -100] }))).toMatchObject({ ascent: 0.7, descent: 0.1 });
  });

  it("knows the width of every letter, though a file may stop early or lack a kind of space", () => {
    const letters = [600, 700, 900].map((advance, i) => ({ character: "abc"[i]!, advance, outline: square }));
    const width = (text: string, file: Buffer) => Math.round(openFont(file)!.width(text, UNITS));
    expect(width("abc", fontFile("TrueType", letters))).toBe(2200);
    expect(width("abc", fontFile("TrueType", letters, { widths: 3 }))).toBe(2000); // the last one written stands for the rest
    const spaced = fontFile("TrueType", [...letters, { character: " ", advance: 250, outline: Buffer.alloc(0) }]);
    expect(width("a\u00a0a", spaced)).toBe(1450);
    expect(openFont(spaced)!.missing("a\u00a0a")).toEqual([]);
  });

  it("says how many lines and curves its most detailed letter takes", () => {
    const [a, b] = [square, composite([{ letter: 1, x: 0, y: 0 }, { letter: 1, x: 200, y: 0 }])];
    const font = openFont(fontFile("TrueType", [{ character: "a", advance: 600, outline: a }, { character: "b", advance: 600, outline: b }]))!;
    expect(["", "a", "aba", "a 日"].map((text) => font.detail(text))).toEqual([0, 6, 12, 6]);
  });

  it("gives null for anything that isn't a font it can draw with", () => {
    expect(openFont(Buffer.from("not a font at all, just some text"))).toBeNull();
    expect(openFont(Buffer.alloc(0))).toBeNull();
    expect(openFont(bundled("inter-400").subarray(0, 400))).toBeNull();
    expect(openFont(readFileSync(join(process.cwd(), "public/email-fonts/inter-400.v1.woff2")))).toBeNull(); // unpacked before it gets here
  });
});

describe("TrueType letters", () => {
  const draw = (...letters: Buffer[]) => {
    const font = openFont(fontFile("TrueType", letters.map((o, i) => ({ character: String.fromCharCode(97 + i), advance: 600, outline: o }))))!;
    return { font, path: (c: string) => font.paths([c], UNITS, 0, 0)[0] };
  };

  it("finds the points a file leaves out between two bends, even when it leaves out all of them", () => {
    const round = outline([[0, 0, false], [0, 100, false], [100, 100, false], [100, 0, false]]);
    expect(draw(round).path("a")).toBe("M50 0Q0 0 0 -50Q0 -100 50 -100Q100 -100 100 -50Q100 0 50 0Z");
    const half = outline([[50, 0, true], [0, 0, false], [0, 100, false], [50, 100, true]]);
    expect(draw(half).path("a")).toBe("M50 0Q0 0 0 -50Q0 -100 50 -100L50 0Z");
  });

  it("builds a letter from others", () => {
    const { path } = draw(square, composite([{ letter: 1, x: 0, y: 0 }, { letter: 1, x: 10, y: 200 }]));
    expect(path("b")).toBe("M0 0L0 -100L100 -100L100 0L0 0ZM10 -200L10 -300L110 -300L110 -200L10 -200Z");
  });

  it("counts the points where parts meet through every outline before", () => {
    const { path } = draw(square, composite([{ letter: 1, x: 0, y: 0 }, { letter: 1, x: 10, y: 200 }, { letter: 1, x: 4, y: 1, meet: true }]));
    expect(path("b")).toBe("M0 0L0 -100L100 -100L100 0L0 0ZM10 -200L10 -300L110 -300L110 -200L10 -200ZM10 -100L10 -200L110 -200L110 -100L10 -100Z");
  });

  it.each([
    ["at one scale", { x: 10, y: 20, scale: [0.5] }, "M10 -20L10 -70L60 -70L60 -20L10 -20Z"],
    ["at a scale each way", { x: 0, y: 0, scale: [1.5, 0.5] }, "M0 0L0 -50L150 -50L150 0L0 0Z"],
    ["turned", { x: 0, y: 0, scale: [0, 1, -1, 0] }, "M0 0L-100 0L-100 -100L0 -100L0 0Z"],
    ["a little way back", { x: -5, y: 7, small: true }, "M-5 -7L-5 -107L95 -107L95 -7L-5 -7Z"],
    ["where two points meet", { x: 2, y: 1, meet: true }, "M100 0L100 -100L200 -100L200 0L100 0Z"],
    ["where two points meet, in bytes", { x: 2, y: 1, meet: true, small: true }, "M100 0L100 -100L200 -100L200 0L100 0Z"],
  ] satisfies [string, Omit<TestPart, "letter">, string][])("puts a part %s", (_name, part, expected) => {
    const whole = "M0 0L0 -100L100 -100L100 0L0 0Z";
    expect(draw(square, composite([{ letter: 1, x: 0, y: 0 }, { letter: 1, ...part }])).path("b")).toBe(whole + expected);
  });

  it("puts a letter's left edge where the file says, not where it was drawn", () => {
    const at = (x: number) => `M${x} 0L${x} -100L${x + 100} -100L${x + 100} 0L${x} 0Z`;
    const letters = [
      { character: "a", advance: 600, bearing: 30, outline: square },
      { character: "b", advance: 600, bearing: -20, outline: composite([{ letter: 1, x: 5, y: 0 }]) },
      { character: "c", advance: 600, bearing: -20, outline: composite([{ letter: 1, x: 5, y: 0, lends: true }]) },
      { character: "d", advance: 600, bearing: 70, outline: square },
    ];
    const places = (more: TestFile = {}) => [..."abcd"].map((c) => openFont(fontFile("TrueType", letters, more))!.paths([c], UNITS, 0, 0)[0]);
    const right = [at(30), at(5 - 20), at(5 + 30), at(70)];
    expect(places()).toEqual(right);
    expect(places({ widths: 2 })).toEqual(right); // a file can say it for letters that share one width
    expect(places({ widths: 2, cut: true })).toEqual([at(30), at(5), at(5 + 30), at(0)]); // or stop before it does: then they stay where they were drawn
  });

  it("gives up on a letter whose outlines end before they start, or with far too many of them or their points", () => {
    const two = (n: number) => [n >> 8, n & 0xff];
    const raw = (ends: number[], flags: number[]) => Buffer.from([...two(ends.length), ...Array<number>(8).fill(0), ...ends.flatMap(two), 0, 0, ...flags]);
    const point = 0x31; // on the outline, in the same place as the one before
    const back = raw([3, 1, 3], [point, point, point, point]);
    const dust = raw(Array.from({ length: 1000 }, (_, i) => i), Array<number>(1000).fill(point)); // outlines of one point draw nothing
    const hollow = raw(Array<number>(2000).fill(0), [point]); // and so do outlines of none
    const times = (n: number, letter: number) => composite([...Array.from({ length: n }, () => ({ letter, x: 0, y: 0 })), { letter: 1, x: 0, y: 0 }]);
    const { font } = draw(square, back, dust, hollow, times(4, 3), times(5, 3), times(4, 4), times(5, 4));
    expect(font.missing("abefgh")).toEqual(["b", "f", "h"]);
  });

  it("adds up what all its letters take, each part once more at every level that holds it", () => {
    // 9,000 points, half of them bends, in one letter inside another, six deep. None is too detailed by itself.
    const dense = outline(Array.from({ length: 9000 }, (_, i) => [i % 100, i % 7, i % 2 === 0]));
    const holds = (letter: number) => composite([{ letter, x: 0, y: 0 }]);
    const outlines = [dense, ...[1, 2, 3, 4, 5].map(holds), ...Array.from({ length: 480 }, () => holds(6))];
    const all = characters(outlines.length);
    const font = openFont(fontFile("TrueType", outlines.map((o, i) => ({ character: all[i]!, advance: 600, outline: o }))))!;
    const missing = font.missing(all.join(""));
    expect(missing.length).toBeGreaterThan(50);
    expect(missing.length).toBeLessThan(200);
    expect(missing).toEqual(all.slice(-missing.length)); // those asked for last
  }, 20_000);

  it("gives up on a letter that holds itself, or far too many others, and still draws the rest", () => {
    const { font } = draw(square, composite([{ letter: 2, x: 0, y: 0 }]));
    expect(font.missing("ab")).toEqual(["b"]);
    expect(font.paths(["ab"], UNITS, 0, 0)[0]).toBe("M0 0L0 -100L100 -100L100 0L0 0Z");
    const ten = (letter: number) => composite(Array.from({ length: 10 }, () => ({ letter, x: 0, y: 0 })));
    expect(draw(square, ten(1), ten(2), ten(3), ten(4)).font.missing("abcde")).toEqual(["c", "d", "e"]);
  });
});

describe("CFF letters", () => {
  const draw = (outline: Buffer, more?: TestFile) => {
    const font = openFont(fontFile("CFF", [{ character: "a", advance: 600, outline }], more))!;
    return font.missing("a").length ? "can't" : font.paths(["a"], UNITS, 0, 0)[0];
  };

  it.each([
    ["lines", program(10, 20, "rmoveto", 30, 0, 0, 40, "rlineto", "endchar"), "M10 -20L40 -20L40 -60Z"],
    ["lines that take turns", program(10, "hmoveto", 30, 40, -30, "hlineto", "endchar"), "M10 0L40 0L40 -40L10 -40Z"],
    ["and starting upwards", program(10, "vmoveto", 30, 40, "vlineto", "endchar"), "M0 -10L0 -40L40 -40Z"],
    ["curves", program(0, 0, "rmoveto", 1, 2, 3, 4, 5, 6, "rrcurveto", "endchar"), "M0 0C1 -2 4 -6 9 -12Z"],
    ["curves, then a line", program(0, 0, "rmoveto", 1, 2, 3, 4, 5, 6, 7, 8, "rcurveline", "endchar"), "M0 0C1 -2 4 -6 9 -12L16 -20Z"],
    ["lines, then a curve", program(0, 0, "rmoveto", 7, 8, 1, 2, 3, 4, 5, 6, "rlinecurve", "endchar"), "M0 0L7 -8C8 -10 11 -14 16 -20Z"],
    ["curves going up", program(0, 0, "rmoveto", 9, 1, 2, 3, 4, 5, 6, 7, 8, "vvcurveto", "endchar"), "M0 0C9 -1 11 -4 11 -8C11 -13 17 -20 17 -28Z"],
    ["curves going across", program(0, 0, "rmoveto", 9, 1, 2, 3, 4, "hhcurveto", "endchar"), "M0 0C1 -9 3 -12 7 -12Z"],
    ["curves that take turns", program(0, 0, "rmoveto", 1, 2, 3, 4, 5, 6, 7, 8, 9, "hvcurveto", "endchar"), "M0 0C1 0 3 -3 3 -7C3 -12 9 -19 17 -28Z"],
    ["and starting upwards", program(0, 0, "rmoveto", 1, 2, 3, 4, 5, "vhcurveto", "endchar"), "M0 0C0 -1 2 -4 6 -9Z"],
    ["a shallow bend", program(0, 0, "rmoveto", 1, 2, 3, 4, 5, 6, 7, "hflex", "endchar"), "M0 0C1 0 3 -3 7 -3C12 -3 18 0 25 0Z"],
    ["a shallow bend, in full", program(0, 0, "rmoveto", 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 50, "flex", "endchar"), "M0 0C1 -1 2 -2 3 -3C4 -4 5 -5 6 -6Z"],
    ["one that comes back level", program(0, 0, "rmoveto", 1, 2, 3, 4, 5, 6, 7, 8, 9, "hflex1", "endchar"), "M0 0C1 -2 4 -6 9 -6C15 -6 22 -14 31 0Z"],
    ["one that comes back to where it began", program(0, 0, "rmoveto", 9, 1, 9, 1, 9, 1, 9, 1, 9, 1, 9, "flex1", "endchar"), "M0 0C9 -1 18 -2 27 -3C36 -4 45 -5 54 0Z"],
    ["two outlines, the first closed by the second", program(0, 0, "rmoveto", 10, "hlineto", 5, 5, "rmoveto", 10, "hlineto", "endchar"), "M0 0L10 0ZM15 -5L25 -5Z"],
    ["a width before the first move", program(77, 10, 20, "rmoveto", 30, "hlineto", "endchar"), "M10 -20L40 -20Z"],
    ["a width before a move across", program(77, 10, "hmoveto", 30, "hlineto", "endchar"), "M10 0L40 0Z"],
    ["a width before a move up", program(77, 20, "vmoveto", 30, "hlineto", "endchar"), "M0 -20L30 -20Z"],
    ["numbers of every size", program(108, -1131, "rmoveto", 1131, "hlineto", -108, "vlineto", -2000, "hlineto", 1.5, "vlineto", "endchar"), "M108 1131L1239 1131L1239 1239L-761 1239L-761 1237.5Z"],
    ["hints, and the mask as long as they are many", program(1, 2, 3, 4, "hstemhm", 5, 6, "hintmask", { bytes: [0xe0] }, 10, "hmoveto", 30, "hlineto", "endchar"), "M10 0L40 0Z"],
    ["a width that isn't one of eight hints", program(77, ...Array<number>(16).fill(1), "hstemhm", "hintmask", { bytes: [0xff] }, 10, "hmoveto", 30, "hlineto", "endchar"), "M10 0L40 0Z"],
  ])("draws %s", (_name, outline, expected) => expect(draw(outline)).toBe(expected));

  it("calls the pieces a font shares between letters", () => {
    const line = program(30, "hlineto", "return");
    expect(draw(program(10, "hmoveto", -107, "callsubr", "endchar"), { local: [line] })).toBe("M10 0L40 0Z");
    expect(draw(program(10, "hmoveto", -107, "callgsubr", "endchar"), { shared: [line] })).toBe("M10 0L40 0Z");
    // With 1,240 pieces or more, they are counted from another place.
    const many = Array.from({ length: 1300 }, (_, i) => (i === 1200 ? line : program("return")));
    expect(draw(program(10, "hmoveto", 1200 - 1131, "callsubr", "endchar"), { local: many })).toBe("M10 0L40 0Z");
  });

  it.each([false, true])("gives each group of letters its own pieces (as ranges: %s)", (ranges) => {
    const outline = program(0, "hmoveto", -107, "callsubr", "endchar"); // the same program for all of them
    const lines = [10, 20, 30].map((n) => [program(n, "hlineto", "return")]);
    const letters = [..."abcd"].map((character) => ({ character, advance: 600, outline }));
    const font = openFont(fontFile("CFF", letters, { groups: { of: [1, 1, 2, 0], ranges, local: lines } }))!;
    expect([..."abcd"].map((c) => font.paths([c], UNITS, 0, 0)[0])).toEqual(["M0 0L20 0Z", "M0 0L20 0Z", "M0 0L30 0Z", "M0 0L10 0Z"]);
  });

  it("won't open a font whose settings or groups would take it minutes to read", () => {
    const outline = program(0, "hmoveto", 10, "hlineto", "endchar");
    const opens = (more: TestFile) => openFont(fontFile("CFF", [{ character: "a", advance: 600, outline }], more)) !== null;
    expect([opens({ settings: 2000 }), opens({ settings: 2100 })]).toEqual([true, false]);
    const groups = (count: number) => ({ groups: { of: [0], local: Array.from({ length: count }, () => []) } });
    expect([opens(groups(256)), opens(groups(257))]).toEqual([true, false]);
  });

  it("gives up on a letter that is broken, calls itself or never ends", () => {
    expect(draw(program(10, "hmoveto", 5, "callsubr", "endchar"), { local: [program("return")] })).toBe("can't");
    expect(draw(program(-107, "callsubr"), { local: [program(-107, "callsubr")] })).toBe("can't");
    // Each piece calls the next one thirty times: about 800 million steps, if it were let run.
    const calls = (piece: number) => program(...Array.from({ length: 30 }, () => [piece - 107, "callsubr"] as const).flat(), "return");
    const started = process.cpuUsage();
    expect(draw(program(-107, "callsubr", "endchar"), { local: [calls(1), calls(2), calls(3), calls(4), calls(5), calls(6), program("return")] })).toBe("can't");
    expect(process.cpuUsage(started).user).toBeLessThan(2_000_000);
    expect(draw(program({ bytes: [15] }))).toBe("can't");
  });

  it("adds up what its letters take, and counts one again each time it is drawn", () => {
    // About 92,000 steps to draw one short line. The limit is on all of them together.
    const calls = (piece: number) => program(...Array.from({ length: 31 }, () => [piece - 107, "callsubr"] as const).flat(), "return");
    const long = program(0, "hmoveto", 10, "hlineto", -107, "callsubr", "endchar");
    const all = characters(300);
    const open = () => openFont(fontFile("CFF", all.map((character) => ({ character, advance: 600, outline: long })), { local: [calls(1), calls(2), calls(3), program("return")] }))!;
    const missing = open().missing(all.join(""));
    expect(missing.length).toBeGreaterThan(10);
    expect(missing.length).toBeLessThan(60);
    expect(missing).toEqual(all.slice(-missing.length));
    const font = open();
    expect(font.paths([all[0]!], UNITS, 0, 0)[0]).toBe("M0 0L10 0Z");
    expect(() => {
      for (let n = 0; n < 300; n++) font.paths([all[0]!], UNITS, 0, 0);
    }).toThrow("too long to read");
    // From then on no letter is begun, so asking for thousands more takes no time.
    const started = process.cpuUsage();
    expect(() => {
      for (let n = 0; n < 2000; n++) {
        try {
          font.paths([all[0]!], UNITS, 0, 0);
        } catch {}
      }
      font.paths([all[0]!], UNITS, 0, 0);
    }).toThrow("too long to read");
    expect(process.cpuUsage(started).user).toBeLessThan(500_000);
  }, 20_000);

  it("gives up on a letter with thousands of lines, and one put together the way old fonts did it", () => {
    const lines = (n: number) => program(0, "hmoveto", ...Array.from({ length: n }, () => [1, "hlineto"] as const).flat(), "endchar");
    expect(draw(lines(4900))).toMatch(/^M0 0L1 0/);
    expect(draw(lines(5100))).toBe("can't");
    expect(draw(program(0, 100, 65, 193, "endchar"))).toBe("can't"); // an A and an accent, by their codes
  });
});
