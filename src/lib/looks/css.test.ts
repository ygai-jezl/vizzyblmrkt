import { describe, expect, it } from "vitest";
import { PAGE_LOOK_KEYS } from "./looks";
import { lookCss, lookVariables } from "./css";
import { familiesOf, lookTokens } from "./designTokens";
import { pageTokens, type PageTokens } from "./tokens";
import { FERNHILL, KITS, TALLYLINE } from "./testing/kits";

// The look as CSS and as a design tokens file: only these names go out, every value checked, and
// nothing about the brand beyond colours, fonts and its own font files.

const ORIGIN = "https://grow.example.com";

/** Every name either file may hold. Adding one is a choice made here, in review. */
const CSS_VARIABLES = [
  "--yg-ground", "--yg-surface", "--yg-ink", "--yg-muted", "--yg-link", "--yg-accent", "--yg-accent-text",
  "--yg-band", "--yg-band-ink", "--yg-band-muted", "--yg-border", "--yg-hairline", "--yg-radius", "--yg-button-radius",
  "--yg-heading-font", "--yg-body-font", "--yg-heading-weight", "--yg-heading-case",
];

function keysOf(o: unknown, path = ""): string[] {
  if (!o || typeof o !== "object" || Array.isArray(o)) return [];
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => {
    const here = path ? `${path}.${k}` : k;
    // A token's own value is data, not a name.
    if (k === "$value") return [here];
    return [here, ...keysOf(v, here)];
  });
}

describe("look.css", () => {
  it("holds only the listed variables, for every look and kit", () => {
    for (const [, kit] of KITS) {
      for (const key of PAGE_LOOK_KEYS) {
        const names = lookVariables(pageTokens(kit, key)!).map(([k]) => k);
        expect(names).toEqual(CSS_VARIABLES);
      }
    }
  });

  it("names the look, never the brand, and points fonts at our own brand font address", () => {
    const css = lookCss(pageTokens(FERNHILL, "friendly")!, "Friendly", ORIGIN);
    expect(css).toContain("/* Friendly, your brand's look from YouGrow.");
    expect(css).not.toContain("Fernhill");
    expect(css).not.toContain("logo");
    expect(css).toContain('@font-face {\n  font-family: "Fraunces";\n  src: url("https://grow.example.com/api/brand-font/ten_fernhill/fraunces.woff2");');
    expect(css).toContain("  --yg-button-radius: 999px;");
    expect(css).toContain("  --yg-heading-font: 'Fraunces', system-ui");
    expect(css).toMatch(/:root \{\n[\s\S]*\n\}\n$/);
  });

  it("leaves out a value that could break out of the file", () => {
    const bad: PageTokens = {
      ...pageTokens(TALLYLINE, "clean")!,
      ground: "red; } body { display: none",
      headingFont: "x; } * { background: url(https://evil.example.com) }",
      radius: 3.5,
      fontFaces: [
        { family: 'Evil"; } *{', url: "/api/brand-font/ten_x/a.woff2" },
        { family: "Fine", url: "https://evil.example.com/font.woff2" },
        { family: "Fine", url: "/api/brand-font/ten_x/a.woff2) } * {" },
      ],
    };
    const css = lookCss(bad, "Clean } body {", ORIGIN);
    expect(css).not.toContain("evil");
    expect(css).not.toContain("display: none");
    expect(css).not.toContain("--yg-ground");
    expect(css).not.toContain("--yg-heading-font");
    expect(css).not.toContain("--yg-radius");
    expect(css).not.toContain("@font-face");
    expect(css).toContain("/* Your look,");
    expect(css.split("{").length).toBe(css.split("}").length);
  });
});

describe("look.tokens.json", () => {
  it("uses the 2025.10 format: typed groups, sRGB colours with a hex, px dimensions, families and a weight", () => {
    const tokens = lookTokens(pageTokens(FERNHILL, "clean")!, "Clean") as Record<string, Record<string, unknown>>;
    expect(tokens.color!.$type).toBe("color");
    expect(tokens.color!.ink).toMatchObject({ $value: { colorSpace: "srgb", hex: "#141414" } });
    expect((tokens.color!.ink as { $value: { components: number[] } }).$value.components).toHaveLength(3);
    expect(tokens.radius).toEqual({ $type: "dimension", field: { $value: { value: 8, unit: "px" } }, button: { $value: { value: 8, unit: "px" } } });
    expect(tokens.font!.heading).toEqual({ $type: "fontFamily", $value: ["Fraunces", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica", "Arial", "sans-serif"] });
    expect(tokens.font!.headingWeight).toEqual({ $type: "fontWeight", $value: 700 });
    expect(JSON.parse(JSON.stringify(tokens))).toEqual(tokens);
  });

  it("holds only these names, and no name has a reserved character", () => {
    const names = keysOf(lookTokens(pageTokens(FERNHILL, "bold")!, "Bold"));
    expect(names.sort()).toEqual(
      [
        "$description", "color", "color.$type",
        ...["ground", "surface", "ink", "muted", "link", "border", "hairline"].flatMap((c) => [`color.${c}`, `color.${c}.$value`, `color.${c}.$description`]),
        "color.button", "color.button.fill", "color.button.fill.$value", "color.button.text", "color.button.text.$value", "color.button.text.$description",
        "color.band", "color.band.fill", "color.band.fill.$value", "color.band.text", "color.band.text.$value", "color.band.text.$description", "color.band.muted", "color.band.muted.$value",
        "radius", "radius.$type", "radius.field", "radius.field.$value", "radius.button", "radius.button.$value",
        "font", "font.heading", "font.heading.$type", "font.heading.$value", "font.body", "font.body.$type", "font.body.$value", "font.headingWeight", "font.headingWeight.$type", "font.headingWeight.$value",
      ].sort(),
    );
    for (const n of names) for (const part of n.split(".")) if (!part.startsWith("$")) expect(part).not.toMatch(/[{}.$]/);
  });

  it("never names the brand or its logo", () => {
    const text = JSON.stringify(lookTokens(pageTokens(FERNHILL, "paper")!, "Paper"));
    expect(text).not.toContain("Fernhill");
    expect(text).not.toContain("logo");
    expect(text).not.toContain("ten_");
  });

  it("turns a font stack into families, and refuses a stack that could break out", () => {
    expect(familiesOf("'Open Sans', Georgia, serif")).toEqual(["Open Sans", "Georgia", "serif"]);
    expect(familiesOf("x; } body {")).toBeNull();
  });
});
