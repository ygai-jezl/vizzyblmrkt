import { isBrandMapEnabled } from "@/lib/brandMap/flags";
import { decidedBrandMap } from "@/lib/brandMap/store";
import { activeBrandVoiceText } from "@/lib/content/create/activeBrandVoice";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { strategyPicks, type Campaign } from "@/lib/types/campaign";
import { AUDIENCE_WORDS } from "./strategyWords";

/**
 * Who an idea is for: the one place that knows (Work task 87), so an idea is never said to be for
 * people nobody named. What a person picked for the idea comes first, then the people on the brand
 * map, then the map's one sentence about the brand. With none of them the answer is null, and
 * whoever asked says nothing about it.
 */

/** As many of the brand map's people as we pass on: what the brand strategy keeps. */
export const MAX_PEOPLE = 8;

export interface IdeaAudience {
  /** A person's pick for this idea, the people on the brand map, or the map's sentence about the brand. */
  from: "idea" | "brand_map" | "brand_line";
  /** In plain words: one entry for each kind of person on the brand map, else one entry. */
  words: string[];
}

/** What stands in for a pick: the brand's own words. Null when its brand map is off, not saved, or doesn't say. */
export async function brandAudience(ctx: TenantContext, db?: FirestoreLike): Promise<IdeaAudience | null> {
  const map = await decidedBrandMap(ctx, db);
  if (!map) return null;
  const people = map.names.filter((n) => n.kind === "audience").map((n) => n.name);
  if (people.length) return { from: "brand_map", words: people.slice(0, MAX_PEOPLE) };
  return map.identity.statement ? { from: "brand_line", words: [map.identity.statement] } : null;
}

/** Who this idea is for, or null when nobody has said. */
export async function ideaAudience(ctx: TenantContext, idea: Pick<Campaign, "strategy">, db?: FirestoreLike): Promise<IdeaAudience | null> {
  const picked = strategyPicks(idea.strategy).targetAudience;
  return picked ? { from: "idea", words: [AUDIENCE_WORDS[picked]] } : brandAudience(ctx, db);
}

/** What an idea's Settings say stands in until a person picks an audience or a tone. */
export interface OwnWords {
  audience: IdeaAudience | null;
  /** The brand map is on, so Settings can point to it. */
  mapOn: boolean;
  /** The brand has written its voice. */
  voice: boolean;
}

export async function ownWords(ctx: TenantContext): Promise<OwnWords> {
  const [audience, voice] = await Promise.all([brandAudience(ctx), activeBrandVoiceText(ctx.tenantId)]);
  return { audience, mapOn: isBrandMapEnabled(), voice: Boolean(voice) };
}
