import { readFileSync } from "node:fs";
import { join as path } from "node:path";
import { describe, expect, it } from "vitest";
import { openFont } from "./fonts";
import { fontFile, outline, u16, u32, UNITS, type TestFile } from "./testing/fontFile";
import { elsewhere, groupRanges, groups, join, letterRanges, letters, oldPairs, pairGroups, pairs, rules, swapBy, swapFor } from "./testing/fontRules";

// Every letter is 100 wide. Each is a line of its own height, so a path says which letters it holds and where.
const CHARACTERS = "ABCabcжfi+= ";
const number = (character: string) => CHARACTERS.indexOf(character) + 1;
const [A, B, C, a, b, f, i, plus, equals] = [..."ABCabfi+="].map(number) as number[];
const open = (neighbours: TestFile["neighbours"]) =>
  openFont(
    fontFile(
      "TrueType",
      [...CHARACTERS].map((character, n) => ({
        character,
        advance: 100,
        outline: character === " " ? Buffer.alloc(0) : outline([[0, 0, true], [0, 10 * (n + 1), true], [10, 0, true]]),
      })),
      { neighbours },
    ),
  )!;
type Font = ReturnType<typeof open>;
/** Which letters a line draws, and how far along each one is. */
const drawn = (font: Font, pieces: string | string[], tracking = 0) =>
  font
    .paths([pieces].flat(), UNITS, 0, 0, tracking)
    .flatMap((d) => [...d.matchAll(/M(\S+) 0L\S+ -(\d+)/g)].map(([, x, tall]) => `${CHARACTERS[Number(tall) / 10 - 1]}${x}`))
    .join(" ");
const kern = (part: Buffer, type = 2) => ({ GPOS: rules({ latn: { kern: [0] } }, [{ type, parts: [part] }]) });

describe("the space between two letters", () => {
  const oneByOne = pairs(letters(A!, C!), [[[B!, -30], [C!, 20]], [[A!, -10]]]);

  it.each([
    ["pair by pair", kern(oneByOne)],
    ["for letters given as ranges", kern(pairs(letterRanges([A!, A!], [C!, C!]), [[[B!, -30], [C!, 20]], [[A!, -10]]]))],
    ["by groups of letters", kern(pairGroups(letters(A!, C!), groups(A!, 1, 0, 2), groupRanges([A!, A!, 1], [B!, B!, 2], [C!, C!, 3]), [[0, 0, 0, 0], [0, 0, -30, 20], [0, -10, 0, 0]]))],
    ["from elsewhere in the table", kern(elsewhere(2, oneByOne), 9)],
    ["in the table older fonts use", { kern: oldPairs([[A!, B!, -30], [A!, C!, 20], [C!, A!, -10]]) }],
    ["in the one Apple's older fonts use", { kern: oldPairs([[A!, B!, -30], [A!, C!, 20], [C!, A!, -10]], true) }],
  ])("is what the font says, %s", (_name, neighbours) => {
    const font = open(neighbours);
    expect(drawn(font, "ABACAA")).toBe("A0 B70 A170 C290 A380 A480");
    expect(font.width("ABACAA", UNITS)).toBeCloseTo(580, 6);
    expect(drawn(font, ["A", "BA", "C"])).toBe("A0 B70 A170 C290"); // the same across a change of colour
    expect(drawn(font, "AB", 0.05)).toBe("A0 B120"); // and with more space between all of them
    expect(font.width("AB", UNITS, 0.05)).toBeCloseTo(220, 6);
  });

  it("adds what each of a feature's rules says, and takes the first part that knows the letter", () => {
    const list = [{ type: 2, parts: [pairs(letters(B!), [[[A!, -50]]]), pairs(letters(A!), [[[B!, -30]]]), pairs(letters(A!), [[[B!, -7]]])] }, { type: 2, parts: [pairs(letters(A!), [[[B!, -5]]])] }];
    expect(drawn(open({ GPOS: rules({ latn: { kern: [0, 1] } }, list) }), "ABA")).toBe("A0 B65 A115");
  });

  it("asks the next part when the second letter is in none of this one's groups", () => {
    const parts = [pairGroups(letters(A!), groups(A!, 1), groups(C!, 1), [[0, 0], [99, 20]]), pairs(letters(A!), [[[B!, -30]]])];
    expect(drawn(open({ GPOS: rules({ latn: { kern: [0] } }, [{ type: 2, parts }]) }), "ACAB")).toBe("A0 C120 A220 B290");
  });

  it("follows the rules of the script the line is in, and only the ones for spacing pairs", () => {
    const font = open({ GPOS: rules({ cyrl: { kern: [0] }, latn: { kern: [1], cpsp: [2] } }, [-10, -20, -40].map((space) => ({ type: 2, parts: [pairs(letters(plus!), [[[equals!, space]]])] }))) });
    expect([drawn(font, "ж+="), drawn(font, "a+="), drawn(font, "+=")]).toEqual(["ж0 +100 =190", "a0 +100 =180", "+0 =80"]);
  });

  it("narrows real pairs in a real font as a browser does", () => {
    const font = openFont(readFileSync(path(process.cwd(), "public/email-fonts/inter-700.v1.woff")))!;
    const closer = (pair: string) => (font.width(pair[0]!, 1000) + font.width(pair[1]!, 1000) - font.width(pair, 1000));
    for (const pair of ["AV", "To", "P."]) expect(closer(pair), pair).toBeGreaterThan(20);
    expect(closer("HH")).toBeCloseTo(0, 6);
  });
});

describe("letters a font swaps or joins", () => {
  const joined = [{ type: 4, parts: [join(letters(f!), [[{ then: [f!, i!], make: equals! }, { then: [i!], make: plus! }]])] }];

  it("joins them, but not when they are spaced apart", () => {
    const font = open({ GSUB: rules({ latn: { liga: [0] } }, joined) });
    expect(drawn(font, "aficffi")).toBe("a0 +100 c200 =300");
    expect(font.width("aficffi", UNITS)).toBeCloseTo(400, 6);
    expect(drawn(font, "afi", -0.01)).toBe("a0 f90 i180");
    expect(drawn(font, ["af", "i"])).toBe("a0 f100 i200"); // two colours can't share a letter
  });

  it("swaps the ones a font always swaps, before it joins them, and leaves the choices alone", () => {
    const list = [{ type: 1, parts: [swapFor(letters(a!, b!), [f!, i!])] }, ...joined, { type: 1, parts: [swapBy(letters(A!), 1)] }, { type: 1, parts: [swapBy(letters(C!), -1)] }];
    const font = open({ GSUB: rules({ latn: { liga: [1], rclt: [0], rlig: [2], salt: [3] } }, list) });
    expect(drawn(font, "abAC")).toBe("+0 B100 C200");
    expect(drawn(font, "abAC", 0.01)).toBe("f0 i110 B220 C330");
  });

  it("draws the letters as they were when what they'd become can't be drawn", () => {
    const font = open({ GSUB: rules({ latn: { liga: [0] } }, [{ type: 4, parts: [join(letters(f!), [[{ then: [i!], make: 900 }]])] }]) });
    expect(drawn(font, "fi")).toBe("f0 i100");
  });
});

describe("rules that are broken, or would take minutes to read", () => {
  const closer = [{ type: 2, parts: [pairs(letters(A!), [[[B!, -30]]])] }];
  const right = rules({ latn: { kern: [0] } }, closer);

  it.each([
    ["nothing in them", { GPOS: Buffer.alloc(0), GSUB: Buffer.alloc(0), kern: Buffer.alloc(0) }],
    ["a table that stops early", { GPOS: right.subarray(0, right.length - 3) }],
    ["lists that name each other thousands of times", { GPOS: rules({ latn: { kern: Array<number>(8000).fill(0) } }, closer, 8000) }],
  ])("draws the line without them: %s", (_name, neighbours) => {
    expect(drawn(open({ GPOS: right }), "AB")).toBe("A0 B70");
    const font = open(neighbours);
    const started = process.cpuUsage();
    for (let n = 0; n < 20; n++) expect(drawn(font, "ABAC fi")).toBe("A0 B100 A200 C300 f500 i600");
    expect(font.width("ABAC fi", UNITS)).toBeCloseTo(700, 6);
    expect(process.cpuUsage(started).user).toBeLessThan(1_000_000);
  });

  it("adds up everything it is asked for as long as the font is open", () => {
    // Eight thousand joins to look through at each f, and then the one that fits.
    const joins = [...Array.from({ length: 8000 }, () => ({ then: [900], make: 900 })), { then: [i!], make: plus! }];
    const font = open({ GSUB: rules({ latn: { liga: [0] } }, [{ type: 4, parts: [join(letters(f!), [joins])] }]) });
    expect(drawn(font, "fi")).toBe("+0");
    const started = process.cpuUsage();
    for (let n = 0; n < 400; n++) font.width("f".repeat(50), UNITS);
    expect(process.cpuUsage(started).user).toBeLessThan(2_000_000);
    expect(drawn(font, "fi")).toBe("f0 i100");
  });

  it("keeps only so many of them, however few bytes they take", () => {
    // One rule in 60,000 parts, all of them the same few bytes. Each script that names it keeps them again.
    const many = Buffer.concat([u16(2, 0, 60_000), Buffer.alloc(120_000)]);
    const font = open({ GPOS: rules({ latn: { kern: [0, 1] }, cyrl: { kern: [0, 1] } }, [...closer, many]) });
    expect(drawn(font, "AB")).toBe("A0 B70");
    expect(drawn(font, "жж")).toBe("ж0 ж100");
    expect(drawn(font, "AB")).toBe("A0 B100");
    // The older kind, with one pair written 60,000 times in each table.
    const table = Buffer.concat([u32(16 + 360_000), u16(0, 0, 60_000, 0, 0, 0), Buffer.alloc(360_000, u16(A!, B!, -30))]);
    const old = (tables: number) => open({ kern: Buffer.concat([u32(0x00010000, tables), ...Array<Buffer>(tables).fill(table)]) });
    expect([drawn(old(1), "AB"), drawn(old(2), "AB")]).toEqual(["A0 B70", "A0 B100"]);
  });
});
