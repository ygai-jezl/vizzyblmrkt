import { randomBytes } from "node:crypto";
import { isReservedHost } from "@/lib/domains/reservedHosts";
import { isPlatformOrigin } from "@/lib/platform/origin";
import { TAG_ORIGIN_RE, TAG_TOKEN_RE, type TagResult } from "@/lib/types/pageTag";
import { isSitesTagVerifyEnabled } from "./flags";
import { readPage } from "./pageCheck";

/**
 * Page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED, Work task 34). A brand whose pages
 * live on an address it can't add DNS records to (an app on `fernhill.base44.app`, say) proves the
 * address by putting
 *
 *   <meta name="yougrow-site-verification" content="<token>">
 *
 * in the head of its home page. YouGrow reads that one page, and only that address, through
 * safeFetch (https only, private addresses refused, every redirect kept on the address, a size cap
 * and one time limit), and keeps none of its words. Only the head counts: a page that shows what
 * its visitors write could carry a tag in its body that its owner never put there.
 *
 * A proven address lets pages there take sign-ups and visits with the brand's page keys, as a
 * verified domain does. It never goes on `allowedOrigins`, so it never routes the brand's hosted
 * pages, and one address belongs to one brand at most (globalOriginConflict).
 */

export const TAG_NAME = "yougrow-site-verification";

/** A fresh token for a new address: 32 hex characters, unguessable, unique to the brand's claim. */
export function newTagToken(): string {
  return randomBytes(16).toString("hex");
}

export function isTagToken(value: unknown): value is string {
  return typeof value === "string" && TAG_TOKEN_RE.test(value);
}

/** The tag to put in the head of the address's home page. */
export function tagHtml(token: string): string {
  return `<meta name="${TAG_NAME}" content="${token}">`;
}

/** A real meta tag is short: longer ones are skipped, which also keeps the attribute scan cheap. */
const MAX_TAG_CHARS = 2_000;
const HIDDEN = ["script", "style", "template", "noscript", "textarea"] as const;
const AFTER_NAME = /[\s/>]/;

const SPACE = /\s/;
const NAME_STOP = /[\s"'<>\/=]/;
const BARE_STOP = /[\s"'=<>`]/;

/** The attributes of one tag (already in lower case), first of each name. One pass; entities aren't decoded. */
function attributesOf(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  const n = tag.length;
  let i = 0;
  while (i < n) {
    while (i < n && (SPACE.test(tag[i]!) || tag[i] === "/")) i += 1;
    const start = i;
    while (i < n && !NAME_STOP.test(tag[i]!)) i += 1;
    if (i === start) {
      i += 1;
      continue;
    }
    const name = tag.slice(start, i);
    let j = i;
    while (j < n && SPACE.test(tag[j]!)) j += 1;
    if (tag[j] !== "=") {
      i = j;
      continue;
    }
    j += 1;
    while (j < n && SPACE.test(tag[j]!)) j += 1;
    let value: string;
    const quote = tag[j];
    if (quote === '"' || quote === "'") {
      const close = tag.indexOf(quote, j + 1);
      value = tag.slice(j + 1, close < 0 ? n : close);
      i = close < 0 ? n : close + 1;
    } else {
      const from = j;
      while (j < n && !BARE_STOP.test(tag[j]!)) j += 1;
      value = tag.slice(from, j);
      i = j;
    }
    if (!out.has(name)) out.set(name, value.trim());
  }
  return out;
}

/** Whether a lower-cased page carries the tag with `token`. One pass forward. */
function hasTag(page: string, token: string): boolean {
  let at = page.indexOf("<meta");
  while (at >= 0) {
    if (!AFTER_NAME.test(page.charAt(at + 5))) {
      at = page.indexOf("<meta", at + 5);
      continue;
    }
    const close = page.indexOf(">", at);
    if (close < 0) return false;
    if (close - at <= MAX_TAG_CHARS) {
      const attrs = attributesOf(page.slice(at + 5, close));
      if (attrs.get("name") === TAG_NAME && attrs.get("content") === token) return true;
    }
    at = page.indexOf("<meta", close);
  }
  return false;
}

/** Which hidden element, if any, opens at `at` of a lower-cased page. */
function hiddenAt(page: string, at: number): string | null {
  for (const name of HIDDEN) {
    if (page.startsWith(name, at + 1) && AFTER_NAME.test(page.charAt(at + 1 + name.length))) return name;
  }
  return null;
}

/**
 * A lower-cased page with its comments, scripts, styles and templates taken out: a tag there isn't
 * on the page. One pass forward, so a page of half-open tags costs no more than a plain one.
 */
function withoutHidden(page: string): string {
  const kept: string[] = [];
  let from = 0;
  let at = page.indexOf("<");
  while (at >= 0) {
    let resume: number;
    if (page.startsWith("<!--", at)) {
      const end = page.indexOf("-->", at + 4);
      resume = end < 0 ? page.length : end + 3;
    } else {
      const name = hiddenAt(page, at);
      if (!name) {
        at = page.indexOf("<", at + 1);
        continue;
      }
      const end = page.indexOf(`</${name}`, at + 1 + name.length);
      const gt = end < 0 ? -1 : page.indexOf(">", end);
      resume = gt < 0 ? page.length : gt + 1;
    }
    kept.push(page.slice(from, at), " ");
    from = resume;
    if (from >= page.length) break;
    at = page.indexOf("<", from);
  }
  if (from < page.length) kept.push(page.slice(from));
  return kept.join("");
}

/** Where the head ends: `</head` or the first `<body`, whichever comes first, else the page's end. */
function headEnd(page: string): number {
  let end = page.length;
  const closeHead = page.indexOf("</head");
  if (closeHead >= 0) end = closeHead;
  let body = page.indexOf("<body");
  while (body >= 0 && body < end && !AFTER_NAME.test(page.charAt(body + 5))) body = page.indexOf("<body", body + 5);
  return body >= 0 && body < end ? body : end;
}

/**
 * Where the tag with `token` is on a page: in its head, somewhere else, or nowhere. The head is
 * everything before `</head>` or the first `<body`, whichever comes first (a page with neither is
 * all head, as a browser reads it). Attributes may come in any order, in either quote or none, and
 * names in any case.
 */
export function findTag(html: string, token: string): "found" | "not_in_head" | "missing" {
  if (!isTagToken(token)) return "missing";
  const page = withoutHidden(html.toLowerCase());
  if (hasTag(page.slice(0, headEnd(page)), token)) return "found";
  return hasTag(page, token) ? "not_in_head" : "missing";
}

export type ClaimRefusal = "invalid_address" | "not_https" | "has_port" | "reserved" | "already_verified";

/**
 * The origin a person may add from what they typed: `fernhill.base44.app`, or a full address
 * (only its origin is kept; its home page is what gets read). Refused: anything that isn't a web
 * address with a dot in its name, http, a port, a user, an IP or a reserved host (YouGrow's own
 * addresses, the hosts it runs on, localhost and internal names), and an origin the brand already
 * has as a verified domain. Whether another brand holds it is asked of the data, by the caller.
 */
export function claimableOrigin(
  input: string,
  allowedOrigins: readonly string[] = [],
): { ok: true; origin: string } | { ok: false; error: ClaimRefusal } {
  const typed = input.trim();
  if (!typed || typed.length > 300) return { ok: false, error: "invalid_address" };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: "invalid_address" };
  }
  if (url.protocol === "http:") return { ok: false, error: "not_https" };
  if (url.protocol !== "https:" || url.username || url.password) return { ok: false, error: "invalid_address" };
  if (url.port) return { ok: false, error: "has_port" };
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) return { ok: false, error: "reserved" };
  if (isReservedHost(host)) return { ok: false, error: "reserved" };
  const origin = `https://${host}`;
  if (!TAG_ORIGIN_RE.test(origin)) return { ok: false, error: "invalid_address" };
  if (isPlatformOrigin(origin)) return { ok: false, error: "reserved" };
  if (allowedOrigins.includes(origin)) return { ok: false, error: "already_verified" };
  return { ok: true, origin };
}

/** Reads an address's home page: its HTML, or null. Only that origin is ever requested. */
export type HomePageReader = (origin: string) => Promise<string | null>;

export const readHomePage: HomePageReader = (origin) => readPage(`${origin}/`, [origin]);

/** Look for the tag on the address's home page. Never says `taken`: that is the data's answer. */
export async function checkTag(origin: string, token: string, read: HomePageReader = readHomePage): Promise<Exclude<TagResult, "taken">> {
  if (!TAG_ORIGIN_RE.test(origin)) return "unreachable";
  const html = await read(origin);
  if (html === null) return "unreachable";
  return findTag(html, token);
}

/**
 * Where a brand's pages may be: its verified domains, and with SITES_TAG_VERIFY_ENABLED on, its
 * page addresses proven by a tag. Each once, verified domains first.
 */
export function brandPageAddresses(tenant: { allowedOrigins?: readonly string[] | null; pageTagOrigins?: readonly string[] | null } | null | undefined): string[] {
  const allowed = tenant?.allowedOrigins ?? [];
  if (!isSitesTagVerifyEnabled()) return [...allowed];
  return [...new Set([...allowed, ...(tenant?.pageTagOrigins ?? [])])];
}
