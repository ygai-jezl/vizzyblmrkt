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
