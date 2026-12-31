import { describe, expect, it } from "vitest";
import { luminance, rgb } from "@/lib/content/imageStyle/render/templates/shared";
import { contrastBetween } from "@/lib/raise/docs/theme";
import { firstAccent, lookFor, type Look, type Tone } from "./look";

const palette = (...hexes: string[]) => hexes.map((hex) => ({ hex }));
/** How far apart two colours are in their most different channel, out of 255. */
const apart = (a: string, b: string) => Math.max(...rgb(a).map((v, i) => Math.abs(v - rgb(b)[i]!)));

const studio = { palette: palette("#0b0b0c", "#ffffff", "#f5b945", "#e8e5e0"), accent: "#f5b945" };
const bakery = { palette: palette("#1f3b2d", "#f6efe2", "#c4532d"), accent: "#c4532d" };

describe("a slide's colours, from the brand's own", () => {
  it.each([
    ["a software studio, dark", studio, "dark", { ground: "#0b0b0c", ink: "#ffffff", soft: "#a1a1a8", dim: "#74747c", rule: "#26262a", accent: "#f5b945" }],
    ["a software studio, light", studio, "light", { ground: "#e8e5e0", ink: "#0b0b0c", soft: "#4a4a50", dim: "#5f5c55", rule: "#c9c5bd" }],
    ["a bakery, light", bakery, "light", { ground: "#f6efe2", ink: "#1f3b2d", soft: "#4a6255", dim: "#5d7266", rule: "#d9cfbb" }],
  ] as const)("%s: close to the slides made by hand", (_, brand, tone, byHand) => {
    const look = lookFor(brand, tone);
    expect([look.ground, look.ink]).toEqual([byHand.ground, byHand.ink]);
    for (const part of ["soft", "dim", "rule"] as const) expect(apart(look[part], byHand[part]), part).toBeLessThanOrEqual(20);
    if ("accent" in byHand) expect(look.accent).toBe(byHand.accent);
  });

  it("a bakery's dark slides are its own dark green, with its cream words", () => {
    const { ground, ink, accent } = lookFor(bakery, "dark");
    expect([ground, ink]).toEqual(["#1f3b2d", "#f6efe2"]);
    // Its brick red is too dark for that green, so it is lighter there and still a red.
    const [r, g, b] = rgb(accent);
    expect(r).toBeGreaterThan(Math.max(g, b) + 60);
    expect(luminance(accent)).toBeGreaterThan(luminance("#c4532d"));
  });

  const brands: [string, string[], string][] = [
    ["nothing in Brand yet", [], "#5B4FE6"],
    ["only bright colours", ["#ffd400", "#ff2d95", "#00e5ff"], "#ffd400"],
    ["only white", ["#ffffff"], "#ffffff"],
    ["only black", ["#000000"], "#000000"],
    ["mid greys", ["#777777", "#888888"], "#777777"],
    ["pale pink and wine", ["#ffe8dc", "#4a0d23"], "#4a0d23"],
    ["a navy", ["#0a1f44"], "#0a1f44"],
    ["a blue only just dark enough", ["#0000cc", "#d0d0d0"], "#0000cc"],
    ["a damaged colour", ["red", "#12", "#12345678"], "#5B4FE6"],
  ];
  it.each(brands.flatMap(([name, hexes, accent]) => (["dark", "light"] as Tone[]).map((tone) => [name, tone, hexes, accent] as const)))(
    "%s, %s: every word can be read, and a marked one looks different",
    (_, tone, hexes, accent) => {
      const look = lookFor({ palette: palette(...hexes), accent }, tone);
      const on = (part: "ink" | "soft" | "dim" | "rule" | "accent") => contrastBetween(look[part], look.ground);
      expect(on("ink")).toBeGreaterThanOrEqual(7);
      expect(on("soft")).toBeGreaterThanOrEqual(7);
      expect(on("dim")).toBeGreaterThanOrEqual(4.5);
      expect(on("accent")).toBeGreaterThanOrEqual(4.5);
      expect(on("rule")).toBeGreaterThan(1.2);
      expect(on("rule")).toBeLessThan(1.5);
      const { marked, rest } = look.headline;
      expect(contrastBetween(marked, rest)).toBeGreaterThanOrEqual(1.5);
      expect(contrastBetween(rest, look.ground)).toBeGreaterThanOrEqual(4.5);
      expect(luminance(look.ground) < 0.05).toBe(tone === "dark");
      expect(JSON.stringify(look).match(/#[^"]*/g)!.every((hex) => /^#[0-9a-f]{6}$/i.test(hex))).toBe(true);
    },
  );

  it("a black and white brand marks words by letting the rest step back", () => {
    const look = lookFor({ palette: palette("#000000", "#ffffff"), accent: "#000000" }, "dark");
    expect(look.headline).toEqual({ marked: look.ink, rest: look.soft });
    // So does one whose black has a hint of blue: a grey, not a violet nobody chose.
    const hint = lookFor({ palette: palette("#101014", "#ffffff"), accent: "#101014" }, "dark");
    expect(hint.headline).toEqual({ marked: hint.ink, rest: hint.soft });
    expect(hint.accent).toMatch(/^#(..)\1\1$/);
    expect(lookFor(studio, "dark").headline).toEqual({ marked: "#f5b945", rest: "#ffffff" });
  });

  it("an accent that is as good as the ink marks nothing, so the rest steps back there too", () => {
    const navy = lookFor({ palette: palette("#0a1f44", "#dfe7ee"), accent: "#0a1f44" }, "light");
    expect([navy.ink, navy.accent]).toEqual(["#0a1f44", "#0a1f44"]);
    expect(navy.headline).toEqual({ marked: "#0a1f44", rest: navy.soft });
  });

  it("the accent of a brand that hasn't chosen one is its first strong colour, else its first with any colour", () => {
    const first = (...hexes: string[]) => firstAccent(palette(...hexes));
    expect(first("#111827", "#ffffff", "#f97316", "#2563eb")).toBe("#f97316"); // not the near black before it
    expect(first("#ffffff", "#0a1f44", "#111827")).toBe("#0a1f44");
    expect(first("red", "#12", "#2563eb")).toBe("#2563eb");
    expect([first(), first("#101014", "#ffffff", "#8a8a90")]).toEqual([null, null]);
  });

  it("a bright yellow or a plain white is never a light slide's ground", () => {
    for (const hexes of [["#ffd400"], ["#ffffff"], ["#c8ff00", "#ffffff"]]) expect(lookFor({ palette: palette(...hexes), accent: "#ffd400" }, "light").ground).toBe("#e8e5e0");
  });

  it("the colour a brand calls its background comes first", () => {
    const colors = [{ hex: "#dfe7ee" }, { hex: "#f3ead9", role: "Background" }];
    expect(lookFor({ palette: colors, accent: "#333333" }, "light").ground).toBe("#f3ead9");
    expect(lookFor({ palette: [colors[0]!, { hex: "#ffd400", role: "background" }], accent: "#333333" }, "light").ground).toBe("#dfe7ee");
  });

  it("a faint grid goes on a plain ground, never on one in the brand's colour", () => {
    const dots = (look: Look) => Boolean(look.dots);
    expect([lookFor(studio, "dark"), lookFor(studio, "light"), lookFor(bakery, "dark"), lookFor(bakery, "light")].map(dots)).toEqual([true, true, false, false]);
  });
});
