/**
 * Build lowercased search tokens for Firestore `array-contains` matching —
 * the pragmatic stand-in for full-text search (which Firestore lacks). The
 * search routes tokenise the query the same way and match a single token, then
 * refine client-side over the page.
 *
 * SECURITY (§H6): tokens come ONLY from an alphanumeric allowlist (split on
 * anything else), are length-capped, and the set is count-capped — so an
 * attacker-controlled name/answer can't bloat the document or smuggle markup
 * into an index. Inputs are the contact/company's OWN fields (same regional DB),
 * never PII derived from a cross-region enrichment call.
 */
const MAX_TOKENS = 40;
const MAX_TOKEN_LEN = 40;

export function buildSearchTokens(parts: Array<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const raw of parts) {
    if (!raw) continue;
    const lower = raw.toLowerCase();
    // The whole normalised value (e.g. full email / domain) as one token…
    const whole = lower.replace(/[^a-z0-9.@-]+/g, "");
    if (whole) out.add(whole.slice(0, MAX_TOKEN_LEN));
    // …plus each alphanumeric word fragment.
    for (const word of lower.split(/[^a-z0-9]+/)) {
      if (word) out.add(word.slice(0, MAX_TOKEN_LEN));
      if (out.size >= MAX_TOKENS) break;
    }
    if (out.size >= MAX_TOKENS) break;
  }
  return Array.from(out).slice(0, MAX_TOKENS);
}

/**
 * How a search box's words are matched against the same tokens (lists' Find, piece E): the whole
 * text as one token, as People's search does, or, for text of several words ("founder-test",
 * "jo@northfield-ven"), the longest of its words but the last as the token to query, every
 * other word but the last a token of the record and the last the start of one, checked in memory
 * over a bounded read. So an address fragment works once one whole word is typed; a single part
 * of a word still needs the whole word, as on People.
 */
export interface SearchPlan {
  token: string;
  /** Empty: the token alone decides. */
  words: string[];
}

export function searchPlan(q: string): SearchPlan | null {
  const whole = queryToken(q);
  if (!whole) return null;
  const words = q
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.slice(0, MAX_TOKEN_LEN))
    .slice(0, 8);
  if (words.length < 2) return { token: whole, words: [] };
  const token = words.slice(0, -1).reduce((a, b) => (b.length > a.length ? b : a));
  return { token, words };
}

/** Whether a record's tokens match a plan's words (all but the last whole, the last as a start). */
export function matchesSearch(tokens: readonly string[] | null | undefined, plan: SearchPlan): boolean {
  if (!plan.words.length) return true;
  const own = tokens ?? [];
  const last = plan.words.length - 1;
  return plan.words.every((w, i) => own.some((t) => (i === last ? t.startsWith(w) : t === w)));
}

/** Normalise a free-text search query into the single token we match on. */
export function queryToken(q: string): string {
  return q.trim().toLowerCase().replace(/[^a-z0-9.@-]+/g, "").slice(0, MAX_TOKEN_LEN);
}
