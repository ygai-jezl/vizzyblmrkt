import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openFont } from "./fonts";
import { withSpares } from "./spare";
import { fontFile, outline, UNITS } from "./testing/fontFile";

const poppins = openFont(readFileSync(join(process.cwd(), "public/email-fonts/poppins-700.v1.woff")))!;
const square = outline([[0, 0, true], [0, 1000, true], [1000, 1000, true], [1000, 0, true]]);
/** Two letters Poppins hasn't, each a square as large as the size. */
const spare = openFont(fontFile("TrueType", ["→", "Ω"].map((character) => ({ character, advance: UNITS, outline: square }))))!;
const joined = withSpares(poppins, [spare]);

describe("a font with others behind it", () => {
  it("is the font itself when it has every letter", () => {
    expect(withSpares(poppins, [])).toBe(poppins);
    for (const text of ["Bake it", ""]) {
      expect(joined.width(text, 80, -0.03)).toBe(poppins.width(text, 80, -0.03));
      expect(joined.paths([text], 80, 72, 300, -0.03)).toEqual(poppins.paths([text], 80, 72, 300, -0.03));
    }
    expect([joined.ascent, joined.descent]).toEqual([poppins.ascent, poppins.descent]);
  });

  it("takes only the letters it lacks from the next one, and leaves the rest where they'd be", () => {
    const [before, arrow, after] = [poppins.width("Go ", 100), spare.width("→", 100), poppins.width(" on", 100)];
    expect(arrow).toBe(100);
    expect(joined.width("Go → on", 100)).toBeCloseTo(before + arrow + after);
    const [drawn] = joined.paths(["Go → on"], 100, 10, 200);
    expect(drawn).toBe([poppins.paths(["Go "], 100, 10, 200), spare.paths(["→"], 100, 10 + before, 200), poppins.paths([" on"], 100, 10 + before + arrow, 200)].flat().join(""));
  });

  it("spaces letters the same across the two", () => {
    expect(joined.width("a→a", 100, 0.1)).toBeCloseTo(poppins.width("a", 100) * 2 + 100 + 20);
    const [, end] = joined.paths(["a→", "a"], 100, 0, 200, 0.1);
    expect(end).toBe(poppins.paths(["a"], 100, poppins.width("a", 100) + 100 + 20, 200)[0]);
  });

  it("keeps each piece of a line its own, whatever font it needs", () => {
    const pieces = joined.paths(["Go →", "→", "", " on"], 100, 0, 200);
    expect(pieces).toHaveLength(4);
    expect(pieces[1]).toBe(spare.paths(["→"], 100, joined.width("Go →", 100), 200)[0]);
    expect(pieces[2]).toBe("");
    expect(pieces.join("")).toBe(joined.paths(["Go →→ on"], 100, 0, 200)[0]);
  });

  it("is missing only what none of them has", () => {
    expect(joined.missing("Go → Ω 日")).toEqual(["日"]);
    const inter = openFont(readFileSync(join(process.cwd(), "public/email-fonts/inter-400.v1.woff")))!;
    expect(withSpares(poppins, [inter, spare]).missing("Go → 日")).toEqual(["日"]);
  });
});
