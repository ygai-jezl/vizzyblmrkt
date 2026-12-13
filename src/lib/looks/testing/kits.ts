import type { ThemeInput } from "@/lib/raise/docs/theme";

/**
 * Made-up brand kits for the look tests: Fernhill Plants (a plant shop, dark green, Fraunces
 * headings and an uploaded font) and Tallyline (a software brand, bright blue, no fonts or logo).
 */

export const FERNHILL: ThemeInput = {
  tenantId: "ten_fernhill",
  brandName: "Fernhill Plants",
  brandKit: { palette: [{ hex: "#2F5D46", role: "primary", name: "Fern" }, { hex: "#8DB17A", role: "accent", name: "Leaf" }], fonts: [] } as never,
  brandTypography: { styles: [{ role: "heading", fontFamily: "Fraunces" }, { role: "body", fontFamily: "Inter" }] } as never,
  logo: { filename: "logo.png" },
  fonts: [{ family: "Fraunces", filename: "fraunces.woff2" }],
};

export const TALLYLINE: ThemeInput = {
  tenantId: "ten_tallyline",
  brandName: "Tallyline",
  brandKit: { palette: [{ hex: "#3B82F6", role: "primary", name: "Blue" }], fonts: ["Inter"] } as never,
  brandTypography: null,
  logo: null,
  fonts: [],
};

/** A kit with another main colour. */
export function withColour(kit: ThemeInput, hex: string): ThemeInput {
  return { ...kit, brandKit: { palette: [{ hex, role: "primary", name: "Main" }], fonts: [] } as never };
}

/** Each kit with a light and a dark main colour, then colours that are hard to read on or under. */
export const HARD_COLOURS = ["#FFE14D", "#2E9E44", "#1B2A4A", "#FF0000", "#FFFFFF", "#000000", "#C8E0B4", "#0B1F3A"] as const;
export const KITS: Array<[string, ThemeInput]> = [
  ["Fernhill Plants", FERNHILL],
  ["Fernhill Plants, light", withColour(FERNHILL, "#C8E0B4")],
  ["Tallyline", TALLYLINE],
  ["Tallyline, dark", withColour(TALLYLINE, "#0B1F3A")],
  ...HARD_COLOURS.map((hex): [string, ThemeInput] => [`Tallyline in ${hex}`, withColour(TALLYLINE, hex)]),
];
