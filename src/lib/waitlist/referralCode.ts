/**
 * What a friend's referral code looks like: 9 characters, with no 0, O, 1 or I to mix up, as
 * `generateReferralToken` makes them (src/lib/waitlist/identifiers.ts). Sites use `?ref=` for things of
 * their own (producthunt, newsletter, nav), so whatever reads one from an address asks this first. Runs in
 * the visitor's browser too; the loader (/embed.js) carries the same pattern in its own text.
 */
export const REFERRAL_CODE = /^[A-HJ-NP-Z2-9]{9}$/;

/** The code in what an address or a page's own code said, or null when it can't be one. */
export function referralCodeOf(value: string | null | undefined): string | null {
  const code = value?.trim() ?? "";
  return REFERRAL_CODE.test(code) ? code : null;
}
