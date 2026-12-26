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
 * that ("Months of runway"). When two numbers share a figure and one still stands, the words around it
 * say which is meant, and a tie means nothing is said.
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

const UNITS: Record<string, string> = { minute: "minute", min: "minute", hour: "hour", hr: "hour", day: "day", week: "week", month: "month", year: "year", yr: "year" };
const UNIT = "minute|min|hour|hr|day|week|month|year|yr";
/** A length of time: "20 minutes", "12-month", "6 to 8 hours". */
const SPAN = new RegExp(`(?<![\\p{L}\\p{N}.,£$€₹])\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:to|-)\\s*\\d[\\d,]*(?:\\.\\d+)?)?[\\s-]*(${UNIT})s?(?![\\p{L}\\p{N}])`, "giu");
const ALWAYS_OPEN = /\b24\s*[/x]\s*7\b/gi;
/** A number that is itself a length of time: "12 months", or one named for its unit ("Months of runway", "Average hours saved"). */
const UNIT_NAME = new RegExp(`^(?:average\\s+|median\\s+|typical\\s+)?(${UNIT})s\\b`, "i");

const unitOf = (g: DeckNumber): string | null => {
  const m = new RegExp(SPAN.source, "iu").exec(g.display) ?? UNIT_NAME.exec(g.name);
  return m ? UNITS[m[1]!.toLowerCase()]! : null;
};

/** The words a number could be said in: for a length of time only the ones in its unit, for any other everything else. */
function wordsFor(text: string, unit: string | null): string {
  if (!unit) return text.replace(SPAN, (m) => " ".repeat(m.length)).replace(ALWAYS_OPEN, (m) => " ".repeat(m.length));
  return [...text.matchAll(SPAN)].flatMap((m) => (UNITS[m[1]!.toLowerCase()] === unit ? [m[0]] : [])).join("; ");
}

/** Whether some words say this figure: all of it, with its currency or with none written. */
function says(words: string, figure: readonly string[]): boolean {
  const said = new Set(read(words));
  return figure.length > 0 && figure.every((k) => said.has(k) || said.has(k.replace(CURRENCY, "")));
}

/** One or two digits and nothing else: too common to mean this number just because the words hold it. */
const isSmall = (figure: readonly string[]) => figure.every((k) => /^\d{1,2}$/.test(k));

/** The words say the new figure too, so the old one is said as what it was ("from 1,100 to 1,240"). A small one counts only written that way. */
function tells(words: string, was: readonly string[], now: readonly string[]): boolean {
  if (!says(words, now)) return false;
  return !isSmall(now) || new RegExp(`\\bfrom\\s+${was[0]}\\b[^.!?\\n]*\\bto\\s+${now[0]}\\b`, "i").test(words);
}

/** The words say it went down: "-18%", "down 18%". */
const FALLS = /(?<![\p{L}\p{N}])[-\u2212]\s?\d|\b(?:down|fell|fallen|dropp?ed|declined|shrank)\b/iu;

/** The words already say what the deck shows now. */
function told(words: string, was: DeckNumber, now: DeckNumber): boolean {
  const [a, b] = [read(was.display), read(now.display)];
  return sameKeys(a, b) ? FALLS.test(words) === minus(now.display) : tells(words, a, b);
}

/** How many of a number's own name words are in the sentences that say its figure. */
function about(words: string, g: { name: string; figure: readonly string[] }): number {
  const stems = new Set((g.name.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((w) => w.slice(0, 5)));
  const near = words.split(/(?<=[.!?])\s+|\n+/).filter((sentence) => says(sentence, g.figure));
  return Math.max(0, ...near.map((sentence) => [...stems].filter((stem) => sentence.toLowerCase().includes(stem)).length));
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
 * one, such as the fund's own copy; a number it shows is checked there.
 */
export function checkNumbers(draft: { subject: string; body: string }, given: readonly DeckNumber[], deck: readonly DeckNumber[] | null, beside: readonly DeckNumber[] | null = null): NumbersCheck {
  const text = `${draft.subject}\n${draft.body}`;
  const said = given.map((g) => ({ ...g, figure: read(g.display), words: wordsFor(text, unitOf(g)) })).filter((g) => says(g.words, g.figure));
  const rows = said.map((g) => {
    const there = beside ? nowOf(g, beside) : null;
    const now = there ?? (deck ? nowOf(g, deck) : null);
    const still = !!now && sameFigure(now, g);
    return { ...g, now, still, beside: !!there, known: !!there || !!deck, told: !!now && !still && told(g.words, g, now) };
  });
  const old = rows
    .filter((r) => r.known && !r.still && !r.told && !rows.some((o) => o.still && sameKeys(o.figure, r.figure) && about(o.words, o) >= about(r.words, r)))
    .map((r) => ({ name: r.name, was: r.display, now: r.now?.display ?? null, beside: r.beside }));
  return { old: old.filter((o, i) => old.findIndex((x) => x.name === o.name && x.was === o.was && x.now === o.now) === i), unchecked: rows.some((r) => !r.known) };
}

/** The deck a kept draft goes with: their fund's own (first in `decks` when there is one), else the one it was written from, else the first. */
export function deckBeside<D extends { id: string; fund: string | null }>(decks: readonly D[], fund: string | null, writtenFrom: string | undefined): D | null {
  const first = decks[0] ?? null;
  if (first?.fund && fund && first.fund.toLowerCase() === fund.toLowerCase()) return first;
  return decks.find((d) => d.id === writtenFrom) ?? first;
}

/** What a draft keeps of the deck it is written from: the numbers it was given, or nothing when it had none. */
export function numbersFrom(deck: Pick<RaiseDoc, "id" | "version" | "current"> | null, most: number): RaiseIntroDraft["numbersFrom"] {
  const numbers = deck ? numbersOn(deck).slice(0, most).map(({ id, name, display }) => ({ id, name, display })) : [];
  return deck && numbers.length ? { docId: deck.id, n: deck.version, numbers } : undefined;
}
