import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { gapsIn, withoutGaps } from "@/lib/raise/gaps";
import { metricReader } from "@/lib/raise/docs/metrics";
import { listDecksForSearch } from "@/lib/raise/docs/store";
import { formatValue } from "@/lib/raise/docs/text";
import { capShownSpansIn, capSpansIn, type CapValue } from "@/lib/raise/capTable/match";
import { figuresOf, madeUpFigures } from "@/lib/raise/said/intro";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { answerLength, overLimit, type AnswerLimit, type AnswerWarning } from "./types";
import { WARNING_WORDS } from "./words";

/**
 * The checks on an application's answers (RAISE_APPLICATIONS_ENABLED). Warnings only, never a
 * refusal: the team decides what goes in the form. An answer is checked for a figure that isn't in
 * the brand's decks or its own numbers, for going over its question's limit, for a gap Vizzy left
 * ("[Add: …]"), and for dashes and AI tells. Terms are allowed: "How much are you raising?" is a
 * normal question. The figures a figure may match are every number the brand's decks show, and
 * YouGrow's own counts read now (sign ups in the last 12 weeks, people on each launch): a tool's
 * figures are read live and cost a call, so a figure from one counts once it is on a deck.
 */

export interface FigureDeps {
  db?: FirestoreLike;
  /** The figures an answer may use (tests pass their own). */
  figures?: (ctx: TenantContext) => Promise<string[]>;
}

/** Every number the brand's decks show, as "Name: display". */
async function deckFigures(ctx: TenantContext, db?: FirestoreLike): Promise<string[]> {
  const decks = await listDecksForSearch(ctx, { db }).catch(() => []);
  return decks.flatMap((d) => d.current.slides.flatMap((s) => s.blocks.filter((b) => b.value !== null && b.display && !b.none).map((b) => `${b.name}: ${b.display}${b.periodWords ? ` (${b.periodWords})` : ""}`)));
}

/** YouGrow's own counts now: sign ups in the last 12 weeks and people on each launch. Never a tool's. */
async function ownFigures(ctx: TenantContext, db?: FirestoreLike): Promise<string[]> {
  const reader = metricReader(ctx, { db });
  const out: string[] = [];
  const weeks = await reader.weekly().catch(() => []);
  const last = weeks.slice(-12);
  if (last.length && last.every((w) => w.signups !== null)) {
    const total = last.reduce((n, w) => n + (w.signups ?? 0), 0);
    if (total > 0) out.push(`Sign ups in the last 12 weeks: ${formatValue({ value: total, unit: "count" })}`);
  }
  for (const l of (await reader.launches().catch(() => null)) ?? []) {
    if (l.count > 0) out.push(`People on ${l.name}: ${formatValue({ value: l.count, unit: "count" })}`);
  }
  return out;
}

/** The figures an answer may use, read once per request. */
export async function brandFigures(ctx: TenantContext, deps: FigureDeps = {}): Promise<string[]> {
  if (deps.figures) return deps.figures(ctx).catch(() => []);
  const [decks, own] = await Promise.all([deckFigures(ctx, deps.db), ownFigures(ctx, deps.db).catch(() => [])]);
  return [...decks, ...own];
}

/**
 * What the connected cap table adds to the figure check (RAISE_CAP_TABLE_ENABLED): the figures it
 * gave, by value and as the application's list printed them, so one of them is never flagged as
 * made up, whatever its size or currency; and, when it couldn't be read whole just now, the tool
 * (or "" when not known), so a flag says so. Null: the brand has no cap table connection.
 */
export type CapCheck = { values: readonly CapValue[]; shown: readonly string[]; unchecked: string | null } | null;

/** Some words with the given spans blanked out, keeping every other character where it was. */
/**
 * Some words with the union of some spans blanked, every position kept. Spans may overlap: a code
 * between two figures is in both, and a number joined from two parts is a figure over both besides
 * each part's own.
 */
export function blanked(text: string, spans: ReadonlyArray<{ at: number; end: number }>): string {
  const cut = new Uint8Array(text.length);
  for (const { at, end } of spans) cut.fill(1, Math.max(0, at), Math.min(text.length, end));
  let out = "";
  for (let i = 0; i < text.length; i++) out += cut[i] ? " " : text[i];
  return out;
}

/** What to check in one answer before it goes in the form. Pure. */
export function answerWarnings(answer: string, question: string, limit: AnswerLimit | undefined, figures: readonly string[], cap: CapCheck = null): AnswerWarning[] {
  const text = answer.trim();
  if (!text) return [];
  const out: AnswerWarning[] = [];
  // A figure that is one of the cap table's, by the shared matcher (currency, precision, number
  // words) or exactly as the list printed it, is the cap table's: never flagged, on any question.
  const checked = cap ? blanked(text, [...capSpansIn(text, cap.values), ...capShownSpansIn(text, cap.shown)]) : text;
  // A gap's figures are the founder's to fill, never a claim; the question's own figures may be repeated.
  const made = madeUpFigures(withoutGaps(checked), [question, ...figures]);
  if (made.length) out.push({ code: "figures", text: WARNING_WORDS.figures(madeFiguresAsWritten(checked, made)) + (cap && cap.unchecked !== null ? WARNING_WORDS.capUnchecked(cap.unchecked) : "") });
  if (limit && overLimit(text, limit)) out.push({ code: "over_limit", text: WARNING_WORDS.over_limit(answerLength(text, limit.unit), limit) });
  if (gapsIn(text)) out.push({ code: "gap", text: WARNING_WORDS.gap });
  if (dashesIn(text).length) out.push({ code: "dashes", text: WARNING_WORDS.dashes });
  const tells = aiTellsIn(text);
  if (tells.length) out.push({ code: "ai_tells", text: WARNING_WORDS.ai_tells(tells) });
  return out;
}

// "£400k", "4,310", "92%", "3x": a figure as the answer wrote it.
const WRITTEN = /[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:\s?(?:%|per\s?cent|bn|[kKmMbBxX])\b|%)?/gu;

/** The figures as the answer wrote them, for the warning, in the order they appear. Falls back to the keys. */
function madeFiguresAsWritten(text: string, keys: readonly string[]): string[] {
  const written = [...withoutGaps(text).matchAll(WRITTEN)].map((m) => m[0].trim());
  const kept = written.filter((w) => figuresOf(w).some((k) => keys.includes(k)));
  return kept.length ? [...new Set(kept)] : [...keys];
}
