import { isBrandMapEnabled } from "@/lib/brandMap/flags";
import { readBrandMap, type BrandMapRead } from "@/lib/brandMap/store";
import { activeBrandVoiceText } from "@/lib/content/create/activeBrandVoice";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isMapSaved } from "@/lib/types/brandMap";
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

/** The answer, and whether it's missing only because the brand map couldn't be read. */
export interface AudienceRead {
  audience: IdeaAudience | null;
  /** The brand map couldn't be read just now, so null is not an answer. Never throws for it. */
  unread: boolean;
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
  const people = read.map.names.filter((n) => n.kind === "audience").map((n) => n.name);
  if (people.length) return said({ from: "brand_map", words: people.slice(0, MAX_PEOPLE) });
  const line = read.map.identity.statement;
  return said(line ? { from: "brand_line", words: [line] } : null);
}

/** Who this idea is for, for whoever tells a person or an agent: it says when it couldn't look. */
export async function readIdeaAudience(ctx: TenantContext, idea: Pick<Campaign, "strategy">, db?: FirestoreLike): Promise<AudienceRead> {
  const picked = strategyPicks(idea.strategy).targetAudience;
  return picked ? { audience: { from: "idea", words: [AUDIENCE_WORDS[picked]] }, unread: false } : brandAudience(ctx, db);
}

/** Who this idea is for, for whoever writes for it. Null when nobody has said, or we couldn't look. */
export async function ideaAudience(ctx: TenantContext, idea: Pick<Campaign, "strategy">, db?: FirestoreLike): Promise<IdeaAudience | null> {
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
