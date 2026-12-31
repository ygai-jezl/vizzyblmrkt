import { retrieveSemanticKnowledgeContext } from "@/lib/agents/knowledgeRetrieval";
import { decidedBrandMap } from "@/lib/brandMap/store";
import { resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { resolveCampaignLocale } from "@/lib/i18n/locale";
import { audienceWith, type IdeaAudience } from "@/lib/ideas/audience";
import { isIdeaOfferEnabled } from "@/lib/ideas/flags";
import { claimsSaid, standsOf } from "@/lib/ideas/claimWords";
import { offerToTell, type OfferToTell } from "@/lib/ideas/offer";
import { TONE_WORDS } from "@/lib/ideas/strategyWords";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isSearchEnabled } from "@/lib/search/flags";
import { searchBrand } from "@/lib/search/query";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandMap } from "@/lib/types/brandMap";
import { strategyPicks, type Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { isEmailContact } from "../blocks/schema";
import type { ServiceResult } from "../pages/service";

/**
 * What Vizzy writes an idea's page from (VIZZY_SITES_ENABLED, website builder slice 6): the idea,
 * the brand map a person saved, the brand's voice, the reply address from settings, and passages
 * of the brand's own knowledge. Read only through forTenant, so one brand's page never reads
 * another brand's words. Gathered for the plan and again for the draft, so nothing is stored.
 */

/** A passage of the brand's knowledge as it was read, with where it came from. */
export interface Passage {
  /** "K1", "K2": how the prompt and the plan name it. */
  id: string;
  text: string;
  /** The page or file's title, as written there. */
  title: string;
}

/** What an idea says of itself beyond its heading (IDEA_OFFER_ENABLED): its lines, who it's for and the tone a person picked. */
export interface PageOffer extends OfferToTell {
  audience: IdeaAudience | null;
  /** The tone a person picked for this idea, in words, and their own notes on it. */
  tone: string;
  toneNotes: string;
}

export interface PageSources {
  campaign: Campaign;
  tenant: Tenant | null;
  locale: string;
  idea: {
    /** The idea's heading (its waitlist name). */
    name: string;
    /** Its product name when that differs from the heading. */
    product: string;
    /** What the team expects to happen, and for whom. */
    hypothesis: string;
    joinWords: string;
    hideCounts: boolean;
  };
  /** Null while the switch is off, and the page is written as it was before. */
  offer: PageOffer | null;
  brand: {
    name: string;
    /** What kind of business it is, as the brand map says, free text. */
    category: string;
    statement: string;
    isNot: string[];
    avoid: Array<{ term: string; useInstead: string }>;
    /** Questions people ask, from the brand map's subjects. */
    questions: string[];
  };
  voice: string | null;
  knowledge: Passage[];
  /** The reply address from settings when it is an email address, else "". */
  contact: string;
}

export interface SourceDeps {
  db?: FirestoreLike;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  brandMap?: (ctx: TenantContext) => Promise<BrandMap | null>;
  /** Passages for each query, already read for this brand (tests pass their own). */
  knowledge?: (ctx: TenantContext, queries: string[]) => Promise<Array<{ text: string; title: string }>>;
}

/** The most passages a page reads, and the longest one kept. */
export const SOURCE_LIMITS = { passages: 10, passageChars: 1_500, questions: 40, toneNotes: 1_000 } as const;

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** The brand's knowledge: brand search where it is on and granted, else the newest programme's knowledge. */
async function defaultKnowledge(ctx: TenantContext, queries: string[], db?: FirestoreLike): Promise<Array<{ text: string; title: string }>> {
  const out: Array<{ text: string; title: string }> = [];
  if (isSearchEnabled() && (await brandCanUse(ctx, "brand_search").catch(() => false))) {
    for (const q of queries) {
      const found = await searchBrand(ctx, q, { kinds: ["knowledge"], limit: 5 }).catch(() => null);
      if (found?.ok) for (const h of found.result.hits) out.push({ text: h.snippet || "", title: h.title || "" });
    }
    if (out.length) return out;
  }
  const [newest] = (await forTenant(ctx, db).workspaces.find({ limit: 50 })).sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  if (!newest) return out;
  for (const q of queries) {
    const rag = await retrieveSemanticKnowledgeContext({ ctx, ownerKind: "workspace", ownerId: newest.id, queryText: q, limit: 5 }, { db }).catch(() => null);
    for (const c of rag?.chunks ?? []) out.push({ text: c.content, title: c.title || c.heading || "" });
  }
  return out;
}

/** The searches a page's knowledge is read with: what the idea is, and what people said about it. */
export function knowledgeQueries(idea: PageSources["idea"], brandName: string, what?: string | null): string[] {
  const about = [idea.name, idea.product, what, idea.hypothesis].filter(Boolean).join(". ");
  return [about || brandName, `What customers say about ${idea.product || brandName}`].filter((q) => clean(q).length > 0);
}

function pageOffer(campaign: Campaign, map: BrandMap | null): PageOffer {
  const told = offerToTell(campaign) ?? { what: null, price: null, proven: [], unproven: [] };
  const tone = strategyPicks(campaign.strategy).brandTone;
  return {
    ...told,
    audience: audienceWith(campaign, map),
    tone: tone ? TONE_WORDS[tone] : "",
    toneNotes: clean(campaign.strategy?.customToneInstructions).slice(0, SOURCE_LIMITS.toneNotes),
  };
}

/** The idea's page sources, or 404 for an idea this brand doesn't have and 409 for a link only list. */
export async function gatherPageSources(ctx: TenantContext, campaignId: string, deps: SourceDeps = {}): Promise<ServiceResult<PageSources>> {
  const campaign = await forTenant(ctx, deps.db).campaigns.getById(campaignId);
  if (!campaign) return { ok: false, status: 404, error: "not_found" };
  if (campaign.linkOnly) return { ok: false, status: 409, error: "link_only" };
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const map = await (deps.brandMap ?? ((c) => decidedBrandMap(c, deps.db)))(ctx).catch(() => null);

  const name = clean(campaign.waitlistName);
  const product = clean(campaign.productName);
  const idea: PageSources["idea"] = {
    name,
    product: product && product.toLowerCase() !== name.toLowerCase() ? product : "",
    hypothesis: clean(campaign.idea?.hypothesis),
    joinWords: clean(campaign.configurationStyleJson?.joinButtonLabel),
    hideCounts: campaign.hideCounts,
  };
  const offer: PageOffer | null = isIdeaOfferEnabled() ? pageOffer(campaign, map) : null;
  const brandName = clean(tenant?.tenantName) || clean(map?.identity.name);
  // A button that makes a claim nothing proves yet: the page gets the usual one instead (firstDraft.ts).
  if (claimsSaid(idea.joinWords, offer?.unproven ?? [], standsOf(offer, [brandName])).length) idea.joinWords = "";
  const brand: PageSources["brand"] = {
    name: brandName,
    category: clean(map?.identity.category),
    statement: clean(map?.identity.statement),
    isNot: (map?.identity.isNot ?? []).map(clean).filter(Boolean),
    avoid: (map?.identity.avoid ?? []).map((a) => ({ term: clean(a.term), useInstead: clean(a.useInstead) })).filter((a) => a.term),
    questions: (map?.subjects ?? []).flatMap((s) => s.questions.map((q) => clean(q.text))).filter(Boolean).slice(0, SOURCE_LIMITS.questions),
  };

  const read = await (deps.knowledge ?? ((c, q) => defaultKnowledge(c, q, deps.db)))(ctx, knowledgeQueries(idea, brandName, offer?.what)).catch(() => []);
  const seen = new Set<string>();
  const knowledge: Passage[] = [];
  for (const p of read) {
    const text = (p.text ?? "").trim().slice(0, SOURCE_LIMITS.passageChars);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    knowledge.push({ id: `K${knowledge.length + 1}`, text, title: clean(p.title) });
    if (knowledge.length >= SOURCE_LIMITS.passages) break;
  }

  const replyTo = clean(tenant?.emailSenderConfig?.replyTo);
  return {
    ok: true,
    value: {
      campaign,
      tenant,
      locale: resolveCampaignLocale(campaign, tenant),
      idea,
      offer,
      brand,
      voice: resolveBrandVoiceText({ tenantBrandVoice: tenant?.brandVoice }),
      knowledge,
      contact: replyTo && isEmailContact(replyTo) ? replyTo : "",
    },
  };
}
