import { z } from "zod";
import { updateBrandAsset } from "@/lib/admin/brandAssets";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { getPrompt, renderPrompt } from "@/lib/agents/prompts/registry";
import { aiUsage } from "@/lib/plans/meter";
import { folderOf, readBrandAsset } from "@/lib/tenant/brandAssetStore";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { forModel, uprightSize } from "../draw/images";
import type { Area } from "../types";
import { PART_KINDS, PART_LIMITS as L, type ScreenMap, type ScreenPart } from "./parts";

/**
 * Looks at each of the brand's screenshots once and writes down what is on it: one line about it, and
 * its parts by name, each with its box. The story is written from the lines, and crops are chosen by
 * the names (crops.ts). It's kept with the screenshot in Brand, and made again only when the prompt
 * changes. What is kept never holds a person's name, email address or phone number: a part that shows
 * one says so, and none of its words are kept.
 */

const PROMPT = "carousel.map_screen";
/** The most of them looked at for one carousel, all at once. Any others wait for the next one. */
export const MAPS_AT_ONCE = 8;
/** As wide as the model needs a computer's screen to be to read its smallest words. */
const SEEN_AT = 2880;
const MAP_TIMEOUT_MS = 40_000;

export interface MapDeps {
  ask?: typeof generateJsonWithSchema;
  read?: typeof readBrandAsset;
  save?: typeof updateBrandAsset;
}

const Answer = z.object({
  about: z.string().default(""),
  parts: z.array(z.object({ name: z.string(), kind: z.string(), words: z.string().default(""), people: z.boolean().default(false), box_2d: z.array(z.number()).length(4) })),
});

/** With the most parts named here as well, Gemini refuses the schema as too much to hold it to. The prompt says it, and the rest are cut. */
const SCHEMA = {
  type: "object",
  properties: {
    about: { type: "string" },
    parts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          kind: { type: "string", enum: [...PART_KINDS] },
          words: { type: "string" },
          people: { type: "boolean" },
          box_2d: { type: "array", items: { type: "integer" }, minItems: 4, maxItems: 4 },
        },
        required: ["name", "kind", "words", "people", "box_2d"],
      },
    },
  },
  required: ["about", "parts"],
};

/** The map a screenshot has, when it's from the prompt of today. */
export const mapOf = ({ screenMap }: Pick<BrandAsset, "screenMap">): ScreenMap | null => (screenMap?.version === getPrompt(PROMPT).version ? screenMap : null);

/** The same screenshots, each with its map. One that couldn't be looked at comes back without. */
export async function withMaps(ctx: TenantContext, screens: readonly BrandAsset[], deps: MapDeps = {}): Promise<BrandAsset[]> {
  const next = new Set(screens.filter((screen) => !mapOf(screen)).slice(0, MAPS_AT_ONCE));
  return Promise.all(
    screens.map(async (screen) => {
      if (!next.has(screen)) return screen;
      const screenMap = await mapScreen(ctx, screen, deps).catch((err) => {
        console.error("[carousel] a screenshot couldn't be looked at:", err);
        return null;
      });
      return screenMap ? { ...screen, screenMap } : screen;
    }),
  );
}

async function mapScreen(ctx: TenantContext, screen: BrandAsset, { ask = generateJsonWithSchema, read = readBrandAsset, save = updateBrandAsset }: MapDeps): Promise<ScreenMap | null> {
  const file = await read(ctx.tenantId, folderOf(screen), screen.filename);
  if (!file) return null;
  const size = await uprightSize(file.bytes);
  const picture = await forModel(file.bytes, SEEN_AT);
  const said = await ask(renderPrompt(PROMPT, { most: L.parts }), { schema: SCHEMA, timeoutMs: MAP_TIMEOUT_MS, temperature: 0, pictures: [picture], thinksLittle: true, usage: aiUsage(ctx, "carousel_crops"), region: ctx.region });
  const answer = said && Answer.safeParse(parseFirstJson(said));
  if (!answer || !answer.success) return null;
  const map: ScreenMap = { version: getPrompt(PROMPT).version, about: withoutContacts(answer.data.about).slice(0, L.about), parts: partsFrom(answer.data.parts, size) };
  // Looking again costs a little. Losing this carousel for it would cost more.
  await save(ctx, screen.id, { screenMap: map }).catch((err) => console.error("[carousel] what a screenshot shows couldn't be kept:", err));
  return map;
}

/** The parts with their boxes in the picture's own pixels. One too thin to be anything is left out. */
function partsFrom(said: z.infer<typeof Answer>["parts"], picture: { width: number; height: number }): ScreenPart[] {
  const parts = said.flatMap(({ name, kind, words, people, box_2d }) => {
    const area = areaOf(box_2d, picture);
    const shown = withoutContacts(name).slice(0, L.name);
    if (!area || !shown) return [];
    const known = PART_KINDS.find((each) => each === kind) ?? "thing";
    const somebody = people || shown !== name.trim().slice(0, L.name) || withoutContacts(words) !== words.trim();
    return [{ name: shown, kind: known, words: somebody ? "" : words.trim().slice(0, L.words), area, ...(somebody ? { people: true } : {}) }];
  });
  return parts.slice(0, L.parts).map((part, i) => ({ id: `p${i + 1}`, ...part }));
}

/** The model gives [top, left, bottom, right], each from 0 to 1,000. */
function areaOf(box: readonly number[], { width, height }: { width: number; height: number }): Area | null {
  const [top, left, bottom, right] = box.map((n) => Math.min(1000, Math.max(0, n)) / 1000) as [number, number, number, number];
  if (right - left < 0.01 || bottom - top < 0.01) return null;
  const [x, y] = [Math.floor(left * width), Math.floor(top * height)];
  return { x, y, width: Math.min(width, Math.ceil(right * width)) - x, height: Math.min(height, Math.ceil(bottom * height)) - y };
}

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g;
/** Nine digits or more, as people write a phone number. */
const PHONE = /\+?\(?\d(?:[\s().-]?\d){8,}/g;
const withoutContacts = (text: string) => text.replace(EMAIL, "").replace(PHONE, "").replace(/\s+/g, " ").trim();
