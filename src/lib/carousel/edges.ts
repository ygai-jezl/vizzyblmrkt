import { moveBox, type Side } from "./boxes";
import { densityOf } from "./crop";
import type { Area } from "./types";

/**
 * Moves the edges of a rough box to the nearest gap, so a crop never cuts through a word, whoever
 * drew it: a person's hand or a model. It reads the picture's brightness alone, so it works the
 * same in a browser and on the server.
 */

/** A whole picture in greys, one byte a pixel, usually smaller than the picture itself. */
export interface Greys {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** How many pixels across the greys of a picture should be: two for each of the page's, which is enough to see the gap between two words. */
export const greysWidth = (picture: { width: number; height: number }): number => Math.max(1, Math.round((picture.width * Math.min(2, densityOf(picture))) / densityOf(picture)));

/** As far as an edge may move, in the page's own pixels. */
const REACH = 16;
/** A step in brightness this large is the edge of something. */
const STEP = 24;
/** How many of the greys on either side of a line have to be as clean: more than there are between two letters, and fewer than between two words. */
const BESIDE = 2;
/** Up to here a line only crosses something straight, such as the side of a card. */
const CLEAN = 2;

const SIDES: readonly Side[] = ["top", "bottom", "left", "right"];
const isUpright = (side: Side) => side === "left" || side === "right";

/** Where a box's sides are in the greys, and how far one may move there. */
function inGreys({ x, y, width, height }: Area, greys: Greys, picture: { width: number; height: number }) {
  const scale = greys.width / picture.width;
  const [left, top, right, bottom] = [x, y, x + width, y + height].map((n) => Math.round(n * scale)) as [number, number, number, number];
  return { scale, reach: Math.round(REACH * densityOf(picture) * scale), at: { left, top, right, bottom } };
}

/**
 * The box with each of `sides` in the nearest gap. A side with none near stays where it is, as in a
 * photo, and so does one at the picture's own edge. `outwards`: no side comes closer in, so a ring
 * still goes round all it went round.
 */
export function cleanEdges(area: Area, greys: Greys, picture: { width: number; height: number }, sides: readonly Side[] = SIDES, outwards = false): Area {
  const { scale, reach, at } = inGreys(area, greys, picture);
  const start = { ...at };
  // Twice, so that each side is judged by where the others ended up.
  for (let pass = 0; pass < 2; pass++) {
    for (const side of sides) {
      const upright = isUpright(side);
      const was = start[side];
      let [least, most] = side === "left" ? [0, at.right - 1] : side === "top" ? [0, at.bottom - 1] : side === "right" ? [at.left + 1, greys.width] : [at.top + 1, greys.height];
      if (outwards) [least, most] = side === "left" || side === "top" ? [least, was] : [was, most];
      at[side] = was + cleanest(greys, upright, [was], reach, [least - was, most - was], upright ? [at.top, at.bottom] : [at.left, at.right]);
    }
  }
  const back = (side: Side, whole: number, was: number) => (at[side] === start[side] ? was : Math.min(whole, Math.round(at[side] / scale)));
  const [left, top] = [back("left", picture.width, area.x), back("top", picture.height, area.y)];
  const [right, bottom] = [back("right", picture.width, area.x + area.width), back("bottom", picture.height, area.y + area.height)];
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/** The box moved as a whole to where its sides are in gaps, as far as they can be. It keeps its size, and a box at the picture's own edge stays there. */
export function cleanPlace(area: Area, greys: Greys, picture: { width: number; height: number }): Area {
  const { scale, reach, at } = inGreys(area, greys, picture);
  let [x, y] = [0, 0];
  // Twice, so that each way is judged by where the other ended up.
  for (let pass = 0; pass < 2; pass++) {
    if (at.left > 0 && at.right < greys.width) x = cleanest(greys, true, [at.left, at.right], reach, [-at.left, greys.width - at.right], [at.top + y, at.bottom + y]);
    if (at.top > 0 && at.bottom < greys.height) y = cleanest(greys, false, [at.top, at.bottom], reach, [-at.top, greys.height - at.bottom], [at.left + x, at.right + x]);
  }
  return moveBox(area, x / scale, y / scale, picture);
}

/** A side that runs through something: `could_miss` when a gap is near, and `no_gap` when none is, as in a photo. */
export type Crossing = "could_miss" | "no_gap";

/** The sides that run through something. */
export function crossings(area: Area, greys: Greys, picture: { width: number; height: number }): Partial<Record<Side, Crossing>> {
  const clean = cleanEdges(area, greys, picture);
  const moved = { left: clean.x !== area.x, top: clean.y !== area.y, right: clean.x + clean.width !== area.x + area.width, bottom: clean.y + clean.height !== area.y + area.height };
  const { at } = inGreys(area, greys, picture);
  const found: Partial<Record<Side, Crossing>> = {};
  for (const side of SIDES) {
    const upright = isUpright(side);
    const runsInto = (beside: number) => crossed(greys, upright, at[side] + beside, upright ? [at.top, at.bottom] : [at.left, at.right]) > CLEAN;
    const near = Array.from({ length: BESIDE }, (_, i) => i + 1);
    // Between two letters it crosses nothing, and still leaves half a word.
    if (runsInto(0) || (near.some((n) => runsInto(-n)) && near.some(runsInto))) found[side] = moved[side] ? "could_miss" : "no_gap";
  }
  return found;
}

/** How far to move `lines` together for the nearest gaps: 0 when there are none. `least` and `most` are the furthest they can go. */
function cleanest(greys: Greys, upright: boolean, lines: readonly number[], reach: number, [least, most]: [number, number], along: [number, number]): number {
  const known = new Map<number, number>();
  const crossedAt = (line: number) => known.get(line) ?? (known.set(line, crossed(greys, upright, line, along)), known.get(line)!);
  const end = upright ? greys.width : greys.height;
  /** The most that a line or those right beside it run into. Nothing is cut at the picture's own edge. */
  const near = (line: number) => {
    let most = 0;
    if (line > 0 && line < end) for (let beside = line - BESIDE; beside <= line + BESIDE; beside++) most = Math.max(most, crossedAt(beside));
    return most;
  };
  /** What it costs to cut there. With no real gap in reach, between two letters is still better than through one. */
  const cost = (line: number) => {
    const [gap, thin] = [near(line), crossedAt(line)];
    return gap <= CLEAN ? gap * CROSSED : thin <= CLEAN ? THIN + thin * CROSSED : THROUGH;
  };
  let [pick, best] = [0, Infinity];
  for (let far = 0; far <= reach; far++) {
    for (const by of far ? [-far, far] : [0]) {
      if (by < least || by > most) continue;
      const score = lines.reduce((sum, line) => sum + cost(line + by), far);
      if (score < best) [best, pick] = [score, by];
    }
  }
  return pick;
}
/** More than any real gap can cost. */
const THIN = 1_000;
/** More than all of a box's sides between two letters. */
const THROUGH = 10_000;
/** A clean line this many steps away is worth as much as one that crosses something once less. */
const CROSSED = 40;

/** How many things a line runs into: the steps in brightness along it. The picture's own edge runs into nothing. */
export function crossed({ data, width, height }: Greys, upright: boolean, line: number, [from, to]: [number, number]): number {
  if (line <= 0 || line >= (upright ? width : height)) return 0;
  let steps = 0;
  for (let i = Math.max(1, from); i < Math.min(to, upright ? height : width); i++) {
    const [here, before] = upright ? [i * width + line, (i - 1) * width + line] : [line * width + i, line * width + i - 1];
    if (Math.abs(data[here]! - data[before]!) > STEP) steps++;
  }
  return steps;
}
