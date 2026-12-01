/**
 * The words of Next up's number chips, from their numbers: written at pick time (pick.ts), and
 * again when the numbers are worked out again (chips.ts, NEXT_UP_KEEP_UP_ENABLED). Pure, with no
 * imports, so both stay in step.
 */

/** Whole days since a time, or null for none. */
export const daysSince = (iso: string | null, now: Date): number | null => (iso ? Math.floor((now.getTime() - Date.parse(iso)) / 86_400_000) : null);

/** The Brand map chip: "13 of 87 answered, last article 4 days ago". */
export function mapChipText(answered: number, total: number, lastArticleAt: string | null, now: Date): string {
  const days = daysSince(lastArticleAt, now);
  return `${answered} of ${total} answered, ${days === null ? "no article yet" : `last article ${days} days ago`}`;
}

/** The Competitors count chip: "31 articles in 90 days". */
export const theirChipText = (they: number): string => `${they} articles in 90 days`;

/** Whether a Competitors chip is the count (not an article's title). */
export const THEIR_COUNT_CHIP = /^\d+ articles in 90 days$/;

/**
 * The label of the chip counting their articles that answer the pick's own question
 * (COMPETITOR_COVERAGE_ENABLED). Said at pick time and never checked again (it needs a meaning
 * search), so the card shows the day it was true on, as it does the Yours chip.
 */
export const THEM_ON_QUESTION = "Them";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Nov" from an ISO day or time, or "" for none. */
export function dayMonth(iso: string | null): string {
  const m = iso ? /^\d{4}-(\d{2})-(\d{2})/.exec(iso) : null;
  const month = m ? MONTHS[Number(m[1]) - 1] : undefined;
  return m && month ? `${Number(m[2])} ${month}` : "";
}

/** The Them chip: "4 articles answer this, newest 12 Nov", "1 article answers this, 3 Oct" or "no article answers this yet". */
export function questionChipText(articles: number, newestAt: string | null): string {
  if (!articles) return "no article answers this yet";
  const day = dayMonth(newestAt);
  return articles === 1 ? `1 article answers this${day ? `, ${day}` : ""}` : `${articles} articles answer this${day ? `, newest ${day}` : ""}`;
}
