import type { RaiseDoc, Slide } from "@/lib/raise/docs/types";
import type { DeckNumber, RaiseIntroDraft } from "@/lib/types/contact";
import { currencyOf, figuresOf } from "./figures";

/**
 * Which figures in a kept intro its deck has changed since (RAISE_STALE_INTROS_ENABLED). A draft keeps
 * the deck's numbers it was given; one is old when the words as they are now still say it and the same
 * number on that deck shows another figure, or isn't on the deck any more. Nothing is rewritten: the
 * admin changes the words or drafts it again, and the line goes as soon as the old figure does. The
 * numbers are the deck's own, so an intro always matches the deck it goes with. Figures are read by
 * value (./figures.ts), so "£14.2k" is still "£14,200"; one written out in words isn't read. Pure, and
 * the browser runs it as the admin types.
 */

export type { DeckNumber };

/** A number a draft still says as it was, and what its deck shows now: null when it isn't there any more. */
export interface OldNumber {
  name: string;
  was: string;
  now: string | null;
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

/** Whether some words say this figure: all of it, with its currency or with none written. */
function sayer(words: string): (figure: readonly string[]) => boolean {
  const said = new Set(read(words));
  return (figure) => figure.length > 0 && figure.every((k) => said.has(k) || said.has(k.replace(CURRENCY, "")));
}

/** The same number on the deck now: by its block, or by its name when a rewrite made it a new one and no other has that name. */
function nowOf(given: DeckNumber, deck: readonly DeckNumber[]): DeckNumber | null {
  const named = deck.filter((d) => d.name === given.name);
  return deck.find((d) => d.id === given.id) ?? (named.length === 1 ? named[0]! : null);
}

/** Check a draft's words, as they are now, against the numbers on its deck now (`deck` null: it couldn't be read). */
export function checkNumbers(draft: { subject: string; body: string }, given: readonly DeckNumber[], deck: readonly DeckNumber[] | null): NumbersCheck {
  const says = sayer(`${draft.subject}\n${draft.body}`);
  const said = given.map((g) => ({ ...g, figure: read(g.display) })).filter((g) => says(g.figure));
  if (!deck) return { old: [], unchecked: said.length > 0 };
  const rows = said.map((g) => {
    const now = nowOf(g, deck);
    const figure = now ? read(now.display) : [];
    return { ...g, now: now?.display ?? null, still: !!now && (now.display === g.display || sameKeys(figure, g.figure)), told: says(figure) };
  });
  const old = rows
    // The new figure is there already, or the old one is also a number that still stands.
    .filter((r) => !r.still && !r.told && !rows.some((o) => o.still && sameKeys(o.figure, r.figure)))
    .map((r) => ({ name: r.name, was: r.display, now: r.now }));
  return { old: old.filter((o, i) => old.findIndex((x) => x.name === o.name && x.was === o.was && x.now === o.now) === i), unchecked: false };
}

/** What a draft keeps of the deck it is written from: the numbers it was given, or nothing when it had none. */
export function numbersFrom(deck: Pick<RaiseDoc, "id" | "version" | "current"> | null, most: number): RaiseIntroDraft["numbersFrom"] {
  const numbers = deck ? numbersOn(deck).slice(0, most).map(({ id, name, display }) => ({ id, name, display })) : [];
  return deck && numbers.length ? { docId: deck.id, n: deck.version, numbers } : undefined;
}
