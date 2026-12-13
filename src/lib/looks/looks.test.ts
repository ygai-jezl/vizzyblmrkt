import { describe, expect, it } from "vitest";
import { boldThemeFor, darkThemeFor, deckThemeFor, paperThemeFor } from "@/lib/raise/docs/theme";
import { DECK_LOOKS } from "@/lib/raise/docs/looks";
import { brandLookKey, DECK_LOOK_KEYS, friendlyThemeFor, isDeckLookKey, isPageLookKey, PAGE_LOOK_KEYS, PAGE_LOOKS, pageLookOf, showcaseThemeFor } from "./looks";
import pins from "./deckPins.fixture.json";
import { FERNHILL, TALLYLINE } from "./testing/kits";

// The six looks: the four deck looks are the deck's own functions, and a deck draws exactly as it
// did before this slice (pinned from the output of the deck code before any change).

describe("the deck looks draw exactly as before", () => {
  const kits = { fernhill: FERNHILL, tallyline: TALLYLINE } as const;
  const fns = { clean: deckThemeFor, bold: boldThemeFor, dark: darkThemeFor, paper: paperThemeFor } as const;
  for (const [kit, input] of Object.entries(kits)) {
    for (const [key, fn] of Object.entries(fns)) {
      it(`${key} for ${kit}`, () => {
        expect(fn(input)).toEqual((pins as Record<string, Record<string, unknown>>)[kit]![key]);
      });
    }
  }

  it("and the page looks call those same functions", () => {
    for (const key of DECK_LOOK_KEYS) {
      expect(pageLookOf(key)!.theme(FERNHILL)).toEqual(DECK_LOOKS.find((l) => l.key === key)!.theme(FERNHILL));
    }
  });
});

describe("the six looks", () => {
  it("are listed once each, Clean first, with a name and a line", () => {
    expect(PAGE_LOOKS.map((l) => l.key)).toEqual([...PAGE_LOOK_KEYS]);
    for (const l of PAGE_LOOKS) {
      expect(l.label.length).toBeGreaterThan(0);
      expect(l.line.length).toBeGreaterThan(0);
    }
  });

  it("say which decks draw: the four deck looks and no others", () => {
    expect(PAGE_LOOKS.filter((l) => l.deck).map((l) => l.key)).toEqual(["clean", "bold", "dark", "paper"]);
    expect(DECK_LOOKS.map((l) => l.key)).toEqual([...DECK_LOOK_KEYS]);
    expect(isDeckLookKey("bold")).toBe(true);
    expect(isDeckLookKey("friendly")).toBe(false);
  });

  it("know only their own keys", () => {
    expect(isPageLookKey("showcase")).toBe(true);
    for (const v of ["", "Clean", "neon", null, 3, undefined]) expect(isPageLookKey(v)).toBe(false);
    expect(pageLookOf("neon")).toBeNull();
    expect(brandLookKey({ look: { key: "paper" } })).toBe("paper");
    expect(brandLookKey({ look: { key: "neon" } })).toBeNull();
    expect(brandLookKey({})).toBeNull();
    expect(brandLookKey(null)).toBeNull();
  });

  it("Showcase and Friendly keep the brand's fonts, logo and colour", () => {
    const clean = deckThemeFor(FERNHILL);
    for (const t of [showcaseThemeFor(FERNHILL), friendlyThemeFor(FERNHILL)]) {
      expect(t.headingFont).toBe(clean.headingFont);
      expect(t.bodyFont).toBe(clean.bodyFont);
      expect(t.fontFaces).toEqual(clean.fontFaces);
      expect(t.logoUrl).toBe(clean.logoUrl);
      expect(t.accent).toBe(clean.accent);
    }
  });
});
