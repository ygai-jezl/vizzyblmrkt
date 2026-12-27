import { randomBytes } from "node:crypto";
import { isReservedHost } from "@/lib/domains/reservedHosts";
import { isPlatformOrigin } from "@/lib/platform/origin";
import { TAG_NAME, TAG_ORIGIN_RE, TAG_TOKEN_RE, liveTagOrigins, type TagResult } from "@/lib/types/pageTag";
import { hostedOrigins } from "./built/hosts";
import { isSitesHostingEnabled, isSitesTagVerifyEnabled } from "./flags";
import { readTextCapped, safeFetch } from "@/lib/security/ssrf";
import { PAGE_READ_MS } from "./pageCheck";

const HOME_PAGE_BYTES = 1_000_000;
const HOME_UA = "Mozilla/5.0 (compatible; YouGrow page check)";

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
 * pages, and one address belongs to one brand at most (src/lib/sites/pageAddresses.ts), with a
 * DNS proof beating a tag (src/lib/domains/provision.ts).
 */

export { TAG_NAME };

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

/**
 * Elements whose content a browser reads as text, never as tags (with scripting on, as the check's
 * readers have it): a tag inside one isn't on the page.
 */
const RAW_TEXT = new Set(["script", "style", "title", "textarea", "noscript", "noframes", "noembed", "xmp", "iframe", "template"]);
/** Elements a browser keeps in the head. Any other element starts the body. */
const IN_HEAD = new Set(["html", "head", "meta", "link", "base", "basefont", "bgsound", "title", "style", "script", "noscript", "noframes", "template"]);
/** End tags that end the head. A browser ignores any other end tag there. */
const ENDS_HEAD = new Set(["head", "body", "html", "br"]);
/** HTML's own whitespace (not every Unicode space). */
const WS = /[\t\n\f\r ]/;
const LETTER = /[a-z]/;

interface StartTag {
  name: string;
  attrs: Map<string, string>;
  /** Where the tag ends: just past its `>`. */
  end: number;
}

/**
 * The start tag at `at` (a `<` and then a letter) of a lower-cased page, read as a browser's
 * tokenizer reads it: quoted values are honoured, so a `>` or a `<meta` inside one is only text;
 * the first of each attribute counts. Null when the page ends inside it, as a browser drops it then.
 */
function readStartTag(page: string, at: number): StartTag | null {
  const n = page.length;
  let i = at + 1;
  while (i < n && !WS.test(page[i]!) && page[i] !== "/" && page[i] !== ">") i += 1;
  const name = page.slice(at + 1, i);
  const attrs = new Map<string, string>();
  while (i < n) {
    const c = page[i]!;
    if (WS.test(c) || c === "/") {
      i += 1;
      continue;
    }
    if (c === ">") return { name, attrs, end: i + 1 };
    const nameStart = i;
    i += 1;
    while (i < n && !WS.test(page[i]!) && page[i] !== "/" && page[i] !== ">" && page[i] !== "=") i += 1;
    const attr = page.slice(nameStart, i);
    let j = i;
    while (j < n && WS.test(page[j]!)) j += 1;
    if (page[j] !== "=") {
      if (!attrs.has(attr)) attrs.set(attr, "");
      i = j;
      continue;
    }
    j += 1;
    while (j < n && WS.test(page[j]!)) j += 1;
    let value: string;
    const quote = page[j];
    if (quote === '"' || quote === "'") {
      const close = page.indexOf(quote, j + 1);
      if (close < 0) return null;
      value = page.slice(j + 1, close);
      i = close + 1;
    } else {
      const from = j;
      while (j < n && !WS.test(page[j]!) && page[j] !== ">") j += 1;
      value = page.slice(from, j);
      i = j;
    }
    if (!attrs.has(attr)) attrs.set(attr, value);
  }
  return null;
}

/** Just past the end tag that closes a raw text element opened before `from`, or -1 at the page's end. */
function rawTextEnd(page: string, from: number, name: string): number {
  const close = `</${name}`;
  let at = page.indexOf(close, from);
  while (at >= 0) {
    const after = page.charAt(at + close.length);
    if (WS.test(after) || after === "/" || after === ">") {
      const end = readStartTag(page, at + 1);
      return end ? end.end : -1;
    }
    at = page.indexOf(close, at + 1);
  }
  return -1;
}

/**
 * Walk a lower-cased page as a browser's tokenizer would, and say whether it carries the tag with
 * `token` as a real element. With `headOnly`, stop where a browser ends the head: `</head>` (or a
 * `</body>`, `</html>` or `</br>`), the first element that can't go in a head, or the first text.
 * One pass forward: every step moves on, so a hostile page costs no more than a plain one.
 */
function carriesTag(page: string, token: string, headOnly: boolean): boolean {
  const n = page.length;
  let i = 0;
  while (i < n) {
    const c = page[i]!;
    if (c !== "<") {
      if (headOnly) {
        if (!WS.test(c)) return false;
        i += 1;
        continue;
      }
      const next = page.indexOf("<", i);
      if (next < 0) return false;
      i = next;
      continue;
    }
    if (page.startsWith("<!--", i)) {
      const end = page.indexOf("-->", i + 4);
      if (end < 0) return false;
      i = end + 3;
      continue;
    }
    const next = page.charAt(i + 1);
    if (next === "!" || next === "?") {
      const end = page.indexOf(">", i + 2);
      if (end < 0) return false;
      i = end + 1;
      continue;
    }
    if (next === "/") {
      if (LETTER.test(page.charAt(i + 2))) {
        // An end tag, read like a start tag (a browser reads its attributes too, quotes and all).
        const endTag = readStartTag(page, i + 1);
        if (!endTag) return false;
        if (headOnly && ENDS_HEAD.has(endTag.name)) return false;
        i = endTag.end;
        continue;
      }
      const end = page.indexOf(">", i + 2);
      if (end < 0) return false;
      i = end + 1;
      continue;
    }
    if (!LETTER.test(next)) {
      if (headOnly) return false;
      i += 1;
      continue;
    }
    const tag = readStartTag(page, i);
    if (!tag) return false;
    if (headOnly && !IN_HEAD.has(tag.name)) return false;
    if (tag.name === "meta" && tag.attrs.get("name")?.trim() === TAG_NAME && tag.attrs.get("content")?.trim() === token) return true;
    if (tag.name === "plaintext") return false;
    if (RAW_TEXT.has(tag.name)) {
      const end = rawTextEnd(page, tag.end, tag.name);
      if (end < 0) return false;
      i = end;
      continue;
    }
    i = tag.end;
  }
  return false;
}

/**
 * Where the tag with `token` is on a page: in its head, somewhere else, or nowhere. The page is read
 * as a browser reads it: only a real meta element counts, never text in an attribute, a title, a
 * comment or a script, and the head ends where a browser ends it. Attributes may come in any order,
 * in either quote or none, and names in any case.
 */
export function findTag(html: string, token: string): "found" | "not_in_head" | "missing" {
  if (!isTagToken(token)) return "missing";
  // The page is read as UTF-8. A page in one of the ISO-2022 character sets (they switch with an
  // escape byte) could carry what reads here as quotes and tags inside its visitors' text, so it is
  // never read for a tag.
  if (html.includes("\u001b")) return "missing";
  // Only A to Z are folded, as a browser folds tag and attribute names: never a Unicode letter that
  // lower-cases to one (the Kelvin sign to k).
  const page = html.replace(/^\uFEFF/, "").replace(/[A-Z]+/g, (run) => run.toLowerCase());
  if (carriesTag(page, token, true)) return "found";
  return carriesTag(page, token, false) ? "not_in_head" : "missing";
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

export const readHomePage: HomePageReader = async (origin) => {
  try {
    const res = await safeFetch(
      `${origin}/`,
      { headers: { "User-Agent": HOME_UA, Accept: "text/html" }, signal: AbortSignal.timeout(PAGE_READ_MS) },
      { maxRedirects: 3, allowedOrigins: [origin] },
    );
    // HTML only: an XHTML page is read by other rules (CDATA among them) than the ones findTag follows.
    if (!res.ok || !/^\s*text\/html\b/i.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    return await readTextCapped(res, HOME_PAGE_BYTES);
  } catch {
    return null;
  }
};

/** Look for the tag on the address's home page. Never says `taken`: that is the data's answer. */
export async function checkTag(origin: string, token: string, read: HomePageReader = readHomePage): Promise<Exclude<TagResult, "taken">> {
  if (!TAG_ORIGIN_RE.test(origin)) return "unreachable";
  const html = await read(origin);
  if (html === null) return "unreachable";
  return findTag(html, token);
}

/**
 * Where a brand's pages may be: its verified domains, and with SITES_TAG_VERIFY_ENABLED on, its
 * page addresses proven by a tag whose proof is fresh at `nowMs` (liveTagOrigins). With
 * SITES_HOSTING_ENABLED on, also its own address here, where the pages it built are published
 * (built/hosts.ts). Each once, verified domains first.
 */
export function brandPageAddresses(
  tenant: { allowedOrigins?: readonly string[] | null; pageTagOrigins?: readonly unknown[] | null; pageTagClaims?: unknown; siteAddress?: unknown } | null | undefined,
  nowMs: number = Date.now(),
): string[] {
  const allowed = tenant?.allowedOrigins ?? [];
  if (!tenant) return [];
  return [...new Set([...allowed, ...(isSitesTagVerifyEnabled() ? liveTagOrigins(tenant, nowMs) : []), ...(isSitesHostingEnabled() ? hostedOrigins(tenant) : [])])];
}
