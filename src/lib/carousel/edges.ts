import type { Side } from "./boxes";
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

/** The box with each of `sides` in the nearest gap. A side with none near stays where it is, as in a photo. */
export function cleanEdges(area: Area, greys: Greys, picture: { width: number; height: number }, sides: readonly Side[] = ["top", "bottom", "left", "right"]): Area {
  const scale = greys.width / picture.width;
  const reach = Math.round(REACH * densityOf(picture) * scale);
  const at = {
    left: Math.round(area.x * scale),
    top: Math.round(area.y * scale),
    right: Math.round((area.x + area.width) * scale),
    bottom: Math.round((area.y + area.height) * scale),
  };
  const start = { ...at };
  // Twice, so that each side is judged by where the others ended up.
  for (let pass = 0; pass < 2; pass++) {
    for (const side of sides) {
      const upright = side === "left" || side === "right";
      const [from, to] = upright ? [at.top, at.bottom] : [at.left, at.right];
      const [least, most] = side === "left" ? [0, at.right - 1] : side === "top" ? [0, at.bottom - 1] : side === "right" ? [at.left + 1, greys.width] : [at.top + 1, greys.height];
      at[side] = cleanest(greys, upright, start[side], reach, [least, most], [from, to]);
    }
  }
  const back = (side: Side, whole: number, was: number) => (at[side] === start[side] ? was : Math.min(whole, Math.round(at[side] / scale)));
  const [left, top] = [back("left", picture.width, area.x), back("top", picture.height, area.y)];
  const [right, bottom] = [back("right", picture.width, area.x + area.width), back("bottom", picture.height, area.y + area.height)];
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/** Whether one of the sides runs through something it could have missed by moving a little. In a photo nothing could, so it never does. */
export function cutsThrough(area: Area, greys: Greys, picture: { width: number; height: number }, sides: readonly Side[]): boolean {
  const clean = cleanEdges(area, greys, picture, sides);
  const scale = greys.width / picture.width;
  const [left, top, right, bottom] = [area.x, area.y, area.x + area.width, area.y + area.height].map((n) => Math.round(n * scale)) as [number, number, number, number];
  const moved = { left: clean.x !== area.x, top: clean.y !== area.y, right: clean.x + clean.width !== area.x + area.width, bottom: clean.y + clean.height !== area.y + area.height };
  const line = { left, top, right, bottom };
  return sides.some((side) => {
    if (!moved[side]) return false;
    const upright = side === "left" || side === "right";
    const runsInto = (beside: number) => crossed(greys, upright, line[side] + beside, upright ? [top, bottom] : [left, right]) > CLEAN;
    const near = Array.from({ length: BESIDE }, (_, i) => i + 1);
    // Between two letters it crosses nothing, and still leaves half a word.
    return runsInto(0) || (near.some((n) => runsInto(-n)) && near.some(runsInto));
  });
}

/** The nearest gap to `at`, or `at` itself when there is none. */
function cleanest(greys: Greys, upright: boolean, at: number, reach: number, [least, most]: [number, number], along: [number, number]): number {
  const known = new Map<number, number>();
  const crossedAt = (line: number) => known.get(line) ?? (known.set(line, crossed(greys, upright, line, along)), known.get(line)!);
  /** The most that a line or those right beside it run into. */
  const near = (line: number) => {
    let most = 0;
    for (let beside = line - BESIDE; beside <= line + BESIDE; beside++) most = Math.max(most, crossedAt(beside));
    return most;
  };
  let [pick, best] = [at, Infinity];
  for (let far = 0; far <= reach; far++) {
    for (const line of far ? [at - far, at + far] : [at]) {
      if (line < least || line > most) continue;
      const [gap, thin] = [near(line), crossedAt(line)];
      // With no real gap in reach, between two letters is still better than through one.
      const score = gap <= CLEAN ? gap * CROSSED + far : thin <= CLEAN ? THIN + thin * CROSSED + far : Infinity;
      if (score < best) [best, pick] = [score, line];
    }
  }
  return pick;
}
/** More than any real gap can be worth. */
const THIN = 1_000;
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
