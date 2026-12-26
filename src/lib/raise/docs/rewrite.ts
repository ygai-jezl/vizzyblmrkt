import { z } from "zod";
import { parseFirstJson, type AiUsage, type generateJsonWithSchema } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { claimsIn } from "./claims";
import {
  ModelSlideSchema,
  NEEDS_RULE,
  audienceWords,
  authorsText,
  brandForPrompt,
  clip,
  compareRows,
  fenced,
  gapWarning,
  itemNames,
  needsFor,
  nounTell,
  numbersText,
  numberTell,
  packText,
  named,
  renameTokens,
  requestsOf,
  responseSchema,
  teamPeople,
  type BuildCtx,
  type ModelSlide,
} from "./draft";
import { deckLanguage, isEnglishDeck } from "./language";
import { languageName } from "@/lib/i18n/locale";
import { withWritingLanguage } from "@/lib/i18n/writingLanguage";
import { isConnectorMonthsEnabled } from "@/lib/connectors/flags";
import { EVIDENCE_ITEMS, EVIDENCE_KEYS, meetsMonths, type EvidenceKey } from "./evidence";
import { pointsCap } from "./layouts";
import { currenciesIn } from "./currencies";
import { fillBlock } from "./metrics";
import { AMOUNT_NEED, MISSING_SECTION, SECTION_BRIEF, guidanceFor, outlineFor } from "./outlines";
import type { RaisePack } from "./pack";
import { labelWords } from "./text";
import { RAISE_DOC_LIMITS as L, newId, type DeckAudience, type DeckStage, type LayoutKey, type MetricBlock, type OutlineId, type SectionKey, type Slide, type SlideNeed } from "./types";
import { MISSING_WORDS, SECTION_LABEL } from "./words";

/**
 * Rewriting slides with the model: the parts revise_raise_doc (revise.ts) and a draft's fix pass
 * (draft.ts) share. The prompt (raise.deck_revise), its answer's shape and how an answer becomes a
 * slide, from the deck's audience, stage, slides, tasks, pack and reader, with no saved deck. The
 * model never writes a figure: a slide keeps its own blocks frozen and new ones are filled by the
 * server, and team people come only from the brand's own list.
 *
 * draft.ts loads this file only when its fix pass runs, so the two never import each other at
 * load: this one imports draft.ts, and revise.ts imports both.
 */

export const REVISE_PROMPT = { id: "raise.deck_revise", version: 4 } as const;
export const REVISE_PROMPT_TAG = `${REVISE_PROMPT.id}@${REVISE_PROMPT.version}`;
export const REVISE_TIMEOUT_MS = 75_000;
/** The fix pass's model call waits at most this long, so a draft still saves in time. */
export const FIX_TIMEOUT_MS = 30_000;
const THINKING = 512;

// ----- Needs a number answers ------------------------------------------------------------------

const isEvidenceKey = (k: unknown): k is EvidenceKey => typeof k === "string" && (EVIDENCE_KEYS as readonly string[]).includes(k);

/**
 * The Needs a number on this slide answers: once the slide holds a number, it stops asking for
 * one; and a Need for an item of evidence clears when a number of that item lands (a typed one by
 * what it says it is). The one exception (meetsMonths): with month rows on, a lender's Need for 12
 * months isn't met by YouGrow's number over fewer months (`outline` says what the deck wants).
 */
export function settledNeeds(section: SectionKey, blocks: readonly MetricBlock[], needs: SlideNeed[], outline?: OutlineId): SlideNeed[] {
  if (!blocks.length) return needs;
  const answered = new Set<string>();
  for (const k of ["demand", "market", "sales"] as const) if (MISSING_SECTION[k] === section) answered.add(MISSING_WORDS[k]);
  const amount = AMOUNT_NEED[section];
  if (amount && blocks.some((b) => b.unit === "money")) answered.add(amount);
  const monthRows = isConnectorMonthsEnabled();
  const shows = (n: SlideNeed) => new Set<string>(blocks.flatMap((b) => (!meetsMonths(outline, section, n.evidence, b, monthRows) ? [] : b.meaning === "typed" ? (b.about ? [b.about] : []) : [b.meaning])));
  const landed = (n: SlideNeed) => {
    if (!isEvidenceKey(n.evidence)) return false;
    const held = shows(n);
    return EVIDENCE_ITEMS[n.evidence].measures.some((m) => held.has(m));
  };
  return needs.filter((n) => !answered.has(n.text) && !landed(n));
}

// ----- The prompt ------------------------------------------------------------------------------

export type TaskKind = "rewrite" | "notes" | "new";
export interface Task {
  ref: string;
  kind: TaskKind;
  /** The slide it changes, or the new slide's id. */
  id: string;
  ask: string;
  section?: SectionKey;
  layout?: LayoutKey;
}

/** The deck a prompt is for: its readers and stage. */
export interface DeckKind {
  audience: DeckAudience;
  stage: DeckStage;
}

/** A number on a slide, for the model: its figure, name, period and label, what it counts and the noun after it. */
function blockText(b: MetricBlock, now: Date): string {
  const tell = b.meaning === "typed" ? ` Typed by the person: say only what its name says.${b.about ? ` ${numberTell(b.about, b.grain)}` : ""}` : ` ${numberTell(b.meaning, b.grain)}`;
  const noun = nounTell(b.unit, b.noun);
  return `Number {{${b.id}}}: ${fenced(b.display) || "none yet"} (${fenced(b.name)}${b.periodWords ? `, ${fenced(b.periodWords)}` : ""}, ${fenced(labelWords(b, now))}).${tell}${noun}`;
}

function slideText(s: Slide, n: number, now: Date): string {
  const lines = [`Slide ${n} (${s.section}, layout ${s.layout}):`, `Headline: ${fenced(s.headline)}`];
  for (const p of s.points) lines.push(`Point: ${fenced(p)}`);
  if (s.compare) {
    lines.push(`Columns: ${fenced(s.compare.leftTitle)} | ${fenced(s.compare.rightTitle)}`);
    for (const r of s.compare.rows) lines.push(`Row: ${fenced(r.left)} | ${fenced(r.right)}`);
  }
  for (const p of s.people ?? []) lines.push(`Person: ${fenced(p.name)}, ${fenced(p.role)}: ${fenced(p.line)}`);
  for (const b of s.blocks) lines.push(blockText(b, now));
  if (s.notes) lines.push(`Notes: ${fenced(s.notes)}`);
  for (const need of s.needs) lines.push(`Needs: ${fenced(need.text)}`);
  return lines.join("\n");
}

function taskText(t: Task, n: number, audience: DeckAudience): string {
  const asked = t.ask ? ` Asked: "${fenced(t.ask)}"` : "";
  if (t.kind === "rewrite") return `${t.ref}: rewrite slide ${n}.${asked}`;
  if (t.kind === "notes") return `${t.ref}: notes for slide ${n}.${asked}`;
  const section = t.section!;
  return `${t.ref}: new slide ${n}, section ${section} (${SECTION_LABEL[section]}), layout ${t.layout}: ${SECTION_BRIEF[section]}. ${guidanceFor(section, audience)}${asked}`;
}

/**
 * The revise prompt's language rules, after its "in the deck's language" line: none for English, so
 * an English deck's prompt is version 3's; for another language, a number's noun and a new block's
 * name in it.
 */
export function reviseLanguageRules(lang: string | undefined): string {
  if (isEnglishDeck(lang)) return "";
  const name = languageName(lang);
  return [
    "",
    `The deck is in ${name}: write every word in ${name}, whatever language the pack or the person's words are in.`,
    `The noun a number's line gives is in English: write it in ${name}, right after its token.`,
    `A block you add also has "name": what the number is in ${name}, as a slide would label it, at most 6 words and never a figure.`,
  ].join("\n- ");
}

/** The prompt for text changes to a deck of this kind (a saved deck, or a draft not yet saved), in the deck's language (`lang`). */
export function revisePrompt(deck: DeckKind, slides: readonly Slide[], tasks: readonly Task[], pack: RaisePack, now: Date, lang?: string): string {
  return withWritingLanguage(revisePromptText(deck, slides, tasks, pack, now, lang), lang ?? "en");
}

function revisePromptText(deck: DeckKind, slides: readonly Slide[], tasks: readonly Task[], pack: RaisePack, now: Date, lang?: string): string {
  const pos = new Map(slides.map((s, i) => [s.id, i + 1]));
  const newIds = new Set(tasks.filter((t) => t.kind === "new").map((t) => t.id));
  return renderPrompt(REVISE_PROMPT.id, {
    brand_name: brandForPrompt(pack.brandName),
    audience_words: audienceWords(deck.audience, deck.stage),
    deck: slides
      .filter((s) => !newIds.has(s.id))
      .map((s) => slideText(s, pos.get(s.id)!, now))
      .join("\n\n"),
    tasks: tasks.map((t) => taskText(t, pos.get(t.id) ?? 0, deck.audience)).join("\n"),
    voice: fenced(pack.voice) || "(none set: plain, warm and direct)",
    pack: packText(pack),
    authors: authorsText(pack),
    numbers: numbersText(pack, outlineFor(deck.audience, deck.stage), slides),
    needs_rule: pack.menu ? NEEDS_RULE.revise.menu : NEEDS_RULE.revise.s1,
    today: now.toISOString().slice(0, 10),
    language_rules: reviseLanguageRules(lang),
  });
}

/** The answer's shape: the draft's slide shape, named by task instead of by section and layout. A deck in another language's blocks also have a name. */
export function reviseSchema(lang?: string): Record<string, unknown> {
  const draft = responseSchema() as { properties: { slides: { items: { properties: Record<string, unknown> } } } };
  const { section: _s, layout: _l, ...rest } = draft.properties.slides.items.properties;
  const props = isEnglishDeck(lang) ? rest : { ...rest, blocks: withBlockName(rest.blocks) };
  return {
    type: "object",
    properties: { slides: { type: "array", items: { type: "object", properties: { task: { type: "string" }, ...props }, required: ["task", "notes"] } } },
    required: ["slides"],
  };
}

/** The draft's blocks shape with a "name" on each block. */
function withBlockName(blocks: unknown): unknown {
  const b = blocks as { items: { properties: Record<string, unknown> } };
  return { ...b, items: { ...b.items, properties: { ...b.items.properties, name: { type: "string" } } } };
}

const ReviseAnswer = z.object({ slides: z.array(ModelSlideSchema.extend({ task: z.string().catch("") })) });

/** The model's slides by task id; null when the answer can't be read at all. */
export function answerOf(raw: unknown): Map<string, ModelSlide> | null {
  const p = ReviseAnswer.safeParse(raw);
  if (!p.success) return null;
  const out = new Map<string, ModelSlide>();
  for (const s of p.data.slides) if (/^T\d+$/.test(s.task.trim()) && !out.has(s.task.trim())) out.set(s.task.trim(), s);
  return out;
}

// ----- Text changes ----------------------------------------------------------------------------

export interface TextCtx extends BuildCtx {
  stage: DeckStage;
}

/**
 * A rewritten slide's Needs. With the menu (RAISE_NUMBERS_ENABLED) the slide keeps its own, since
 * YouGrow writes its Needs only at draft and at Add slide and one the person dismissed stays
 * dismissed, then adds the model's and those of numbers that didn't fill, one of each text, at most
 * 4, and never a number's own name where the slide's Need for its item already asks for it. Off, as
 * S1 built them.
 */
function rewrittenNeeds(s: Slide, c: TextCtx, extra: readonly string[]): SlideNeed[] {
  if (!c.pack.menu) return needsFor(s.section, c.pack, [...extra]);
  const out = [...s.needs];
  const covered = new Set(s.needs.flatMap((n) => itemNames(n.evidence)));
  for (const text of extra) {
    const t = clip(text, L.need);
    if (!t || covered.has(t) || out.length >= L.needs || out.some((n) => n.text === t)) continue;
    out.push({ id: newId("nd"), text: t });
  }
  return out;
}

/** A slide rewritten as the model answered: its own blocks kept frozen, new ones filled by the server. */
export async function rewritten(s: Slide, m: ModelSlide, n: number, c: TextCtx, warnings: string[]): Promise<Slide> {
  const keep = new Set(s.blocks.map((b) => b.id));
  const asked = requestsOf(m, c.pack, warnings, n, L.blocks - s.blocks.length);
  const ids = new Map<string, string>();
  const blocks = [...s.blocks];
  const needTexts: string[] = [];
  for (const { key, req } of asked) {
    const f = await fillBlock(c.reader, named(req, c), { held: c.held ?? currenciesIn(s.blocks), language: c.language });
    if (f.warning) warnings.push(f.warning);
    if (f.block.value === null) {
      if (f.need) needTexts.push(f.need);
      continue;
    }
    ids.set(key, f.block.id);
    blocks.push(f.block);
  }
  const dropped: string[] = [];
  const t = (text: string, max: number) => clip(renameTokens(text, ids, dropped, deckLanguage(c.language), keep), max);
  const headline = t(m.headline, L.headline) || s.headline;
  const rewrittenPoints = m.points.map((p) => t(p, L.point)).filter(Boolean).slice(0, pointsCap(s.layout, s.section, c.stage));
  // Every point left out for a number the slide doesn't have: the slide keeps the ones it had, as its headline and notes do.
  const points = rewrittenPoints.length || !m.points.some((p) => p.trim()) ? rewrittenPoints : s.points;
  const notes = t(m.notes, L.notes) || s.notes;
  // As with the points, a comparison that lost every row leaves the slide's own.
  const rows = s.layout === "compare" && m.compare ? compareRows(m.compare.rows, (cell) => t(cell, L.compareCell)).slice(0, L.compareRows) : [];
  const compare =
    m.compare && rows.length
      ? {
          leftTitle: clip(m.compare.leftTitle, L.compareTitle) || s.compare?.leftTitle || (isEnglishDeck(c.language) ? "Today" : ""),
          rightTitle: clip(m.compare.rightTitle, L.compareTitle) || s.compare?.rightTitle || (isEnglishDeck(c.language) ? "With us" : ""),
          rows,
        }
      : undefined;
  const people = (s.section === "team" || s.layout === "team") && m.people.length ? teamPeople(m.people, c.pack, n, warnings) : undefined;
  if (dropped.length) warnings.push(gapWarning(n));
  const known = new Set(c.pack.lines.map((l) => l.id));
  const sources = [...new Set(m.sources.map((x) => x.trim()).filter((x) => known.has(x)))].slice(0, L.sources);
  return {
    ...s,
    headline,
    points,
    ...(compare ? { compare } : {}),
    ...(people ? { people } : {}),
    blocks,
    notes,
    needs: settledNeeds(s.section, blocks, rewrittenNeeds(s, c, [...m.needs, ...needTexts]), c.outline.id),
    sources: sources.length ? sources : s.sources,
    ai: { headline, points, notes, at: c.now.toISOString(), prompt: REVISE_PROMPT_TAG },
  };
}

/** Only the slide's notes again, as the model answered; the rest of the slide as it was. */
export function withNotes(s: Slide, m: ModelSlide, n: number, c: TextCtx, warnings: string[]): Slide | null {
  const dropped: string[] = [];
  const notes = clip(renameTokens(m.notes, new Map(), dropped, deckLanguage(c.language), new Set(s.blocks.map((b) => b.id))), L.notes);
  if (!notes) return null;
  if (dropped.length) warnings.push(gapWarning(n));
  return { ...s, notes, ai: { headline: s.ai?.headline ?? s.headline, points: s.ai?.points ?? s.points, notes, at: c.now.toISOString(), prompt: REVISE_PROMPT_TAG } };
}

// ----- The fix pass (RAISE_NUMBERS_ENABLED) ------------------------------------------------------

export interface FixDeps {
  generate: typeof generateJsonWithSchema;
  /** The draft's usage, so the pass is metered under raise_write as the draft is. */
  usage: AiUsage;
}

/**
 * A draft's fix pass: every slide with a number whose words claim more than its numbers (claims.ts,
 * every message, not only the two the Checks tab shows) is rewritten in one batched call to the
 * revise prompt, its numbers kept. A slide with no number keeps its words and the check stays a hint
 * there (a market slide's "millions of shops" waits for its market Need). Returns the slides and the
 * numbers of those rewritten. Any failure keeps the slides as drafted, and the checks stay as hints.
 */
export async function fixClaims(slides: readonly Slide[], c: TextCtx & DeckKind, deps: FixDeps): Promise<{ slides: Slide[]; fixed: number[] }> {
  const flagged = slides.flatMap((s, i) => {
    if (!s.blocks.length) return [];
    const claims = claimsIn(s);
    return claims.length ? [{ i, ask: clip(claims.map((x) => x.message).join(" "), 600) }] : [];
  });
  const out = [...slides];
  if (!flagged.length) return { slides: out, fixed: [] };
  const tasks: Task[] = flagged.map((f, k) => ({ ref: `T${k + 1}`, kind: "rewrite", id: slides[f.i]!.id, ask: f.ask }));
  const raw = await deps
    .generate(revisePrompt(c, slides, tasks, c.pack, c.now), { schema: reviseSchema(), timeoutMs: FIX_TIMEOUT_MS, temperature: 0.2, thinkingBudget: THINKING, usage: deps.usage })
    .catch(() => null);
  const answer = raw ? answerOf(parseFirstJson(raw)) : null;
  if (!answer) return { slides: out, fixed: [] };
  const fixed: number[] = [];
  for (const [k, f] of flagged.entries()) {
    const m = answer.get(tasks[k]!.ref);
    if (!m) continue;
    try {
      out[f.i] = await rewritten(out[f.i]!, m, f.i + 1, c, []);
      fixed.push(f.i + 1);
    } catch {
      // This slide stays as drafted.
    }
  }
  return { slides: out, fixed };
}
