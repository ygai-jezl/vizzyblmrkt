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

const ID_AT_END = new RegExp(`\\((${RAISE_DOC_ID.source.replace(/^\^|\$$/g, "")})\\)\\s*$`);
const VERSION = /,\s*version (\d{1,6}),/;
const LOOK = /,\s*([A-Za-z][A-Za-z ]{0,23}) look \(/;

/** The deck id, version and look in a Deck sent value, or null for a value a person typed some other way. */
export function parseDeckSent(value: unknown): DeckSent | null {
  if (typeof value !== "string") return null;
  const id = ID_AT_END.exec(value);
  const n = VERSION.exec(value);
  if (!id || !n) return null;
  const version = Number(n[1]);
  if (!Number.isInteger(version) || version < 1) return null;
  return { docId: id[1]!, n: version, look: LOOK.exec(value)?.[1]?.trim() ?? null };
}
