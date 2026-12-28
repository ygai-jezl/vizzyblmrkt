import type { FigureChange, Swap } from "@/lib/types/articleRefresh";
import { cutPiece, cutsCleanly, HEADING, headingsAndQuestions, isDateLine, MARKER, piecesOf, ROW, STOP_END, subItemsEnd, withoutEmptied, type Piece } from "./pieces";
import { filled, tokensIn, type OwnStated, type WriterFigure } from "./render";
import { figureNumber, namesMonth, periodWords } from "./words";

/**
 * The figures an article states, once it is written (BRAND_FIGURES_ENABLED): whether it still says
 * them, and how its words change when one is withdrawn or approved for a newer month. Its record holds
 * every line code wrote a figure in, beside the same line with its references (render.ts), so nothing
 * here guesses which number in an article is the figure: a line still there as written is filled again,
 * and one a person has edited since is theirs to change. Pure and client safe.
 */

type Line = OwnStated["lines"][number];

/** Whether a line says one of these figures' numbers, and not only its dates. */
const statesNumber = (l: Line, refs: readonly string[]) => tokensIn(l.source).some((t) => (t.says === "" || t.says === "heading") && t.refs.some((r) => refs.includes(r)));
const mentions = (l: Line, ref: string) => tokensIn(l.source).some((t) => t.refs.includes(ref));
/** The line's own words, with no number, dates or note. */
const plain = (l: Line) => tokensIn(l.source).reduceRight((text, t) => `${text.slice(0, t.at)} ${text.slice(t.at + t.length)}`, l.source);

const count = (hay: string, needle: string) => (needle ? hay.split(needle).length - 1 : 0);
const lineAround = (body: string, from: number, to: number) => {
  const end = body.indexOf("\n", to);
  return { from: body.lastIndexOf("\n", from - 1) + 1, to: end < 0 ? body.length : end };
};

/**
 * Where a line stands in the article, exactly as code wrote it: once, and with nothing added before or
 * after it in its sentence. Null otherwise.
 */
export function placeOf(body: string, text: string): number | null {
  if (count(body, text) !== 1) return null;
  const at = body.indexOf(text);
  const { from, to } = lineAround(body, at, at + text.length);
  const before = body.slice(from, at).replace(MARKER, "").trimEnd();
  const after = body.slice(at + text.length, to).trim();
  const row = ROW.test(text) || HEADING.test(text);
  const starts = !before || (!row && STOP_END.test(before));
  const ends = !after || (!row && STOP_END.test(text));
  return starts && ends ? at : null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** What stands between a number's digits in one language or another. */
const JOINS = ".,'’\u00a0\u202f";
/** The number on its own: not part of a longer one or of a word, and not a share when it's a count. Japanese puts a number right after a word. */
export const numberIn = (said: string) => new RegExp(`(?<![\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{N}]|\\p{N}[${JOINS}])${escape(said)}(?!\\p{N}|[${JOINS}]\\p{N}|\\s?%)`, "gu");
/** The words people read: no addresses, and no dates written in digits. */
const read = (text: string) => text.replace(/\]\([^)\s]*(?:\s+"[^"]*")?\)|https?:\/\/[^\s)<>]+|\b\d{4}-\d{2}-\d{2}\b/g, " ");
const says = (text: string, said: string) => numberIn(said).test(read(text));

const grams = (text: string): Set<string> => {
  const letters = (text.toLowerCase().match(/\p{L}+/gu) ?? []).join("");
  return new Set(Array.from({ length: Math.max(0, letters.length - 2) }, (_, i) => letters.slice(i, i + 3)));
};
/** How much of the line's own words another text still has before it counts as the same line, edited: with its number, or with another. */
const SAME = 0.4;
const SAME_BUT_NUMBER = 0.6;

const sameWords = (l: Line, text: string, share = SAME): boolean => {
  const own = [...grams(plain(l))];
  const has = grams(text);
  return own.filter((g) => has.has(g)).length >= own.length * share;
};
/** Whether a text gives any number at all, a year aside. */
const hasNumber = (text: string) => /\p{N}/u.test(read(text).replace(/(?<!\p{N})(?:19|20)\d{2}(?!\p{N})/gu, " "));
/** A number long enough, or a share, that seeing it again is hardly chance. */
const telling = (said: string) => /%/.test(said) || (said.match(/\p{N}/gu)?.length ?? 0) > 2;

/**
 * Finds the pieces of an article that are one of its lines, changed by a person since: most of the
 * line's words with some number ("over 1,400"), or its own number in other words.
 */
function editedIn(body: string, language: string, stated: OwnStated) {
  const exact = new Set(stated.lines.map((l) => l.text));
  let pieces: string[] | null = null;
  return (l: Line): boolean => {
    pieces ??= piecesOf(body, language).map((p) => body.slice(p.from, p.to)).filter((t) => !exact.has(t));
    const numbers = stated.figures.filter((f) => statesNumber(l, [f.ref])).map((f) => f.said);
    const words = grams(plain(l)).size > 0;
    return pieces.some((t) => numbers.some((n) => (telling(n) || !words || sameWords(l, t)) && says(t, n)) || (words && hasNumber(t) && sameWords(l, t, SAME_BUT_NUMBER)));
  };
}

/**
 * The article without the numbers of these figures where it states them, for a check that looks for
 * numbers with no source. The same digits anywhere else are left in, so a number typed beside the
 * wrong claim is still found.
 */
export function withoutOwnNumbers(body: string, stated: OwnStated | null | undefined, language: string, ids?: ReadonlySet<string>): string {
  if (!stated) return body;
  const numberOf = new Map(stated.figures.filter((f) => !ids || ids.has(f.id)).map((f) => [f.ref, f.said]));
  const mine = stated.lines.filter((l) => tokensIn(l.source).every((t) => t.refs.every((r) => numberOf.has(r))));
  let out = body;
  for (const l of mine) out = out.replaceAll(l.text, () => plain(l));
  const edited = mine.filter((l) => !body.includes(l.text));
  if (!edited.length) return out;
  const text = out;
  return piecesOf(text, language).reduceRight((now, p) => {
    const was = text.slice(p.from, p.to);
    const said = edited.filter((l) => sameWords(l, was)).flatMap((l) => tokensIn(l.source).flatMap((t) => t.refs.map((r) => numberOf.get(r)!)));
    const bare = said.reduce((t, n) => t.replace(numberIn(n), " "), was);
    return bare === was ? now : now.slice(0, p.from) + bare + now.slice(p.to);
  }, text);
}

/**
 * What the article still states: a line taken out by a person, a check or a refresh goes from its
 * record, and so does a figure left with no line that says it. Null when it states none.
 */
export function stillStated(markdown: string, stated: OwnStated | null | undefined, language: string): OwnStated | null {
  if (!stated) return null;
  const edited = editedIn(markdown, language, stated);
  const lines = stated.lines.filter((l) => markdown.includes(l.text) || edited(l));
  const figures = stated.figures.filter((f) => lines.some((l) => statesNumber(l, [f.ref])));
  if (!figures.length) return null;
  return { figures, lines: without(lines, stated.figures.filter((f) => !figures.includes(f))) };
}

/** The lines once these figures are gone from the article: dates that were theirs are only words. */
const without = (lines: readonly Line[], gone: readonly OwnStated["figures"][number][]): Line[] =>
  lines.map((l) => ({ ...l, source: gone.reduce((t, f) => t.replaceAll(`{{${f.ref}:period}}`, () => f.dates), l.source) })).filter((l) => tokensIn(l.source).length);

/** An article's record with the figures it states, and no field at all when it states none. */
export function withStated<B extends { ownFigures?: OwnStated }>(blog: B, stated: OwnStated | null | undefined): B {
  const { ownFigures: _was, ...rest } = blog;
  return (stated ? { ...rest, ownFigures: stated } : rest) as B;
}

/** The same words changed in an article and in its lines, so a line whose link went is still known. */
const follow = (l: Line, change: Swap): Line =>
  change.old && count(l.text, change.old) === 1 && count(l.source, change.old) === 1
    ? { text: l.text.replace(change.old, () => change.new), source: l.source.replace(change.old, () => change.new) }
    : l;

/** The record once these words of the article changed, in this order; `figure` when a change was a figure's own. */
export function statedAfter(stated: OwnStated, changes: readonly { swaps: readonly Swap[]; figure?: Omit<FigureChange, "swaps"> }[]): OwnStated {
  return changes.reduce<OwnStated>((now, { swaps, figure }) => {
    if (!figure) return { ...now, lines: now.lines.map((l) => swaps.reduce(follow, l)) };
    const put = new Map(swaps.map((s) => [s.old, s.new]));
    const lines = now.lines.flatMap((l) => (put.has(l.text) ? (put.get(l.text) ? [{ ...l, text: put.get(l.text)! }] : []) : [l]));
    const to = figure.to;
    if (!to) return { figures: now.figures.filter((f) => f.id !== figure.from), lines: without(lines, now.figures.filter((f) => f.id === figure.from)) };
    return { figures: now.figures.map((f) => (f.id === figure.from ? { ...f, ...to } : f)), lines };
  }, stated);
}

/** The piece a line is, where it stands. */
const pieceAt = (body: string, at: number, text: string, language: string): Piece =>
  piecesOf(body, language).find((p) => p.from === at && p.to === at + text.length) ?? { from: at, to: at + text.length, kind: "sentence", line: lineAround(body, at, at + text.length) };

/** The article with a figure's lines changed, or null when one of them no longer stands as it was written: all of them, or none. */
export function withSwaps(body: string, swaps: readonly Swap[], language: string): string | null {
  let out = body;
  for (const s of swaps) {
    const at = placeOf(out, s.old);
    if (at === null) return null;
    out = s.new ? out.slice(0, at) + s.new + out.slice(at + s.old.length) : cutPiece(out, pieceAt(out, at, s.old, language));
  }
  return swaps.some((s) => !s.new) ? withoutEmptied(body, out) : out;
}

export interface ChangeAsk {
  brand: string;
  language: string;
  stated: OwnStated;
  /** The approved record of each figure it states, by id. */
  records: ReadonlyMap<string, WriterFigure>;
  /** The id of the one to change, and what takes its place: null takes it out. */
  from: string;
  to: WriterFigure | null;
}

/**
 * Every line that says a figure, with what it says instead. Null when code can't change them all
 * safely, so a person does: a line edited since, a heading that would lose its number, a sentence that
 * states another figure beside a withdrawn one or leaves words that wouldn't read without it, or an
 * old month named in words that aren't code's.
 */
export function figureSwaps(body: string, ask: ChangeAsk): FigureChange | null {
  const { language, stated, records, to } = ask;
  const was = stated.figures.find((f) => f.id === ask.from);
  const old = records.get(ask.from);
  if (!was || !old) return null;
  const dates = (f: WriterFigure) => periodWords(f.period, language);
  const moves = Boolean(to && dates(to) !== dates(old));
  const byRef = new Map(stated.figures.map((f) => [f.ref, f]));
  const edited = editedIn(body, language, stated);
  const swaps: Swap[] = [];

  for (const l of stated.lines.filter((x) => mentions(x, was.ref))) {
    const at = placeOf(body, l.text);
    if (at === null) {
      if (body.includes(l.text) || edited(l)) return null;
      continue;
    }
    const all = tokensIn(l.source);
    const others = [...new Set(all.flatMap((t) => t.refs))].filter((r) => r !== was.ref).map((r) => ({ said: byRef.get(r)?.said, f: records.get(byRef.get(r)?.id ?? "") }));
    if (!to) {
      const numbers = all.some((t) => t.says === "" && t.refs[0] === was.ref);
      // Only its dates: words that stay true without it.
      if (!all.some((t) => t.says !== "period" && t.refs.includes(was.ref))) continue;
      const p = pieceAt(body, at, l.text, language);
      if (!numbers || others.length || p.kind === "bare" || subItemsEnd(body, p.line) !== p.line.to || !cutsCleanly(body, p)) return null;
      swaps.push({ old: l.text, new: "" });
      continue;
    }
    // The line is written whole, so every other figure in it must still be as it was.
    if (others.some(({ said, f }) => !f || figureNumber(f, language) !== said)) return null;
    // Dates the sentence says once, for this figure and another.
    if (moves && all.some((t) => t.says === "period") && others.some(({ f }) => dates(f!) === dates(old))) return null;
    const figures = stated.figures.flatMap((f) => (f.ref === was.ref ? [{ ...to, ref: f.ref }] : records.has(f.id) ? [{ ...records.get(f.id)!, ref: f.ref }] : []));
    const next = filled(l.source, { brand: ask.brand, language, figures });
    if (next !== l.text) swaps.push({ old: l.text, new: next });
  }

  const after = withSwaps(body, swaps, language);
  if (after === null) return null;
  // A heading or a question that would be left with nothing beneath it, and would go too.
  if (!to && headingsAndQuestions(body).length !== headingsAndQuestions(after).length) return null;
  if (moves && namesOldMonth(after, { stated, swaps, language, old, to: to! })) return null;
  return { from: ask.from, to: to ? { id: to.id, said: figureNumber(to, language), dates: dates(to) } : null, swaps };
}

/** Whether a text names a month of the period in digits: "11/2026", "30.11.2026", "2026-11-30". */
function namesInDigits(text: string, period: WriterFigure["period"]): boolean {
  return [period.from, period.to].some((day) => {
    const [y, m] = [day.slice(0, 4), String(Number(day.slice(5, 7)))];
    return new RegExp(`(?<!\\d)(?:${y}[-/.]0?${m}(?!\\d)|0?${m}[-/.](?:\\d{1,2}[-/.])?${y}(?!\\d))`).test(text);
  });
}

/**
 * Whether the old month is still named round a changed line in words that aren't code's: in its
 * paragraph, its list or its table, in the ones before and after, in a heading above it or the title.
 */
function namesOldMonth(after: string, o: { stated: OwnStated; swaps: readonly Swap[]; language: string; old: WriterFigure; to: WriterFigure }): boolean {
  const { from, to } = o.old.period;
  const years = [from, to].map((d) => d.slice(0, 4)).filter((y) => ![o.to.period.from, o.to.period.to].some((d) => d.startsWith(y)));
  const put = new Map(o.swaps.map((s) => [s.old, s.new]));
  // A line code wrote says each figure's own dates: only the words round them are read, and never when the article was updated.
  const own = (text: string) =>
    o.stated.lines.reduce((t, l) => t.replaceAll(put.get(l.text) ?? l.text, () => plain(l)), text).split("\n").filter((l) => !isDateLine(l)).join("\n");
  const names = (text: string) => namesMonth(text, o.language, o.old.period) || namesInDigits(text, o.old.period);
  const blocks = after.split(/\n[ \t]*\n/);
  const title = after.split("\n").find((l) => HEADING.test(l)) ?? "";
  let above: string[] = [];
  return blocks.some((b, i) => {
    const over = above;
    for (const l of b.split("\n")) {
      const level = HEADING.exec(l)?.[1]!.length;
      if (level) above = [...above.filter((h) => HEADING.exec(h)![1]!.length < level), l];
    }
    if (!o.swaps.some((s) => s.new && b.includes(s.new))) return false;
    const text = own(b);
    return years.some((y) => numberIn(y).test(read(text))) || [text, ...[blocks[i - 1] ?? "", blocks[i + 1] ?? "", title, ...over].map(own)].some(names);
  });
}

/** Up to 2 other places the article has these words, a figure's number or its dates, which a change to it leaves as they are. */
export function saidElsewhere(body: string, stated: OwnStated, words: string, language: string): string[] {
  const own = new Set(stated.lines.map((l) => l.text));
  return piecesOf(body, language)
    .map((p) => body.slice(p.from, p.to))
    .filter((t) => !own.has(t) && !isDateLine(t) && says(t, words))
    .slice(0, 2)
    .map((t) => t.replace(/\s+/g, " "));
}
