import sharp from "sharp";
import { rgb } from "@/lib/content/imageStyle/render/templates/shared";
import { contrastBetween } from "@/lib/raise/docs/theme";
import type { Logo } from "./layout";
import type { Look } from "./look";

/**
 * A brand's logo made ready for a slide's ground. Most brands have one file, made for a white
 * page, and a black one would vanish on a dark slide. So a logo that shows up is used as it is,
 * one in a single colour is drawn in the colour of the words, and any other stands on a plate.
 */

/** A slide shows one at most 420 by 158, drawn at twice its size. */
const LARGEST = { width: 900, height: 400 };
/** The least contrast at which a shape can be made out. */
const SHOWS = 2;
/** How much of a logo has to show. */
const ENOUGH = 0.8;
/** Colours no further apart than this, of 255, are one colour. */
const SAME = 40;
const WHITE = "#ffffff";
const NEAR_BLACK = "#17171a";

/** Null when the file can't be opened, or has nothing in it. The slide then gives the brand's name alone. */
export async function logoOn(file: Uint8Array, look: Pick<Look, "ground" | "ink">): Promise<Logo | null> {
  try {
    const whole = await sharp(file, { limitInputPixels: 50_000_000 })
      .autoOrient()
      .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
      .toColorspace("srgb")
      .ensureAlpha()
      .png()
      .toBuffer();
    // Without its empty margins, whether they are see-through or a plain colour.
    const trimmed = await sharp(whole).trim({ threshold: 12 }).toBuffer().catch(() => whole);
    const { data: image, info } = await sharp(trimmed)
      .resize({ ...LARGEST, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true });
    const logo: Logo = { image, width: info.width, height: info.height };

    const colors = await colorsOf(image);
    if (!colors.length) return null;
    const shows = (ground: string) => sum(colors.filter((c) => contrastBetween(c.hex, ground) >= SHOWS));
    const background = await backgroundOf(whole);
    if (background) return contrastBetween(background, look.ground) < 1.05 ? logo : { ...logo, plate: background };
    if (shows(look.ground) >= ENOUGH) return logo;
    if (inOneColor(colors)) return { ...logo, image: await redrawn(image, look.ink) };
    return { ...logo, plate: shows(WHITE) >= shows(NEAR_BLACK) ? WHITE : NEAR_BLACK };
  } catch {
    return null;
  }
}

/** A small copy's pixels, as red, green, blue and how solid each is. */
const pixels = async (image: Uint8Array) =>
  sharp(image).resize({ width: 240, height: 240, fit: "inside", withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });

/** The colour a logo's file has behind it, or null when it is see-through there or the corners differ. */
async function backgroundOf(image: Uint8Array): Promise<string | null> {
  const { data, info } = await pixels(image);
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  const corners = [at(0, 0), at(info.width - 1, 0), at(0, info.height - 1), at(info.width - 1, info.height - 1)];
  if (corners.some((c) => c[3]! < 250 || c.some((v, i) => Math.abs(v - corners[0]![i]!) > 12))) return null;
  return hex(corners[0]!);
}

interface Share {
  hex: string;
  /** How much of the logo's solid part it is, from 0 to 1. */
  share: number;
}
const sum = (colors: Share[]) => colors.reduce((total, c) => total + c.share, 0);

/** The colours in it, to the nearest step of 8, without what is mostly see-through. */
async function colorsOf(image: Uint8Array): Promise<Share[]> {
  const { data } = await pixels(image);
  const counts = new Map<string, number>();
  let solid = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    solid++;
    const color = hex([data[i]!, data[i + 1]!, data[i + 2]!].map((v) => Math.min(255, Math.round(v / 8) * 8)));
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  return [...counts].map(([color, count]) => ({ hex: color, share: count / solid }));
}

/** Whether nearly all of it is about the same colour. The edges of letters are always a mix. */
function inOneColor(colors: Share[]): boolean {
  const main = colors.reduce((a, b) => (b.share > a.share ? b : a));
  return sum(colors.filter((c) => rgb(c.hex).every((v, i) => Math.abs(v - rgb(main.hex)[i]!) <= SAME))) >= 0.95;
}

/** The same shape in another colour. */
async function redrawn(image: Uint8Array, color: string): Promise<Buffer> {
  const { width, height } = await sharp(image).metadata();
  return sharp(image)
    .composite([{ input: { create: { width, height, channels: 4, background: color } }, blend: "in" }])
    .png()
    .toBuffer();
}

const hex = ([r, g, b]: number[]) => `#${[r!, g!, b!].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
