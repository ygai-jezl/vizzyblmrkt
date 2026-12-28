import type { FigureChange, Swap } from "@/lib/types/articleRefresh";
import type { BlogArticleMeta } from "@/lib/types/contentPlan";
import { renderFigures, unitsOf, type WriterFigure } from "./render";
import { figureNumber, monthNames, numberWords, ownDataNotes, periodWords, withoutOwnDataNotes } from "./words";

/**
 * The figures an article states, once it is written (BRAND_FIGURES_ENABLED): what its record keeps of
 * them, whether it still says them, and how its words change when one is withdrawn or approved for a
 * newer month. Only code changes a number. Pure and client safe.
 */

/** A figure an article states: the approved record, and its number as written. */
export type StatedFigure = NonNullable<BlogArticleMeta["ownFigures"]>[number];

export const statedAs = (used: readonly WriterFigure[], language: string): StatedFigure[] => used.slice(0, 20).map((f) => ({ id: f.id, said: figureNumber(f, language) }));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** What stands between a number's digits in one language or another. */
const JOINS = ".,'’\u00a0\u202f";
/** The number on its own: not part of a longer one or of a word, and not a share when it's a count. */
const numberIn = (said: string) => new RegExp(`(?<![\\p{L}\\p{N}]|\\p{N}[${JOINS}])${escape(said)}(?!\\p{N}|[${JOINS}]\\p{N}|\\s?%)`, "gu");
const says = (text: string, said: string) => numberIn(said).test(text);

/** Those the article still says, once each: words taken out by a person, a check or a refresh go from its record too. */
export const stillStated = (markdown: string, stated: readonly StatedFigure[] | null | undefined): StatedFigure[] =>
  (stated ?? []).filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i && says(markdown, s.said));

/** An article's record with the figures it states, and no field at all when it states none. */
export function withStated<B extends { ownFigures?: StatedFigure[] }>(blog: B, stated: readonly StatedFigure[]): B {
  const { ownFigures: _was, ...rest } = blog;
  return (stated.length ? { ...rest, ownFigures: [...stated] } : rest) as B;
}

const wordsIn = (text: string) => new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((w) => w.slice(0, 5)));
/** Whether a sentence has a word of the figure's own, so "140 characters" is never taken for "140 clinics". */
const sharesWords = (text: string, words: string) => {
  const have = wordsIn(text);
  return [...wordsIn(words)].some((w) => have.has(w));
};

const occurrences = (hay: string, needle: string) => (needle ? hay.split(needle).length - 1 : 0);

export interface ChangeAsk {
  brand: string;
  language: string;
  /** What the article states now, and the record of each. */
  stated: readonly StatedFigure[];
  records: ReadonlyMap<string, WriterFigure>;
  /** The one to change, and what takes its place: null takes it out. */
  from: StatedFigure;
  to: WriterFigure | null;
}

/**
 * Every place the article says a figure, with what it says instead. Null when code can't change them
 * all safely, such as a heading that would lose its number, a sentence that states another figure
 * beside a withdrawn one, or a month the sentence also says another way: a person changes it by hand.
 */
export function figureSwaps(body: string, ask: ChangeAsk): FigureChange | null {
  const { language, from, to, records } = ask;
  const old = records.get(from.id);
  if (!old) return null;
  const words = [old.words, old.thing ?? ""].join(" ");
  const dates = (f: WriterFigure) => periodWords(f.period, language);
  const moves = Boolean(to && dates(to) !== dates(old));
  // A note in a language with no words of ours is known by its exact text.
  const notes = [true, false].map((sayPeriod) => ` (${ownDataNotes([{ figure: old, sayPeriod }], ask)})`);
  const withoutNote = (text: string) => withoutOwnDataNotes(notes.reduce((t, n) => t.replace(n, ""), text));
  const swaps: Swap[] = [];
  /** The rows of tables changed, by where they start: a row's cells change together. */
  const rows = new Map<number, { swap: Swap; shift: number }>();

  for (const u of unitsOf(body, language)) {
    const text = body.slice(u.from, u.to).trimEnd();
    if (!says(text, from.said)) continue;
    const line = body.slice(u.line.from, u.line.to);
    const bare = withoutNote(text);
    const noted = bare !== text;
    // Said only in a note, the one a heading's figure leaves beneath it.
    if (!says(bare, from.said)) return null;
    // In a table, the row says what the number is of.
    if (!sharesWords(u.kind === "cell" ? line : text, words) && !(noted && text.includes(dates(old)))) continue;

    const beside = ask.stated.filter((s) => s.id !== from.id && says(u.kind === "cell" && !to ? line : bare, s.said)).map((s) => ({ s, f: records.get(s.id) }));
    let next = "";
    if (to) {
      // A note names every figure of its sentence, so each must still be as it was written.
      if (noted && beside.some(({ s, f }) => !f || figureNumber(f, language) !== s.said)) return null;
      // What a share was out of, still there once its note is off: a note this can't read.
      if (old.base !== null && says(bare, numberWords(old.base, "count", language))) return null;
      if (moves && bare.includes(dates(old))) {
        // The sentence's dates are another figure's too, or part of a longer period.
        if (beside.some(({ f }) => !f || dates(f) === dates(old))) return null;
        if ([...records.values()].some((f) => dates(f) !== dates(old) && dates(f).includes(dates(old)) && bare.includes(dates(f)))) return null;
      }
      const marked = bare.replaceAll(dates(old), "{{F1:period}}");
      // "In November" on its own would now sit beside another month's number.
      const others: readonly string[] = marked.match(/\p{L}+/gu) ?? [];
      if (moves && monthNames(old.period, language).some((m) => others.includes(m))) return null;
      const figures = [{ ...to, ref: "F1" }, ...(noted ? beside.map(({ f }, i) => ({ ...f!, ref: `F${i + 2}` })) : [])];
      const withRefs = (noted ? beside : []).reduce((t, { s }, i) => t.replace(numberIn(s.said), `{{F${i + 2}}}`), marked.replace(numberIn(from.said), "{{F1}}"));
      next = renderFigures(withRefs, { brand: ask.brand, language, figures }, { notes: noted }).body;
    } else if (u.kind === "bare" || beside.length) {
      return null;
    }

    if (u.kind === "cell") {
      const row = rows.get(u.line.from) ?? { swap: { old: line, new: to ? line : "" }, shift: 0 };
      if (to) {
        const at = u.from - u.line.from + row.shift;
        row.swap.new = row.swap.new.slice(0, at) + next + row.swap.new.slice(at + text.length);
        row.shift += next.length - text.length;
      }
      if (!rows.has(u.line.from)) swaps.push(row.swap);
      rows.set(u.line.from, row);
    } else {
      swaps.push({ old: text, new: next });
    }
  }
  const changed = swaps.filter((s) => s.old !== s.new);
  if (changed.some((s) => occurrences(body, s.old) !== 1)) return null;
  return { from: from.id, to: to ? { id: to.id, said: figureNumber(to, language) } : null, swaps: changed };
}
