import { describe, expect, it } from "vitest";
import { contrastBetween } from "@/lib/raise/docs/theme";
import { PAGE_LOOK_KEYS } from "./looks";
import { BORDER_CONTRAST, pageTokens, readableAt, TEXT_CONTRAST, weakestContrast } from "./tokens";
import { FERNHILL, KITS } from "./testing/kits";

// Every look reads: each text colour at 4.5 to 1 or more on every ground it sits on, and a field's
// border at 3 to 1, for each kit with a light and a dark main colour and for hard colours.

describe("every look reads, in every kit", () => {
  for (const [name, kit] of KITS) {
    for (const key of PAGE_LOOK_KEYS) {
      it(`${key} for ${name}`, () => {
        const t = pageTokens(kit, key)!;
        const pairs: Array<[string, string, string]> = [
          ["ink on ground", t.ink, t.ground],
          ["ink on surface", t.ink, t.surface],
          ["muted on ground", t.muted, t.ground],
          ["muted on surface", t.muted, t.surface],
          ["link on ground", t.link, t.ground],
          ["link on surface", t.link, t.surface],
          ["button text on button", t.button.ink, t.button.fill],
          ["band text on band", t.band.ink, t.band.ground],
          ["band muted on band", t.band.muted, t.band.ground],
        ];
        for (const [what, fg, bg] of pairs) expect(contrastBetween(fg, bg), `${what}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(TEXT_CONTRAST);
        expect(contrastBetween(t.border, t.ground), `border ${t.border} on ${t.ground}`).toBeGreaterThanOrEqual(BORDER_CONTRAST);
      });
    }
  }
});

describe("page tokens", () => {
  it("are six digit hex colours and whole pixel corners", () => {
    for (const [, kit] of KITS) {
      for (const key of PAGE_LOOK_KEYS) {
        const t = pageTokens(kit, key)!;
        for (const c of [t.ground, t.surface, t.ink, t.muted, t.link, t.button.fill, t.button.ink, t.band.ground, t.band.ink, t.band.muted, t.border, t.hairline]) {
          expect(c).toMatch(/^#[0-9A-Fa-f]{6}$/);
        }
        expect(Number.isInteger(t.radius) && Number.isInteger(t.buttonRadius)).toBe(true);
      }
    }
  });

  it("keep the brand's fonts and logo in every look", () => {
    for (const key of PAGE_LOOK_KEYS) {
      const t = pageTokens(FERNHILL, key)!;
      expect(t.headingFont).toContain("Fraunces");
      expect(t.fontFaces).toEqual([{ family: "Fraunces", url: "/api/brand-font/ten_fernhill/fraunces.woff2" }]);
      expect(t.logoUrl).toBe("/api/brand-logo/ten_fernhill/logo.png");
    }
  });

  it("give Friendly its pill button and Bold its filled band", () => {
    expect(pageTokens(FERNHILL, "friendly")!.buttonRadius).toBe(999);
    const bold = pageTokens(FERNHILL, "bold")!;
    expect(bold.band.ground).toBe("#2F5D46");
    expect(bold.headlineUpper).toBe(true);
  });

  it("know only the six keys", () => {
    expect(pageTokens(FERNHILL, "neon" as never)).toBeNull();
  });
});

describe("readableAt", () => {
  it("leaves a colour that already reads as it is", () => {
    expect(readableAt("#141414", ["#FFFFFF"], 4.5)).toBe("#141414");
  });

  it("moves a pale colour toward ink on a light ground, and toward white on a dark one", () => {
    const onLight = readableAt("#FFE14D", ["#FFFFFF", "#F5F5F3"], 4.5);
    expect(weakestContrast(onLight, ["#FFFFFF", "#F5F5F3"])).toBeGreaterThanOrEqual(4.5);
    const onDark = readableAt("#1B2A4A", ["#111318", "#1C1F26"], 4.5);
    expect(weakestContrast(onDark, ["#111318", "#1C1F26"])).toBeGreaterThanOrEqual(4.5);
  });
});
