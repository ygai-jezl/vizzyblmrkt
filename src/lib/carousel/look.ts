import { luminance, rgb } from "@/lib/content/imageStyle/render/templates/shared";
import { contrastBetween, mixHex } from "@/lib/raise/docs/theme";
import type { PaletteColor } from "@/lib/types/tenant";

/** A slide's colours, worked out from the brand's palette and the accent its images already use. */
export interface Look {
  /** Behind everything. */
  ground: string;
  /** Headlines and numbers. */
  ink: string;
  /** The line under a headline. */
  soft: string;
  /** Small words. */
  dim: string;
  /** Thin lines, and a bar with nothing in it. */
  rule: string;
  /** Rings, dots, and the ask on the last slide. */
  accent: string;
  /** A headline's marked words and the rest of it. A black and white brand's marked words keep the ink, and the rest steps back. */
  headline: { marked: string; rest: string };
  /** The stripes on a bar that is still being counted. */
  stripe: string;
  /** A faint grid, on a plain black, white or grey ground. A ground in the brand's colour stays clean. */
  dots?: { color: string; opacity: number };
  glow?: { color: string; opacity: number };
  /** How dark the shadow under a picture is, from 0 to 1. */
  shadow: number;
}
export type Tone = "dark" | "light";

const HEX = /^#[0-9a-f]{6}$/i;
/** How far apart a colour's red, green and blue are: 0 for a grey. */
const strength = (hex: string) => Math.max(...rgb(hex)) - Math.min(...rgb(hex));
/** The strongest a light ground may be: a cream or a pale pink, never a bright yellow. Above it, a colour can stand out from the words round it. */
const TINT = 60;
/** Up to here a colour reads as black, white or grey. */
const PLAIN = 12;
/** The brand's most likely accent: its first strong colour, or its first with any colour in it. The near blacks many sites use have a hint of blue, and are no accent. */
export function firstAccent(palette: PaletteColor[]): string | null {
  const colors = palette.map((color) => color.hex).filter((hex) => HEX.test(hex));
  return colors.find((hex) => strength(hex) > TINT) ?? colors.find((hex) => strength(hex) > PLAIN) ?? null;
}

export function lookFor(brand: { palette: PaletteColor[]; accent: string }, tone: Tone): Look {
  const colors = brand.palette.filter((c) => HEX.test(c.hex));
  const byLight = [...colors].sort((a, b) => luminance(a.hex) - luminance(b.hex)).map((c) => c.hex);
  const dark = tone === "dark";

  let ground: string | undefined;
  let ink: string | undefined;
  if (dark) {
    ground = byLight.find((hex) => luminance(hex) < 0.05);
    ink = [...byLight].reverse().find((hex) => luminance(hex) >= 0.85);
  } else {
    // White is left out: a screen's own white would run into it.
    const pale = (c: PaletteColor) => luminance(c.hex) >= 0.6 && luminance(c.hex) <= 0.93 && strength(c.hex) <= TINT;
    ground = (colors.find((c) => c.role?.toLowerCase() === "background" && pale(c)) ?? colors.find(pale))?.hex;
    ink = byLight.find((hex) => contrastBetween(hex, ground ?? PAPER) >= 7);
  }
  ground ??= dark ? BLACK : PAPER;
  ink ??= dark ? "#ffffff" : BLACK;

  const accent = readable(brand.accent, ground);
  const soft = faded(ink, ground, 7.5);
  // Some inks are only just dark enough themselves. The words that step back from one still have to be seen to.
  const back = faded(ink, ground, Math.max(4.5, Math.min(7.5, contrastBetween(ink, ground) / 1.7)));
  return {
    ground,
    ink,
    soft,
    dim: faded(ink, ground, 4.6),
    rule: faded(ink, ground, 1.35),
    accent,
    // An accent that is as good as the ink, as when a brand's one dark blue is both, would mark nothing.
    headline: strength(accent) > PLAIN && contrastBetween(accent, ink) >= 1.5 ? { marked: accent, rest: ink } : { marked: ink, rest: back },
    stripe: mixHex(ink, ground, 0.22),
    ...(strength(ground) <= PLAIN ? { dots: dark ? { color: "#ffffff", opacity: 0.05 } : { color: "#000000", opacity: 0.07 } } : {}),
    ...(dark ? { glow: { color: accent, opacity: 0.13 } } : {}),
    shadow: dark ? 0.55 : 0.22,
  };
}

const BLACK = "#0b0b0c";
const PAPER = "#e8e5e0";

/** The ink moved towards the ground until its contrast is down to `wanted`. */
function faded(ink: string, ground: string, wanted: number): string {
  let [near, far] = [0, 1];
  for (let i = 0; i < 12; i++) {
    const middle = (near + far) / 2;
    if (contrastBetween(mixHex(ink, ground, middle), ground) >= wanted) near = middle;
    else far = middle;
  }
  return near === 0 ? ink : mixHex(ink, ground, near);
}

/** The accent, made lighter or darker only as far as it takes to read on the ground. */
function readable(accent: string, ground: string): string {
  const step = luminance(ground) < 0.18 ? 0.01 : -0.01;
  const [hue, saturation, lightness] = toHsl(accent);
  // A black with a hint of blue is still a black. Made lighter with its hint, it would turn violet.
  const kept = strength(accent) > PLAIN ? saturation : 0;
  let color = accent;
  for (let l = lightness; contrastBetween(color, ground) < 4.5 && l >= 0 && l <= 1; l += step) color = fromHsl(hue, kept, l);
  return color;
}

/** Hue in sixths of the way round, saturation and lightness from 0 to 1. */
function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number];
  const [low, high] = [Math.min(r, g, b), Math.max(r, g, b)];
  const [spread, lightness] = [high - low, (high + low) / 2];
  if (spread === 0) return [0, 0, lightness];
  const hue = high === r ? (g - b) / spread : high === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return [(hue + 6) % 6, spread / (1 - Math.abs(2 * lightness - 1)), lightness];
}

function fromHsl(hue: number, saturation: number, lightness: number): string {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number) => {
    const at = (offset + hue * 2) % 12;
    return Math.round(255 * (lightness - reach * Math.max(-1, Math.min(at - 3, 9 - at, 1))));
  };
  return `#${[0, 8, 4].map((offset) => channel(offset).toString(16).padStart(2, "0")).join("")}`;
}
