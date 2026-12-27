/**
 * A person's LinkedIn profile as a way to reach them (PASTE_KEEP_ALL_ENABLED): enough to add
 * someone from a pasted list when there is no email or phone. Pure and client safe.
 *
 * - A profile is a linkedin.com/in/<handle> address, with or without https:// or www., any country
 *   subdomain, a query or a trailing slash, or as LinkedIn's emails (/comm/in/) and its mobile site
 *   (/mwlite/in/) link to it. A handle can be in any script. It is kept tidy,
 *   https://www.linkedin.com/in/<handle> with the handle in lower case, so the same profile always
 *   finds the same person.
 * - LinkedIn also links to people by its own member id (/in/ACoAA...), as its search and Sales
 *   Navigator do. That page opens only with its capitals, so they stay in the address, and the
 *   person's key is in lower case as any other's.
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
const HANDLE = /^[\p{L}\p{M}\p{N}._-]{3,100}$/u;
/** LinkedIn's own id for a member, in place of a handle. */
const MEMBER_ID = /^AC[A-Za-z]AA[\w-]{30,40}$/;
const MEMBER_ID_ANY_CASE = new RegExp(MEMBER_ID.source, "i");
/** What LinkedIn's emails and its mobile site put before a page's own path. */
const BEFORE = /^\/(?:comm|mwlite)(?=\/)/i;
const pageOf = (handle: string) => `https://www.linkedin.com/in/${encodeURIComponent(handle)}`;

export interface LinkedInProfile {
  /** Lower case, decoded: "jo-example". */
  handle: string;
  /** Tidy: https://www.linkedin.com/in/jo-example */
  url: string;
}

/** The addresses this profile can be kept as, to look for who holds it (./linkedinHolders.ts): a member id used to be kept in lower case. */
export function linkedinPages(profile: LinkedInProfile): string[] {
  return [...new Set([profile.url, pageOf(profile.handle)])];
}

/** A member id that came in lower case, as an older list or a tool can leave it: whoever holds it can have it with its capitals. */
export const lostItsCapitals = (profile: LinkedInProfile): boolean => MEMBER_ID_ANY_CASE.test(profile.handle) && profile.url === pageOf(profile.handle);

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
  const parts = url.pathname.replace(BEFORE, "").split("/").filter(Boolean);
  if (parts.length < 2 || parts[0]!.toLowerCase() !== "in") return null;
  let said: string;
  try {
    // An accent can come as a letter and a mark of its own, which is the same handle.
    said = decodeURIComponent(parts[1]!).normalize("NFC");
  } catch {
    return null;
  }
  const handle = said.toLowerCase();
  if (!HANDLE.test(handle)) return null;
  return { handle, url: pageOf(MEMBER_ID.test(said) ? said : handle) };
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
    return (host === "linkedin.com" || host.endsWith(".linkedin.com")) && /^\/(company|school|showcase)\//i.test(url.pathname.replace(BEFORE, ""));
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
