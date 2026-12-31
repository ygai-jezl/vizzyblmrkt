import { createHash } from "node:crypto";
import { isSharedSite } from "@/lib/domains/sharedSites";
import { escapeHtml, FOOTER_MARKER, hasFooter, looksHtml, paragraphize } from "@/lib/email/emailRender";
import { siteOf, tenantDomains } from "@/lib/knowledge/site";
import { CODE_ALPHABET, CODE_LENGTH } from "./code";

/**
 * Tag the links in what I send (LINK_TAGS_ENABLED, Work task 82): what a tag says, which links get
 * one, and how it is put on. Pure: load.ts reads what it needs about the brand.
 *
 * Which links: https links to the brand's own site, the pages and apps it connected, and its own
 * YouGrow pages. Left alone: everyone else's pages; a link that already has a tag; an unsubscribe,
 * preferences or confirm link; a link made for one person (a referral, an invite, a sign-in link); a
 * signed link, which stops opening when it is changed; a file, which no visit is counted on; one that
 * holds a merge tag or token; and any address that isn't quite right. A wrong tag can't be taken back
 * once something is sent, so when in doubt a link goes out as it was written.
 *
 * How: the tag is only ever INSERTED, after the address's own query and before its `#part`. No
 * other character is touched, so nothing else in a post or an email can change, and an address that
 * is left alone stays as it was, letter for letter. In an email, an address written in the words
 * becomes a link that still shows the same words, as mail apps make of it anyway: the tag is never
 * something a reader sees. A tagged link counts as having a tag, so tagging twice is the same as once.
 *
 * A tag names what the link was in, never who it went to or who clicked.
 */

/** What is being sent. `title` becomes utm_campaign, so a person can read the link and Google Analytics. */
export type TaggedSend =
  | { kind: "post"; channel: "linkedin" | "x"; id: string; title: string }
  | { kind: "newsletter"; id: string; title: string }
  /** One of a journey's emails: the journey and its step, never the send. */
  | { kind: "journey"; id: string; step: string; title: string };

/**
 * `yg-` and eight characters from a hash of what was sent: the same every time, so a retry carries
 * the same one, and names.ts can match it back by hashing what went out.
 */
export function linkCode(kind: TaggedSend["kind"], ...ids: string[]): string {
  const bytes = createHash("sha256").update(["yougrow:link-tag:v1", kind, ...ids].join("\n")).digest();
  let code = "yg-";
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[bytes[i]! & 31];
  return code;
}

export function codeOf(send: TaggedSend): string {
  return send.kind === "journey" ? linkCode("journey", send.id, send.step) : linkCode(send.kind, send.id);
}

/** Most of a slug's characters, and of what it is written as in a link: a sign-up keeps 200 of a tag. */
const SLUG_MAX = 60;
const SLUG_ENCODED_MAX = 150;

/**
 * A title as a campaign name: lower case words joined by hyphens, accents folded. Letters of any
 * script are kept, so a title in Japanese or Arabic still reads as itself. Tokens and Mailchimp's
 * merge tags are dropped first: a subject can hold a person's name.
 */
export function campaignSlug(title: string, fallback: string): string {
  const words = folded(title.replace(/\{\{[\s\S]*?\}\}|\*\|[\s\S]*?\|\*/g, " ").replace(/['’‘]/g, ""))
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  let slug = "";
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word;
    if (fits(next)) {
      slug = next;
      continue;
    }
    // The first word alone is too long (a title with no spaces): as much of it as fits.
    if (!slug) for (const ch of word) if (fits(slug + ch)) slug += ch; else break;
    break;
  }
  return slug || fallback;
}
const fits = (s: string) => [...s].length <= SLUG_MAX && encodeURIComponent(s).length <= SLUG_ENCODED_MAX;
/** Lower case, with Latin accents folded. Letters of any script are kept. */
const folded = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").normalize("NFC");

/** The words Insights and the Page card read as LinkedIn, X, a newsletter and an email. X is x.com: a plain x reads as nothing. */
const WHERE = {
  linkedin: { source: "linkedin", medium: "social" },
  x: { source: "x.com", medium: "social" },
  newsletter: { source: "newsletter", medium: "email" },
  journey: { source: "email", medium: "email" },
} as const;

function tagQuery(send: TaggedSend): string {
  const { source, medium } = WHERE[send.kind === "post" ? send.channel : send.kind];
  const campaign = campaignSlug(send.title, send.kind === "journey" ? "email" : send.kind);
  return `utm_source=${source}&utm_medium=${medium}&utm_campaign=${encodeURIComponent(campaign)}&utm_content=${codeOf(send)}`;
}

// ── Whose page it is ─────────────────────────────────────────────────────────

/** What says a page is the brand's own. */
export interface OwnPages {
  tenantId: string;
  /** The hosts its record names (tenantDomains). */
  hosts: ReadonlySet<string>;
  /** Its own hosts, each with the site it is on: its pages are there, and on sub-domains of it. */
  homes: ReadonlyMap<string, string>;
  /** The ideas named in what is being sent: "page" is this brand's own, "private" a list whose page stays private. */
  ideas: ReadonlyMap<string, "page" | "private">;
  /** The copy's own hosts, which serve every brand's pages. None when nothing on the copy says what they are. */
  platforms: readonly string[];
}

/** A host as compared here: lower case, without www. or a closing full stop. */
const plainHost = (host: string) => host.toLowerCase().replace(/\.+(?=:|$)/, "").replace(/^www\./, "");

function hostOf(address: string): string {
  try {
    return plainHost(new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `https://${address}`).hostname);
  } catch {
    return "";
  }
}

export function ownPages(input: {
  tenantId: string;
  tenant: Parameters<typeof tenantDomains>[0];
  /** Pages it connected, each proven by the tag it put on it (brandPageAddresses). */
  pages?: readonly string[];
  /** The addresses its connected apps were given. */
  apps: readonly string[];
  ideas: ReadonlyMap<string, "page" | "private">;
  platforms: readonly string[];
}): OwnPages {
  const named = tenantDomains(input.tenant).map(hostOf);
  // DNS records prove a sending domain, so the whole site is the brand's. Any other host is only
  // what it says: a website typed as harbourkiln.teachable.com tells nothing about teachable.com.
  const proven = tenantDomains({ emailSenderConfig: input.tenant?.emailSenderConfig }).map(siteOf);
  const homes = [...named, ...(input.pages ?? []).map(hostOf), ...proven, ...input.apps.map(hostOf)];
  return {
    tenantId: input.tenantId,
    hosts: new Set(named.filter(Boolean)),
    // A host many businesses share is nobody's: etsy.com/shop/… is kept as etsy.com, and the next shop is one path along.
    homes: new Map(homes.filter((host) => host && !isSharedSite(host)).map((host) => [host, siteOf(host)])),
    ideas: input.ideas,
    platforms: input.platforms.map(plainHost),
  };
}

/** A hosted launch page: /waitlist/<idea>, or that in one of its languages. */
const IDEA_PAGE_RE = /^\/waitlist\/([^/]+)(?:\/[a-z]{2,3}(?:-[a-z0-9]{2,8})*)?\/?$/i;
/** Pages on the copy's own address that belong to a brand or a person, not to the copy. */
const SOMEONES_ROUTE_RE = /^\/(?:embed|looks|oauth|report|room|waitlist)(?:\/|$)/i;

function isOwnPage(url: URL, own: OwnPages): boolean {
  const host = plainHost(url.host);
  const idea = IDEA_PAGE_RE.exec(url.pathname)?.[1];
  if (idea) {
    // A hosted page can name its brand (?t=): another brand's is never ours, whatever its address.
    const brand = url.searchParams.get("t");
    if ((brand && brand !== own.tenantId) || own.ideas.get(idea) === "private") return false;
  }
  if (own.platforms.some((platform) => host === platform || host.endsWith(`.${platform}`))) {
    // Every brand shares this address, so a hosted page is ours only when its idea is. The rest is
    // the copy's own site: only a brand whose record names this very host has pages here.
    if (idea && own.platforms.includes(host)) return own.ideas.get(idea) === "page";
    return own.hosts.has(plainHost(url.hostname)) && !SOMEONES_ROUTE_RE.test(url.pathname);
  }
  // Nothing says which address is the copy's own, so a page like these could be another brand's.
  if (own.platforms.length === 0 && SOMEONES_ROUTE_RE.test(url.pathname)) return false;
  // The site too: a website given as only amazonaws.com makes no customer's bucket there the brand's.
  const site = siteOf(url.hostname);
  const at = `.${plainHost(url.hostname)}`;
  return [...own.homes].some(([home, on]) => on === site && at.endsWith(`.${home}`));
}

/**
 * Whether an address written here opens a page that YouGrow doesn't serve. It serves an idea's own page, on
 * whichever address that is, and what a brand or a person has on the copy's own. `platforms`: the copy's hosts.
 */
export function opensElsewhere(written: string, platforms: readonly string[]): boolean {
  const own = platforms.map(plainHost);
  return (written.match(/https:\/\/[^\s"'<>)\]]+/gi) ?? []).some((address) => {
    if (!URL.canParse(address)) return false;
    const { host, pathname } = new URL(address);
    const at = plainHost(host);
    return !IDEA_PAGE_RE.test(pathname) && !own.some((p) => (at === p ? SOMEONES_ROUTE_RE.test(pathname) : at.endsWith(`.${p}`)));
  });
}

// ── Links to leave alone ─────────────────────────────────────────────────────

/** Our own tag, or one someone else put on for their analytics (Matomo's names too). */
const TAGGED_RE = /[?&#;](?:utm|mtm|pk)_/i;
/** A whole https address: no spaces, and nothing an address can't hold as it stands. */
const ADDRESS_ONLY_RE = /^https:\/\/[^\s\u0000-\u0020\u007f"<>`{}|\\^\ufffd]+$/i;
/** A percent sign that starts no byte, such as %recipient%. */
const BROKEN_PERCENT_RE = /%(?![0-9a-f]{2})/i;
/** A token or merge tag an editor wrote as percent codes, or in square brackets. */
const TOKEN_RE = /%7b|%7d|(?:\*|%2a)%7c|%7c(?:\*|%2a)|\[\[|\]\]/i;
const ADDRESS_MAX = 2_000;

/**
 * Pages that act on one person's choice or account, wherever they are on the site. Compared with each
 * part of the path, and with two beside each other, so /subscription/cancel is read as
 * /cancel-subscription is.
 */
const ACTS_FOR_ONE_RE = new RegExp(
  `^(?:${[
    "api",
    "(?:[a-z]+-)?(?:unsub(?:scribe)?|opt-?(?:in|out))(?:-[a-z-]+)?",
    "(?:stop|cancel|pause|manage)-(?:email|newsletter|notification|subscription|membership)s?",
    "remove-me|(?:delete|close|cancel)-(?:my-)?account",
    "(?:[a-z]+-)?preferences|preference-cent(?:er|re)|(?:email|newsletter|notification|communication|subscription)s?-settings",
    "(?:confirm|verify|confirmation|verification)(?:-[a-z-]+)?|(?:confirm|verify)email",
    "(?:reset|set|forgot|change)-?password|password-?reset|magic-?link|activat(?:e|ion)",
  ].join("|")})$`,
);
/**
 * The same pages by the names they have in the other languages our own words come in, accents folded.
 * No list knows every language. A link one of these misses gets a tag, which such a page passes over.
 */
const ACTS_FOR_ONE_ELSEWHERE_RE = new RegExp(
  `(?:^|-)(?:${[
    // German. A compound is one word: /newsletterabmeldung.
    "[a-z]*(?:abmeld|abbestell)(?:en|ung)|bestae?tig(?:en|ung)|(?:e-?mail|newsletter)-?einstellungen|passwort-(?:vergessen|zurue?cksetzen)",
    // Spanish. Not "baja" on its own, which is also a place people travel to.
    "dar(?:se|me)?-de-baja|baja-(?:newsletter|boletin|suscripcion)|(?:newsletter|boletin)-baja|desuscribir(?:se|me)?|(?:cancelar|anular)-(?:la-)?suscripcion|preferencias|confirmar|confirmacion|(?:recuperar|restablecer)-contrasena",
    // French
    "desabonnement|(?:se-|me-)?desabonner|desinscription|(?:se-|me-)?desinscrire|gerer-(?:mon-)?abonnement|confirmer|mot-de-passe-oublie",
    // Japanese
    "配信(?:停止|解除|設定)|購読(?:停止|解除)|登録解除|退会|メール(?:設定|確認)",
    // Arabic
    "[اإ]لغاء-الاشتراك|(?:ال)?تفضيلات|ت[اأ]كيد",
  ].join("|")})(?:-|$)`,
);
/** Followed by who it is for. On its own it is a page about inviting or referring people, or where anyone signs in. */
const MADE_FOR_ONE_RE = /^(?:invites?|invitations?|ref|refer|referrals?|sign-?in|log-?in)$/;
/** Names a person, or proves who they are, as each one YouGrow adds does (yg_…). Compared in lower case, with no punctuation. */
const PERSONAL_PARAMS = new Set(
  "ref refcode via aff rt u uid user userid member memberid subscriber subscriberid customerid contactid mceid code key auth sig hash sid jwt pin pwd".split(" "),
);
const PERSONAL_PARAM_RE = /^yg|email|token|signature|hmac|nonce|secret|password|passcode|credential|apikey|accesskey|sessionid|sessid|otp$|invit|referr|unsub|optout|magic/;
/** Somebody's email address, whatever its name. */
const EMAIL_VALUE_RE = /=[^=&#@]+(?:@|%40)[^=&#@]+\.[a-z]{2,}/i;
/** A signed token, whatever its name. */
const SIGNED_VALUE_RE = /[=/]eyJ[\w-]+\.[\w-]+\.[\w-]*/;
/** Files: nothing on one counts a visit, and the servers that keep them are the ones that sign their links. */
const FILE_RE =
  /\.(?:7z|avif|bmp|csv|dmg|docx?|epub|exe|gif|gz|heic|ics|jpe?g|json|key|m4a|mov|mp3|mp4|ods|odt|pages|pdf|png|pptx?|rar|rtf|svg|tiff?|txt|vcf|wav|webm|webp|xlsx?|xml|zip)$/i;

/**
 * Whether a query holds a signature or a session: a long run of letters and digits together, whatever
 * its name (`s=0f3a…`). Anything added to a signed address can stop it opening. An id with hyphens,
 * or one that is only digits, is not one.
 */
function holdsLongCode(query: string): boolean {
  return (query.match(/[a-z0-9]{16,}/gi) ?? []).some((run) => /\d/.test(run) && /[a-z]/i.test(run));
}

/** The parts of a path as a person reads them, with hyphens between words and without a file's ending. */
function pathWords(path: string): string[] {
  let read = path;
  try {
    read = decodeURIComponent(path);
  } catch {
    // Bytes that aren't a letter in the way addresses write them: compared as they are.
  }
  return folded(read).replace(/[_ ]/g, "-").split("/").map((part) => part.replace(/\.[a-z0-9]+$/, "")).filter(Boolean);
}

function isForOnePerson(url: URL): boolean {
  // An app can keep its own path and query after the #.
  const route = /^#!?(\/[^?]*)(\?.*)?$/.exec(url.hash);
  for (const path of [url.pathname, route?.[1] ?? ""]) {
    const parts = pathWords(path);
    for (const [i, part] of parts.entries()) {
      const next = parts[i + 1];
      if (next && MADE_FOR_ONE_RE.test(part)) return true;
      const said = next ? [part, `${part}-${next}`, `${next}-${part}`] : [part];
      if (said.some((words) => ACTS_FOR_ONE_RE.test(words) || ACTS_FOR_ONE_ELSEWHERE_RE.test(words))) return true;
    }
  }
  if (SIGNED_VALUE_RE.test(url.href) || EMAIL_VALUE_RE.test(url.search + url.hash) || holdsLongCode(url.search)) return true;
  // A query's names, and the ones after a # (#access_token=…).
  for (const [query, name] of [[url.search, /[?&;]([^?&;=]*)/g], [url.hash, /[#?&;]([^#?&;=]*)=/g]] as const) {
    for (const m of query.matchAll(name)) {
      const key = m[1]!.toLowerCase().replace(/%5b|%5d|[^a-z0-9]/g, "");
      if (PERSONAL_PARAMS.has(key) || PERSONAL_PARAM_RE.test(key)) return true;
    }
  }
  return false;
}

// ── Putting the tag on ───────────────────────────────────────────────────────

/** Text to put in at a place in what is being sent. */
interface Insertion {
  at: number;
  add: string;
}

function insert(source: string, insertions: Insertion[]): string {
  if (insertions.length === 0) return source;
  let out = "";
  let last = 0;
  for (const { at, add } of insertions) {
    out += source.slice(last, at) + add;
    last = at;
  }
  return out + source.slice(last);
}

export interface LinkTagger {
  /** The code its tags carry, for the record of what was sent. */
  readonly code: string;
  /** One address on its own, as it is kept (not as HTML writes it). */
  address(address: string): string;
  /** A post: each address written in it. */
  text(text: string): string;
  /** An email's HTML: each link, and each address written in its words. */
  html(html: string): string;
  /** An email as it is kept, HTML or plain text. Plain text with a link to tag comes back as the HTML it is sent as. */
  body(body: string): string;
}

/** Puts one thing's tag on the links in it that go to the brand's own pages. */
export function makeLinkTagger(send: TaggedSend, own: OwnPages): LinkTagger {
  const query = tagQuery(send);

  const inAddress = (address: string): Insertion | null => {
    if (address.length > ADDRESS_MAX || !ADDRESS_ONLY_RE.test(address)) return null;
    if (TAGGED_RE.test(address) || TOKEN_RE.test(address) || BROKEN_PERCENT_RE.test(address)) return null;
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return null;
    }
    if (url.username || url.password || FILE_RE.test(url.pathname) || isForOnePerson(url) || !isOwnPage(url, own)) return null;
    const head = address.split("#", 1)[0]!;
    // The first ? starts the query, and any after it is part of a value: ?q=can+I+bring+my+dog? is a
    // whole question. An address that is only a host gets its slash, which every reader of links understands.
    const asked = head.indexOf("?");
    const join = asked >= 0 ? (asked === head.length - 1 || head.endsWith("&") ? "" : "&") : url.pathname === "/" && !head.endsWith("/") ? "/?" : "?";
    return { at: head.length, add: join + query };
  };

  const inText = (text: string): Insertion[] => {
    const found: Insertion[] = [];
    for (const { start, address } of addressesIn(text)) {
      const i = inAddress(address);
      if (i) found.push({ at: start + i.at, add: i.add });
    }
    return found;
  };

  const inHtml = (html: string): Insertion[] => {
    const found: Insertion[] = [];
    const asHtml = (s: string) => s.replace(/&/g, "&amp;");
    // Each is found in the HTML as a reader sees it, then put in at its own place.
    walkHtml(html, {
      href: (from, raw) => {
        const { text, starts } = decode(raw);
        const i = inAddress(text);
        if (i) found.push({ at: from + starts[i.at]!, add: asHtml(i.add) });
      },
      line: (runs) => {
        if (!runs.some((run) => !run.fixed && /https:/i.test(run.raw))) return;
        const read = runs.map((run) => ({ ...run, ...decode(run.raw), begins: 0 }));
        let line = "";
        for (const run of read) {
          run.begins = line.length;
          line += run.text;
        }
        // An address is only one when the whole of it is in one run: part of it in bold, or carried
        // on after a tag nobody sees, and the reader's address isn't the one we would make a link to.
        let at = 0;
        for (const { start, address } of addressesIn(line)) {
          while (at + 1 < read.length && read[at + 1]!.begins <= start) at++;
          const { from, raw, fixed, text, starts, begins } = read[at]!;
          if (fixed || start - begins + address.length > text.length) continue;
          const i = inAddress(address);
          if (!i) continue;
          const [first, tag, end] = [starts[start - begins]!, starts[start - begins + i.at]!, starts[start - begins + address.length]!];
          // Mandrill and Mailchimp leave it alone when they count clicks. A link that shows one
          // address and opens another, theirs, is what a mail app warns people about.
          found.push({ at: from + first, add: `<a href="${raw.slice(first, tag)}${asHtml(i.add)}${raw.slice(tag, end)}" mc:disable-tracking>` });
          found.push({ at: from + end, add: "</a>" });
        }
      },
    });
    // A line is read once it ends, after the links inside it.
    return found.sort((a, b) => a.at - b.at);
  };

  const text = (s: string) => insert(s, inText(blankTokens(s)));
  const html = (s: string) => insert(s, inHtml(blankTokens(s)));
  return {
    code: codeOf(send),
    address: (s) => {
      const i = inAddress(s);
      return i ? insert(s, [i]) : s;
    },
    text,
    html,
    body: (s) => {
      if (looksHtml(s)) return html(s);
      // Two stay plain text, and there the tag shows. A person's answer can run over several lines,
      // which HTML loses. And HTML with its own unsubscribe link goes out without our footer.
      if (QUOTES_AN_ANSWER_RE.test(s) || hasFooter(s)) return text(s);
      const made = paragraphize(escapeHtml(s));
      const tagged = html(made);
      return tagged === made ? s : tagged;
    },
  };
}

/** A person's own answer from a sign-up form, filled in as the email is made. */
const QUOTES_AN_ANSWER_RE = /\{\{\s*metadata\./;

/**
 * The same text with its tokens and merge tags blanked out, each character's place kept. One can
 * hold an address of its own ({{trait.class|see https://…}}) and is filled in later, as words, so
 * nothing may go inside it.
 */
function blankTokens(source: string): string {
  let out = source;
  for (const [open, close] of [["{{", "}}"], ["*|", "|*"]] as const) {
    let read = "";
    let last = 0;
    for (let at = out.indexOf(open); at >= 0; at = out.indexOf(open, last)) {
      const end = out.indexOf(close, at + open.length);
      if (end < 0) break;
      // One with a brace missing ({{first_name}) is words, and takes nothing after it along. What a
      // token falls back to can hold braces of its own.
      const from = /^\{\{[^{}]*\|/.test(out.slice(at, end)) ? at : out.lastIndexOf(open, end - 1);
      read += out.slice(last, from);
      last = end + close.length;
      read += "\ufffd".repeat(last - from);
    }
    out = read + out.slice(last);
  }
  return out;
}

/**
 * An address written in words, of any scheme, so one inside another belongs to the outer one. Only
 * the characters an address is written in: LinkedIn, X and mail apps end a link where these end.
 */
const WRITTEN_ADDRESS_RE = /(?<![\w\-+./=?&%#@~$])[a-z][a-z0-9+.-]*:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/gi;
/**
 * The address carries on into something we can't be sure of, with or without a character nobody sees
 * in between: a token, a merge tag, a letter that isn't written in one, or a long dash, which X takes
 * as part of it.
 */
const CARRIES_ON_RE = /\p{Cf}*[{}|\\^\ufffd\p{L}\p{N}\p{M}\p{Pd}]/uy;

function addressesIn(text: string): { start: number; address: string }[] {
  const out: { start: number; address: string }[] = [];
  for (const m of text.matchAll(WRITTEN_ADDRESS_RE)) {
    const start = m.index ?? 0;
    CARRIES_ON_RE.lastIndex = start + m[0].length;
    if (m[0].length > ADDRESS_MAX || CARRIES_ON_RE.test(text)) continue;
    const address = withoutSentenceEnd(m[0]);
    if (bracketsClose(address)) out.push({ start, address });
  }
  return out;
}

/** The address without the full stop, comma, quote or closing bracket the sentence around it added. */
function withoutSentenceEnd(run: string): string {
  let address = run;
  for (;;) {
    const last = address.at(-1) ?? "";
    if (/[.,;:!?'*~$@]/.test(last) || (/[)\]]/.test(last) && !bracketsClose(address))) address = address.slice(0, -1);
    else return address;
  }
}

/** Whether every bracket in an address is closed in it, in order. */
function bracketsClose(address: string): boolean {
  let round = 0;
  let square = 0;
  for (const c of address) {
    if (c === "(") round++;
    else if (c === ")") round--;
    else if (c === "[") square++;
    else if (c === "]") square--;
    if (round < 0 || square < 0) return false;
  }
  return round === 0 && square === 0;
}

// ── Reading an email's HTML ──────────────────────────────────────────────────

const ENTITY_RE = /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z][a-z0-9]{1,31}));/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** HTML's words as a reader sees them, and where each character starts in the HTML. An entity we don't know reads as U+FFFD, which no address holds. */
function decode(raw: string): { text: string; starts: number[] } {
  let text = "";
  const starts: number[] = [];
  const push = (s: string, at: (i: number) => number) => {
    for (let i = 0; i < s.length; i++) starts.push(at(i));
    text += s;
  };
  let last = 0;
  for (const m of raw.matchAll(ENTITY_RE)) {
    const from = last;
    const start = m.index ?? 0;
    push(raw.slice(from, start), (i) => from + i);
    const point = m[1] ? parseInt(m[1], 10) : m[2] ? parseInt(m[2], 16) : null;
    const char = point === null ? (NAMED[m[3]!.toLowerCase()] ?? "\ufffd") : point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "\ufffd";
    push(char, () => start);
    last = start + m[0].length;
  }
  const from = last;
  push(raw.slice(from), (i) => from + i);
  starts.push(raw.length);
  return { text, starts };
}

/**
 * A comment, a doctype, or a tag with its attributes, read from where one starts. The name is taken
 * whole or not at all (the lookahead), so a long one that never closes is read once, not over and over.
 */
const MARKUP_RE = /<!--[\s\S]*?-->|<!(?!--)[^>]*>|<(\/?)(?=([a-z][^\s/>]*))\2((?:"[^"]*"|'[^']*'|[^'">])*)>/iy;
const ATTRIBUTE_RE = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;
/** Elements whose content is never words in the email: read on after they end. */
const NOT_WORDS = new Set(["style", "script", "title", "textarea"]);
/** An address in these is a link's own words, or an example of code. */
const NOT_LINKED = ["a", "pre", "code"];
/** Where a reader's line of words ends. Any other tag (bold, a colour, `<wbr>`) leaves the words on both sides joined. */
const ENDS_A_LINE = new Set(
  (
    "address article aside blockquote body br button caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form " +
    "h1 h2 h3 h4 h5 h6 head header hr html img input legend li main map menu nav object ol option p picture pre section select summary svg table tbody td tfoot th thead tr ul video"
  ).split(" "),
);

/** Words between two tags, and where they start in the HTML. `fixed`: a link's own words, or code, which stay as they are. */
interface Run {
  from: number;
  raw: string;
  fixed: boolean;
}

/**
 * The parts of an email's HTML that can hold a link: each `<a href>`, and the words between tags, a
 * line at a time as a reader sees it. Comments, styles and the footer are skipped (it holds the
 * unsubscribe and preferences links), and so is a link marked `mc:disable-tracking`. A tag that
 * never closes is where reading stops: what follows could be words or part of the tag.
 */
function walkHtml(html: string, on: { href(from: number, raw: string): void; line(runs: Run[]): void }): void {
  const markup = new RegExp(MARKUP_RE);
  const open = new Map<string, number>();
  let footer: { name: string; depth: number } | null = null;
  let last = 0;
  let line: Run[] = [];
  const words = (to: number) => {
    if (!footer && to > last) line.push({ from: last, raw: html.slice(last, to), fixed: NOT_LINKED.some((n) => open.get(n)) });
  };
  const endLine = () => {
    if (line.length > 0) on.line(line);
    line = [];
  };
  for (let at = html.indexOf("<"); at >= 0; ) {
    markup.lastIndex = at;
    const m = markup.exec(html);
    if (!m) {
      // A bracket on its own is words ("2 < 3"). The start of a tag that never closes isn't.
      if (/[a-z!/]/i.test(html[at + 1] ?? "")) {
        words(at);
        // Whatever it is, an address written right up against it may carry on.
        line.push({ from: at, raw: "\ufffd", fixed: true });
        return endLine();
      }
      at = html.indexOf("<", at + 1);
      continue;
    }
    words(at);
    last = markup.lastIndex;
    const name = m[2]?.toLowerCase();
    if (name && ENDS_A_LINE.has(name)) endLine();
    if (name && m[1] !== "/" && !footer && NOT_WORDS.has(name)) {
      const closing = new RegExp(`</${name}[\\s/>]`, "gi");
      closing.lastIndex = last;
      const end = closing.exec(html)?.index;
      if (end === undefined) return endLine();
      last = end;
    } else if (name) {
      element(name, m[1] === "/", m[3]!, at + 1 + m[1]!.length + name.length);
    }
    at = html.indexOf("<", last);
  }
  words(html.length);
  endLine();

  function element(name: string, closes: boolean, written: string, from: number): void {
    if (footer) {
      if (name === footer.name) footer.depth += closes ? -1 : 1;
      if (footer.depth === 0) footer = null;
      return;
    }
    if (closes) {
      open.set(name, Math.max(0, (open.get(name) ?? 0) - 1));
      return;
    }
    const attributes = [...written.matchAll(ATTRIBUTE_RE)].map((a) => ({ name: a[1]!.toLowerCase(), value: a[2] ?? "", end: (a.index ?? 0) + a[0].length }));
    if (attributes.some((a) => a.name === FOOTER_MARKER)) {
      footer = { name, depth: 1 };
      return;
    }
    open.set(name, (open.get(name) ?? 0) + 1);
    if ((name !== "a" && name !== "area") || attributes.some((a) => a.name === "mc:disable-tracking")) return;
    const href = attributes.find((a) => a.name === "href");
    if (href && /^["']/.test(href.value)) on.href(from + href.end - href.value.length + 1, href.value.slice(1, -1));
  }
}
