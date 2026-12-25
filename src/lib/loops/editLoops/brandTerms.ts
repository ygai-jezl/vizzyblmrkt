import { readBrandMap } from "@/lib/brandMap/store";
import { isBrandMapEnabled } from "@/lib/brandMap/flags";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isMapSaved, type BrandMap } from "@/lib/types/brandMap";
import { said } from "./articleText";

/**
 * The brand's own names, as the edit loops that write for the brand keep them while every other
 * name is taken out (Work tasks 54 and 55): the article, What's new and angle loops. Server only.
 */

/** Every name on the brand map: the brand, its products and other names with their spellings, its subjects, and the words it says instead of others. */
export function brandTermsOf(map: BrandMap | null): string[] {
  if (!map) return [];
  return [
    map.identity.name,
    map.identity.category,
    ...map.identity.avoid.flatMap((a) => [a.term, a.useInstead]),
    ...map.names.flatMap((n) => [n.name, ...n.aliases]),
    ...map.subjects.map((s) => s.name),
  ].filter((t) => t && t.trim());
}

/** The questions people ask the brand, as names are read from them: a plain word of its field that only ever starts a title or an angle is seen in lower case there. */
export const questionsOf = (map: BrandMap | null): string[] => (map?.subjects ?? []).flatMap((s) => s.questions.map((q) => said("question", q.text)));

/**
 * The brand's saved map, as an article is written from it (decidedBrandMap), except that a failed
 * read throws: without the map the brand's own names would read as names, and a rule that holds
 * them would be refused and remembered, when the learner should only try again.
 */
export async function brandMapOf(ctx: TenantContext, db?: FirestoreLike): Promise<BrandMap | null> {
  if (!isBrandMapEnabled()) return null;
  const read = await readBrandMap(ctx, db);
  return read.state === "ok" && isMapSaved(read.map) ? read.map : null;
}
