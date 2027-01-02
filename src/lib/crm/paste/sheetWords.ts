import { PASTE_LIMITS } from "./parse";
import type { SheetPart } from "./sheet";

/**
 * Pick a Google Sheet (isPickSheetEnabled), in Paste a list's own sheet: the words that differ from a
 * paste, but for why a sheet can't be read (sheetErrors.ts). Pure and client safe; the help page quotes
 * them. House style: no dashes, none of the AI tells.
 */

export const SHEET_WORDS = {
  pick: "Pick a Google Sheet",
  /** Beside it, on a brand with no investors yet. */
  way: "From the Google Drive you connected",
  title: "Add from a Google Sheet",
  /** In place of the box. */
  lead: `YouGrow reads the first tab, ${PASTE_LIMITS.rows} rows at a time. It doesn't keep the sheet.`,
  sheet: "Sheet",
} as const;

/** With more than one Google account signed in to, each has its own button. */
export const pickFrom = (address: string) => `${SHEET_WORDS.pick} (${address})`;

const count = (n: number) => n.toLocaleString("en-GB");

/** Over the card, and where nothing on it can be added: which rows these are. */
export function partLine({ first, last, left }: SheetPart): string {
  const one = first === last;
  const rows = one ? `Row ${first} of the sheet` : `Rows ${first} to ${last} of the sheet`;
  return left ? `${rows}. ${count(left)} more after ${one ? "it" : "these"}.` : `${rows}, the last ${one ? "one" : "ones"}.`;
}
/** Before the next rows are read. */
export const afterLine = (last: number) => `Next, the rows after row ${last}.`;
/** What reads on: "Next 50 rows", then "Last 12 rows". */
export const nextWords = (left: number) => (left > PASTE_LIMITS.rows ? `Next ${PASTE_LIMITS.rows} rows` : left === 1 ? "Last row" : `Last ${left} rows`);

/** Every string above, for the house style test. */
export const ALL_SHEET_STRINGS: readonly string[] = [
  ...Object.values(SHEET_WORDS),
  pickFrom("alex@example.com"),
  partLine({ first: 2, last: 51, left: 1_250 }),
  partLine({ first: 52, last: 63, left: 0 }),
  partLine({ first: 9, last: 9, left: 1 }),
  partLine({ first: 9, last: 9, left: 0 }),
  afterLine(51),
  ...[1, 12, 50, 51].map(nextWords),
];
