import { getDomain } from "tldts";

/**
 * Domain helpers for the custom-domain web-routing flow. eTLD+1 ("registrable
 * domain") comparison is done via the public-suffix list (tldts) so that
 * `mail.acme.co.uk` and `acme.co.uk` compare equal but `acme.co.uk` and
 * `evil.com` never do — naive suffix matching would be exploitable.
 */

/** Lowercase + strip scheme/path/port/trailing-dot/whitespace. "" when unusable. */
export function normalizeHost(input: string): string {
  let h = (input ?? "").trim().toLowerCase();
  if (!h) return "";
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, ""); // scheme://
  h = h.replace(/\/.*$/, ""); // path
  h = h.replace(/[?#].*$/, ""); // query/fragment (defensive)
  h = h.replace(/:\d+$/, ""); // :port
  h = h.replace(/\.+$/, ""); // trailing dot(s)
  return h;
}

/** The registrable domain (eTLD+1) of a host, or null for IPs/localhost/invalid. */
export function registrableDomain(host: string): string | null {
  const h = normalizeHost(host);
  if (!h) return null;
  return getDomain(h);
}

/**
 * The name one holder has to themselves, for asking whose a domain is (ownership.ts). Mostly the
 * registrable domain. But some domains are shared out by whoever owns them: a name below uk.com or
 * com.de is sold to anyone, and a site builder gives each customer one below its own. There it is the
 * name below: fernhill.uk.com is its buyer's, nobody else on uk.com is them, and they can't publish a
 * record for uk.com itself. Null for a shared domain on its own, and as registrableDomain is.
 */
export function heldDomain(host: string): string | null {
  const h = normalizeHost(host);
  return h ? getDomain(h, { allowPrivateDomains: true }) : null;
}

/** True when two hosts are the same holder's. */
export function sameHolder(a: string, b: string): boolean {
  const held = heldDomain(a);
  return held !== null && held === heldDomain(b);
}

/**
 * Consumer/free email providers whose domain can NEVER prove brand ownership
 * (anyone can hold an @gmail.com address). The email-match fast-path must reject
 * these — otherwise an attacker with a free mailbox could claim the provider's
 * own domain. Compared at the registrable-domain level.
 */
const PUBLIC_EMAIL_PROVIDERS = new Set<string>([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "qq.com",
  "163.com",
  "126.com",
  "fastmail.com",
  "hey.com",
]);

/** True when `domain` (any host form) is a known public/free email provider. */
export function isPublicEmailProvider(domain: string): boolean {
  const r = registrableDomain(domain);
  return r !== null && PUBLIC_EMAIL_PROVIDERS.has(r);
}
