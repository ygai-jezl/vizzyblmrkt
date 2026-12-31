/** The longest tag a sign-up and a visit take (src/lib/waitlist/signupInput.ts, src/lib/analytics/viewIngest.ts). */
const LONGEST_TAG = 200;

/**
 * The utm tags on this page's own address, or undefined with none. Ads fill them in by themselves and
 * some are long: one longer than we take would turn the sign-up away and leave the visit uncounted, so
 * each is cut, never in the middle of a character. Runs in the visitor's browser.
 */
export function pageTags(): Record<string, string> | undefined {
  if (typeof window === "undefined") return undefined;
  const address = new URLSearchParams(window.location.search);
  const tags: Record<string, string> = {};
  for (const name of ["source", "medium", "campaign", "content", "term"] as const) {
    const value = address.get(`utm_${name}`)?.slice(0, LONGEST_TAG).replace(/[\uD800-\uDBFF]$/, "");
    if (value) tags[name] = value;
  }
  return Object.keys(tags).length ? tags : undefined;
}
