import { z } from "zod";
import { updateBrandAsset } from "@/lib/admin/brandAssets";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { getPrompt, renderPrompt } from "@/lib/agents/prompts/registry";
import { aiUsage } from "@/lib/plans/meter";
import { folderOf, readBrandAsset } from "@/lib/tenant/brandAssetStore";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { unionOf } from "../boxes";
import { densityOf } from "../crop";
import { forModel, uprightSize } from "../draw/images";
import type { Area } from "../types";
import { PART_KINDS, PART_LIMITS as L, type ScreenMap, type ScreenPart } from "./parts";

/**
 * Looks at each of the brand's screenshots once and writes down what is on it: one line about it, and
 * its parts by name, each with its box. The story is written from the lines, and crops are chosen by
 * the names (crops.ts). It's kept with the screenshot in Brand, and made again only when the prompt
 * changes, or what the brand says of its names does. Nobody's email address or phone number is kept,
 * and nothing that a part with somebody's details on it says: only that they are there.
 */

const PROMPT = "carousel.map_screen";
/** The most of them looked at for one carousel, all at once. Any others wait for the next one. */
export const MAPS_AT_ONCE = 8;
/** As wide as the model needs a computer's screen to be to read its smallest words. */
const SEEN_AT = 2880;
/** The fewest pixels the model needs for one of the page's own. */
const READABLE = 0.6;
const MAP_TIMEOUT_MS = 40_000;

export interface MapDeps {
  ask?: typeof generateJsonWithSchema;
  read?: typeof readBrandAsset;
  save?: typeof updateBrandAsset;
}

const Answer = z.object({ about: z.string().catch(""), photo: z.boolean().optional().catch(undefined), parts: z.array(z.unknown()) });
/** One that doesn't say whether it shows somebody may. */
const Part = z.object({ name: z.string(), kind: z.string().catch(""), words: z.string().catch(""), people: z.boolean().catch(true), box_2d: z.array(z.number()).length(4) });

/** With the most parts named here as well, Gemini refuses the schema as too much to hold it to. The prompt says it, and the rest are cut. */
const SCHEMA = {
  type: "object",
  properties: {
    about: { type: "string" },
    photo: { type: "boolean" },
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
  required: ["about", "photo", "parts"],
};

/** The map a screenshot has, when it's from the prompt of today and from what the brand says of it now. */
export const mapOf = ({ screenMap, madeUp = false }: Pick<BrandAsset, "screenMap" | "madeUp">): ScreenMap | null => (screenMap?.version === getPrompt(PROMPT).version && (screenMap.madeUp ?? false) === madeUp ? screenMap : null);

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

/** Made small enough to send, a very long page has words nobody can read, so nobody can say what or who is on it. */
export function tooLong({ width, height, density }: Pick<BrandAsset, "width" | "height" | "density">): boolean {
  return !!width && !!height && Math.min(1, SEEN_AT / Math.max(width, height)) * (density ?? densityOf({ width, height })) < READABLE;
}

async function mapScreen(ctx: TenantContext, screen: BrandAsset, { ask = generateJsonWithSchema, read = readBrandAsset, save = updateBrandAsset }: MapDeps): Promise<ScreenMap | null> {
  const file = await read(ctx.tenantId, folderOf(screen), screen.filename);
  if (!file) return null;
  const size = await uprightSize(file.bytes);
  if (tooLong({ ...size, density: screen.density })) return null;
  const picture = await forModel(file.bytes, SEEN_AT);
  const said = await ask(renderPrompt(PROMPT, { most: L.parts }), { schema: SCHEMA, timeoutMs: MAP_TIMEOUT_MS, temperature: 0, pictures: [picture], thinksLittle: true, usage: aiUsage(ctx, "carousel_crops"), region: ctx.region });
  const answer = said && Answer.safeParse(parseFirstJson(said)).data;
  const madeUp = screen.madeUp ?? false;
  const parts = answer ? partsFrom(answer.parts.flatMap((part) => Part.safeParse(part).data ?? []), size, madeUp) : [];
  // With no part named, nobody can say who is on it. That is no map, so it's looked at again next time.
  if (!answer || !parts.length) return null;
  const photo = answer.photo ?? parts.every(({ kind }) => kind === "thing");
  const map: ScreenMap = { version: getPrompt(PROMPT).version, ...(photo ? { photo } : {}), ...(madeUp ? { madeUp } : {}), about: withoutContacts(answer.about).slice(0, L.about), parts };
  // Looking again costs a little. Losing this carousel for it would cost more.
  await save(ctx, screen.id, { screenMap: map }).catch((err) => console.error("[carousel] what a screenshot shows couldn't be kept:", err));
  return map;
}

/** What holds many of something is named for that, and not for somebody in it. */
const MANY: readonly ScreenPart["kind"][] = ["table", "column", "list", "chart", "diagram"];

/** The parts with their boxes in the picture's own pixels. One too thin to be anything is left out. */
function partsFrom(said: readonly z.infer<typeof Part>[], picture: { width: number; height: number }, madeUp: boolean): ScreenPart[] {
  const parts = said.flatMap(({ name, kind, words, people, box_2d }) => {
    const known = PART_KINDS.find((each) => each === kind) ?? "thing";
    const [named, says] = [name, words].map((text) => tidy(known === "field" && !people ? text.replace(EMAIL, (address) => (EXAMPLE.test(address) ? "" : address)) : text)) as [string, string];
    const somebody = people || withoutContacts(named) !== named || withoutContacts(says) !== says;
    if (!named && !somebody) return [];
    const area = areaOf(box_2d, picture, somebody);
    if (!area) return [];
    const shown = somebody && !madeUp && !MANY.includes(known) ? `a ${known} with somebody's details` : withoutContacts(named) || `a ${known}`;
    return [{ name: shown.slice(0, L.name), kind: known, words: somebody ? "" : says.slice(0, L.words), area, ...(somebody ? { people: true } : {}) }];
  });
  // With more than can be kept, none with somebody's details on it goes: the last one stands for all that are left.
  const people = parts.filter((part) => part.people);
  if (people.length > L.parts) {
    const rest = people.splice(L.parts - 1);
    people.push({ ...rest[0]!, name: "the others with somebody's details", kind: "thing", area: unionOf(rest.map(({ area }) => area)) });
  }
  let others = 0;
  return (people.length < L.parts ? parts.filter((part) => part.people || ++others <= L.parts - people.length) : people).map((part, i) => ({ id: `p${i + 1}`, ...part }));
}

/** The model gives [top, left, bottom, right], each from 0 to 1,000. Too thin to show by itself is null, but for somebody's details: a name is that thin on a tall page, and gets a box it fits in. */
function areaOf(box: readonly number[], { width, height }: { width: number; height: number }, somebody: boolean): Area | null {
  let [top, left, bottom, right] = box.map((n) => Math.min(1000, Math.max(0, n)) / 1000) as [number, number, number, number];
  if (somebody) [[left, right], [top, bottom]] = [atLeast(left, right, width), atLeast(top, bottom, height)];
  else if (right - left < 0.01 || bottom - top < 0.01) return null;
  const [x, y] = [Math.floor(left * width), Math.floor(top * height)];
  return { x, y, width: Math.min(width, Math.ceil(right * width)) - x, height: Math.min(height, Math.ceil(bottom * height)) - y };
}

/** As high as a line of words on a sharp screen, in pixels, and as far as the model's own steps may be out. */
const A_LINE = { pixels: 40, share: 0.004 };
/** The same side of a box, wide enough to hold a line of words, and inside the picture. */
function atLeast(from: number, to: number, size: number): [number, number] {
  const least = Math.min(1, Math.max(A_LINE.share, A_LINE.pixels / size));
  if (to - from >= least) return [from, to];
  const start = Math.min(1 - least, Math.max(0, (from + to - least) / 2));
  return [start, start + least];
}

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g;
/** What an empty box shows to say what goes in it. It is nobody's address. */
const EXAMPLE = /@(?:[\w-]+\.)*example(?:\.\w+)+$|^(?:you|user|someone|(?:your|my|first|full)?[._-]?(?:name|e?-?mail)|vous|nom|prenom|du|sie|name|nombre|tu|correo)@/i;
/** Nine digits or more, as a phone number has. So do the days and hours of a log, and the steps of a chart. */
const DIGITS = /\+?\(?\d(?:[\s().-]{0,2}\d){8,}/g;
function isPhone(digits: string): boolean {
  if (/\d{4}-\d\d-\d\d|\d\d?\.\d\d?\.\d{4}/.test(digits)) return false;
  const groups = digits.match(/\d+/g)!.map(({ length }) => length);
  return /^[+(]|^0\d/.test(digits) || groups.some((length) => length >= 9) || /^(?:1,)?3,3,4$/.test(groups.join());
}
const withoutContacts = (text: string) => tidy(text.replace(EMAIL, "").replace(DIGITS, (digits) => (isPhone(digits) ? "" : digits)));
