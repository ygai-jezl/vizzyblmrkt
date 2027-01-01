import { crossed, type Greys } from "../edges";
import { densityOf } from "../crop";
import type { Area } from "../types";

/** Where a part of a picture can be cut and still look whole: between two columns, after a row, or where it has nothing more to show. In the picture's own pixels. Pure. */

/** Further from a line's own brightness than this, a pixel belongs to something. A thin rule between two rows is nearer. */
const SOMETHING = 50;
/** The steps in brightness a line may cross in this many of the page's pixels: the rules between rows. */
const RULES_EVERY = 30;
/** The least clear space between two columns, in the page's pixels. */
const COLUMN_GAP = 10;
/** The least to show of a part that is cut short. */
const LEAST = { width: 240, height: 60 };
/** What stays of the empty space at a part's foot, and the least there has to be to take any. */
const FOOT = { left: 14, from: 34 };
/** The least room round what is in a crop, in the page's pixels. */
const ROOM = 14;
/** As wide as this, one solid thing on a line is a bar or a button, never a line between two columns. */
const SOLID = 12;

interface Measured {
  greys: Greys;
  width: number;
  height: number;
  density: number;
}

const inGreys = ({ x, y, width, height }: Area, { greys, width: whole }: Measured) => {
  const scale = greys.width / whole;
  return { scale, left: Math.round(x * scale), top: Math.round(y * scale), right: Math.round((x + width) * scale), bottom: Math.round((y + height) * scale) };
};

/** How bright most of a line is, and how many of its pixels stand out from that. Thin rules don't. */
function readLine({ data, width }: Greys, upright: boolean, line: number, from: number, to: number): { ground: number; standing: number } {
  const at = (i: number) => (upright ? data[i * width + line]! : data[line * width + i]!);
  const seen = new Uint32Array(256);
  for (let i = from; i < to; i++) seen[at(i)]!++;
  let [ground, half] = [0, (to - from) / 2];
  while (ground < 255 && (half -= seen[ground]!) > 0) ground++;
  return { ground, standing: seen.reduce((sum, times, grey) => (Math.abs(grey - ground) > SOMETHING ? sum + times : sum), 0) };
}
const standing = (...line: Parameters<typeof readLine>): number => readLine(...line).standing;

/** The left side of a part that is too wide, as far as its widest clear gap. Null when it has none. `most` is in the page's pixels. */
export function leftSide(area: Area, most: number, picture: Measured): Area | null {
  const { scale, left, top, bottom } = inGreys(area, picture);
  const px = scale * picture.density;
  const [from, to] = [left + Math.round(LEAST.width * px), left + Math.round(most * px)];
  const inside: [number, number] = [top + Math.round(3 * px), bottom - Math.round(3 * px)];
  const rules = Math.max(2, 2 * Math.ceil((inside[1] - inside[0]) / (RULES_EVERY * px)));
  let [best, at, run] = [0, 0, 0];
  for (let line = from; line <= to; line++) {
    run = crossed(picture.greys, true, line, inside) <= rules && !standing(picture.greys, true, line, ...inside) ? run + 1 : 0;
    if (run > 0 && run >= best) [best, at] = [run, line - run / 2];
  }
  return best < COLUMN_GAP * px ? null : { ...area, width: Math.max(1, Math.round(at / scale) - area.x) };
}

/** The least of a right side that is worth showing by itself, in the page's pixels: a button or two, and not one number. */
const RIGHT = { holds: 110, shows: 210 };
/** What stands at the right side of a part that is too wide, when there is a clear gap before it and it is more than one small thing: the buttons at the end of a row, or of the first row that has any. Null when there is none. */
export function rightSide(area: Area, most: number, picture: Measured): Area | null {
  const { scale, left, top, right, bottom } = inGreys(area, picture);
  const px = scale * picture.density;
  const inside: [number, number] = [top + Math.round(3 * px), bottom - Math.round(3 * px)];
  const rules = Math.max(2, 2 * Math.ceil((inside[1] - inside[0]) / (RULES_EVERY * px)));
  const clear = (line: number) => crossed(picture.greys, true, line, inside) <= rules && !standing(picture.greys, true, line, ...inside);
  // The widest gap that leaves enough to its right, and where that gap starts.
  let [best, at, run] = [0, 0, 0];
  let line = right - Math.round(RIGHT.holds * px);
  const end = Math.max(left, right - Math.round(most * px));
  // Clear already here: what stands further right is too little.
  while (line >= end && clear(line)) line--;
  for (; line >= end; line--) {
    run = clear(line) ? run + 1 : 0;
    if (run > best) [best, at] = [run, line + run - 1];
  }
  if (best < COLUMN_GAP * px) return null;
  const from = Math.max(at - best + 1, Math.min(at - Math.round(ROOM * px), right - Math.round(RIGHT.shows * px)));
  if (right - from < RIGHT.shows * 0.95 * px) return null;
  // Its own border is no content, and neither is a rule between two rows.
  const [first, last] = [inside[0], inside[1]];
  const room = Math.round(ROOM * px);
  const busy = (row: number) => standing(picture.greys, false, row, at, right - Math.round(3 * px)) > 0;
  let start = first;
  while (start < last && !busy(start)) start++;
  let [foot, empty] = [start, 0];
  for (let row = start; row < last && empty <= room; row++) [foot, empty] = busy(row) ? [row + 1, 0] : [foot, empty + 1];
  const [x, y] = [Math.round(from / scale), Math.max(area.y, Math.round((start - room) / scale))];
  return { x, y, width: area.x + area.width - x, height: Math.min(area.y + area.height, Math.round((foot + room) / scale)) - y };
}

/** The left side of a part that has no clear gap, as where one long line goes across all of it: cut where the fewest lines go on. */
export function roughSide(area: Area, most: number, picture: Measured): Area {
  const { scale, left, top, bottom } = inGreys(area, picture);
  const px = scale * picture.density;
  const to = Math.min(picture.greys.width, left + Math.round(most * px));
  let [at, least] = [to, Infinity];
  for (let line = to; line >= left + most * px * 0.75; line--) {
    const through = standing(picture.greys, true, line, top, bottom);
    if (through < least) [at, least] = [line, through];
  }
  return { ...area, width: Math.max(1, Math.round(at / scale) - area.x) };
}

/** Two words of a line are no further apart than this, in the page's pixels. */
const WORD_GAP = 9;
/** Words have at least as many lines of pixels with something on both sides of a gap between them. */
const LETTERS = 3;
/** Taller than this, it's the side of a card or a button, and not a letter. */
const TALLEST = 24;
/** How much of its width a part may gain or lose for whole lines of words. */
const GIVES = { more: 0.35, less: 0.25 };

/** Whether an upright cut at `line` of the greys parts two words of one line. */
function partsWords(greys: Greys, line: number, [top, bottom]: [number, number], px: number): boolean {
  const near = Math.round(WORD_GAP * px);
  if (line < near || line + near > greys.width) return false;
  const { ground } = readLine(greys, true, line, top, bottom);
  /** The lines of pixels with a letter in these columns. */
  const letters = (from: number): Set<number> => {
    const rows = new Set<number>();
    for (let column = from; column < from + near; column++) {
      for (let [row, run] = [top, 0]; row <= bottom; row++) {
        if (row < bottom && Math.abs(greys.data[row * greys.width + column]! - ground) > SOMETHING) run++;
        else {
          if (run <= TALLEST * px) for (let back = 1; back <= run; back++) rows.add(row - back);
          run = 0;
        }
      }
    }
    return rows;
  };
  const before = letters(line - near);
  return before.size > LETTERS * px && [...letters(line)].filter((row) => before.has(row)).length > LETTERS * px;
}

/** Whether a line of words goes on past the part's right side: what is left of it may say something else. */
export function cutsWords(area: Area, picture: Measured): boolean {
  const { scale, top, right, bottom } = inGreys(area, picture);
  return partsWords(picture.greys, right, [top, bottom], scale * picture.density);
}

/** A part that cuts lines of words off at its right side, with that side at the nearest place where it doesn't. Never wider than `most` of the page's pixels, and as it was when there is no such place near. */
export function wholeLines(area: Area, most: number, picture: Measured): Area {
  if (!cutsWords(area, picture)) return area;
  const { scale, left, top, right, bottom } = inGreys(area, picture);
  const px = scale * picture.density;
  const wide = right - left;
  const [least, end] = [right - wide * GIVES.less, Math.min(picture.greys.width, left + most * px, right + wide * GIVES.more)];
  const clear = (line: number) => line >= least && line <= end && !standing(picture.greys, true, line, top, bottom) && !partsWords(picture.greys, line, [top, bottom], px);
  const step = Math.max(1, Math.round(2 * px));
  for (let far = step; far <= wide * GIVES.more; far += step) {
    for (const line of [right + far, right - far]) if (clear(line)) return { ...area, width: Math.min(picture.width, Math.round(line / scale)) - area.x };
  }
  return area;
}

/** A part made no taller than `most` of the page's pixels, cut after a whole row: on the rule under it, or else in the gap after it. */
export function wholeRows(area: Area, most: number, picture: Measured): Area {
  if (area.height <= most * picture.density) return area;
  const { scale, left, top, right } = inGreys(area, picture);
  const px = scale * picture.density;
  const across: [number, number] = [left + Math.round((right - left) * 0.08), left + Math.round((right - left) * 0.92)];
  const [lowest, highest] = [top + Math.round(most * px), top + Math.round(LEAST.height * px)];
  const { data, width } = picture.greys;
  const spread = (line: number) => {
    let [low, high] = [255, 0];
    for (let i = line * width + across[0]; i < line * width + across[1]; i++) [low, high] = [Math.min(low, data[i]!), Math.max(high, data[i]!)];
    return { low, high, plain: high - low <= 6 };
  };
  const cutAt = (line: number) => ({ ...area, height: Math.max(1, Math.min(area.height, Math.round(line / scale) - area.y)) });
  let gap = 0;
  let inGap: number | null = null;
  for (let line = lowest; line > highest; line--) {
    const here = spread(line);
    const beside = here.plain && spread(Math.max(0, line - Math.round(4 * px)));
    // A rule is one plain line in another shade than the ground above it.
    if (beside && beside.plain && Math.abs(here.low - beside.low) >= 4) return cutAt(line);
    // The sides of a card cross every line of it, in a shade near the page's own.
    gap = here.plain || (here.high - here.low <= SOMETHING && !standing(picture.greys, false, line, ...across)) ? gap + 1 : 0;
    if (inGap === null && gap >= Math.max(3, 8 * px)) inGap = line + gap / 2;
    // The gap after the last whole row that fits is nearer to what was asked than a rule a long way up.
    if (inGap !== null && line < lowest - (lowest - highest) * 0.35) break;
  }
  return inGap === null ? { ...area, height: Math.round(most * picture.density) } : cutAt(inGap);
}

/**
 * A part with room round what is in it. Words that start right at its edge, as a title without a card
 * does, would touch the edge of the crop: it grows that way, as far as the picture is empty there. The
 * side of a card is no reason to grow, since its words have room already.
 */
export function withRoom(area: Area, picture: Measured): Area {
  const { scale, left, top, right, bottom } = inGreys(area, picture);
  const { greys } = picture;
  const room = Math.round(ROOM * scale * picture.density);
  const sides = { left, top, right, bottom };
  const grow = (side: keyof typeof sides): number => {
    const upright = side === "left" || side === "right";
    const out = side === "left" || side === "top" ? -1 : 1;
    const edge = sides[side] - (out > 0 ? 1 : 0);
    const end = upright ? greys.width : greys.height;
    const across: [number, number] = upright ? [top, bottom] : [left, right];
    const ground = readLine(greys, upright, Math.min(end - 1, Math.max(0, edge + out)), ...across).ground;
    // A line that is all one button is as even as the page beside it, in another shade.
    const empty = (line: number) => {
      if (line < 0 || line >= end) return false;
      const here = readLine(greys, upright, line, ...across);
      return !here.standing && Math.abs(here.ground - ground) <= SOMETHING;
    };
    let inside = 0;
    while (inside < room && empty(edge - out * inside)) inside++;
    let more = 0;
    while (inside + more < room && empty(edge + out * (more + 1))) more++;
    return Math.round(more / scale);
  };
  // The greys may be smaller than the picture, so one of theirs can be more than is left of it.
  const [x, y] = [Math.max(0, area.x - grow("left")), Math.max(0, area.y - grow("top"))];
  const [endX, endY] = [Math.min(picture.width, area.x + area.width + grow("right")), Math.min(picture.height, area.y + area.height + grow("bottom"))];
  return { x, y, width: endX - x, height: endY - y };
}

/**
 * A part without the empty space before the card that stands in it, at its left side and at its top:
 * a page in the middle of a wide canvas stands far from the side it was cut to. Where words come
 * before any card, the space is the card's own, and stays.
 */
export function withoutMargins(area: Area, picture: Measured): Area {
  const { scale, left, top, right, bottom } = inGreys(area, picture);
  const { greys } = picture;
  const px = scale * picture.density;
  /** How far in, from `start` to half way to `end`, the ground changes: the edge of a card. 0 when something stands there first. */
  const before = (upright: boolean, start: number, end: number, [from, to]: [number, number]): number => {
    const line = (at: number) => readLine(greys, upright, at, from + Math.round((to - from) * 0.06), from + Math.round((to - from) * 0.94));
    // Past its own border.
    const first = start + Math.round(8 * px);
    const { ground } = line(first);
    for (let at = first; at < start + (end - start) / 2; at++) {
      const here = line(at);
      if (here.standing) return 0;
      if (Math.abs(here.ground - ground) >= 4) return (at - start) / px;
    }
    return 0;
  };
  const less = (blank: number) => (blank > FOOT.from ? Math.round((blank - FOOT.left) * picture.density) : 0);
  const [x, y] = [less(before(true, left, right, [top, bottom])), less(before(false, top, bottom, [left, right]))];
  return x || y ? { x: area.x + x, y: area.y + y, width: area.width - x, height: area.height - y } : area;
}

/** A part without the empty space at its foot, but for a small margin. */
export function withoutFoot(area: Area, picture: Measured): Area {
  const { scale, left, top, right, bottom } = inGreys(area, picture);
  const px = scale * picture.density;
  const across: [number, number] = [left + Math.round((right - left) * 0.06), left + Math.round((right - left) * 0.94)];
  let [line, busy] = [bottom - 1, 0];
  // Its own border is a line or two. Words, bars and buttons are more.
  const holds = (at: number) => crossed(picture.greys, false, at, across) > 2 || standing(picture.greys, false, at, ...across) >= SOLID * px;
  for (; line > top + LEAST.height * px && busy <= 3; line--) busy = holds(line) ? busy + 1 : 0;
  const blank = (bottom - 1 - line) / px;
  return blank > FOOT.from ? { ...area, height: Math.max(1, Math.round(area.height - (blank - FOOT.left) * picture.density)) } : area;
}

export const measured = (greys: Greys, size: { width: number; height: number }, density = densityOf(size)): Measured => ({ greys, ...size, density });
export type { Measured };
