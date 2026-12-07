import { RAISE_DOC_ID } from "@/lib/raise/docs/types";

/**
 * Deck sent (RAISE_REASONS_ENABLED): the deck version a person was sent, as a text value people and
 * Vizzy read ("Acme seed deck for Meadow, version 2, Clean look (rd_abcdefghijkl)"), written by I
 * sent it. The deck id and version in it are what Three alike counts by, and the look is kept so a
 * later slice can learn which looks do better. Pure and client safe.
 */

export interface DeckSent {
  docId: string;
  n: number;
  /** The look's label as written. */
  look: string | null;
}

/** The value I sent it writes. */
export function deckSentValue(d: { title: string; n: number; lookLabel: string; docId: string }): string {
  const title = d.title.trim().slice(0, 80) || "Deck";
  return `${title}, version ${d.n}, ${d.lookLabel} look (${d.docId})`;
}

/** The end of the value, after the title: ", version 2, Clean look (rd_abcdefghijkl)". Anchored, so a title saying ", version 3," never counts. */
const TAIL = new RegExp(`,\\s*version (\\d{1,6}),\\s*([A-Za-z][A-Za-z ]{0,23}) look \\((${RAISE_DOC_ID.source.replace(/^\^|\$$/g, "")})\\)\\s*$`);

/** The deck id, version and look in a Deck sent value, or null for a value a person typed some other way. */
export function parseDeckSent(value: unknown): DeckSent | null {
  if (typeof value !== "string") return null;
  const m = TAIL.exec(value);
  if (!m) return null;
  const version = Number(m[1]);
  if (!Number.isInteger(version) || version < 1) return null;
  return { docId: m[3]!, n: version, look: m[2]!.trim() };
}
