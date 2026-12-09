import { afterEach, describe, expect, it, vi } from "vitest";
import { inkOn } from "@/lib/content/imageStyle/render/templates/shared";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { dashesIn, aiTellsIn } from "@/lib/content/writingRules";
import { DECK_LOOKS, lookPanelChoices } from "./looks";
import { slideTheme } from "./slideTheme";
import { boldThemeFor, contrastBetween, fillOf, darkThemeFor, deckThemeFor, paperThemeFor, readableOnDark, readableOnWhite, type ThemeInput } from "./theme";
import { LOOK_WORDS } from "./words";

/** Bold, Dark and Paper beside Clean (RAISE_DECK_LOOKS_ENABLED): colour, weight, capitals and rules only. */

const kit = (hex: string): ThemeInput => ({
  tenantId: "ten_acme",
  brandName: "Acme",
  brandKit: { palette: [{ hex, role: "primary" }], fonts: ["Lora", "Karla"] },
  logo: { filename: "logo-0001.png" },
  fonts: [{ family: "Lora", filename: "lora.woff2" }],
});
const ACCENTS = ["#2F5BEA", "#123456", "#FFD54F", "#E11D48", "#16A34A", "#111111", "#FAFAFA", "#9B59B6", "#FF0000", "#777777"];

afterEach(() => vi.unstubAllEnvs());

describe("Clean's tokens", () => {
  it("keep every value it drew with before the other looks came", () => {
    const t = deckThemeFor(kit("#2F5BEA"));
    expect(t).toMatchObject({
      ground: "#FFFFFF",
      ink: "#141414",
      headingWeight: 700,
      headlineUpper: false,
      mark: "#2F5BEA",
      rule: { width: 56, height: 6, radius: 3 },
      hairline: "#E4E4E0",
      logoPlate: false,
      fill: [],
      filled: null,
    });
    expect(slideTheme(t, "cover")).toBe(t);
  });
});

describe("every look", () => {
  it("keeps the brand's fonts, logo, name and accent, and changes no layout", () => {
    for (const hex of ACCENTS) {
      const clean = deckThemeFor(kit(hex));
      for (const look of DECK_LOOKS) {
        const t = look.theme(kit(hex));
        expect({ head: t.headingFont, body: t.bodyFont, faces: t.fontFaces, logo: t.logoUrl, name: t.brandName, accent: t.accent, words: t.maxWords }).toEqual({
          head: clean.headingFont,
          body: clean.bodyFont,
          faces: clean.fontFaces,
          logo: clean.logoUrl,
          name: clean.brandName,
          accent: clean.accent,
          words: clean.maxWords,
        });
      }
    }
  });

  it("draws numbers and lines in a colour that reads on its ground, at least 3 to 1, on every slide", () => {
    for (const hex of ACCENTS) {
      for (const look of DECK_LOOKS) {
        for (const layout of ["cover", "statement", "big_number", "chart"]) {
          const t = slideTheme(look.theme(kit(hex)), layout);
          expect(contrastBetween(t.accentText, t.ground), `${look.key} ${hex} ${layout}`).toBeGreaterThanOrEqual(2.95);
          expect(contrastBetween(t.ink, t.ground), `${look.key} ${hex} ${layout} ink`).toBeGreaterThanOrEqual(4.5);
          // Muted words include the brand's name in the corner (18px) and the version footer (14px): small text, 4.5 to 1.
          expect(contrastBetween(t.muted, t.ground), `${look.key} ${hex} ${layout} muted`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("draws numbers in a colour that also reads on its surface (a strong column's title), on Dark and Paper", () => {
    for (const hex of ACCENTS) {
      for (const look of DECK_LOOKS.filter((l) => l.key === "dark" || l.key === "paper")) {
        const t = look.theme(kit(hex));
        expect(contrastBetween(t.accentText, t.surface), `${look.key} ${hex} surface`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("has a name and a line in house style", () => {
    expect(DECK_LOOKS.map((l) => l.label)).toEqual(Object.values(LOOK_WORDS).map((w) => w.label));
    for (const w of Object.values(LOOK_WORDS)) {
      expect(dashesIn(w.line)).toEqual([]);
      expect(aiTellsIn(w.line)).toEqual([]);
    }
  });
});

describe("Bold", () => {
  it("fills the cover and statements with the accent, headlines in capitals, the rest on white", () => {
    const t = boldThemeFor(kit("#2F5BEA"));
    expect(t.headlineUpper).toBe(true);
    expect(t.headingWeight).toBe(800);
    expect(slideTheme(t, "cover")).toMatchObject({ ground: "#2F5BEA", ink: inkOn("#2F5BEA"), mark: inkOn("#2F5BEA"), logoPlate: true });
    expect(slideTheme(t, "statement").ground).toBe("#2F5BEA");
    expect(slideTheme(t, "chart")).toBe(t);
    expect(t.ground).toBe("#FFFFFF");
  });

  it("puts dark ink on a light accent, and moves a mid tone fill only as far as its ink needs", () => {
    expect(slideTheme(boldThemeFor(kit("#FFD54F")), "cover").ink).toBe(inkOn("#FFD54F"));
    expect(fillOf("#2F5BEA").ground).toBe("#2F5BEA");
    const green = fillOf("#16A34A");
    expect(green.ground).not.toBe("#16A34A");
    expect(contrastBetween(green.ink, green.ground)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Dark", () => {
  it("is near black with the accent lightened until it reads, and the logo on a white plate", () => {
    const t = darkThemeFor(kit("#123456"));
    expect(t.ground).toBe("#111318");
    expect(t.logoPlate).toBe(true);
    expect(contrastBetween(t.accentText, t.ground)).toBeGreaterThanOrEqual(3);
    expect(t.accentText).not.toBe("#123456");
    expect(t.mark).toBe(t.accentText);
  });

  it("keeps a light accent as it is", () => {
    expect(readableOnDark("#FFD54F", "#111318")).toBe("#FFD54F");
  });
});

describe("Paper", () => {
  it("is soft grey paper with thin ink rules, lighter headlines and the accent on numbers only", () => {
    const t = paperThemeFor(kit("#2F5BEA"));
    expect(t.ground).toBe("#F4F4F1");
    expect(t.headingWeight).toBe(600);
    expect(t.rule).toEqual({ width: 96, height: 2, radius: 0 });
    expect(t.mark).toBe(t.ink);
    expect(contrastBetween(t.accentText, t.ground)).toBeGreaterThanOrEqual(3);
  });

  it("darkens a light accent as Clean does on white", () => {
    expect(contrastBetween(paperThemeFor(kit("#FFD54F")).accentText, "#F4F4F1")).toBeGreaterThanOrEqual(3);
    expect(readableOnWhite("#123456")).toBe("#123456");
  });
});

describe("the Look panel's choices", () => {
  it("are Clean alone with no preview while RAISE_DECK_LOOKS_ENABLED is off, as before", () => {
    reasonsOn();
    expect(lookPanelChoices("clean", kit("#2F5BEA"))).toEqual([{ key: "clean", label: "Clean", line: LOOK_WORDS.clean.line, offered: true }]);
  });

  it("still show the deck's own look when the switch hides it, so it reads what it is in", () => {
    reasonsOn();
    expect(lookPanelChoices("bold", kit("#2F5BEA")).map((c) => [c.key, c.offered])).toEqual([
      ["clean", true],
      ["bold", false],
    ]);
  });

  it("are all four with a cover preview in the brand's colours and fonts when it is on", () => {
    reasonsOn(["RAISE_DECK_LOOKS_ENABLED"]);
    const choices = lookPanelChoices("clean", kit("#2F5BEA"));
    expect(choices.map((c) => c.key)).toEqual(["clean", "bold", "dark", "paper"]);
    expect(choices.every((c) => c.offered)).toBe(true);
    const bold = choices.find((c) => c.key === "bold")!.preview!;
    expect(bold).toMatchObject({ ground: "#2F5BEA", upper: true, headingWeight: 800 });
    expect(bold.headingFont).toBe(deckThemeFor(kit("#2F5BEA")).headingFont);
    expect(choices.find((c) => c.key === "dark")!.preview!.ground).toBe("#111318");
  });
});
