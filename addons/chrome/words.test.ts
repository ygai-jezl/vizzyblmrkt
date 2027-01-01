import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ADDON_SAYS } from "@/lib/productScreens/words";
import { WORDS } from "./words.js";

const { notes, for: forBrand, ...rest } = WORDS;

it("keeps the house style in every word it says, in Chrome's own list of add-ons too", () => {
  const { description } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { description: string };
  for (const w of [...Object.values(rest), ...Object.values(notes), forBrand("Stillpoint"), description]) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  // The store takes no more than this.
  expect(description.length).toBeLessThanOrEqual(132);
});

it("says what the help page tells people it says", () => {
  expect({ ...WORDS, ...WORDS.notes }).toMatchObject(ADDON_SAYS);
});
