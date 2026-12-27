import type { RaiseDoc, Slide } from "@/lib/raise/docs/types";
import type { DeckNumber, RaiseIntroDraft } from "@/lib/types/contact";
import { currencyOf, figuresOf } from "./figures";

/**
 * Which figures in a kept intro its deck has changed since (RAISE_STALE_INTROS_ENABLED). A draft keeps
 * the deck's numbers it was given; one is old when the words as they are now still say it and the same
 * number on that deck, or on the deck it now goes with, shows another figure, or is on neither any
 * more. Nothing is rewritten: the admin changes the words or drafts it again, and the line goes as soon
 * as the old figure does. Pure, and the browser runs it as the admin types.
 *
 * Figures are read by value (./figures.ts), so "£14.2k" is still "£14,200"; one written out in words
 * isn't read. A length of time ("20 minutes", "the last 12 weeks") is only ever a number that counts
 * that ("Months of runway"), and a figure of one or two digits only means a number beside that number's
 * own name: a false alarm on a right message is worse than a miss, and the help page says so. When two
 * numbers share a figure and one still stands, the words around it say which is meant, and a tie means
 * nothing is said.
 */

export type { DeckNumber };

/** A number a draft still says as it was, and what its deck shows now: null when it isn't there any more. `beside`: read on the deck it now goes with, not the one it was written from. */
export interface OldNumber {
  name: string;
  was: string;
  now: string | null;
  beside: boolean;
}

/** `unchecked`: the draft says numbers it was given, and its deck couldn't be read to check them. */
export interface NumbersCheck {
  old: OldNumber[];
  unchecked: boolean;
}

/** A deck's numbers as shown on its slides, in order: only those with data. */
export function numbersOn(deck: { current: { slides: readonly Pick<Slide, "blocks">[] } }): Array<DeckNumber & { periodWords?: string }> {
  return deck.current.slides.flatMap((s) =>
    s.blocks.flatMap((b) => (b.value === null || !b.display || b.none ? [] : [{ id: b.id, name: b.name, display: b.display, ...(b.periodWords ? { periodWords: b.periodWords } : {}) }])),
  );
}

const CURRENCY = currencyOf(true);
const read = (text: string) => figuresOf(text, true);
const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k) => b.includes(k));
const minus = (display: string) => /^\s*[-\u2212]/.test(display);
/** Both show the same figure, up or down alike ("+18%" is not "-18%"). */
const sameFigure = (a: DeckNumber, b: DeckNumber) => a.display === b.display || (sameKeys(read(a.display), read(b.display)) && minus(a.display) === minus(b.display));

const UNITS: Record<string, string> = { minute: "minute", min: "minute", hour: "hour", hr: "hour", day: "day", week: "week", month: "month", mo: "month", year: "year", yr: "year" };
const FIGURE = "\\d[\\d,]*(?:\\.\\d+)?\\+?";
const RANGE = `(?:(?:[-\\u2013]|[ \\t\\u00a0]+to[ \\t\\u00a0]+)${FIGURE})?`;
const GAP = "(?:[ \\t\\u00a0]+more[ \\t\\u00a0]+|[ \\t\\u00a0]*|-)";
/**
 * A length of time on one line: "20 minutes", "12-month", "6 to 8 hours", "14+ months". Short forms and
 * one in the singular only in small letters, and one in the singular only after a short figure, so
 * "40 HR teams", "40 Year 6 teachers" and "1,100 day-one sign-ups" are counts.
 */
const SPAN = new RegExp(`(?<![\\p{L}\\p{N}.,£$€₹])(?:${FIGURE}${RANGE}${GAP}((?:[Mm]inute|[Hh]our|[Dd]ay|[Ww]eek|[Mm]onth|[Yy]ear)s|mins?|hrs?|mos?|yrs?)|\\d{1,3}${RANGE}${GAP}(minute|hour|day|week|month|year))(?![\\p{L}\\p{N}])`, "gu");
const spanUnit = (m: RegExpMatchArray) => UNITS[(m[1] ?? m[2])!.toLowerCase().replace(/s$/, "")]!;
const ALWAYS_OPEN = /\b24[ \t]*[/x][ \t]*7\b/gi;
/** Named for the time it counts: "Months of runway", "Total hours saved", "Cash runway (months)", but not "Sign-ups in recent weeks" or "in the 12 weeks before". */
const UNIT_NAME = /(?<!\d[\s-]*)(?<!\b(?:last|past|recent|few|these|those|the|in|over|per|every)\s+)\b(minute|hour|day|week|month|year)s\b/iu;

/** The unit a number counts, when it is itself a length of time; null for any other number, money and percentages among them. */
function unitOf(g: { name: string; display: string }): string | null {
  const span = [...g.display.matchAll(SPAN)][0];
  if (span) return spanUnit(span);
  if (!read(g.display).every((k) => /^[\d.]+$/.test(k))) return null;
  const named = UNIT_NAME.exec(g.name);
  return named ? named[1]!.toLowerCase() : /\brunway\b/i.test(g.name) ? "month" : null;
}

const blank = (m: string) => " ".repeat(m.length);
/** The words with every length of time taken out, each other word where it was. */
const withoutTime = (text: string) => text.replace(SPAN, blank).replace(ALWAYS_OPEN, blank);
/** The lengths of time in one unit, and nothing else. */
const timesIn = (text: string, unit: string) => [...text.matchAll(SPAN)].flatMap((m) => (spanUnit(m) === unit ? [m[0]] : [])).join("; ");

/** Whether some words say this figure: all of it, with its currency or with none written. */
function says(words: string, figure: readonly string[]): boolean {
  const said = new Set(read(words));
  return figure.length > 0 && figure.every((k) => said.has(k) || said.has(k.replace(CURRENCY, "")));
}

/** One or two digits and nothing else: too common to mean this number just because the words hold it. */
const isSmall = (figure: readonly string[]) => figure.every((k) => /^\d{1,2}$/.test(k));

/** A number as the words are checked for it. */
interface Named {
  name: string;
  unit: string | null;
}

const PLAIN = new Set("and are but can for had has her his its not one our out per she the they was who with you your".split(" "));
const lettersOf = (text: string) => (text.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((w) => !PLAIN.has(w));
/** Two forms of one word: "paying" and "pay", "saved" and "saves", "customers" and "customer". */
function alike(a: string, b: string): boolean {
  const most = Math.min(4, a.length, b.length);
  return a.slice(0, most) === b.slice(0, most);
}
/** The words that name a number, less the time it counts, as "12 months" says nothing of runway. Runway is months of cash. */
const nameWords = (g: Named) => [...new Set(lettersOf(/\brunway\b/i.test(g.name) ? `${g.name} cash` : g.name))].filter((w) => !g.unit || !UNITS[w.replace(/s$/, "")]);

/** How far a number's own name words can stand from its figure, in words. */
const NEAR = 4;

/** The words around each place this number's figure is said: in a length of time in its unit when it counts one, else outside any. */
function around(text: string, g: Named, figure: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of text.split(/(?<=[.!?])\s+|\n+/)) {
    const add = (from: number, to: number) => out.push([...line.slice(0, from).trim().split(/\s+/).slice(-NEAR), ...line.slice(to).trim().split(/\s+/).slice(0, NEAR)].join(" "));
    if (g.unit) for (const m of line.matchAll(SPAN)) if (spanUnit(m) === g.unit && says(m[0], figure)) add(m.index, m.index + m[0].length);
    if (g.unit && isSmall(figure)) continue;
    const words = withoutTime(line);
    // A figure can be two words: "14.2 thousand", or thousands with a space between.
    for (const m of words.matchAll(/\S*\d\S*/gu)) if (says(m[0], figure) || says(words.slice(m.index).split(/\s+/).slice(0, 2).join(" "), figure)) add(m.index, m.index + m[0].length);
  }
  return out;
}

/** How many of a number's own name words stand beside its figure, where the most do: 0 with none. */
function near(text: string, g: Named, figure: readonly string[]): number {
  const names = nameWords(g);
  const places = around(text, g, figure);
  // Named for nothing but time ("Months"): any length of time in it is this number.
  if (!names.length) return g.unit && places.length ? 1 : 0;
  return Math.max(0, ...places.map((p) => names.filter((n) => lettersOf(p).some((w) => alike(w, n))).length));
}

/** The figure is given as this number's value: "Runway: 14", "a runway of 14". */
function labelled(text: string, g: Named, figure: readonly string[]): boolean {
  const names = nameWords(g);
  const named = (words: readonly string[]) => lettersOf(words.join(" ")).some((w) => names.some((n) => alike(w, n)));
  return withoutTime(text)
    .split(/\n+/)
    .some((line) => {
      const all = line.trim().split(/\s+/);
      return all.some((w, i) => {
        if (!/\d/.test(w) || !says(w, figure)) return false;
        const before = all[i - 1] ?? "";
        return before.endsWith(":") ? named(all.slice(Math.max(0, i - NEAR), i)) : /^(?:of|is|at)$/i.test(before) && named(all.slice(Math.max(0, i - 2), i - 1));
      });
    });
}

/**
 * The words say this figure for this number. One with a currency, a percent or three digits or more is
 * taken to mean it wherever it stands, outside a length of time or in one when the number counts that.
 * A small one ("8", "12 months") only beside the number's own name, or as its value ("Runway: 14").
 */
function saysFor(text: string, g: Named, figure: readonly string[]): boolean {
  if (!isSmall(figure)) return says(withoutTime(text), figure) || (!!g.unit && says(timesIn(text, g.unit), figure));
  return near(text, g, figure) > 0 || (!!g.unit && labelled(text, g, figure));
}

/** The words say it went down: "-18%", "down 18%". */
const FALLS = /(?<![\p{L}\p{N}])[-\u2212]\s?\d|\b(?:down|fell|fallen|dropp?ed|declined|shrank)\b/iu;

/**
 * The words already say what the deck shows now, so the old figure is there as what it was ("from
 * 1,100 to 1,240") or for something else.
 */
function told(text: string, g: Named & { display: string; figure: readonly string[] }, now: DeckNumber): boolean {
  const figure = read(now.display);
  if (sameKeys(figure, g.figure)) return FALLS.test(text) === minus(now.display);
  if (saysFor(text, g, figure)) return true;
  // A small new figure with no name beside it, written as a change.
  const [was, is] = [g.figure[0], figure[0]];
  const change = [`\\bfrom\\s+${was}\\b[^.!?\\n]*\\bto\\s+${is}\\b`, `\\b${was}\\b[^.!?\\n]*\\b(?:now\\s+(?:\\p{L}+\\s+)?${is}|${is}\\s+(?:now|today))\\b`, `\\b${is}\\b[^.!?\\n]*\\b(?:up|down)\\s+from\\s+${was}\\b`];
  return isSmall(figure) && new RegExp(change.join("|"), "iu").test(text);
}

/**
 * The same number on a deck: by its block, or by its name when a rewrite made it a new one (one that
 * still shows the figure first, then the first on the deck). Null when the deck has no such number.
 */
function nowOf(given: DeckNumber, deck: readonly DeckNumber[]): DeckNumber | null {
  const named = deck.filter((d) => d.name === given.name);
  return deck.find((d) => d.id === given.id) ?? named.find((d) => sameFigure(d, given)) ?? named[0] ?? null;
}

/**
 * Check a draft's words, as they are now, against the numbers on the deck it was written from (`deck`
 * null: it couldn't be read). `beside`: the numbers on the deck it goes with now, when that is another
 * one, such as the fund's own copy (null: that one couldn't be read, so nothing here can be checked);
 * a number it shows is checked there. A figure either deck still shows under another name isn't old.
 */
export function checkNumbers(draft: { subject: string; body: string }, given: readonly DeckNumber[], deck: readonly DeckNumber[] | null, beside?: readonly DeckNumber[] | null): NumbersCheck {
  const text = `${draft.subject}\n${draft.body}`;
  const said = given.map((g) => ({ ...g, unit: unitOf(g), figure: read(g.display) })).filter((g) => saysFor(text, g, g.figure));
  if (beside === null) return { old: [], unchecked: said.length > 0 };
  const rows = said.map((g) => {
    const there = beside ? nowOf(g, beside) : null;
    const now = there ?? (deck ? nowOf(g, deck) : null);
    const still = now ? sameFigure(now, g) : [...(beside ?? []), ...(deck ?? [])].some((d) => sameFigure(d, g));
    return { ...g, now, still, beside: !!there, known: still || !!there || !!deck, told: !!now && !still && told(text, g, now) };
  });
  // Another number with the same figure still stands, and the words are at least as much about that one.
  const meansAnother = (r: (typeof rows)[number]) => rows.some((o) => o.still && o.unit === r.unit && sameKeys(o.figure, r.figure) && near(text, o, o.figure) >= near(text, r, r.figure));
  const old = rows.filter((r) => r.known && !r.still && !r.told && !meansAnother(r)).map((r) => ({ name: r.name, was: r.display, now: r.now?.display ?? null, beside: r.beside }));
  return { old: old.filter((o, i) => old.findIndex((x) => x.name === o.name && x.was === o.was && x.now === o.now) === i), unchecked: rows.some((r) => !r.known) };
}

/** The numbers that show another figure now than they did, in the order they are on the deck now: at most `most`. */
export function numbersChanged(was: readonly DeckNumber[], now: readonly DeckNumber[], most: number): Array<{ was: string; now: DeckNumber }> {
  const out: Array<{ was: string; now: DeckNumber }> = [];
  for (const n of now) {
    const before = nowOf(n, was);
    if (before && !sameFigure(before, n) && !out.some((o) => o.now.name === n.name)) out.push({ was: before.display, now: n });
  }
  return out.slice(0, most);
}

/** What a draft keeps of the deck it is written from: the numbers it was given, or nothing when it had none. */
export function numbersFrom(deck: Pick<RaiseDoc, "id" | "version" | "current"> | null, most: number): RaiseIntroDraft["numbersFrom"] {
  const numbers = deck ? numbersOn(deck).slice(0, most).map(({ id, name, display }) => ({ id, name, display })) : [];
  return deck && numbers.length ? { docId: deck.id, n: deck.version, numbers } : undefined;
}
