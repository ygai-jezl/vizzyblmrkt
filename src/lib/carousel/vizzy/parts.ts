import { z } from "zod";
import { held, heldByAll, shared } from "../boxes";
import { AreaSchema, type Area } from "../types";

/**
 * A screen as named parts, so that a slide's crop is chosen by name ("the Sign-ups card") and never
 * by guessing where its edges are. It's kept with the screenshot in Brand, so each is looked at once.
 */

export const PART_KINDS = ["card", "chart", "diagram", "table", "list", "column", "row", "item", "number", "step", "choices", "buttons", "button", "field", "heading", "thing"] as const;

export const PART_LIMITS = { parts: 36, name: 80, words: 120, about: 200 } as const;
const L = PART_LIMITS;

export const ScreenPartSchema = z.object({
  /** Its place in the list: p1, p2 and so on. */
  id: z.string().max(8),
  name: z.string().max(L.name),
  kind: z.enum(PART_KINDS),
  /** A few of the words in it. */
  words: z.string().max(L.words),
  /** In the picture's own pixels. */
  area: AreaSchema,
  /** It shows somebody's name, email address, phone number or address. */
  people: z.boolean().optional(),
});
export type ScreenPart = z.infer<typeof ScreenPartSchema>;

export const ScreenMapSchema = z.object({
  /** Which prompt made it. An older one is made again. */
  version: z.number().int().min(1),
  /** A photo of something, and not a screen. */
  photo: z.boolean().optional(),
  /** It was made up when it was looked at, so the names of its parts are as they stand there. */
  madeUp: z.boolean().optional(),
  /** One sentence: what the screen shows. */
  about: z.string().max(L.about),
  parts: z.array(ScreenPartSchema).max(L.parts),
});
export type ScreenMap = z.infer<typeof ScreenMapSchema>;

/** What is known of a screen and who is on it. */
export interface Seen {
  map: Pick<ScreenMap, "parts">;
  /** Its names and numbers are made up, so nobody's details are on it. */
  madeUp: boolean;
  density: number;
}

/** A piece of somebody's details smaller than this, in the page's own pixels, is a letter or two. */
const A_LETTER = { width: 16, height: 10 };

/** What has columns. */
const IN_COLUMNS: readonly ScreenPart["kind"][] = ["table", "list", "row"];

/**
 * Where somebody's details are on a picture: all of a part that shows some. A table or a row is
 * narrowed to the columns that do, once one of them runs from its top to its foot, as a column of it
 * does. Then each of them counts from top to foot, however short its own box is. Nothing else narrows
 * it: the map may name only the first few rows of a table, and the profile picture on a row with a
 * name beside it.
 */
function detailsOn({ map, madeUp }: Seen): Area[] {
  if (madeUp) return [];
  const people = map.parts.filter((part) => part.people);
  const columns = people.filter(({ kind }) => kind === "column");
  const places = people.flatMap(({ kind, area }) => {
    const itsOwn = ({ area: column }: ScreenPart) => {
      const both = shared(area, column);
      return !!both && column.width < area.width * 0.8 && both.height >= area.height * 0.8 && both.width >= column.width * 0.6;
    };
    if (!IN_COLUMNS.includes(kind) || !columns.some(itsOwn)) return [area];
    return columns.flatMap(({ area: column }) => shared(area, { ...column, y: area.y, height: area.height }) ?? []);
  });
  return places.filter((area, i) => !places.some((other, j) => i !== j && held(area, other) === 1 && (held(other, area) < 1 || j < i)));
}

/** Somebody's details that a crop of a picture would show, even in part. */
export function detailsIn(crop: Area, screen: Seen): Area[] {
  return detailsOn(screen).filter((area) => {
    const seen = shared(area, crop);
    // All of something small counts, however small it is.
    return !!seen && (held(area, crop) >= 0.5 || (seen.width >= A_LETTER.width * screen.density && seen.height >= A_LETTER.height * screen.density));
  });
}

/** How much of a crop would be covered, from 0 to 1. */
export const coveredOf = (crop: Area, screen: Seen): number => heldByAll(crop, detailsIn(crop, screen));
