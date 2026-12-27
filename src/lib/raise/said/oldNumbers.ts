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
const FIGURE = "\\d[\\d,]*(?:\\.\\d+)?";
/** A length of time on one line: "20 minutes", "12-month", "6 to 8 hours". */
const SPAN = new RegExp(`(?<![\\p{L}\\p{N}.,£$€₹])${FIGURE}(?:(?:-|[ \\t\\u00a0]+to[ \\t\\u00a0]+)${FIGURE})?(?:[ \\t\\u00a0]*|-)(${UNIT})s?(?![\\p{L}\\p{N}])`, "giu");
const ALWAYS_OPEN = /\b24[ \t]*[/x][ \t]*7\b/gi;
/** Named for the time it counts: "Months of runway", "Total hours saved", "Cash runway (months)", but not "Sign-ups in recent weeks" or "in the 12 weeks before". */
const UNIT_NAME = new RegExp(`(?<!\\d[\\s-]*)(?<!\\b(?:last|past|recent|few|these|those|the|in|over|per|every)\\s+)\\b(${UNIT})s\\b`, "iu");

/** The unit a number counts, when it is itself a length of time; null for any other number. */
function unitOf(g: { name: string; display: string }): string | null {
  const m = new RegExp(SPAN.source, "iu").exec(g.display) ?? UNIT_NAME.exec(g.name);
  if (m) return UNITS[m[1]!.toLowerCase()]!;
  return /\brunway\b/i.test(g.name) ? "month" : null;
}

/** The words with every length of time taken out. */
const withoutTime = (text: string) => text.replace(SPAN, (m) => " ".repeat(m.length)).replace(ALWAYS_OPEN, (m) => " ".repeat(m.length));
/** The lengths of time in one unit, and nothing else. */
const timesIn = (text: string, unit: string) => [...text.matchAll(SPAN)].flatMap((m) => (UNITS[m[1]!.toLowerCase()] === unit ? [m[0]] : [])).join("; ");

/** Whether some words say this figure: all of it, with its currency or with none written. */
function says(words: string, figure: readonly string[]): boolean {
  const said = new Set(read(words));
  return figure.length > 0 && figure.every((k) => said.has(k) || said.has(k.replace(CURRENCY, "")));
}

/** How far a number's own name words can stand from its figure, in words. */
const NEAR = 4;
const stemsOf = (name: string) => [...new Set((name.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((w) => w.slice(0, 5)))];

/** How many of a number's own name words stand beside its figure, where they stand closest together: 0 with none. */
function near(words: string, name: string, figure: readonly string[]): number {
  const stems = stemsOf(name);
  let most = 0;
  for (const line of words.split(/(?<=[.!?])\s+|\n+/)) {
    if (!says(line, figure)) continue;
    const all = line.split(/\s+/);
    all.forEach((w, i) => {
      if (!/\d/.test(w) || !(says(w, figure) || says(all.slice(i, i + 2).join(" "), figure))) return;
      const beside = all.slice(Math.max(0, i - NEAR), i + NEAR + 1).join(" ").toLowerCase();
      most = Math.max(most, stems.filter((stem) => beside.includes(stem)).length);
    });
  }
  return most;
}

/** The figure is given as this number's value: "Runway: 14", "a runway of 14". */
function labelled(words: string, name: string, figure: readonly string[]): boolean {
  const stems = stemsOf(name);
  const named = (w: string | undefined) => !!w && stems.some((stem) => w.toLowerCase().includes(stem));
  return words.split(/\n+/).some((line) => {
    const all = line.split(/\s+/);
    return all.some((w, i) => {
      if (!/\d/.test(w) || !says(w, figure)) return false;
      const before = all[i - 1] ?? "";
      return before.endsWith(":") ? all.slice(Math.max(0, i - NEAR), i).some(named) : /^(?:of|is|at)$/i.test(before) && named(all[i - 2]);
    });
  });
}

/** The words say this figure for this number. One that counts time is said in its own unit, or as its value ("Runway: 14"). */
function saysFor(text: string, g: { name: string; unit: string | null }, figure: readonly string[]): boolean {
  if (!g.unit) return says(withoutTime(text), figure);
  return says(timesIn(text, g.unit), figure) || labelled(withoutTime(text), g.name, figure);
}

/** One or two digits and nothing else: too common to mean this number just because the words hold it. */
const isSmall = (figure: readonly string[]) => figure.every((k) => /^\d{1,2}$/.test(k));

/** The words say it went down: "-18%", "down 18%". */
const FALLS = /(?<![\p{L}\p{N}])[-\u2212]\s?\d|\b(?:down|fell|fallen|dropp?ed|declined|shrank)\b/iu;

/**
 * The words already say what the deck shows now, so the old figure is there as what it was ("from
 * 1,100 to 1,240") or for something else. A small new figure counts only beside the number's name, or
 * written as a change.
 */
function told(text: string, g: { name: string; display: string; unit: string | null; figure: readonly string[] }, now: DeckNumber): boolean {
  const figure = read(now.display);
  if (sameKeys(figure, g.figure)) return FALLS.test(text) === minus(now.display);
  if (!saysFor(text, g, figure)) return false;
  if (!isSmall(figure) || near(text, g.name, figure) > 0) return true;
  const [was, is] = [g.figure[0], figure[0]];
  return new RegExp(`\\bfrom\\s+${was}\\b[^.!?\\n]*\\bto\\s+${is}\\b|\\b${was}\\b[^.!?\\n]*\\b(?:now\\s+(?:\\p{L}+\\s+)?${is}|${is}\\s+(?:now|today))\\b`, "iu").test(text);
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
  const said = given.map((g) => ({ ...g, unit: unitOf(g), figure: read(g.display) })).filter((g) => saysFor(text, g, g.figure));
  const rows = said.map((g) => {
    const there = beside ? nowOf(g, beside) : null;
    const now = there ?? (deck ? nowOf(g, deck) : null);
    const still = !!now && sameFigure(now, g);
    return { ...g, now, still, beside: !!there, known: !!there || !!deck, told: !!now && !still && told(text, g, now) };
  });
  // Another number with the same figure still stands, and the words are at least as much about that one.
  const meansAnother = (r: (typeof rows)[number]) =>
    rows.some((o) => o.still && o.unit === r.unit && sameKeys(o.figure, r.figure) && near(text, o.name, o.figure) >= near(text, r.name, r.figure));
  const old = rows.filter((r) => r.known && !r.still && !r.told && !meansAnother(r)).map((r) => ({ name: r.name, was: r.display, now: r.now?.display ?? null, beside: r.beside }));
  return { old: old.filter((o, i) => old.findIndex((x) => x.name === o.name && x.was === o.was && x.now === o.now) === i), unchecked: rows.some((r) => !r.known) };
}

/** What a draft keeps of the deck it is written from: the numbers it was given, or nothing when it had none. */
export function numbersFrom(deck: Pick<RaiseDoc, "id" | "version" | "current"> | null, most: number): RaiseIntroDraft["numbersFrom"] {
  const numbers = deck ? numbersOn(deck).slice(0, most).map(({ id, name, display }) => ({ id, name, display })) : [];
  return deck && numbers.length ? { docId: deck.id, n: deck.version, numbers } : undefined;
}
