import type { RaiseDocSummary } from "@/lib/raise/docs/types";

/**
 * Which decks an intro to someone can go with, and which one a kept draft goes with now: one rule for
 * the Intro panel, the investor board and Vizzy, so all three check a draft's numbers on the same deck.
 * Pure and client safe.
 */

export interface IntroDeck {
  id: string;
  title: string;
  version: number;
  fund: string | null;
}

const isFor = (deck: { fund?: string | null }, fund: string | null) => !!deck.fund && !!fund && deck.fund.toLowerCase() === fund.toLowerCase();

/** The brand's investor decks for someone at this fund: the fund's own first, then the main decks, then other funds'. */
export function introDecks(docs: readonly Pick<RaiseDocSummary, "id" | "title" | "version" | "audience" | "fund">[], fund: string | null): IntroDeck[] {
  const rank = (d: { fund?: string }) => (isFor(d, fund) ? 0 : d.fund ? 2 : 1);
  return docs
    .filter((d) => d.audience === "investor")
    .sort((a, b) => rank(a) - rank(b))
    .map((d) => ({ id: d.id, title: d.title, version: d.version, fund: d.fund ?? null }));
}

/** The deck a kept draft goes with: their fund's own when there is one, else the one it was written from, else the first. `decks` as introDecks orders them. */
export function deckBeside<D extends { id: string; fund: string | null }>(decks: readonly D[], fund: string | null, writtenFrom: string | undefined): D | null {
  const first = decks[0] ?? null;
  if (first && isFor(first, fund)) return first;
  return decks.find((d) => d.id === writtenFrom) ?? first;
}
