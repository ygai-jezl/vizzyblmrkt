import type { FigureChange, FigureMove, Swap } from "@/lib/types/articleRefresh";
import { cutPiece, cutsCleanly, HEADING, headingsAndQuestions, isDateLine, LABEL, MARKER, piecesOf, ROW, STOP_END, subItemsEnd, withoutEmptied, withoutLinks, type Piece } from "./pieces";
import { filled, tokensIn, type OwnStated, type WriterFigure } from "./render";
import { figureNumber, hasOwnDataNote, namesMonth, periodWords } from "./words";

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

const digits = (said: string) => said.replace(/\P{Nd}/gu, "");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** What stands between a number's digits in one language or another. */
const JOINS = ".,'’\u00a0\u202f";
/** A number however its thousands are set apart, as code writes it or as a person may type it: "1,502", "1502", "1 502". Dates are only themselves. */
const anyGrouping = (said: string): string => {
  const [, sign, whole, end] = /^(%\s?)?([\p{Nd}.,'’\s]+?)(\s?%)?$/u.exec(said) ?? [];
  if (!whole) return escape(said);
  const grouped = digits(whole).replace(/\p{Nd}(?=(?:\p{Nd}{3})+$)/gu, `$&[${JOINS} ]?`);
  return `${sign ? "%\\s?" : ""}(?:${escape(whole)}|${grouped})${end ? "\\s?%" : ""}`;
};
/** The number on its own: not part of a longer one or of a word, not money, and not a share when it's a count. Japanese puts a number right after a word. */
export const numberIn = (said: string) =>
  new RegExp(`(?<![\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{N}]|\\p{N}[${JOINS}]|\\p{Sc}\\s?)${anyGrouping(said)}(?!\\p{N}|[${JOINS}]\\p{N}|\\s?[%\\p{Sc}])`, "gu");
/** What no reader takes for a number: an address, or a date written in digits. */
const UNREAD = /\]\([^)\s]*(?:\s+"[^"]*")?\)|https?:\/\/[^\s)<>]+|\b\d{4}-\d{2}-\d{2}\b/g;
const read = (text: string) => text.replace(UNREAD, (m) => " ".repeat(m.length));
const says = (text: string, said: string) => numberIn(said).test(read(text));

const grams = (text: string): Set<string> => {
  const letters = (text.toLowerCase().match(/\p{L}+/gu) ?? []).join("");
  return new Set(Array.from({ length: Math.max(0, letters.length - 2) }, (_, i) => letters.slice(i, i + 3)));
};
/** How much of the line's own words another text still has before it counts as the same line, edited: with its number, or with one close to it. */
const SAME = 0.4;
const SAME_BUT_NUMBER = 0.6;
/** Enough beside a share or a number of 3 digits, which an article may give for something else too. */
const SAME_SUBJECT = 0.15;

const sameWords = (l: Line, text: string, share = SAME): boolean => {
  const own = [...grams(plain(l))];
  const has = grams(text);
  return own.filter((g) => has.has(g)).length >= own.length * share;
};
/** How much of a line's words must stand beside its own number in a text for the number to be the figure's. A sentence that links to its source is likelier to give that one's. */
const wordsWanted = (said: string, text: string): number =>
  digits(said).length > 3 && !/%/.test(said) ? 0 : (/%/.test(said) || digits(said).length === 3) && !/\]\(https?:/.test(text) ? SAME_SUBJECT : SAME;

/** The numbers a text gives, years and money aside, each as it could be meant: "1.4k" is 1,400, and so is "1.4 thousand". */
function numbersIn(text: string): { said: string; at: number; means: number[] }[] {
  const all = read(text).matchAll(new RegExp(`(?<!\\p{N}|\\p{Sc}\\s?)(\\d{1,3}(?:[${JOINS} ]\\d{3})+|\\d+)(?:[.,](\\d{1,2}))?(?!\\p{N}|\\s?\\p{Sc})(\\p{L}?)`, "gu"));
  return [...all].flatMap((m) => {
    const [, whole, part, letter] = m;
    if (/^(?:19|20)\d{2}$/.test(whole!) && !part) return [];
    const n = Number(`${digits(whole!)}.${part ?? 0}`);
    return [{ said: m[0].slice(0, m[0].length - letter!.length), at: m.index, means: part || letter ? [n, n * 1000, n * 1_000_000] : [n] }];
  });
}
/** The first number of a text that is close to this one, or this one rounded. */
function aboutIn(text: string, said: string) {
  const own = Number(digits(said));
  const round = [1, 2].map((kept) => 10 ** Math.max(0, String(own).length - kept));
  return numbersIn(text).find(({ means }) => means.some((n) => Math.abs(n - own) <= own * 0.1 || round.some((r) => n === Math.floor(own / r) * r || n === Math.ceil(own / r) * r)));
}
/** The first number of a text that is this one rounded down, or to the nearest: 1,500, 1,550, 1,560 or 1,600 for 1,562, never 1,520 or 1,570. A slip of the keys is not a rounding. */
function roundedIn(text: string, said: string) {
  const own = Number(digits(said));
  // To its first digit, its second, half of that, and its third.
  const near = [[1, 0.1], [2, 0.05], [2.5, 0.05], [3, 0.01]].flatMap(([kept, off]) => {
    const r = 10 ** Math.max(0, String(own).length - Math.floor(kept!)) / (kept! % 1 ? 2 : 1);
    return [Math.floor(own / r) * r, Math.round(own / r) * r].filter((n) => r > 1 && Math.abs(n - own) <= own * off!);
  });
  return numbersIn(text).find(({ means }) => means.some((n) => near.includes(n)));
}

/** The article's pieces that aren't one of its lines as code wrote it. */
function piecesBeside(body: string, language: string, stated: OwnStated): string[] {
  const exact = new Set(stated.lines.map((l) => l.text));
  // A brand's name in a note can hold a stop ("Acme!"), and would end the line's sentence early.
  // So can a number, where a stop after it makes an ordinal ("Es waren 38. Die anderen …").
  const text = stated.lines.filter((l) => tokensIn(l.source).some((t) => t.says === "note" || t.says === "heading") || (!ROW.test(l.text) && placeOf(body, l.text) !== null)).reduce((t, l) => t.replaceAll(l.text, " "), body);
  return piecesOf(text, language).map((p) => text.slice(p.from, p.to)).filter((t) => !exact.has(t));
}

/**
 * Finds the pieces of an article, `theirs`, that are one of its lines, changed by a person since, and still say
 * one of these figures: its own number, or most of the line's words with a number close to it
 * ("over 1,400") or with a note that says it is the brand's own data ("nearly fifteen hundred"). Another
 * number in the sentence is not the figure's.
 */
function editedIn(theirs: () => readonly string[], stated: OwnStated) {
  let pieces: readonly string[] | null = null;
  return (l: Line, refs?: readonly string[]): boolean => {
    pieces ??= theirs();
    const words = grams(plain(l)).size > 0;
    return stated.figures
      .filter((f) => (!refs || refs.includes(f.ref)) && statesNumber(l, [f.ref]))
      // The number beside its own dates is the figure, whatever else the sentence says now.
      .some(({ said, dates }) => pieces!.some((t) => (says(t, said) && (!words || t.includes(dates) || sameWords(l, t, wordsWanted(said, t)))) || (words && (aboutIn(t, said) || hasOwnDataNote(t)) && sameWords(l, t, SAME_BUT_NUMBER))));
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
  const known = (l: Line) => tokensIn(l.source).flatMap((t) => t.refs.filter((r) => numberOf.has(r)));
  const mine = stated.lines.filter((l) => known(l).length);
  /** The line with only the numbers and dates of the figures not asked about. */
  const others = (l: Line) =>
    tokensIn(l.source).reduceRight((text, t) => {
      const f = t.refs.some((r) => numberOf.has(r)) ? undefined : stated.figures.find((x) => x.ref === t.refs[0]);
      return `${text.slice(0, t.at)}${f && t.says === "" ? f.said : f && t.says === "period" ? f.dates : " "}${text.slice(t.at + t.length)}`;
    }, l.source);
  let out = body;
  for (const l of mine) out = out.replaceAll(l.text, () => others(l));
  const edited = mine.filter((l) => !body.includes(l.text));
  if (!edited.length) return out;
  const text = out;
  return piecesOf(text, language).reduceRight((now, p) => {
    const was = text.slice(p.from, p.to);
    const said = edited.filter((l) => sameWords(l, was)).flatMap((l) => known(l).map((r) => numberOf.get(r)!));
    const bare = said.reduce((t, n) => t.replace(numberIn(n), " "), was);
    return bare === was ? now : now.slice(0, p.from) + bare + now.slice(p.to);
  }, text);
}

/** What Markdown writes in more than one way: marks, a table's bars, and the space between words. */
const SPELLING = /[*_|\\\s]/;
/** The bold label a box's or a list item's first sentence starts with. */
const BOX_LABEL = /^\*\*[^*{}\n]{1,40}\*\*:?\s*/;
/** The characters of a text that are its words, and where each one stands. */
const lettersOf = (text: string) => {
  const at = Array.from({ length: text.length }, (_, i) => i).filter((i) => !SPELLING.test(text[i]!));
  return { words: at.map((i) => text[i]!).join(""), at };
};

/**
 * The record with each line as the article spells it now. Saving in Edit mode writes the same words in
 * its own Markdown ("_new_" as "*new*", a table's bars with a space), which is nobody's change to a figure.
 */
export function respelled(body: string, stated: OwnStated, language: string): OwnStated {
  const missing = stated.lines.filter((l) => !body.includes(l.text));
  if (!missing.length) return stated;
  const kept = new Set(stated.lines.map((l) => l.text));
  const pieces = piecesOf(body, language).map((p) => body.slice(p.from, p.to)).filter((t) => !kept.has(t)).map((text) => ({ text, ...lettersOf(text) }));
  const again = (l: Line): Line | null => {
    const was = lettersOf(l.text);
    const same = pieces.filter((p) => p.words === was.words && ROW.test(p.text) === ROW.test(l.text));
    if (same.length !== 1) return null;
    const [now] = same as [(typeof same)[number]];
    // Where each reference's words stood in the line, and so where they stand in it now.
    const parts = new RegExp(`^${escaped(l, (t) => (t.says === "" ? `(${escape(stated.figures.find((f) => f.ref === t.refs[0])?.said ?? "")})` : "([\\s\\S]*?)"))}$`, "du").exec(l.text)?.indices;
    if (!parts) return null;
    const source = tokensIn(l.source).reduceRight((text, t, i) => {
      const [from, to] = parts[i + 1]!;
      const first = was.at.findIndex((x) => x >= from);
      const last = was.at.findLastIndex((x) => x < to);
      if (first < 0 || last < first) return text;
      // A note begins with its own space.
      const start = /^\s/.test(l.text.slice(from, to)) ? text.slice(0, now.at[first]).trimEnd().length : now.at[first]!;
      return `${text.slice(0, start)}{{${t.refs.join(",")}${t.says ? `:${t.says}` : ""}}}${text.slice(now.at[last]! + 1)}`;
    }, now.text);
    return { text: now.text, source };
  };
  // A box's label goes on a line of its own there.
  const unlabelled = (l: Line): Line => ({ text: l.text.replace(BOX_LABEL, ""), source: l.source.replace(BOX_LABEL, "") });
  return { ...stated, lines: stated.lines.map((l) => (missing.includes(l) ? (again(l) ?? again(unlabelled(l)) ?? l) : l)) };
}

/**
 * What the article still states: a line taken out by a person, a check or a refresh goes from its
 * record, and so does a figure left with no line that says it. Null when it states none.
 */
export function stillStated(markdown: string, stated: OwnStated | null | undefined, language: string): OwnStated | null {
  if (!stated) return null;
  const edited = editedIn(() => piecesBeside(markdown, language, stated), stated);
  const figures = stated.figures.filter((f) => stated.lines.some((l) => statesNumber(l, [f.ref]) && (markdown.includes(l.text) || edited(l, [f.ref]))));
  if (!figures.length) return null;
  const lines = stated.lines.filter((l) => markdown.includes(l.text) || edited(l, figures.map((f) => f.ref)));
  return { figures, lines: without(lines, stated.figures.filter((f) => !figures.includes(f))) };
}

/** The lines once these figures are gone from the article: dates that were theirs are only words. */
const without = (lines: readonly Line[], gone: readonly OwnStated["figures"][number][]): Line[] =>
  lines.map((l) => ({ ...l, source: gone.reduce((t, f) => t.replaceAll(`{{${f.ref}:period}}`, () => f.dates), l.source) })).filter((l) => tokensIn(l.source).length);

const escaped = (l: Line, words: (t: ReturnType<typeof tokensIn>[number]) => string): string => {
  const all = tokensIn(l.source);
  return all.map((t, i) => escape(l.source.slice(i ? all[i - 1]!.at + all[i - 1]!.length : 0, t.at)) + words(t)).join("") + escape(l.source.slice(all.length ? all.at(-1)!.at + all.at(-1)!.length : 0));
};

/** What code would write for a line, with these numbers and dates in it. One nobody gave can be anything. */
const asWritten = (l: Line, of: (ref: string) => { said: string; dates: string } | undefined): RegExp => {
  const say = (words: string | undefined) => (words === undefined ? ".*?" : escape(words));
  return new RegExp(`^${escaped(l, (t) => (t.says === "" ? say(of(t.refs[0]!)?.said) : t.says === "period" ? say(of(t.refs[0]!)?.dates) : " \\([^()]*\\)"))}$`, "su");
};

/** How like a line a text is, with this figure moved to this month: 1 and over when it is word for word what code would write. */
function likeness(l: Line, text: string, ref: string, now: { said: string; dates: string }): number {
  const [own, has] = [grams(plain(l)), grams(text)];
  const both = [...own].filter((g) => has.has(g)).length;
  return both / (own.size + has.size - both || 1) + (asWritten(l, (r) => (r === ref ? now : undefined)).test(text) ? 1 : 0);
}

/**
 * The record once a person has moved a figure to another of its months themselves, as a review asks
 * them to when code can't: `months` holds each figure's other months, newest first. The sentence they
 * wrote is the record's from then on, so no review asks for it again and a check knows its number.
 * The new number beside its own dates or its note is the figure in whatever words, and one rounded
 * counts beside the new dates. Each line is one sentence of theirs, the likest. One that still gives
 * the old number or the old dates isn't done.
 */
export function movedByHand(body: string, stated: OwnStated, language: string, months: ReadonlyMap<string, readonly WriterFigure[]>): OwnStated {
  const theirs = piecesBeside(body, language, stated);
  const digitsOf = theirs.map(digits);
  const states = (m: WriterFigure) => ({ id: m.id, said: figureNumber(m, language), dates: periodWords(m.period, language) });
  const moved = new Map<string, OwnStated["figures"][number]>();
  /** Which of their sentences each line is now. */
  const written = new Map<Line, number>();
  for (const f of stated.figures) {
    const lines = stated.lines.filter((l) => statesNumber(l, [f.ref]));
    if (lines.some((l) => body.includes(l.text))) continue;
    for (const m of (months.get(f.id) ?? []).map(states)) {
      // The few that could be its lines now: a long article is read against a year of months.
      const near = theirs.flatMap((t, i) => (digitsOf[i]!.includes(digits(m.said)) || t.includes(m.dates) ? [i] : []));
      if (!near.length) continue;
      const done = (l: Line, t: string): boolean => {
        // The sentence may state another figure that keeps those dates.
        const kept = m.dates === f.dates || stated.figures.some((o) => o !== f && o.dates === f.dates && !moved.has(o.ref) && statesNumber(l, [o.ref]) && says(t, o.said));
        const theirDates = t.includes(m.dates);
        // A source's number may stand beside its dates too, so a sentence that links to one is known by its words.
        const named = (theirDates || hasOwnDataNote(t)) && !/\]\(https?:/.test(t) && sameWords(l, t, digits(m.said).length > 2 || /%/.test(m.said) ? 0 : SAME_SUBJECT);
        const gives = says(t, m.said) ? named || sameWords(l, t) : m.dates !== f.dates && theirDates && sameWords(l, t) && !!roundedIn(t, m.said);
        return gives && (m.said === f.said ? theirDates : !says(t, f.said)) && (kept || !t.includes(f.dates));
      };
      const found = new Map<Line, number>();
      const taken = new Set(written.values());
      const free = (l: Line, i: number) => (written.has(l) ? written.get(l) === i : !taken.has(i));
      const pairs = lines.flatMap((l) => near.filter((i) => free(l, i) && done(l, theirs[i]!)).map((i) => ({ l, i, like: likeness(l, theirs[i]!, f.ref, m) })));
      for (const { l, i } of pairs.sort((a, b) => b.like - a.like)) {
        if (found.has(l) || !free(l, i)) continue;
        found.set(l, i);
        taken.add(i);
      }
      const edited = editedIn(() => theirs.filter((_, i) => !taken.has(i)), stated);
      if (!found.size || lines.some((l) => !found.has(l) && edited(l, [f.ref]))) continue;
      moved.set(f.ref, { ...m, ref: f.ref });
      for (const [l, i] of found) written.set(l, i);
      break;
    }
  }
  if (!moved.size) return stated;
  const figures = stated.figures.map((f) => moved.get(f.ref) ?? f);
  const byRef = new Map(figures.map((f) => [f.ref, f]));
  const lines = stated.lines.flatMap((l): Line[] => {
    const text = theirs[written.get(l) ?? -1];
    // Its dates, in a line nobody changed, are only words now.
    if (text === undefined) return without([l], stated.figures.filter((f) => moved.has(f.ref)));
    // Word for word what code would write: code can change it again. Else only its numbers are known.
    const same = asWritten(l, (ref) => byRef.get(ref)).test(text);
    const put = (t: string, f: OwnStated["figures"][number]) => {
      const about = says(t, f.said) ? undefined : roundedIn(t, f.said);
      if (about) return `${t.slice(0, about.at)}{{${f.ref}}}${t.slice(about.at + about.said.length)}`;
      return t.replace(new RegExp(`(${UNREAD.source})|${numberIn(f.said).source}`, "gu"), (all: string, skip?: string) => (skip ? all : `{{${f.ref}}}`));
    };
    const source = same ? l.source : figures.filter((f) => statesNumber(l, [f.ref])).reduce(put, text);
    return [{ text, source }];
  });
  return { figures, lines };
}

/** The numbers of the brand's own figures an article still gives as code wrote them. */
export const ownNumbersIn = (article: { body: string; blog?: { ownFigures?: OwnStated } | null }): string[] =>
  (article.blog?.ownFigures?.figures ?? []).map((f) => f.said).filter((said) => says(article.body, said)).slice(0, 40);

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
  const all = (f: Omit<FigureChange, "swaps">): FigureMove[] => [f, ...(f.with ?? [])];
  return changes.reduce<OwnStated>((now, { swaps, figure }) => {
    if (!figure) return { ...now, lines: now.lines.map((l) => swaps.reduce(follow, l)) };
    const put = new Map(swaps.map((s) => [s.old, s.new]));
    const lines = now.lines.flatMap((l) => (put.has(l.text) ? (put.get(l.text) ? [{ ...l, text: put.get(l.text)! }] : []) : [l]));
    if (!figure.to) return { figures: now.figures.filter((f) => f.id !== figure.from), lines: without(lines, now.figures.filter((f) => f.id === figure.from)) };
    return { figures: now.figures.map((f) => ({ ...f, ...all(figure).find((m) => m.from === f.id)?.to })), lines };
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
  /** What to change, by id: one figure to take out (`to` null), or a newer month of it and of the ones that move with it. */
  changes: readonly { from: string; to: WriterFigure | null }[];
}

/**
 * Whether these two figures are read as one month's, so neither changes without the other: a sentence
 * says both, or they stand in one paragraph, list or table and one of them there gives no dates of its
 * own ("In November, 1,437 clinics took a booking. Between them they made 4,310.").
 */
export function saidTogether(body: string, stated: OwnStated, a: string, b: string): boolean {
  if (stated.lines.some((l) => mentions(l, a) && mentions(l, b))) return true;
  const [one, two] = [a, b].map((ref) => stated.figures.find((f) => f.ref === ref));
  if (!one || !two || one.dates !== two.dates) return false;
  return body.split(/\n[ \t]*\n/).some((block) => {
    const lines = (ref: string) => stated.lines.filter((l) => statesNumber(l, [ref]) && block.includes(l.text));
    const [mine, theirs] = [lines(a), lines(b)];
    return mine.length > 0 && theirs.length > 0 && [...mine, ...theirs].some((l) => !l.text.includes(one.dates));
  });
}

/**
 * Every line that says a figure, with what it says instead. Null when code can't change them all
 * safely, so a person does: a line edited since, a heading that would lose its number, a sentence that
 * states another figure beside a withdrawn one or leaves words that wouldn't read without it, two
 * counts read as one month's of which only one has a newer month, or an old month named in words
 * that aren't code's.
 */
export function figureSwaps(body: string, ask: ChangeAsk): FigureChange | null {
  const { language, stated, records } = ask;
  const dates = (f: WriterFigure) => periodWords(f.period, language);
  const changed = new Map(
    ask.changes.flatMap(({ from, to }) => {
      const was = stated.figures.find((f) => f.id === from);
      const old = records.get(from);
      return was && old ? [[was.ref, { from, old, to }] as const] : [];
    }),
  );
  const [first] = [...changed.values()];
  if (!first || changed.size !== ask.changes.length || (changed.size > 1 && ask.changes.some((c) => !c.to))) return null;
  const byRef = new Map(stated.figures.map((f) => [f.ref, f]));
  const figures = stated.figures.flatMap((f) => [changed.get(f.ref)?.to ?? records.get(f.id)].flatMap((now) => (now ? [{ ...now, ref: f.ref }] : [])));
  // "1,437 clinics made 4,310 bookings" is one month's: with another month's clinics nobody counted it.
  const now = (ref: string) => figures.find((f) => f.ref === ref);
  const parted = (ref: string, o: OwnStated["figures"][number]) => {
    const [was, a, b] = [records.get(o.id), now(ref), now(o.ref)];
    return o.ref !== ref && was && a && b && dates(was) === dates(changed.get(ref)!.old) && dates(a) !== dates(b) && saidTogether(body, stated, ref, o.ref);
  };
  if (first.to && [...changed.keys()].some((ref) => stated.figures.some((o) => parted(ref, o)))) return null;
  const edited = editedIn(() => piecesBeside(body, language, stated), stated);
  const swaps: (Swap & { refs: string[] })[] = [];

  for (const l of stated.lines) {
    const all = tokensIn(l.source);
    const refs = [...new Set(all.flatMap((t) => t.refs))];
    const mine = refs.filter((r) => changed.has(r));
    if (!mine.length) continue;
    // Only the dates of one taken out: words that stay true without it.
    if (!first.to && !all.some((t) => t.says !== "period" && t.refs.includes(mine[0]!))) continue;
    const at = placeOf(body, l.text);
    if (at === null) {
      const numbers = mine.filter((r) => statesNumber(l, [r]));
      if (body.includes(l.text) || edited(l, numbers.length ? numbers : undefined)) return null;
      continue;
    }
    if (!first.to) {
      const p = pieceAt(body, at, l.text, language);
      // A bold label stays for the words after it, but not one that holds the number: "**1,437 clinics:** they took a booking. …"
      const labelStays = !!body.slice(p.to, p.line.to).trim();
      if (!all.some((t) => t.says === "") || refs.length > 1 || piecesOf(l.source, language).some((x) => x.unsure) || (labelStays && LABEL.test(l.text) && !LABEL.test(l.source)) || p.kind === "bare" || subItemsEnd(body, p.line) !== p.line.to || !cutsCleanly(body, p)) return null;
      swaps.push({ old: l.text, new: "", refs: mine });
      continue;
    }
    // A number a person rounded ("over 1,900") is theirs to say again.
    if (mine.some((r) => statesNumber(l, [r]) && !l.text.includes(byRef.get(r)!.said) && !says(l.text, byRef.get(r)!.said))) return null;
    // The line is written whole, so every other figure in it must still be as it was.
    const said = refs.map((r) => ({ was: byRef.get(r), before: records.get(byRef.get(r)?.id ?? ""), after: figures.find((f) => f.ref === r), changes: changed.has(r) }));
    if (said.some((s) => !s.was || !s.before || !s.after || (!s.changes && figureNumber(s.before, language) !== s.was.said))) return null;
    const next = filled(l.source, { brand: ask.brand, language, figures });
    if (next !== l.text) swaps.push({ old: l.text, new: next, refs: mine });
  }

  const after = withSwaps(body, swaps, language);
  if (after === null) return null;
  // A heading or a question that would be left with nothing beneath it, and would go too.
  if (!first.to && headingsAndQuestions(body).length !== headingsAndQuestions(after).length) return null;
  for (const [ref, { old, to }] of changed) {
    if (to && dates(to) !== dates(old) && namesOldMonth(after, { stated, swaps, round: swaps.filter((s) => s.refs.includes(ref)), language, old, to })) return null;
  }
  const moves = [...changed.values()].map(({ from, to }): FigureMove => ({ from, to: to ? { id: to.id, said: figureNumber(to, language), dates: dates(to) } : null }));
  const reads = first.to ? new Map<string, string>() : besideCut(body, swaps, language);
  return {
    ...moves[0]!,
    ...(moves.length > 1 ? { with: moves.slice(1) } : {}),
    swaps: swaps.map((s) => ({ old: s.old, new: s.new, ...(reads.has(s.old) ? { reads: reads.get(s.old)! } : {}) })),
  };
}

/** For each sentence taken out with another after it in its paragraph: how the ones beside it read then, which may have leaned on it. */
function besideCut(body: string, cuts: readonly Swap[], language: string): Map<string, string> {
  const gone = new Set(cuts.map((c) => c.old));
  const all = piecesOf(body, language).map((p) => ({ p, text: body.slice(p.from, p.to) }));
  return new Map(
    all.flatMap(({ p, text }, i) => {
      if (p.kind !== "sentence" || !gone.has(text)) return [];
      const left = (x: (typeof all)[number]) => x.p.line.from === p.line.from && !gone.has(x.text);
      const next = all.slice(i + 1).find(left);
      return next ? [[text, [all.slice(0, i).findLast(left)?.text, next.text].filter(Boolean).join(" ").replace(/\s+/g, " ")] as const] : [];
    }),
  );
}

/** A link that cites a source, "[NHS Digital, November 2026](…)": its date is the source's own. */
const CITED = /\[[^\]\n]*,\s[^\],\n]{0,20}(?:19|20)\d{2}\]\([^()\s]*\)/g;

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
function namesOldMonth(after: string, o: { stated: OwnStated; swaps: readonly Swap[]; round: readonly Swap[]; language: string; old: WriterFigure; to: WriterFigure }): boolean {
  const { from, to } = o.old.period;
  const years = [from, to].map((d) => d.slice(0, 4)).filter((y) => ![o.to.period.from, o.to.period.to].some((d) => d.startsWith(y)));
  const put = new Map(o.swaps.map((s) => [s.old, s.new]));
  // A line code wrote says each figure's own dates: only the words round them are read, and never when the article was updated.
  const own = (text: string) =>
    o.stated.lines.reduce((t, l) => t.replaceAll(put.get(l.text) ?? l.text, () => plain(l)), text).replace(CITED, " ").split("\n").filter((l) => !isDateLine(l)).join("\n");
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
    if (!o.round.some((s) => s.new && b.includes(s.new))) return false;
    const text = own(b);
    // A year in a link's words is part of a source's or a page's name.
    return years.some((y) => numberIn(y).test(read(withoutLinks(text)))) || [text, ...[blocks[i - 1] ?? "", blocks[i + 1] ?? "", title, ...over].map(own)].some(names);
  });
}

/** Up to 2 other places the article has these words, a figure's number or its dates, which a change to it leaves as they are. */
export function saidElsewhere(body: string, stated: OwnStated, words: string, language: string): string[] {
  return piecesBeside(body, language, stated)
    .filter((t) => !isDateLine(t) && says(t, words))
    .slice(0, 2)
    .map((t) => t.replace(/\s+/g, " "));
}
