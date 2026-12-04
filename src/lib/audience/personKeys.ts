import { LINKEDIN_KEY_PREFIX } from "./linkedin";

/**
 * Person keys YouGrow keeps for itself, by prefix: `pu:` for a product user with no address, `li:`
 * for someone known only by their LinkedIn profile. No value typed on a public form ever makes one.
 * Pure, with no imports beyond the prefixes, so the sign-up and person code can both use it.
 */
export const RESERVED_KEY_PREFIXES = ["pu:", LINKEDIN_KEY_PREFIX] as const;

/** A sign-up's phone as a person key, or null: trimmed, and never one of the reserved keys. */
export function signupPhoneKey(phone: string | null | undefined): string | null {
  const p = phone?.trim() || null;
  if (!p) return null;
  const lower = p.toLowerCase();
  return RESERVED_KEY_PREFIXES.some((x) => lower.startsWith(x)) ? null : p;
}
