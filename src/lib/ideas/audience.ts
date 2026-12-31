import { isBrandMapEnabled } from "@/lib/brandMap/flags";
import { readBrandMap, type BrandMapRead } from "@/lib/brandMap/store";
import { activeBrandVoiceText } from "@/lib/content/create/activeBrandVoice";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isMapSaved, type BrandMap } from "@/lib/types/brandMap";
import { strategyPicks, type Campaign } from "@/lib/types/campaign";
import { offerOf } from "./offer";
import { AUDIENCE_WORDS } from "./strategyWords";

/**
 * Who an idea is for: the one place that knows (Work task 87), so an idea is never said to be for
 * people nobody named. The idea's own line comes first (Who it's for, IDEA_OFFER_ENABLED), then what a
 * person picked for it in Settings, then the people on the brand map, then the map's one sentence about
 * the brand. With none of them the answer is null, and whoever asked says nothing about it.
 */

/** As many of the brand map's people as we pass on: what the brand strategy keeps. */
export const MAX_PEOPLE = 8;

export interface IdeaAudience {
  /** The idea's own line, a person's pick for it, the people on the brand map, or the map's sentence about the brand. */
  from: "idea_line" | "idea" | "brand_map" | "brand_line";
  /** In plain words: one entry for each kind of person on the brand map, else one entry. */
  words: string[];
}

/** The answer, and whether it's missing only because the brand map couldn't be read. */
export interface AudienceRead {
  audience: IdeaAudience | null;
  /** The brand map couldn't be read just now, so null is not an answer. Never throws for it. */
  unread: boolean;
}

/** What the idea says by itself, before anything about its brand: its own line, then a pick. */
function ownAudience(idea: Pick<Campaign, "strategy" | "idea">): IdeaAudience | null {
  const line = offerOf(idea)?.audience;
  if (line) return { from: "idea_line", words: [line] };
  const picked = strategyPicks(idea.strategy).targetAudience;
  return picked ? { from: "idea", words: [AUDIENCE_WORDS[picked]] } : null;
}

/** What a saved brand map says about who the brand is for: its people, else its sentence. */
function mapAudience(map: Pick<BrandMap, "names" | "identity">): IdeaAudience | null {
  const people = map.names.filter((n) => n.kind === "audience").map((n) => n.name);
  if (people.length) return { from: "brand_map", words: people.slice(0, MAX_PEOPLE) };
  const line = map.identity.statement;
  return line ? { from: "brand_line", words: [line] } : null;
}

/** Who this idea is for, for a caller that has read the brand map already. Null for a map nobody saved. */
export function audienceWith(idea: Pick<Campaign, "strategy" | "idea">, map: Pick<BrandMap, "names" | "identity"> | null): IdeaAudience | null {
  return ownAudience(idea) ?? (map ? mapAudience(map) : null);
}

/** What stands in for a pick: the brand's own words. None when its brand map is off, not saved, or doesn't say. */
export async function brandAudience(ctx: TenantContext, db?: FirestoreLike): Promise<AudienceRead> {
  const said = (audience: IdeaAudience | null): AudienceRead => ({ audience, unread: false });
  if (!isBrandMapEnabled()) return said(null);
  const read = await readBrandMap(ctx, db).catch((): BrandMapRead => ({ state: "unreadable" }));
  if (read.state === "unreadable") {
    console.warn("[ideas] the brand map couldn't be read, so what we write leaves out who the idea is for");
    return { audience: null, unread: true };
  }
  if (read.state === "none" || !isMapSaved(read.map)) return said(null);
  return said(mapAudience(read.map));
}

/** Who this idea is for, for whoever tells a person or an agent: it says when it couldn't look. */
export async function readIdeaAudience(ctx: TenantContext, idea: Pick<Campaign, "strategy" | "idea">, db?: FirestoreLike): Promise<AudienceRead> {
  const own = ownAudience(idea);
  return own ? { audience: own, unread: false } : brandAudience(ctx, db);
}

/** Who this idea is for, for whoever writes for it. Null when nobody has said, or we couldn't look. */
export async function ideaAudience(ctx: TenantContext, idea: Pick<Campaign, "strategy" | "idea">, db?: FirestoreLike): Promise<IdeaAudience | null> {
  return (await readIdeaAudience(ctx, idea, db)).audience;
}

/** What an idea's Settings say stands in until a person picks an audience or a tone. */
export interface OwnWords extends AudienceRead {
  /** The brand map is on, so Settings can point to it. */
  mapOn: boolean;
  /** The brand has written its voice. */
  voice: boolean;
}

export async function ownWords(ctx: TenantContext): Promise<OwnWords> {
  const [read, voice] = await Promise.all([brandAudience(ctx), activeBrandVoiceText(ctx.tenantId)]);
  return { ...read, mapOn: isBrandMapEnabled(), voice: Boolean(voice) };
}
