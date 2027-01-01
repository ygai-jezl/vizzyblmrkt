import { z } from "zod";
import { AreaSchema } from "../types";

/**
 * A screen as named parts, so that a slide's crop is chosen by name ("the Sign-ups card") and never
 * by guessing where its edges are. It's kept with the screenshot in Brand, so each is looked at once.
 */

export const PART_KINDS = ["card", "chart", "table", "list", "column", "row", "item", "number", "step", "choices", "buttons", "button", "field", "heading", "thing"] as const;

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
  /** One sentence: what the screen shows. */
  about: z.string().max(L.about),
  parts: z.array(ScreenPartSchema).max(L.parts),
});
export type ScreenMap = z.infer<typeof ScreenMapSchema>;
