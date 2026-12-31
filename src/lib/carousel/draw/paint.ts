import sharp, { type OverlayOptions } from "sharp";
import type { SlideFont } from "./fonts";
import { openImage } from "./images";

/**
 * Draws one slide from a list of marks whose places are already worked out. sharp paints all of
 * it: the shapes and words as SVG, and each screen cut and scaled straight from its own file. No
 * browser, and no font is looked up by name (see fonts.ts).
 */

export interface Slide {
  /** In slide pixels, which every place and size below uses too. */
  width: number;
  height: number;
  ground: string;
  /** A faint grid of dots over the ground. */
  dots?: { color: string; opacity: number };
  /** In the order they are painted. Glows and shadows always lie under everything else. */
  marks: Mark[];
}

export type Mark =
  | { kind: "glow"; x: number; y: number; radius: number; color: string; opacity: number }
  | { kind: "box"; x: number; y: number; width: number; height: number; radius?: number; fill: string; line?: { color: string; width: number } }
  | Picture
  | { kind: "ring"; x: number; y: number; width: number; height: number; color: string }
  /** One bar of a chart, round at the top. Stripes say it is still being counted. */
  | { kind: "bar"; x: number; y: number; width: number; height: number; fill: string; stripe?: string }
  | {
      kind: "words";
      /** Which of the slide's fonts, by the name it was handed over with. */
      font: string;
      size: number;
      /** The start of the line, its middle or its end, as `anchor` says. */
      x: number;
      baseline: number;
      anchor?: "start" | "middle" | "end";
      tracking?: number;
      pieces: { text: string; color: string }[];
    };

interface Picture {
  kind: "picture";
  /** A PNG, JPEG or WebP. */
  image: Uint8Array;
  /** The part to show, in the image's own pixels the right way up. All of it when left out. */
  cut?: { left: number; top: number; width: number; height: number };
  /** Where that part goes. What runs past an edge of the slide is cut off. */
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  /** How dark its shadow is, from 0 to 1. */
  shadow?: number;
  /** Fades out towards the bottom. */
  fade?: boolean;
  /** The sides where it meets the slide's edge: square there, as if it went on behind it. */
  runsOff?: { right: boolean; bottom: boolean };
}

/** The most a slide's words may take, written out as shapes. The fullest slide takes about 600,000 characters, and 2 million with a headline that looks like chalk. */
const MAX_SHAPES = 8_000_000;

// The server has about one core, shared with everyone it is answering: one thread a picture, and
// nothing kept from one picture to the next.
sharp.concurrency(1);
sharp.cache(false);

/** The slide as a PNG, at twice its size unless `scale` says otherwise. */
export async function paintSlide(slide: Slide, fonts: Record<string, SlideFont>, scale = 2): Promise<Buffer> {
  const layers: OverlayOptions[] = [];
  let shapes: string[] = slide.dots ? [dots(slide, slide.dots)] : [];
  let written = 0;
  const finishShapes = () => {
    if (shapes.length) layers.push({ input: svg(slide, scale, shapes.join("")), left: 0, top: 0 });
    shapes = [];
  };
  for (const mark of slide.marks) {
    if (mark.kind === "picture") {
      finishShapes();
      const layer = await picture(mark, slide, scale);
      if (layer) layers.push(layer);
    } else if (mark.kind === "ring") {
      finishShapes();
      const glow = await ringGlow(mark, slide, scale);
      if (glow) layers.push(glow);
      shapes.push(ringLine(mark));
    } else if (mark.kind === "box") shapes.push(box(mark));
    else if (mark.kind === "bar") shapes.push(bar(mark));
    else if (mark.kind === "words") {
      const line = words(mark, fonts);
      if ((written += line.length) > MAX_SHAPES) throw new Error("This slide's letters are too detailed to draw.");
      shapes.push(line);
    }
  }
  finishShapes();
  return sharp(await ground(slide, scale)).composite(layers).removeAlpha().png({ compressionLevel: 6 }).toBuffer();
}

// ── each kind of mark ──────────────────────────────────────────────────────────────────────────

/** Colours go into SVG, so nothing but a colour gets through. */
function color(value: string): string {
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) throw new Error("A slide's colours are written like #1f3b2d.");
  return value;
}

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** SVG for the whole slide, or for one area of it. */
function svg(slide: Slide, scale: number, body: string, area: Area = { x: 0, y: 0, width: slide.width, height: slide.height }): Buffer {
  const { x, y, width, height } = area;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * scale)}" height="${Math.round(height * scale)}" viewBox="${x} ${y} ${width} ${height}" preserveAspectRatio="none">${body}</svg>`,
  );
}

/**
 * Blurred things, drawn at half size and then enlarged: they look the same, and blurring them at
 * full size took most of the time a slide does. In two goes, because sharp enlarges an SVG by
 * drawing it again at the larger size.
 */
async function soft(slide: Slide, scale: number, body: string, area?: Area): Promise<Buffer> {
  const small = await sharp(svg(slide, 0.5, body, area)).png({ compressionLevel: 1 }).toBuffer();
  const { width, height } = area ?? slide;
  return sharp(small)
    .resize(Math.round(width * scale), Math.round(height * scale), { fit: "fill" })
    .png({ compressionLevel: 1 })
    .toBuffer();
}

/** The ground, with every glow and shadow on it. */
function ground(slide: Slide, scale: number): Promise<Buffer> {
  const lights = slide.marks.map((m, i) => {
    if (m.kind === "glow") {
      return (
        `<radialGradient id="g${i}"><stop offset="0" stop-color="${color(m.color)}" stop-opacity="${m.opacity}"/><stop offset=".62" stop-color="${color(m.color)}" stop-opacity="0"/></radialGradient>` +
        `<circle cx="${m.x}" cy="${m.y}" r="${m.radius}" fill="url(#g${i})"/>`
      );
    }
    if (m.kind === "picture" && m.shadow) {
      return `<rect x="${m.x}" y="${m.y + 40}" width="${m.width}" height="${m.height}" rx="${m.radius}" fill="#000" fill-opacity="${m.shadow}" filter="url(#shadow)"/>`;
    }
    return "";
  });
  return soft(
    slide,
    scale,
    // It reaches as far as the slide does and a little more: as a share of a small picture it would stop short, in a hard line.
    `<filter id="shadow" filterUnits="userSpaceOnUse" x="-120" y="-120" width="${slide.width + 240}" height="${slide.height + 240}"><feGaussianBlur stdDeviation="36"/></filter>` +
      `<rect width="100%" height="100%" fill="${color(slide.ground)}"/>${lights.join("")}`,
  );
}

function dots(slide: Slide, { color: c, opacity }: { color: string; opacity: number }): string {
  return (
    `<pattern id="dots" width="36" height="36" patternUnits="userSpaceOnUse"><circle cx="18" cy="18" r="1.2" fill="${color(c)}" fill-opacity="${opacity}"/></pattern>` +
    `<rect width="${slide.width}" height="${slide.height}" fill="url(#dots)"/>`
  );
}

function box(m: Extract<Mark, { kind: "box" }>): string {
  const line = m.line ? ` stroke="${color(m.line.color)}" stroke-width="${m.line.width}"` : "";
  return `<rect x="${m.x}" y="${m.y}" width="${m.width}" height="${m.height}" rx="${m.radius ?? 0}" fill="${color(m.fill)}"${line}/>`;
}

function bar({ x, y, width, height, fill, stripe }: Extract<Mark, { kind: "bar" }>): string {
  const r = Math.min(6, height, width / 2);
  const shape = `M${x} ${y + height}V${y + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${y + height}Z`;
  if (!stripe) return `<path fill="${color(fill)}" d="${shape}"/>`;
  const id = `stripes${color(fill)}${color(stripe)}`.replaceAll("#", "-");
  return (
    `<pattern id="${id}" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="12" height="12" fill="${fill}"/><rect width="6" height="12" fill="${stripe}"/></pattern>` +
    `<path fill="url(#${id})" d="${shape}"/>`
  );
}

type Ring = Extract<Mark, { kind: "ring" }>;

const ringBox = (m: Ring, grow: number, radius: number) =>
  `x="${m.x - grow}" y="${m.y - grow}" width="${m.width + 2 * grow}" height="${m.height + 2 * grow}" rx="${radius}"`;

/** The line round the part to look at. */
function ringLine(m: Ring): string {
  return `<rect ${ringBox(m, 0, 13)} fill="none" stroke="${color(m.color)}" stroke-width="4"/>`;
}

/** The ring's glow. It only spreads outwards, so what the ring holds stays as it is. */
async function ringGlow(m: Ring, slide: Slide, scale: number): Promise<OverlayOptions | null> {
  // Far enough out for the glow to have faded, and on whole pixels so the enlarged picture lands where it should.
  const reach = 64;
  const x = Math.max(0, Math.floor(m.x - reach));
  const y = Math.max(0, Math.floor(m.y - reach));
  const area = { x, y, width: Math.min(slide.width, Math.ceil(m.x + m.width + reach)) - x, height: Math.min(slide.height, Math.ceil(m.y + m.height + reach)) - y };
  if (area.width <= 0 || area.height <= 0) return null; // it is past the edge
  const c = color(m.color);
  const body =
    `<mask id="outside" maskUnits="userSpaceOnUse" x="0" y="0" width="${slide.width}" height="${slide.height}"><rect width="${slide.width}" height="${slide.height}" fill="#fff"/><rect ${ringBox(m, 0, 13)} fill="#000"/></mask>` +
    `<filter id="blur" filterUnits="userSpaceOnUse" ${ringBox(m, reach, 0)}><feGaussianBlur stdDeviation="15"/></filter>` +
    `<g mask="url(#outside)"><rect ${ringBox(m, 0, 13)} fill="none" stroke="${c}" stroke-width="26" stroke-opacity=".85" filter="url(#blur)"/><rect ${ringBox(m, 6, 18)} fill="${c}" fill-opacity=".2"/></g>`;
  return { input: await soft(slide, scale, body, area), left: Math.round(x * scale), top: Math.round(y * scale) };
}

function words(m: Extract<Mark, { kind: "words" }>, fonts: Record<string, SlideFont>): string {
  const font = fonts[m.font];
  if (!font) throw new Error(`This slide has no ${m.font} font.`);
  const texts = m.pieces.map((p) => p.text);
  // Piece by piece, as they are drawn: an accent at the start of one can't join the letter before it.
  const missing = [...new Set(texts.flatMap((text) => font.missing(text)))];
  if (missing.length) throw new Error(`The ${m.font} font can't draw ${missing.join(" ")}`);
  const width = font.width(texts.join(""), m.size, m.tracking);
  const x = m.anchor === "end" ? m.x - width : m.anchor === "middle" ? m.x - width / 2 : m.x;
  const paths = font.paths(texts, m.size, x, m.baseline, m.tracking);
  return paths.map((d, i) => `<path fill="${color(m.pieces[i]!.color)}" d="${d}"/>`).join("");
}

async function picture(m: Picture, slide: Slide, scale: number): Promise<OverlayOptions | null> {
  const px = (n: number) => Math.round(n * scale);
  const [left, top, full] = [px(m.x), px(m.y), { width: px(m.width), height: px(m.height) }];
  // What of it is on the slide, from its own corner.
  const from = { left: Math.max(0, -left), top: Math.max(0, -top) };
  const width = Math.min(full.width, px(slide.width) - left) - from.left;
  const height = Math.min(full.height, px(slide.height) - top) - from.top;
  if (width <= 0 || height <= 0) return null;

  const round = m.radius * scale;
  const fade = `<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset=".1" stop-color="#fff"/><stop offset=".95" stop-color="#fff" stop-opacity="0"/></linearGradient>`;
  const mask =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${from.left} ${from.top} ${width} ${height}">${m.fade ? fade : ""}` +
    `<rect width="${full.width + (m.runsOff?.right ? round : 0)}" height="${full.height + (m.runsOff?.bottom ? round : 0)}" rx="${round}" fill="${m.fade ? "url(#fade)" : "#fff"}"/></svg>`;
  const whole = await openImage(m.image);
  const input = await (m.cut ? whole.extract(m.cut) : whole)
    .resize(full.width, full.height, { fit: "fill" })
    .extract({ ...from, width, height })
    .composite([{ input: Buffer.from(mask), blend: "dest-in" }])
    .png({ compressionLevel: 1 })
    .toBuffer();
  return { input, left: left + from.left, top: top + from.top };
}
