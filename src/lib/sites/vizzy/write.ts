import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { NO_DASHES } from "@/lib/content/writingRules";
import { withWritingLanguage } from "@/lib/i18n/writingLanguage";
import { countMade } from "@/lib/loops/count";
import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { learnedFor } from "@/lib/loops/read";
import type { PageLookKey } from "@/lib/looks/keys";
import { aiUsage } from "@/lib/plans/meter";
import { loadThemeInput, type ThemeInput } from "@/lib/raise/docs/theme";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { PageCheck, SitePage } from "@/lib/types/sitePage";
import type { Tenant } from "@/lib/types/tenant";
import { firstDraft } from "../blocks/firstDraft";
import type { PageDraft } from "../blocks/schema";
import { runPageChecks } from "../pages/checkRunner";
import { getSitePage, makeSitePage, saveSitePageDraft, type ServiceResult } from "../pages/service";
import { applyFloor, fillDraft, type FloorResult, type ModelPage } from "./floor";
import { planPage, type PagePlan } from "./plan";
import { avoidText, askText, brandFacts, claimRule, fenced, ideaFacts, knowledgeText, questionsText, quotesText, rewriteWith, THINKING, voiceText, WRITE_PROMPT, WRITE_TIMEOUT_MS } from "./prompt";
import { gatherPageSources, type PageSources, type SourceDeps } from "./sources";

/**
 * Vizzy writes an idea's page (VIZZY_SITES_ENABLED): the sources gathered again, the plan worked
 * out again, one call to the text model (prompt sites.page_write, metered under site_write) with
 * structured output, then the floor in code (floor.ts), then the checks Publish runs. Saved as the
 * idea's page when it has none, or in place of its draft; the live version never changes. A draft
 * that isn't what's live is replaced only when the person said Replace the draft, and a draft
 * changed while Vizzy wrote is never overwritten. Vizzy writes its six blocks into the page as the
 * person arranged it (fillDraft): their order, the blocks Vizzy doesn't write and the ones they took
 * off stay as they were. On any failure nothing is saved.
 */

export interface WriteInput {
  campaignId: string;
  look: PageLookKey;
  /** The person's own words about the page ("aim it at landlords"): untrusted, fenced. */
  ask?: string | null;
  /** The person pressed Replace the draft. */
  replace?: boolean;
}

export interface WriteDeps extends SourceDeps {
  generate?: typeof generateJsonWithSchema;
  check?: (draft: PageDraft, campaign: Campaign, tenant: Tenant | null) => Promise<PageCheck[]>;
  theme?: (ctx: TenantContext, tenant: Tenant | null) => Promise<ThemeInput>;
  nowMs?: number;
}

export interface Written {
  page: SitePage;
  /** The idea's name, as the page's sources read it. */
  idea: string;
  /** A new page, rather than a replaced draft. */
  created: boolean;
  checks: PageCheck[];
  floor: Pick<FloorResult, "rewritten" | "fellBack" | "droppedQuotes">;
  /** Words with no proof yet, which the page was written without (IDEA_OFFER_ENABLED). */
  leftOut: string[];
}

const Str = z.string().catch("");
const ModelAnswer = z.object({
  hero: z.object({ eyebrow: Str, heading: Str, lede: Str, button: Str }).catch({ eyebrow: "", heading: "", lede: "", button: "" }),
  waitlist: z.object({ heading: Str, line: Str }).catch({ heading: "", line: "" }),
  count: z.object({ line: Str }).catch({ line: "" }),
  proof: z.array(Str).catch([]),
  faq: z.array(z.object({ q: z.number().catch(0), answer: Str })).catch([]),
});

/** The answer's shape. Lengths are held in code, not here. */
export function writeSchema(): Record<string, unknown> {
  const text = { type: "string" };
  return {
    type: "object",
    properties: {
      hero: { type: "object", properties: { eyebrow: text, heading: text, lede: text, button: text }, required: ["eyebrow", "heading", "lede", "button"] },
      waitlist: { type: "object", properties: { heading: text, line: text }, required: ["heading", "line"] },
      count: { type: "object", properties: { line: text }, required: ["line"] },
      proof: { type: "array", items: text },
      faq: { type: "array", items: { type: "object", properties: { q: { type: "integer" }, answer: text }, required: ["q", "answer"] } },
    },
    required: ["hero", "waitlist", "count", "proof", "faq"],
  };
}

/** The model's answer read softly into a page, or null when it gave nothing usable. */
export function readModelPage(raw: string | null): ModelPage | null {
  const json = raw ? parseFirstJson(raw) : null;
  if (!json || typeof json !== "object") return null;
  const parsed = ModelAnswer.safeParse(json);
  if (!parsed.success) return null;
  const page = parsed.data;
  return page.hero.heading || page.hero.lede || page.waitlist.heading ? page : null;
}

/** The draft prompt, in the page's language. */
export function writePrompt(sources: PageSources, plan: PagePlan, ask: string | null | undefined): string {
  return withWritingLanguage(
    renderPrompt(WRITE_PROMPT.id, {
      idea: fenced(sources.idea.name),
      brand_name: fenced(sources.brand.name) || "the brand",
      no_dashes: NO_DASHES,
      avoid: avoidText(sources),
      claim_rule: claimRule(sources, "8."),
      join_words: fenced(sources.idea.joinWords) || "Join the list",
      idea_facts: ideaFacts(sources),
      brand_facts: brandFacts(sources),
      voice: voiceText(sources),
      quotes: quotesText(plan.quotes),
      questions: questionsText(plan.questions),
      knowledge: knowledgeText(sources),
      ask: askText(ask),
    }),
    sources.locale,
  );
}

/** Write the idea's page as its draft. */
export async function writeIdeaPage(ctx: TenantContext, input: WriteInput, deps: WriteDeps = {}): Promise<ServiceResult<Written>> {
  const gathered = await gatherPageSources(ctx, input.campaignId, deps);
  if (!gathered.ok) return gathered;
  const sources = gathered.value;
  const page = await getSitePage(ctx, input.campaignId, deps);
  if (page?.draftChanged && !input.replace) return { ok: false, status: 409, error: "replace_needed" };

  const theme = await (deps.theme ?? ((c, t) => loadThemeInput(c, { loadTenant: async () => t })))(ctx, sources.tenant);
  const plan = planPage(sources, page, theme);
  const generate = deps.generate ?? generateJsonWithSchema;
  const usage = aiUsage(ctx, "site_write", { db: deps.db, tenant: sources.tenant });
  const raw = await generate(writePrompt(sources, plan, input.ask), { schema: writeSchema(), timeoutMs: WRITE_TIMEOUT_MS, temperature: 0.5, thinkingBudget: THINKING, usage }).catch(() => null);
  const modelPage = readModelPage(raw);
  if (!modelPage) return { ok: false, status: 502, error: "write_failed" };

  const fallback = firstDraft(sources.campaign, sources.tenant, sources.locale);
  const floor = await applyFloor(
    { page: modelPage, sources, quotes: plan.quotes, questions: plan.questions, look: input.look, fallback, ids: page?.draft.blocks.map((b) => b.id), kinds: page ? new Set(page.draft.blocks.map((b) => b.kind)) : undefined },
    rewriteWith(sources, usage, generate),
  );
  const draft = fillDraft(floor.draft, page?.draft);
  const check = deps.check ?? ((d: PageDraft, c: Campaign, t: Tenant | null) => runPageChecks(ctx, d, c, t, { db: deps.db }));
  const pageDeps = { db: deps.db, tenant: sources.tenant, check, ...(deps.nowMs !== undefined ? { nowMs: deps.nowMs } : {}) };

  // The three looks dealt for the page, beside the one it is written in.
  const chosen = isPicksKeptEnabled() ? { lookChosen: { offered: plan.looks.map((l) => l.key), used: input.look } } : {};

  let saved: SitePage | null;
  let checks: PageCheck[];
  if (!page) {
    const made = await makeSitePage(ctx, input.campaignId, { ...pageDeps, vizzy: { draft, by: "vizzy", ...chosen } });
    // Someone made the page while Vizzy wrote: their draft stays.
    if (!made.ok) return made.error === "page_exists" ? { ok: false, status: 409, error: "draft_changed" } : made;
    saved = made.value;
    checks = made.value.draftChecks;
  } else {
    const r = await saveSitePageDraft(ctx, input.campaignId, draft, { ...pageDeps, expectUpdatedAt: page.updatedAt, by: "vizzy", ...chosen });
    if (!r.ok) return r;
    checks = r.value.draftChecks;
    saved = await getSitePage(ctx, input.campaignId, deps);
    if (!saved) return { ok: false, status: 404, error: "no_page" };
  }

  // What made the words (learning loops): site_write, by Vizzy. Nothing learns from them yet.
  const now = new Date(deps.nowMs ?? Date.now());
  const made = (await learnedFor(ctx, "site_write", { promptId: WRITE_PROMPT.id, by: "vizzy" }, { now }).catch(() => null))?.stamp ?? null;
  if (made) await countMade(ctx, "site_write", made, { type: "site_page", db: deps.db, now }).catch(() => undefined);
  return { ok: true, value: { page: saved, idea: sources.idea.name, created: !page, checks, floor: { rewritten: floor.rewritten, fellBack: floor.fellBack, droppedQuotes: floor.droppedQuotes }, leftOut: sources.offer?.unproven ?? [] } };
}
