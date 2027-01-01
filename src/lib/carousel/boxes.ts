import type { Area } from "./types";

/** Boxes on a picture: the part a slide shows, the ring round one thing in it, and what's covered. In the picture's own whole pixels. Client-safe. */

export type Side = "left" | "right" | "top" | "bottom";
export interface Size {
  width: number;
  height: number;
}

const between = (n: number, least: number, most: number) => Math.min(Math.max(n, least), Math.max(least, most));

/** The box moved, as far as it can go inside `whole`. */
export function moveBox({ x, y, width, height }: Area, dx: number, dy: number, whole: Size): Area {
  return { x: between(Math.round(x + dx), 0, whole.width - width), y: between(Math.round(y + dy), 0, whole.height - height), width, height };
}

/** The box with some of its sides moved, never past `whole` and never closer together than `least`. */
export function pullBox({ x, y, width, height }: Area, sides: readonly Side[], dx: number, dy: number, whole: Size, least = 1): Area {
  let [left, top, right, bottom] = [x, y, x + width, y + height];
  if (sides.includes("left")) left = between(Math.round(left + dx), 0, right - least);
  if (sides.includes("right")) right = between(Math.round(right + dx), left + least, whole.width);
  if (sides.includes("top")) top = between(Math.round(top + dy), 0, bottom - least);
  if (sides.includes("bottom")) bottom = between(Math.round(bottom + dy), top + least, whole.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The box somebody drew from one point to another. */
export function boxBetween(from: { x: number; y: number }, to: { x: number; y: number }, whole: Size): Area {
  const [x1, x2] = [from.x, to.x].map((x) => between(Math.round(x), 0, whole.width)).sort((a, b) => a - b) as [number, number];
  const [y1, y2] = [from.y, to.y].map((y) => between(Math.round(y), 0, whole.height)).sort((a, b) => a - b) as [number, number];
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** The box moved into another, and made smaller where it doesn't fit. */
export function fitBox(box: Area, into: Area): Area {
  const [width, height] = [Math.min(box.width, into.width), Math.min(box.height, into.height)];
  return { x: between(box.x, into.x, into.x + into.width - width), y: between(box.y, into.y, into.y + into.height - height), width, height };
}

/** A box in the middle of another, for one that has no place yet. */
export function middleOf({ x, y, width, height }: Area, share: Size): Area {
  const [w, h] = [Math.max(1, Math.round(width * share.width)), Math.max(1, Math.round(height * share.height))];
  return { x: x + Math.floor((width - w) / 2), y: y + Math.floor((height - h) / 2), width: w, height: h };
}

/** The smallest box round all of them. */
export function unionOf(areas: readonly Area[]): Area {
  const [x, y] = [Math.min(...areas.map((a) => a.x)), Math.min(...areas.map((a) => a.y))];
  return { x, y, width: Math.max(...areas.map((a) => a.x + a.width)) - x, height: Math.max(...areas.map((a) => a.y + a.height)) - y };
}

/** How much of one box another holds, from 0 to 1. */
export function held(part: Area, by: Area): number {
  const width = Math.min(part.x + part.width, by.x + by.width) - Math.max(part.x, by.x);
  const height = Math.min(part.y + part.height, by.y + by.height) - Math.max(part.y, by.y);
  return width > 0 && height > 0 ? (width * height) / (part.width * part.height) : 0;
}

/** What two boxes share. Null when they don't meet. */
export function shared(one: Area, other: Area): Area | null {
  const [x, y] = [Math.max(one.x, other.x), Math.max(one.y, other.y)];
  const [width, height] = [Math.min(one.x + one.width, other.x + other.width) - x, Math.min(one.y + one.height, other.y + other.height) - y];
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** How much of a box all of the others hold together, from 0 to 1. */
export function heldByAll(part: Area, by: readonly Area[]): number {
  const inside = by.flatMap((each) => shared(part, each) ?? []);
  const xs = [...new Set(inside.flatMap(({ x, width }) => [x, x + width]))].sort((a, b) => a - b);
  // In strips between the sides of all of them, where each either runs through or isn't there.
  const area = xs.slice(1).reduce((sum, right, i) => {
    const left = xs[i]!;
    let [high, end] = [0, -Infinity];
    for (const { y, height } of inside.filter(({ x, width }) => x <= left && x + width >= right).sort((a, b) => a.y - b.y)) {
      high += Math.max(0, y + height - Math.max(y, end));
      end = Math.max(end, y + height);
    }
    return sum + high * (right - left);
  }, 0);
  return area / (part.width * part.height);
}
