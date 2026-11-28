/**
 * Grounding a model's claims in what a person said: a claim survives only when its quote sits
 * inside one of that person's own turns, as whole words, ignoring case, spacing and punctuation
 * (speech to text punctuates unevenly). Never stitched across turns, and never from the model's own
 * lines. Shared by Getting to know you (src/lib/onboarding/learn.ts) and voice chat insights
 * (src/lib/voiceInsights/read.ts). Pure.
 */

/**
 * Words as compared: one form of each character, lower case, every apostrophe dropped (so "it's"
 * and "its", or a quote in single quotes, compare alike), and every run of anything that is not a
 * letter or a digit made one space.
 */
export function quoteKey(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['‘’ʼ`´′]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Whether `quote` is inside ONE of the person's turns, as whole words, ignoring case, spacing and
 * punctuation. Never stitched across turns. False when its words are shorter than `min`.
 */
export function quoteIn(personTurns: readonly string[], quote: string, min: number): boolean {
  const key = quoteKey(quote);
  if (key.length < Math.max(1, min)) return false;
  return personTurns.some((t) => ` ${quoteKey(t)} `.includes(` ${key} `));
}
