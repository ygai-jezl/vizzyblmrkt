import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { NO_DASHES } from "@/lib/content/writingRules";
import { withWritingLanguage } from "@/lib/i18n/writingLanguage";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import type { PageLookKey } from "@/lib/looks/keys";
import { aiUsage } from "@/lib/plans/meter";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { PageCheck, SitePage } from "@/lib/types/sitePage";
import type { Tenant } from "@/lib/types/tenant";
import { fit } from "../blocks/starting";
import { BLOCK_LIMITS, BlockSchema, PageDraftSchema, type PageDraft, type Quote, type VizzyBlock, type VizzyBlockKind } from "../blocks/schema";
import { runPageChecks } from "../pages/checkRunner";
import { getSitePage, sameDraft, saveSitePageDraft, type ServiceResult } from "../pages/service";
import { floorFields, ownDomains, pickedQuestions, quotesFrom, tidyField, unprovenIn, type FloorField } from "./floor";
import { answerableQuestions, quotesToOffer } from "./plan";
import { avoidText, askText, brandFacts, CHANGE_PROMPT, claimRule, fenced, ideaFacts, knowledgeText, questionsText, quotesText, rewriteWith, THINKING, WRITE_TIMEOUT_MS } from "./prompt";
import { gatherPageSources, type SourceDeps } from "./sources";

/**
 * Vizzy changes an idea's page draft (VIZZY_SITES_ENABLED): one block's words as the person asks
 * (one call, prompt sites.block_change, metered under site_write), or the look (no model call).
 * The block's words are held to the same floor as a draft; the other five blocks stay exactly as
 * they were. Saved as a draft change only if the draft is still the one Vizzy read: a person who
 * typed meanwhile keeps their words, and nothing is saved.
 */

export interface ChangeInput {
  campaignId: string;
  /** The block to change, by its kind. */
  block?: VizzyBlockKind | null;
  /** The person's words about the block: untrusted, fenced. */
  ask?: string | null;
  /** A new look, with no model call. */
  look?: PageLookKey | null;
}

export interface ChangeDeps extends SourceDeps {
  generate?: typeof generateJsonWithSchema;
  check?: (draft: PageDraft, campaign: Campaign, tenant: Tenant | null) => Promise<PageCheck[]>;
  nowMs?: number;
}

export interface Changed {
  page: SitePage;
  /** The idea's name, as the page's sources read it. */
  idea: string;
  what: "block" | "look";
  block: VizzyBlockKind | null;
  /** Whether anything changed: false when Vizzy's words were the same, or none passed the floor. */
  changed: boolean;
  checks: PageCheck[];
  /** Words Vizzy left out as nothing proves them yet (IDEA_OFFER_ENABLED): asked for, or in the words it changed. */
  leftOut: string[];
}

const TEXT = { type: "string" };
/** Each block's fields as the model answers them, with their limits for the prompt. */
const SHAPES: Record<VizzyBlockKind, { help: string; shape: string; schema: Record<string, unknown> }> = {
  hero: {
    help: `- eyebrow (up to ${BLOCK_LIMITS.eyebrow}), heading (up to ${BLOCK_LIMITS.heading}, never empty), lede (up to ${BLOCK_LIMITS.lede}), button (up to ${BLOCK_LIMITS.button}, never empty)`,
    shape: '{"eyebrow":"","heading":"","lede":"","button":""}',
    schema: { type: "object", properties: { eyebrow: TEXT, heading: TEXT, lede: TEXT, button: TEXT }, required: ["eyebrow", "heading", "lede", "button"] },
  },
  waitlist: {
    help: `- heading (up to ${BLOCK_LIMITS.waitlistHeading}), line (up to ${BLOCK_LIMITS.waitlistLine})`,
    shape: '{"heading":"","line":""}',
    schema: { type: "object", properties: { heading: TEXT, line: TEXT }, required: ["heading", "line"] },
  },
  count: {
    help: `- line (up to ${BLOCK_LIMITS.countLine}), keeping {count} exactly where the number goes`,
    shape: '{"line":"{count} people have joined"}',
    schema: { type: "object", properties: { line: TEXT }, required: ["line"] },
  },
  proof: {
    help: `- proof: the ids of up to ${BLOCK_LIMITS.quotes} quotes, best first, from the quotes offered (C ids are on the page now, Q ids are found in the brand's knowledge). Write only ids, never quote words.`,
    shape: '{"proof":["C1","Q2"]}',
    schema: { type: "object", properties: { proof: { type: "array", items: TEXT } }, required: ["proof"] },
  },
  faq: {
    help: `- faq: for each question offered to keep, its number "q" and an "answer" (up to ${BLOCK_LIMITS.answer}) from the sources or its current answer.`,
    shape: '{"faq":[{"q":1,"answer":""}]}',
    schema: { type: "object", properties: { faq: { type: "array", items: { type: "object", properties: { q: { type: "integer" }, answer: TEXT }, required: ["q", "answer"] } } }, required: ["faq"] },
  },
  footer: {
    help: `- line (up to ${BLOCK_LIMITS.footerLine}). The contact comes from settings and is not yours to change.`,
    shape: '{"line":""}',
    schema: { type: "object", properties: { line: TEXT }, required: ["line"] },
  },
};

/** The block as the prompt shows it, every value fenced. */
function currentText(block: VizzyBlock): string {
  switch (block.kind) {
    case "hero":
      return `eyebrow: ${fenced(block.eyebrow)}\nheading: ${fenced(block.heading)}\nlede: ${fenced(block.lede)}\nbutton: ${fenced(block.button)}`;
    case "waitlist":
      return `heading: ${fenced(block.heading)}\nline: ${fenced(block.line)}`;
    case "count":
      return `line: ${fenced(block.line)}`;
    case "proof":
      return block.quotes.length ? block.quotes.map((q, i) => `C${i + 1}: "${fenced(q.quote)}" (${[q.name, q.from].filter(Boolean).map(fenced).join("; ")})`).join("\n") : "(no quotes)";
    case "faq":
      return block.items.length ? block.items.map((q) => `Q: ${fenced(q.question)}\nA: ${fenced(q.answer)}`).join("\n") : "(no questions)";
    case "footer":
      return `line: ${fenced(block.line)}`;
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const squashed = (s: string) => s.replace(/\s+/g, " ").trim();
/**
 * A field after the floor, against what it said: empty keeps the words before (the prompt asks for
 * every field, so empty is a slip), and words the same as before once the floor has tidied them
 * keep the person's own, with their line breaks and any address they typed, so a block Vizzy didn't
 * really change is never saved or charged.
 */
const keptWith = (own: ReadonlySet<string>) => (next: string | undefined, before: string, max: number) =>
  !next || squashed(next) === squashed(before) || squashed(next) === squashed(tidyField(before, max, own)) ? before : next;

/** Change a block's words, or the look, on the idea's page draft. */
export async function changeIdeaPage(ctx: TenantContext, input: ChangeInput, deps: ChangeDeps = {}): Promise<ServiceResult<Changed>> {
  const page = await getSitePage(ctx, input.campaignId, deps);
  if (!page) return { ok: false, status: 404, error: "no_page" };
  const gathered = await gatherPageSources(ctx, input.campaignId, deps);
  if (!gathered.ok) return gathered;
  const sources = gathered.value;
  const check = deps.check ?? ((d: PageDraft, c: Campaign, t: Tenant | null) => runPageChecks(ctx, d, c, t, { db: deps.db }));
  // A change keeps the draft's mark as it was: only a draft Vizzy wrote whole counts as drafted by Vizzy.
  const save = async (draft: PageDraft) =>
    saveSitePageDraft(ctx, input.campaignId, draft, { db: deps.db, tenant: sources.tenant, check, expectUpdatedAt: page.updatedAt, ...(deps.nowMs !== undefined ? { nowMs: deps.nowMs } : {}) });

  // The look alone: no model call and no credits.
  if (!input.block) {
    if (!input.look) return { ok: false, status: 400, error: "nothing_to_change" };
    if (input.look === page.draft.look) return { ok: true, value: { page, idea: sources.idea.name, what: "look", block: null, changed: false, checks: page.draftChecks, leftOut: [] } };
    const r = await save({ ...page.draft, look: input.look });
    if (!r.ok) return r;
    return { ok: true, value: { page: (await getSitePage(ctx, input.campaignId, deps)) ?? page, idea: sources.idea.name, what: "look", block: null, changed: true, checks: r.value.draftChecks, leftOut: [] } };
  }

  const kind = input.block;
  const ask = fenced(input.ask);
  if (!ask) return { ok: false, status: 400, error: "ask_missing" };
  const current = page.draft.blocks.find((b): b is VizzyBlock => b.kind === kind);
  if (!current) return { ok: false, status: 400, error: "block_not_found" };

  const offeredQuotes = kind === "proof" ? quotesToOffer(sources) : [];
  const currentQuestions = current.kind === "faq" ? current.items.map((i) => i.question) : [];
  const offeredQuestions = kind === "faq" ? [...new Set([...currentQuestions, ...answerableQuestions(sources, BLOCK_LIMITS.questions)])].slice(0, BLOCK_LIMITS.questions) : [];
  const shape = SHAPES[kind];
  const prompt = withWritingLanguage(
    renderPrompt(CHANGE_PROMPT.id, {
      block: kind === "faq" ? "FAQ" : kind[0]!.toUpperCase() + kind.slice(1),
      idea: fenced(sources.idea.name),
      brand_name: fenced(sources.brand.name) || "the brand",
      no_dashes: NO_DASHES,
      avoid: avoidText(sources),
      claim_rule: claimRule(sources, "9.", true),
      fields_help: shape.help,
      current: currentText(current),
      facts: `${ideaFacts(sources)}\n${brandFacts(sources)}`,
      quotes: quotesText(offeredQuotes),
      questions: questionsText(offeredQuestions),
      knowledge: knowledgeText(sources),
      ask: askText(ask),
      shape: shape.shape,
    }),
    sources.locale,
  );
  const generate = deps.generate ?? generateJsonWithSchema;
  const usage = aiUsage(ctx, "site_write", { db: deps.db, tenant: sources.tenant });
  const raw = await generate(prompt, { schema: shape.schema, timeoutMs: WRITE_TIMEOUT_MS, temperature: 0.5, thinkingBudget: THINKING, usage }).catch(() => null);
  const json = raw ? parseFirstJson(raw) : null;
  if (!json || typeof json !== "object") return { ok: false, status: 502, error: "change_failed" };
  const a = json as Record<string, unknown>;

  // The block's own words are part of what a number may come from.
  const withCurrent = { ...sources, knowledge: [...sources.knowledge, { id: "NOW", text: currentText(current), title: "" }] };
  const rewrite = rewriteWith(sources, usage, generate);
  const fields = (list: Array<[string, number, string, Pick<FloorField, "needsCount" | "isTitle">?]>): FloorField[] => list.map(([key, max, fallback, more]) => ({ key, text: str(a[key]), max, fallback, before: fallback, ...more }));

  const kept = keptWith(ownDomains(sources));
  let next: VizzyBlock;
  switch (current.kind) {
    case "hero": {
      const { texts } = await floorFields(fields([["eyebrow", BLOCK_LIMITS.eyebrow, current.eyebrow, { isTitle: true }], ["heading", BLOCK_LIMITS.heading, current.heading, { isTitle: true }], ["lede", BLOCK_LIMITS.lede, current.lede], ["button", BLOCK_LIMITS.button, current.button]]), withCurrent, rewrite);
      next = { ...current, eyebrow: kept(texts.eyebrow, current.eyebrow, BLOCK_LIMITS.eyebrow), heading: kept(texts.heading, current.heading, BLOCK_LIMITS.heading), lede: kept(texts.lede, current.lede, BLOCK_LIMITS.lede), button: kept(texts.button, current.button, BLOCK_LIMITS.button) };
      break;
    }
    case "waitlist": {
      const { texts } = await floorFields(fields([["heading", BLOCK_LIMITS.waitlistHeading, current.heading], ["line", BLOCK_LIMITS.waitlistLine, current.line]]), withCurrent, rewrite);
      next = { ...current, heading: kept(texts.heading, current.heading, BLOCK_LIMITS.waitlistHeading), line: kept(texts.line, current.line, BLOCK_LIMITS.waitlistLine) };
      break;
    }
    case "count": {
      const { texts } = await floorFields(fields([["line", BLOCK_LIMITS.countLine, current.line, { needsCount: true }]]), withCurrent, rewrite);
      next = { ...current, line: kept(texts.line, current.line, BLOCK_LIMITS.countLine) };
      break;
    }
    case "footer": {
      const { texts } = await floorFields(fields([["line", BLOCK_LIMITS.footerLine, current.line]]), withCurrent, rewrite);
      next = { ...current, line: kept(texts.line, current.line, BLOCK_LIMITS.footerLine) };
      break;
    }
    case "proof": {
      const ids = Array.isArray(a.proof) ? a.proof.filter((x): x is string => typeof x === "string") : [];
      const picked: Quote[] = [];
      for (const id of new Set(ids)) {
        const onPage = /^C(\d)$/.exec(id);
        const q = onPage ? current.quotes[Number(onPage[1]) - 1] : quotesFrom([id], offeredQuotes, sources).quotes[0];
        if (q && picked.length < BLOCK_LIMITS.quotes && !picked.some((k) => k.quote === q.quote)) picked.push(q);
      }
      next = { ...current, quotes: picked };
      break;
    }
    case "faq": {
      const picks = pickedQuestions(Array.isArray(a.faq) ? a.faq.map((f) => ({ q: Number((f as Record<string, unknown>)?.q), answer: str((f as Record<string, unknown>)?.answer) })) : [], offeredQuestions);
      const { texts } = await floorFields(
        picks.map((p) => {
          const now = current.items.find((i) => i.question === offeredQuestions[p.q - 1])?.answer;
          return { key: `faq.${p.q}`, text: p.answer, max: BLOCK_LIMITS.answer, fallback: now ?? null, before: now };
        }),
        withCurrent,
        rewrite,
      );
      const before = (question: string) => current.items.find((i) => i.question === question)?.answer ?? "";
      next = {
        ...current,
        items: picks
          .map((p) => {
            const question = fit(offeredQuestions[p.q - 1]!, BLOCK_LIMITS.question);
            const answer = texts[`faq.${p.q}`] ?? "";
            return { question, answer: answer ? kept(answer, before(question), BLOCK_LIMITS.answer) : "" };
          })
          .filter((i) => i.question && i.answer),
      };
      break;
    }
  }

  const block = BlockSchema.parse(next);
  // Asked to make a claim nothing proves yet, or one the person had typed went as the words around it changed: Vizzy says so.
  const isTitle = kind === "hero";
  // A claim in the idea's own name, up in the heading, is its name and not Vizzy saying it.
  const there = new Set(unprovenIn(currentText(next), sources, isTitle));
  const leftOut = [...new Set([...unprovenIn(ask, sources, isTitle), ...unprovenIn(currentText(current), sources, isTitle)])].filter((word) => !there.has(word));
  const draft = PageDraftSchema.parse({ ...page.draft, blocks: page.draft.blocks.map((b) => (b.id === current.id ? block : b)) });
  if (sameDraft(draft, page.draft)) return { ok: true, value: { page, idea: sources.idea.name, what: "block", block: kind, changed: false, checks: page.draftChecks, leftOut } };
  const r = await save(draft);
  if (!r.ok) return r;
  // What made the block's words (learning loops): site_write, by Vizzy, as a whole draft is. Nothing learns from them yet.
  const now = new Date(deps.nowMs ?? Date.now());
  const made = (await learnedFor(ctx, "site_write", { promptId: CHANGE_PROMPT.id, by: "vizzy" }, { now }).catch(() => null))?.stamp ?? null;
  if (made) await countMade(ctx, "site_write", made, { type: "site_page", db: deps.db, now }).catch(() => undefined);
  return { ok: true, value: { page: (await getSitePage(ctx, input.campaignId, deps)) ?? page, idea: sources.idea.name, what: "block", block: kind, changed: true, checks: r.value.draftChecks, leftOut } };
}
