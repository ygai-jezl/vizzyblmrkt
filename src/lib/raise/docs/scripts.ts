import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { TEXT_MODEL } from "@/lib/agents/modelConfig";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { languageName } from "@/lib/i18n/locale";
import { withWritingLanguage } from "@/lib/i18n/writingLanguage";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { measureOf } from "@/lib/metrics/measures";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { madeUpFigures } from "@/lib/raise/said/intro";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { figuresInLanguage } from "./checks";
import { audienceWords, brandForPrompt, fenced } from "./draft";
import { deckLanguage, isEnglishDeck, readsNotesNumbers } from "./language";
import { SCRIPT_BANDS } from "./scriptView";
import { saveScript, type RaiseResult, type StoreDeps } from "./store";
import { countWords, labelWords, ONE_OF, renderText, slideTextParts, stripTokens, tokenIdsIn, tokenRe } from "./text";
import { SCRIPT_LIMITS as SL, SCRIPT_PART_KEYS, type MetricBlock, type PitchScript, type RaiseDoc, type ScriptMinutes, type ScriptPart } from "./types";
import { SECTION_LABEL } from "./words";

/**
 * Pitch scripts (RAISE_SCRIPTS_ENABLED): a 1 minute or 3 minute pitch written by one model call from
 * the deck's newest version and nothing else (raise.pitch_script, metered as raise_write, counted as
 * one "Pitch script written by Vizzy" once it saves). The model names a deck number only by its N
 * ref, which code swaps for the deck's own block, frozen on the script; it may repeat a figure the
 * deck's own words state, such as the amount typed on the ask slide. Code takes out any sentence
 * holding another figure or a ref the deck doesn't have, so a script never says a number the deck
 * doesn't. A failure saves nothing. The caller has checked the switch, the role, brandCanUse and the
 * limits.
 */

export const SCRIPT_PROMPT = { id: "raise.pitch_script", version: 2 } as const;
export const SCRIPT_TIMEOUT_MS = 45_000;

export { SCRIPT_BANDS };

/** Fewer parts than this left after the clean, and the script isn't saved. */
const MIN_PARTS = 2;

// ----- The deck as the prompt reads it --------------------------------------------------------

export interface DeckForScript {
  /** The slides in order, each number as its N ref. */
  slides: string;
  /** One line per number with a figure: its ref, figure, noun, name, period, source and slide. */
  numbers: string;
  /** Each N ref's block, from the newest version. */
  refs: Map<string, MetricBlock>;
  /** Every line the deck's newest version says, numbers filled in: the only figures a script may repeat. */
  facts: string[];
  /** Counts in words and years the deck's words say, for the English check (wordFigures). */
  factWords: string[];
}

/** A line of deck text for the prompt: tokens as N refs (a token for a number with no figure goes), fenced. */
function refLine(text: string, refOf: ReadonlyMap<string, string>): string {
  return fenced(text.replace(tokenRe(), (_m, id: string, part?: string) => (refOf.has(id) ? `{{${refOf.get(id)}${part ? ":period" : ""}}}` : "")));
}

/**
 * The word said right after a number's figure: the block's own, else the registry's for what it
 * counts, as an older deck's blocks kept none. Without one the model reached for the block's name
 * ("13 Total sign-ups"). A share, a change, an amount or a typed number has none. A figure of 1 gets
 * the singular ("1 person"): a script's numbers are frozen, so the figure can't change under it. Pure.
 */
export function scriptNounOf(b: Pick<MetricBlock, "noun" | "meaning" | "display">): string | null {
  const one = (noun: string) => (b.display === "1" ? (ONE_OF[noun] ?? noun) : noun);
  if (b.noun) return one(b.noun);
  if (b.meaning === "typed") return null;
  const e = measureOf(b.meaning);
  return e.unit === "count" && e.noun ? one(e.noun) : null;
}

/** The newest version of the deck as the prompt reads it, and the figures a script may say. Pure. */
export function deckForScript(doc: Pick<RaiseDoc, "current" | "language">, now: Date): DeckForScript {
  const lang = deckLanguage(doc.language);
  const slides = doc.current.slides;
  const refOf = new Map<string, string>();
  const refs = new Map<string, MetricBlock>();
  const numberLines: string[] = [];
  slides.forEach((s, i) => {
    for (const b of s.blocks) {
      if (b.value === null || !b.display || b.none || refOf.has(b.id)) continue;
      const ref = `N${refs.size + 1}`;
      refOf.set(b.id, ref);
      refs.set(ref, b);
      const what = [b.name, b.periodWords].filter(Boolean).join(", ");
      const noun = scriptNounOf(b);
      numberLines.push(fenced(`${ref}: ${b.display}${noun ? ` ${noun}` : ""} · ${what} · ${labelWords(b, now, lang)} · slide ${i + 1}`));
    }
  });
  const slideText = slides.map((s, i) => {
    const lines = [`Slide ${i + 1} (${SECTION_LABEL[s.section]}): ${refLine(s.headline, refOf)}`];
    for (const p of s.points) if (p.trim()) lines.push(`- ${refLine(p, refOf)}`);
    if (s.compare) {
      lines.push(`- ${fenced(s.compare.leftTitle)} | ${fenced(s.compare.rightTitle)}`);
      for (const r of s.compare.rows) lines.push(`- ${refLine(r.left, refOf)} | ${refLine(r.right, refOf)}`);
    }
    for (const p of s.people ?? []) lines.push(`- ${fenced(p.name)}, ${fenced(p.role)}: ${fenced(p.line)}`);
    if (s.notes.trim()) lines.push(`Notes: ${refLine(s.notes, refOf)}`);
    return lines.join("\n");
  });
  const facts = slides.flatMap((s) => [...slideTextParts(s), renderText(s.notes, s.blocks), ...s.blocks.flatMap((b) => [b.display, b.periodWords ?? "", b.name])]).filter((t) => t.trim());
  return { slides: slideText.join("\n\n") || "(no slides)", numbers: numberLines.join("\n") || "(none)", refs, facts, factWords: factWordsOf(facts) };
}

function lengthRule(minutes: ScriptMinutes): string {
  const b = SCRIPT_BANDS[minutes];
  return minutes === 1
    ? `It must take about 1 minute to say: ${b.min} to ${b.max} words, in ${b.parts[0]} to ${b.parts[1]} parts.`
    : `It must take about 3 minutes to say: ${b.min} to ${b.max} words, in ${b.parts[0]} to ${b.parts[1]} parts.`;
}

function languageRule(lang: string): string {
  if (isEnglishDeck(lang)) return "Plain words any business owner would use, in plain English.";
  return `Plain words any business owner would use, all in ${languageName(lang)}, the deck's language. A number's noun is in English in its line: say it in ${languageName(lang)}, right after its ref.`;
}

export interface ScriptInput {
  minutes: ScriptMinutes;
  /** What the person asked for, in their words: untrusted, fenced in the prompt. */
  ask?: string | null;
  /** "vizzy" when the chat asked, else the person's user id. */
  by: string;
}

/** The prompt for one script, in the deck's language. Pure. */
export function scriptPrompt(doc: Pick<RaiseDoc, "current" | "language" | "audience" | "stage" | "version">, input: Pick<ScriptInput, "minutes" | "ask">, brandName: string | null | undefined, now: Date): string {
  const lang = deckLanguage(doc.language);
  const deck = deckForScript(doc, now);
  const text = renderPrompt(SCRIPT_PROMPT.id, {
    brand_name: brandForPrompt(brandName),
    audience_words: `to ${audienceWords(doc.audience, doc.stage)}`,
    length_rule: lengthRule(input.minutes),
    version: doc.version,
    slides: deck.slides,
    numbers: deck.numbers,
    ask: fenced(input.ask).slice(0, SL.ask) || "(none)",
    today: now.toISOString().slice(0, 10),
    language_rule: languageRule(lang),
  });
  return withWritingLanguage(text, lang);
}

/** The answer's shape: parts with a key from the closed list, their words and the slides they drew on. */
export function scriptSchema(): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      parts: {
        type: "array",
        items: {
          type: "object",
          properties: { key: { type: "string", enum: [...SCRIPT_PART_KEYS] }, text: { type: "string" }, slides: { type: "array", items: { type: "integer" } } },
          required: ["key", "text", "slides"],
        },
      },
    },
    required: ["parts"],
  };
}

// ----- Cleaning the answer --------------------------------------------------------------------

const Answer = z.object({
  parts: z.array(z.object({ key: z.string(), text: z.string(), slides: z.array(z.unknown()).optional() })),
});

/** A ref as the model writes it: {{N3}}, {{ N3 }} or {{N3:period}}. */
const REF = /\{\{\s*(N\d{1,3})\s*(?::\s*(period)\s*)?\}\}/g;

const sentenceSegmenters = new Map<string, Intl.Segmenter>();
/** The text's sentences, each with the space after it, in the deck's language. */
export function sentencesOf(text: string, lang: string): string[] {
  let seg = sentenceSegmenters.get(lang);
  if (!seg) {
    seg = new Intl.Segmenter(lang, { granularity: "sentence" });
    sentenceSegmenters.set(lang, seg);
  }
  return [...seg.segment(text)].map((s) => s.segment).filter((s) => s.trim());
}

export interface CleanedScript {
  parts: ScriptPart[];
  blocks: MetricBlock[];
  /** Sentences taken out for a number the deck doesn't have (an unknown ref or another figure). */
  leftOut: number;
}

/**
 * The figures a sentence says outside the deck's own numbers that the deck's words don't state: in
 * English by the intro's figure keys, in another language by D1's reader. Empty in a language whose
 * number words aren't read (the checks say so).
 */
function madeUp(sentence: string, deck: DeckForScript, lang: string, values: ReadonlySet<number>): boolean {
  const plain = stripTokens(sentence);
  if (isEnglishDeck(lang)) return madeUpFigures(plain, deck.facts).length > 0 || wordFigures(plain).some((f) => !deck.factWords.includes(f));
  if (!readsNotesNumbers(lang)) return false;
  return figuresInLanguage(plain, lang).some((f) => !f.values.some((v) => values.has(v)));
}

/** A count said in words with a scale ("two million", "hundreds of"), or in tens ("forty", "a dozen"). */
const WORD_FIGURE = /\b(?:(?:a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|a few|several|half a)[\s-]+)?(?:hundreds?|thousands?|millions?|billions?|trillions?|dozens?)\b|\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-](?:one|two|three|four|five|six|seven|eight|nine))?\b/gi;
/** A year where it reads as one, which the figure keys leave out on purpose ("in 2019", "by March 2027"). */
const YEAR = /\b(?:in|since|by|from|until|till|before|after|during|of|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?)\s+(?:(?:early|mid|late|the end of)\s+)?((?:19|20)\d{2})\b/gi;
/** Any year in the deck's own words. */
const ANY_YEAR = /\b(?:19|20)\d{2}\b/g;

/**
 * What an English sentence says as a figure that the digit keys don't read: counts in words with a
 * scale or in tens, and years, each lower case. Small counts in words ("two founders", "one day a
 * week") stay, as speech is full of them. Pure.
 */
export function wordFigures(plain: string): string[] {
  const words = [...plain.matchAll(WORD_FIGURE)].map((m) => m[0].toLowerCase().replace(/[\s-]+/g, " "));
  return [...new Set([...words, ...[...plain.matchAll(YEAR)].map((m) => m[1]!)])];
}

/** The same in the deck's own words, with every year they name. */
function factWordsOf(facts: readonly string[]): string[] {
  const all = facts.join("\n");
  return [...new Set([...wordFigures(all), ...(all.match(ANY_YEAR) ?? [])])];
}

/** Every value the deck's words and numbers state, read in its language. */
function deckValues(deck: DeckForScript, lang: string): Set<number> {
  const out = new Set<number>();
  for (const b of deck.refs.values()) {
    if (b.value !== null) {
      out.add(b.value);
      out.add(Math.round(b.value));
      out.add(Math.abs(b.value));
    }
  }
  if (!isEnglishDeck(lang)) for (const line of deck.facts) for (const f of figuresInLanguage(line, lang)) for (const v of f.values) out.add(v);
  return out;
}

/**
 * The model's answer as a script's parts: refs swapped for the deck's own blocks (at most 8), and
 * every sentence with an unknown ref, a stray brace or a figure the deck doesn't state taken out
 * (in English also a count in words or a year it doesn't say). A part ends at its length or once 8
 * numbers are kept. A part left empty goes. Null when the answer can't be read or fewer than two
 * parts are left. Pure.
 */
export function scriptFromAnswer(raw: unknown, doc: Pick<RaiseDoc, "current" | "language">, now: Date): CleanedScript | null {
  const p = Answer.safeParse(raw);
  if (!p.success) return null;
  const lang = deckLanguage(doc.language);
  const deck = deckForScript(doc, now);
  const values = deckValues(deck, lang);
  const used: MetricBlock[] = [];
  const keys = new Set<string>(SCRIPT_PART_KEYS);
  let leftOut = 0;
  const parts: ScriptPart[] = [];

  for (const part of p.data.parts.slice(0, SL.parts)) {
    if (!keys.has(part.key)) continue;
    const kept: string[] = [];
    let length = 0;
    for (const sentence of sentencesOf(part.text.replace(/\s+/g, " ").trim(), lang)) {
      let bad = false;
      const adding: MetricBlock[] = [];
      const swapped = sentence.replace(REF, (_m, ref: string, period?: string) => {
        const b = deck.refs.get(ref);
        if (!b) {
          bad = true;
          return "";
        }
        if (!used.includes(b) && !adding.includes(b)) adding.push(b);
        return period ? `{{${b.id}:period}}` : `{{${b.id}}}`;
      });
      if (!bad && (/\{\{|\}\}/.test(stripTokens(swapped)) || madeUp(swapped, deck, lang, values))) bad = true;
      // A number the deck doesn't have: that sentence goes, and the script says how many did.
      if (bad) {
        leftOut += 1;
        continue;
      }
      // Past the part's length or the 8 numbers a script keeps: the part ends here, never skipping on to a later sentence.
      if (used.length + adding.length > SL.blocks || length + swapped.length > SL.part) break;
      used.push(...adding);
      kept.push(swapped);
      length += swapped.length;
    }
    const text = kept.join("").trim();
    if (!text) continue;
    const slideIds = [...new Set((part.slides ?? []).flatMap((n) => (typeof n === "number" && Number.isInteger(n) ? [doc.current.slides[n - 1]?.id] : [])).filter((id): id is string => !!id))].slice(0, SL.slidesPerPart);
    parts.push({ key: part.key as ScriptPart["key"], text, slideIds });
  }
  if (parts.length < MIN_PARTS) return null;
  // Only the blocks a kept sentence names, in the order they are said.
  const named = new Set(parts.flatMap((x) => tokenIdsIn(x.text)));
  return { parts, blocks: used.filter((b) => named.has(b.id)), leftOut };
}

/** Words said, with the numbers filled in, counted in the deck's language. */
export function scriptWords(parts: readonly Pick<ScriptPart, "text">[], blocks: readonly MetricBlock[], lang?: string): number {
  return countWords(renderText(parts.map((x) => x.text).join(" "), blocks), lang);
}

// ----- Writing one ----------------------------------------------------------------------------

export interface ScriptDeps extends StoreDeps {
  loadTenant?: (id: string) => Promise<Tenant | null>;
  generate?: typeof generateJsonWithSchema;
}

export interface Written {
  doc: RaiseDoc;
  script: PitchScript;
}

/**
 * Write a script of `minutes` from the deck's newest version and keep it on the deck, in place of
 * the one of that length. One model call; on a failure, or an answer that leaves fewer than two
 * parts, nothing is saved (502 not_written).
 */
export async function writeScript(ctx: TenantContext, doc: RaiseDoc, input: ScriptInput, deps: ScriptDeps = {}): Promise<RaiseResult<Written>> {
  const now = deps.now?.() ?? new Date();
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const lang = deckLanguage(doc.language);
  const raw = await (deps.generate ?? generateJsonWithSchema)(scriptPrompt(doc, input, tenant?.tenantName, now), {
    schema: scriptSchema(),
    timeoutMs: SCRIPT_TIMEOUT_MS,
    temperature: 0.5,
    usage: aiUsage(ctx, "raise_write", { db: deps.db, tenant }),
  }).catch(() => null);
  const cleaned = raw ? scriptFromAnswer(parseFirstJson(raw), doc, now) : null;
  if (!cleaned) return { ok: false, status: 502, error: "not_written" };
  const stamp = (await learnedFor(ctx, "raise_write", { promptId: SCRIPT_PROMPT.id, ...(input.by === "vizzy" ? { by: "vizzy" as const } : {}) }, { now })).stamp;
  const script: PitchScript = {
    minutes: input.minutes,
    fromVersion: doc.version,
    parts: cleaned.parts,
    blocks: cleaned.blocks,
    words: scriptWords(cleaned.parts, cleaned.blocks, lang),
    made: { promptId: SCRIPT_PROMPT.id, version: SCRIPT_PROMPT.version, model: TEXT_MODEL },
    ...(cleaned.leftOut ? { leftOut: cleaned.leftOut } : {}),
    at: now.toISOString(),
    by: input.by,
  };
  const saved = await saveScript(ctx, doc.id, script, deps);
  if (!saved.ok) return saved;
  // Counted made once, as the script is saved; AI credits likewise.
  if (stamp) await countMade(ctx, "raise_write", stamp, { type: "raise_doc", db: deps.db, now });
  await countAction(ctx, "pitch_script", 1, { db: deps.db, now: () => now });
  return { ok: true, value: { doc: saved.value, script } };
}

