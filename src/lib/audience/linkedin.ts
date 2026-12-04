/**
 * A person's LinkedIn profile as a way to reach them (PASTE_KEEP_ALL_ENABLED): enough to add
 * someone from a pasted list when there is no email or phone. Pure and client safe.
 *
 * - A profile is a linkedin.com/in/<handle> address, with or without https:// or www., any country
 *   subdomain, a query or a trailing slash. It is kept tidy, https://www.linkedin.com/in/<handle>
 *   with the handle in lower case, so the same profile always finds the same person.
 * - A person with no email or phone is keyed `li:<handle>`: the same profile pasted again opens
 *   them, never a second person. Email stays first: a row with an email is keyed by it, and its
 *   LinkedIn is kept on the person.
 * - Nobody is ever emailed for a LinkedIn: reach needs an email address (summarize in
 *   personLinks.ts), so a LinkedIn only person's reach is "no", as a phone only person's is.
 * - A company page (linkedin.com/company/…) is not a person's profile.
 */

/** The key prefix for someone known only by their LinkedIn profile. */
export const LINKEDIN_KEY_PREFIX = "li:";

/** A handle as LinkedIn allows it, once decoded and lower cased. */
const HANDLE = /^[a-z0-9À-ɏ._-]{3,100}$/;

export interface LinkedInProfile {
  /** Lower case, decoded: "jo-example". */
  handle: string;
  /** Tidy: https://www.linkedin.com/in/jo-example */
  url: string;
}

/** The profile a cell names, or null when it isn't a person's LinkedIn profile. */
export function linkedinProfile(raw: string | null | undefined): LinkedInProfile | null {
  const v = (raw ?? "").trim();
  if (!v || /\s/.test(v) || v.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 2 || parts[0]!.toLowerCase() !== "in") return null;
  let handle: string;
  try {
    handle = decodeURIComponent(parts[1]!).toLowerCase();
  } catch {
    return null;
  }
  if (!HANDLE.test(handle)) return null;
  return { handle, url: `https://www.linkedin.com/in/${encodeURIComponent(handle)}` };
}

/** The person key for a LinkedIn only person. */
export function linkedinKey(profile: Pick<LinkedInProfile, "handle">): string {
  return `${LINKEDIN_KEY_PREFIX}${profile.handle}`;
}

/** Whether a person key is a LinkedIn profile's. */
export function isLinkedInKey(key: string | null | undefined): boolean {
  return typeof key === "string" && key.startsWith(LINKEDIN_KEY_PREFIX);
}

/** Whether a link is a LinkedIn company page (linkedin.com/company/…), kept as a firm's link field. */
export function isLinkedInCompanyPage(raw: string | null | undefined): boolean {
  const v = (raw ?? "").trim();
  if (!v) return false;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
    const host = url.hostname.toLowerCase();
    return (host === "linkedin.com" || host.endsWith(".linkedin.com")) && /^\/(company|school|showcase)\//i.test(url.pathname);
  } catch {
    return false;
  }
}

/** What a person's page says when LinkedIn is their only way to reach them. */
export const LINKEDIN_WORDS = {
  label: "LinkedIn",
  only: "LinkedIn only",
  onlyNote: "No email, so no emails, journeys or updates. Message them on LinkedIn yourself, or add their email.",
  noEmail: "None yet",
} as const;
