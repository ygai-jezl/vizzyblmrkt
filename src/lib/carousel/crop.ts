import type { Mark } from "./draw/paint";
import { SLIDE_SIZE, type Area, type Cover, type Cut } from "./types";

/**
 * One part of a picture on a slide: how large it comes out, and the ring round the thing to look
 * at. A picture may run off the slide on purpose. A ring never does.
 */

/** A picture a slide can show, opened and measured. */
export interface Picture {
  /** A PNG, JPEG or WebP. */
  image: Uint8Array;
  /** In its own pixels, the right way up. */
  width: number;
  height: number;
  /** How many of its pixels across make one of the page's: 2 for a picture of most laptops and phones. */
  density: number;
  /** Nothing said how sharp its screen was, so `density` comes from its size alone. */
  guessed?: boolean;
  /** What it shows, in the brand's words. */
  shows?: string;
  /** Its names and numbers are made up. */
  madeUp?: boolean;
  /** What no slide may show of it. */
  covers?: readonly Area[];
}

/** When nothing says how sharp a picture's screen was, its size has to tell: a phone's is about 390 across, whatever its pixels, and a computer's about 1,440. */
export function densityOf({ width, height }: { width: number; height: number }): number {
  const phone = width <= 1440 && height > width * 1.7 && height < width * 2.4;
  return Math.max(1, Math.round(width / (phone ? 390 : 1440)));
}

/** Opens one of the brand's pictures by its id. Null when it's gone. */
export type OpenPicture = (id: string) => Promise<Picture | null>;

/** The same pictures with what the carousel covers on them. Whoever lays a slide out opens its pictures this way, so nothing covered is ever drawn. */
export const openCovered =
  (open: OpenPicture, { covers = [] }: { covers?: readonly Cover[] }): OpenPicture =>
  async (id) => {
    const picture = await open(id);
    return picture && { ...picture, covers: covers.filter((cover) => cover.picture === id) };
  };

/** What a slide's pictures show: what its author wrote, else what Brand says about each of them. */
export const altOf = (slide: { alt?: string }, pictures: ReadonlyMap<string, Picture>): string =>
  slide.alt || [...pictures.values()].flatMap(({ shows }) => (shows ? [shows.replace(/[.\s]*$/, ".")] : [])).join(" ");

/** A cut kept inside its picture. */
export interface OpenCut {
  picture: Picture;
  part: Area;
  ring: Area | null;
  fade: boolean;
  side?: Cut["side"];
  whole?: true;
  /** The part's size as the page showed it. */
  width: number;
  height: number;
}

type PictureMark = Extract<Mark, { kind: "picture" }>;
type RingMark = Extract<Mark, { kind: "ring" }>;
export interface PlacedCut {
  picture: PictureMark;
  ring: RingMark | null;
  bottom: number;
}

/** From the ring to what it goes round. */
const PAD = 8;
/** The nearest a ring comes to the edge of the slide. */
const CLEAR = 24;
/** What is round a ring that reaches a picture's edge, before the slide's own. */
export const ROUND_RING = PAD + CLEAR;
/** What a covered name looks like: a plain grey that reads as left out on purpose, on a light screen and a dark one. */
const COVER = "#a9afbb";

const overlap = (a: Area, b: Area): Area | null => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const [width, height] = [Math.min(a.x + a.width, b.x + b.width) - x, Math.min(a.y + a.height, b.y + b.height) - y];
  return width > 0 && height > 0 ? { x, y, width, height } : null;
};

/** Null when the picture holds none of the cut, as when a smaller one took its place. */
export function openCut(cut: Cut, picture: Picture): OpenCut | null {
  const part = overlap(cut.area, { x: 0, y: 0, width: picture.width, height: picture.height });
  if (!part) return null;
  return {
    picture,
    part,
    ring: cut.ring ? overlap(cut.ring, part) : null,
    fade: cut.fade ?? false,
    ...(cut.side ? { side: cut.side } : {}),
    ...(cut.whole ? { whole: true } : {}),
    width: part.width / picture.density,
    height: part.height / picture.density,
  };
}

/**
 * The cut with its top left corner at `x` and `y`. It may run past the bottom of the slide. When
 * its ring would go too, it starts lower down the picture; and a ring too wide or too tall for the
 * slide makes the whole cut smaller.
 */
export function placeCut(cut: OpenCut, x: number, y: number, zoom: number, look: { radius: number; shadow?: number; ring: string }): PlacedCut {
  const { picture, part, ring } = cut;
  const { width: W, height: H } = SLIDE_SIZE;
  let scale = zoom / picture.density;
  let from = 0;
  if (ring) {
    const across = ring.x - part.x + ring.width;
    scale = Math.min(scale, (W - CLEAR - PAD - x) / across, (H - CLEAR - 2 * PAD - y) / ring.height);
    // Rounded so that the ring ends inside, never a pixel past.
    from = Math.max(0, Math.ceil(ring.y - part.y + ring.height - (H - CLEAR - PAD - y) / scale));
  }
  const width = part.width * scale;
  const height = (part.height - from) * scale;
  const shown = { ...part, y: part.y + from, height: part.height - from };
  // Larger all round, because a picture made larger or smaller blurs, and what's under a cover would show along its edge.
  const more = 2 * scale + 2;
  const covers = (picture.covers ?? []).flatMap((cover) => {
    const seen = overlap(cover, shown);
    return seen ? [{ x: x + (seen.x - shown.x) * scale - more, y: y + (seen.y - shown.y) * scale - more, width: seen.width * scale + 2 * more, height: seen.height * scale + 2 * more, color: COVER }] : [];
  });
  return {
    picture: {
      kind: "picture",
      image: picture.image,
      cut: { left: shown.x, top: shown.y, width: shown.width, height: shown.height },
      x,
      y,
      width,
      height,
      radius: look.radius,
      ...(look.shadow ? { shadow: look.shadow } : {}),
      ...(cut.fade ? { fade: true } : {}),
      ...(covers.length ? { covers } : {}),
      // Square where it meets the edge of the slide, as if it went on behind it.
      ...(x + width >= W - 1 || y + height >= H - 1 ? { runsOff: { right: x + width >= W - 1, bottom: y + height >= H - 1 } } : {}),
    },
    ring: ring && {
      kind: "ring",
      x: x + (ring.x - part.x) * scale - PAD,
      y: y + (ring.y - part.y - from) * scale - PAD,
      width: ring.width * scale + 2 * PAD,
      height: ring.height * scale + 2 * PAD,
      color: look.ring,
    },
    bottom: y + height,
  };
}
