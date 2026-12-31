import { z } from "zod";
import { generateTextWithDeadline, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { fencedContext } from "@/lib/agents/prompts/compose";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { ideasBlock, ideasToTell } from "@/lib/brandContext/ideas";
import { figuresForWriting } from "@/lib/brandFigures/forWriting";
import { lastPick, skillsForNode, type AskSkills, type SkillsForPiece } from "@/lib/brandSkills/writers/forPieces";
import { withoutMonth } from "@/lib/brandFigures/render";
import { withoutReferences } from "@/lib/brandFigures/render";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { aiUsage } from "@/lib/plans/meter";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { setBlogOutline } from "@/lib/tenant/workspaceContent";
import { briefCoverage } from "@/lib/competitors/planning";
import { readContentStrategy } from "@/lib/contentStrategy/store";
import { inBrandLanguage } from "@/lib/i18n/writingLanguage";
import { briefWithPress } from "@/lib/publishers/press";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { PageKind } from "@/lib/types/contentStrategy";
import { PAGE_KIND_LABEL } from "@/lib/types/contentStrategy";
import { BlogOutlineSchema, OUTLINE_FORMATS, type BlogBrief, type BlogOutline, type ContentPlan, type OutlineEvidence, type OutlineFormat } from "@/lib/types/contentPlan";
import { writerMapBlock, type ArticleMap } from "./articleMap";
import { briefOf, formatEntities, formatQuestions, textKey } from "./brief";
import { pressBlock, theirBarBlock, theirPointsBlock } from "./draft";
import { blogOutlineThinkingBudget, isBlogEditorialEnabled, isBlogOutlineEnabled } from "./flags";
import { articleFigures } from "./figures";
import { focusedBrief, isChoosingHeading, isChoosingQuestion } from "./focus";
import { evidenceItems, evidenceKey, FORMAT_MEANS, keptEvidence, type EvidenceItem } from "./outlineEvidence";
import { refreshAnswers } from "./seen";

/**
 * An article's outline, made before it is written (CREATE_BLOG_OUTLINE_ENABLED, the article_outline
 * grant): the one question it argues and its answer, the format that fits, a claim per section with
 * what backs it, and the figures that would make it stronger. One call reads only what the plan and
 * its brief already hold, all of it fenced as data; code then checks the answer. No outline, never an
 * error, when the call fails, runs long or leaves fewer than 2 sections: the article is then written
 * as it was before. (`outline.ts` is another thing: it reads a finished article for the checklist.)
 */

/** A person waits this long at most, from the button or on Generate. */
export const OUTLINE_MS = 45_000;
/** Shorter than this isn't worth starting. */
const MIN_MS = 5_000;

const MAX_SECTIONS = 9;
const MIN_SECTIONS = 2;
const MAX_MISSING = 3;
const MAX_EVIDENCE = 4;
/** One proof asset or note in the prompt, at most (the brief keeps up to 4,000 characters of proof). */
const ITEM_CHARS = 800;

const TAG: Record<OutlineEvidence["kind"], string> = { source: "S", proof: "P", note: "N", figure: "F" };
const KIND_SAID: Record<OutlineEvidence["kind"], string> = {
  source: "a source the article may cite",
  proof: "the brand's own proof",
  note: "what the brand's team has seen first hand",
  figure: "the brand's own figure, counted from its product",
};

/** Said to the maker only when the brand has figures approved (BRAND_FIGURES_ENABLED). */
const FIGURES_NOTE =
  ' A row such as F1 is one of the brand\'s own figures: no other article has it, so name it for the section it bears on. Its number is left out here and goes into the article later, so say what it shows in words, never guess the number or name a month for it, and leave "missing" empty for that section.';

export interface OutlineDeps {
  db?: FirestoreLike;
  generate?: (prompt: string, opts: { timeoutMs: number; json: true; thinkingBudget: number; usage: AiUsage }) => Promise<string | null>;
  usage?: AiUsage;
  now?: () => Date;
  /** The approved plan's slots (tests inject them); read only for an article that came from the plan. */
  readPlan?: (ctx: TenantContext, deps: { db?: FirestoreLike }) => Promise<{ slots: ReadonlyArray<{ id: string; kind: PageKind }> } | null>;
  /** Whether the brand may plan articles this way (tests inject the answer). */
  canUse?: (ctx: TenantContext) => Promise<boolean>;
  /** Told when the brand's own ideas couldn't be read, so the outline was made without them. */
  onIdeasUnread?: () => void;
}

/** Whether this brand's articles get an outline: the switch, then the grant. A brand that can't be read has none. */
export async function outlineOn(ctx: TenantContext, deps: Pick<OutlineDeps, "canUse"> = {}): Promise<boolean> {
  return isBlogOutlineEnabled() && (await (deps.canUse ?? ((c) => brandCanUse(c, "article_outline")))(ctx).catch(() => false));
}

/** The content plan's kind of page as a format to start from; a tool, a video, a refresh and a combine say nothing about one. */
const FORMAT_OF_KIND: Partial<Record<PageKind, OutlineFormat>> = { guide: "guide", list: "list", comparison: "comparison", news: "news" };

async function planKind(ctx: TenantContext, brief: BlogBrief, deps: OutlineDeps): Promise<PageKind | null> {
  const slotId = brief.basedOn?.slotId;
  if (!slotId) return null;
  const plan = await (deps.readPlan ?? readContentStrategy)(ctx, { db: deps.db }).catch(() => null);
  const kind = plan?.slots.find((s) => s.id === slotId)?.kind;
  return kind && FORMAT_OF_KIND[kind] ? kind : null;
}

/** The material as numbered rows (S1, P1, F1, N1), and which row is which. */
export function numbered(items: readonly EvidenceItem[]): { text: string; byTag: Map<string, EvidenceItem> } {
  const byTag = new Map<string, EvidenceItem>();
  const counts = { source: 0, proof: 0, note: 0, figure: 0 };
  const untag = (s: string) => s.replace(/<\/?\s*material[^>]*>/gi, " ").replace(/\s+/g, " ").trim();
  const lines = items.map((item) => {
    const tag = `${TAG[item.kind]}${++counts[item.kind]}`;
    byTag.set(tag, item);
    const what = [KIND_SAID[item.kind], item.kind === "figure" ? "" : untag(item.name)].filter(Boolean).join(", ");
    return `${tag} (${what}): ${untag(item.text).slice(0, ITEM_CHARS)}`;
  });
  return { text: lines.join("\n"), byTag };
}

/** One line of the model's, with no dash as punctuation, cut at the end of a sentence or a word when it is too long. */
function line(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const text = v
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/(?<=\S) - (?=\S)/g, ", ");
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "));
  if (sentence > max / 2) return head.slice(0, sentence + 1);
  const word = head.lastIndexOf(" ");
  return (word > max / 2 ? head.slice(0, word) : head).trimEnd();
}

/** Whether a text states a figure, as an article's are read; a year on its own only dates a thing. */
const statesFigure = (text: string) => articleFigures(text).some((f) => !/^(19|20)\d\d$/.test(f.display));

const RawSchema = z.object({
  question: z.unknown(),
  answer: z.unknown(),
  format: z.unknown(),
  sections: z.array(z.unknown()).catch([]),
  missing: z.array(z.unknown()).catch([]),
});

/**
 * The model's answer as an outline, or null. Code decides what stands: a format outside the list is
 * Other, a row it was never given is dropped, a heading said twice is kept once, a section with a
 * figure behind it is missing none, sections past 9 go, and with fewer than 2 left there is no
 * outline. `onQuestion`: neither writer nor checklist lets a section stray into choosing a product,
 * so one that does goes too, unless the question it settled on is about choosing.
 */
export function readOutline(raw: string | null, args: { byTag: ReadonlyMap<string, EvidenceItem>; question: string; at: string; onQuestion?: boolean }): BlogOutline | null {
  const parsed = RawSchema.safeParse(raw ? parseFirstJson(raw) : null);
  if (!parsed.success) return null;
  const items = [...args.byTag.values()];
  const textOf = new Map<string, string[]>();
  for (const item of items) textOf.set(evidenceKey(item), [...(textOf.get(evidenceKey(item)) ?? []), item.text]);
  // A plan names a figure by its evidence, never in its words: "F1" is another figure once a newer one is approved.
  const said = (value: unknown, max: number) => line(typeof value === "string" ? withoutReferences(value) : value, max);
  const question = said(parsed.data.question, 300) || args.question.slice(0, 300);
  const noChoosing = Boolean(args.onQuestion) && !isChoosingQuestion(question);
  const headings = new Set<string>();
  const sections = parsed.data.sections.flatMap((s) => {
    if (!s || typeof s !== "object") return [];
    const row = s as { heading?: unknown; claim?: unknown; evidence?: unknown; missing?: unknown };
    const heading = said(row.heading, 120).replace(/^#+\s*/, "");
    const key = textKey(heading);
    if (!key || headings.has(key) || (noChoosing && isChoosingHeading(heading))) return [];
    headings.add(key);
    const tags = Array.isArray(row.evidence) ? row.evidence.flatMap((t) => (typeof t === "string" ? (t.toUpperCase().match(/\b[SPNF]\d{1,2}\b/g) ?? []) : [])) : [];
    const evidence = tags.flatMap((t) => {
      const item = args.byTag.get(t);
      return item ? [{ kind: item.kind, ref: item.ref }] : [];
    });
    const kept = keptEvidence(evidence, items).slice(0, MAX_EVIDENCE);
    const hasFigure = kept.some((e) => e.kind === "figure" || (textOf.get(evidenceKey(e)) ?? []).some(statesFigure));
    return [{ heading, claim: said(row.claim, 240), evidence: kept, missing: hasFigure ? "" : said(row.missing, 160) }];
  });
  if (sections.length < MIN_SECTIONS) return null;
  const outline = BlogOutlineSchema.safeParse({
    question,
    answer: said(parsed.data.answer, 240),
    format: typeof parsed.data.format === "string" ? parsed.data.format.trim().toLowerCase() : "other",
    sections: sections.slice(0, MAX_SECTIONS),
    missing: [...new Set(parsed.data.missing.map((m) => said(m, 160)).filter(Boolean))].slice(0, MAX_MISSING),
    by: "model",
    at: args.at,
  });
  return outline.success ? outline.data : null;
}

/** How many sections the writer will write, and what one of them must be: the two writers differ. */
const SECTIONS_WANTED = {
  editorial: "4 to 6 sections. One of them is about where it goes wrong: the common mistakes, the trade-offs, or when not to do it",
  standard: "5 to 7 sections, each headed by a question a buyer would ask",
};

/** The checklist's "Stays on its question", said to the maker while the question isn't about choosing. */
const STAY_ON_QUESTION =
  ' The question isn\'t about choosing a product, so no section is either: none on alternatives, on who the competitors are, or on the "top 5" or "best tools". Two ways of working can be compared, without "versus" or "vs" in the heading: "Weekly or daily checks?".';

/**
 * The outline's prompt, from the plan and its brief alone. The writer's own blocks say what
 * competitors and the press cover, how deep they go and how the brand names things, so the outline
 * and the article read the same rules, and follow the same skills of the brand's
 * (BRAND_SKILLS_WRITERS_ENABLED): `skills` hands over the article's own answer, else it asks.
 */
export async function outlinePrompt(
  ctx: TenantContext,
  args: { workspaceId: string; plan: ContentPlan; map?: ArticleMap | null; skills?: AskSkills | null },
  deps: OutlineDeps = {},
): Promise<{ prompt: string; byTag: Map<string, EvidenceItem>; question: string; onQuestion: boolean; skills: SkillsForPiece | null }> {
  const { plan } = args;
  const hub = plan.graph.nodes.find((n) => n.type === "hub");
  // Asked first, so it runs beside every read below.
  const asked = (args.skills ?? (hub ? skillsForNode(ctx, plan, hub, { db: deps.db }) : null))?.() ?? null;
  const editorial = isBlogEditorialEnabled();
  const whole = await briefWithPress(ctx, await refreshAnswers(ctx, briefOf(plan), { db: deps.db }, `${args.workspaceId}/${plan.id}`));
  const question = whole.primaryQuestion.trim() || plan.scope.spark.trim() || plan.name;
  const brief = editorial ? focusedBrief(whole, question) : whole;
  const onQuestion = editorial && !isChoosingQuestion(question);
  const [coverage, kind, own, skills, ideas] = await Promise.all([briefCoverage(ctx, brief).catch(() => null), planKind(ctx, brief, deps), figuresForWriting(ctx, { db: deps.db, now: deps.now }), asked, ideasToTell(ctx, deps.db)]);
  if (!ideas) deps.onIdeasUnread?.();
  const ownIdeas = ideasBlock(ideas);
  const material = numbered(evidenceItems(brief, plan.knowledge.proofAssets ?? [], { press: Boolean(brief.press), notes: editorial, ...(own ? { figures: own.figures.map(withoutMonth) } : {}) }));
  const entities = formatEntities(brief.entities);
  const prompt = renderPrompt("content.blog_outline", {
    brand_name: (args.map?.identity.name.trim() || brief.publisherName.trim() || plan.name).replace(/["\n]/g, " ").slice(0, 120),
    primary_question: question,
    spark: plan.scope.spark || "(none)",
    brief: hub?.brief || "(none)",
    questions: formatQuestions(brief),
    buyer_context: fencedContext("What the operator knows buyers ask", "buyer_questions", brief.buyerQuestions.replace(/<\/?\s*buyer_questions[^>]*>/gi, " ")),
    entities: entities ? `What the article is about, and how each thing relates to the brand:\n${entities}` : "",
    brand_map: writerMapBlock(args.map ?? null, brief),
    competitors: theirPointsBlock(coverage) + theirBarBlock(coverage),
    press: brief.press ? pressBlock(brief) : "",
    brand_ideas: ownIdeas ? `\n\n${ownIdeas}` : "",
    material: material.text || "(nothing yet: argue from the questions and the angle, and say which figures are missing)",
    formats: OUTLINE_FORMATS.map((f) => `- ${f}: ${FORMAT_MEANS[f]}`).join("\n"),
    format_hint: kind ? `\nThe brand's content plan has this down as a ${PAGE_KIND_LABEL[kind]}: use "${FORMAT_OF_KIND[kind]}" unless the question clearly needs another.` : "",
    sections: editorial ? SECTIONS_WANTED.editorial : SECTIONS_WANTED.standard,
    figures_note: own ? FIGURES_NOTE : "",
    stay_on_question: onQuestion ? STAY_ON_QUESTION : "",
    brand_skills: skills?.block ? `\n\n${skills.block}` : "",
  });
  return { prompt, byTag: material.byTag, question, onQuestion, skills };
}

/**
 * Make an article's outline from the plan as it is stored, or null. Metered under `blog_outline`.
 * Saves nothing (keepOutline does) and asks no switch: the caller has asked `outlineOn`.
 */
export async function makeOutline(
  ctx: TenantContext,
  args: { workspaceId: string; plan: ContentPlan; map?: ArticleMap | null; timeoutMs?: number; skills?: AskSkills | null },
  deps: OutlineDeps = {},
): Promise<BlogOutline | null> {
  const started = Date.now();
  const budget = args.timeoutMs ?? OUTLINE_MS;
  const usage = deps.usage ?? aiUsage(ctx, "blog_outline", { db: deps.db });
  try {
    const { prompt, byTag, question, onQuestion, skills } = await outlinePrompt(ctx, args, deps);
    const asked = await inBrandLanguage(prompt, usage);
    const timeoutMs = budget - (Date.now() - started);
    if (timeoutMs < MIN_MS) return null;
    const raw = await (deps.generate ?? generateTextWithDeadline)(asked, { timeoutMs, json: true, thinkingBudget: blogOutlineThinkingBudget(), usage });
    const outline = readOutline(raw, { byTag, question, onQuestion, at: (deps.now ?? (() => new Date()))().toISOString() });
    // Kept so the article follows the same ones, and so a "Not for this" or a change to one of them plans it again.
    const picked = lastPick(skills);
    return outline && picked ? { ...outline, skills: { ...picked, used: (skills?.used ?? []).map(({ skillId, version }) => ({ skillId, version })) } } : outline;
  } catch (err) {
    console.warn(`[blog outline] not made: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    return null;
  }
}

/**
 * Keep an outline the model made on the plan's brief, and count it made where it is saved
 * (LOOPS_ENABLED). False when the plan is gone or the save failed: nothing is counted then.
 */
export async function keepOutline(ctx: TenantContext, args: { workspaceId: string; planId: string; outline: BlogOutline }, deps: { db?: FirestoreLike } = {}): Promise<boolean> {
  const kept = await setBlogOutline(ctx, args.workspaceId, args.planId, args.outline, deps.db).catch((err) => {
    console.error("[blog outline] keeping it failed", err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  });
  if (kept) await countMade(ctx, "blog_outline", (await learnedFor(ctx, "blog_outline", { promptId: "content.blog_outline" })).stamp, { type: "content_plan", db: deps.db });
  return kept;
}
