import { createHash } from "node:crypto";
import { domainToUnicode } from "node:url";
import type { BuiltPageCheck, BuiltPageCheckCode, BuiltPageCheckResult } from "@/lib/types/builtPage";
import { fieldKind, readOutsideCode, readScriptFields, readStyles, readTags, readTopFiles, ADDRESS_ROOM, scriptHolds, unescapeHtml, type FieldKind } from "./markup";
import { inTurns } from "./turns";
import { extensionOf } from "./unpack";
import { builtLine, CHECK_WORDS as W } from "./words";

/**
 * What stops a page someone built in their own editor from going live, and what is advice (learning
 * line built_page_checks): one fixed floor, the same for every brand, run when a draft is saved and
 * again when what it reads from the brand changes. Pure: brand.ts gathers what it reads.
 *
 * | Check                | Result                                                                  |
 * | -------------------- | ----------------------------------------------------------------------- |
 * | title                | stops when index.html has none                                          |
 * | files                | stops when a file it uses isn't in the folder, or is asked for from the top of the site; advice for its icon, for a link to a page that isn't there, and for a file only a script names |
 * | waitlist             | stops with no YouGrow waitlist, or not this idea's                       |
 * | privacy              | stops with no link to the brand's privacy policy                         |
 * | own_form             | stops on a form of its own asking for details, a password or a card; advice for any other text field |
 * | outside_files        | stops on a script, font or style from another site; advice for one only a script's text names |
 * | sends_away           | stops on a page that sends visitors to another site by itself            |
 * | picture_description  | advice for a picture with none                                          |
 * | outside_media        | advice: a picture, video or frame from another site won't show           |
 * | phone                | advice when it isn't set up for phones                                  |
 * | contrast             | never checked: YouGrow says so                                          |
 * | drawn_by_script      | not checked when a script draws the page: YouGrow says so                |
 * | too_much             | stops, on its own, when a page takes too long to check                  |
 *
 * It reads code, and code can hide things, so it catches mistakes and the plain cases, not someone
 * set on getting past it. What holds against that is around it: only admins of brands this copy
 * lets host can publish, the page is served apart from the app with nothing to send details to, and
 * a page can be taken down.
 */

/** What the checks read from the brand and the idea. */
export interface CheckFacts {
  /** The brand's privacy policy address, or the copy's default for a brand with none; "" with neither. */
  privacyUrl: string;
  /** Where the brand sets it. */
  privacyPlace: string;
  /** The idea's page key now; null before one is made. */
  pageKey: string | null;
  /** This copy's own addresses, where sites.js and the look's CSS come from. */
  origins: readonly string[];
}

/** How long a page's checks may run, in turns with everyone's requests. A page of 10 MB of ordinary code takes a small part of it. */
const CHECKS_WITHIN_MS = 5_000;

/** Goes up when a check changes, so drafts saved before are checked again. */
const CHECKS_VERSION = 2;

/** A fingerprint of what the checks read from the brand: once it differs, a draft's checks are out of date. */
export function factsFingerprint(f: CheckFacts): string {
  return createHash("sha256").update(JSON.stringify([CHECKS_VERSION, f.privacyUrl, f.privacyPlace, f.pageKey])).digest("hex").slice(0, 32);
}

/** Names a message lists, a few at most, each once. */
class Names {
  private readonly seen = new Set<string>();
  add(name: string): void {
    if (this.seen.size < 200) this.seen.add(name.length > 100 ? `${name.slice(0, 99)}…` : name);
  }
  get any(): boolean {
    return this.seen.size > 0;
  }
  get first(): string[] {
    return [...this.seen].slice(0, 5);
  }
  get line(): string {
    const more = this.seen.size - 5;
    return `${this.first.join(", ")}${more > 0 ? ` and ${more >= 195 ? "many" : more} more` : ""}`;
  }
}

/** Where a page would sit if this copy served it: only to work out what its addresses mean. */
const HERE = "https://page.invalid/here/";
const NOT_A_FILE = /^\s*(?:$|#|\?|(?:data|blob|mailto|tel|sms|javascript|about|whatsapp|facetime):)/i;

/** An address longer than this is read this far: a host and a file's path are well within it. */
const ADDRESS_MAX = 1_000;

type Address = { at: "folder"; path: string } | { at: "top"; path: string } | { at: "outside"; url: URL } | null;

/** What an address in a page means: a file in its folder, one from the top of the site, or another site. */
function addressOf(address: string, base: URL): Address {
  if (NOT_A_FILE.test(address)) return null;
  let url: URL;
  try {
    url = new URL(address.slice(0, ADDRESS_MAX), base);
  } catch {
    return null;
  }
  if (url.origin !== "https://page.invalid") return /^https?:$/.test(url.protocol) ? { at: "outside", url } : null;
  if (!url.pathname.startsWith("/here/")) return { at: "top", path: url.pathname };
  const path = url.pathname.slice("/here/".length);
  try {
    return { at: "folder", path: decodeURIComponent(path).normalize("NFC") };
  } catch {
    return { at: "folder", path };
  }
}

/** Each address in a srcset, without its size. An address may hold commas of its own, so one ends at a size, or at a comma with a space after it. */
function srcsetOf(value: string): string[] {
  const out: string[] = [];
  let one = "";
  for (const part of value.split(",")) {
    if (!one) one = part;
    else if (/\s[\d.]+[wx]\s*$/.test(one.slice(-12)) || /^\s/.test(part)) {
      out.push(one);
      one = part;
    } else one += `,${part}`;
  }
  return [...out, one].map((x) => x.trim().split(/\s+/)[0] ?? "").filter(Boolean);
}

const USES_FILE = /\b(?:stylesheet|icon|apple-touch-icon|mask-icon|preload|modulepreload|manifest)\b/i;
/** What a page works without: its tab's icon, and what a phone adds to its home screen. */
const ICONS = /\b(?:icon|apple-touch-icon|mask-icon|manifest)\b/i;
/** A script that only holds data. Any other type may run, or be a template that does. */
const DATA = /json|importmap|speculationrules/i;
const FIELD_WORDS: Record<FieldKind, string> = W.fields;

const text = (data: Uint8Array) => new TextDecoder().decode(data);
const shortUrl = (u: URL) => `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
/** An address's path as people read it, with no slash at the end; as it is when its codes are no letters. */
function pathOf(u: URL): string {
  const path = u.pathname.replace(/\/+$/, "");
  try {
    return decodeURIComponent(path).normalize("NFC");
  } catch {
    return path;
  }
}
const hostOf = (u: URL) => u.host.replace(/^www\./, "");

function urlOf(address: string): URL | null {
  try {
    return new URL(address.trim());
  } catch {
    return null;
  }
}

/**
 * Whether a link goes to the policy: the same page, whatever its protocol or www, with all the
 * policy's own address asks for. More, such as utm_source, is fine, and so is a part of the page,
 * but where the policy is one (`#/privacy`), it has to be that one.
 */
function leadsTo(policy: URL, u: URL): boolean {
  if (hostOf(u) !== hostOf(policy) || pathOf(u) !== pathOf(policy)) return false;
  if (/^#!?\//.test(policy.hash) && u.hash !== policy.hash) return false;
  return [...policy.searchParams].every(([k, v]) => u.searchParams.has(k, v));
}

/** Every address on the policy's host in a script's text, the host as a browser sends it or as a person types it. */
function onItsHost(policy: URL): RegExp {
  const host = hostOf(policy);
  const hosts = [host, domainToUnicode(host) || host].map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`//(?:www\\.)?(?:${[...new Set(hosts)].join("|")})[^"'\`\\s<>)\\\\]{0,${ADDRESS_ROOM - 300}}`, "gi");
}

export interface PageChecks {
  title: string | null;
  checks: BuiltPageCheck[];
}

/**
 * Every check on a page's files: what stops it first, then advice, then what YouGrow can't check,
 * then what passed. It runs in turns with everyone's requests, and a page that takes too long, which
 * no ordinary one does, gets one line that says so and stops it.
 */
export async function checkBuiltPage(files: ReadonlyMap<string, Uint8Array>, facts: CheckFacts, withinMs = CHECKS_WITHIN_MS): Promise<PageChecks> {
  const r = await inTurns(checkSteps(files, facts), withinMs);
  return r.done ? r.value : { title: null, checks: [{ code: "too_much", result: "stops", message: W.tooMuch }] };
}

/** The checks, one small step at a time (checkBuiltPage runs them). */
export function* checkSteps(files: ReadonlyMap<string, Uint8Array>, facts: CheckFacts): Generator<unknown, PageChecks> {
  /** A file, or a folder with a page of its own. */
  const has = (path: string) => files.has(path) || files.has(!path || path.endsWith("/") ? `${path}index.html` : `${path}/index.html`);
  const missing = new Names();
  const topInScripts = new Names();
  const top = new Names();
  const icons = new Names();
  const deadLinks = new Names();
  const topLinks = new Names();
  const outsideFiles = new Names();
  const outsideInScripts = new Names();
  const sendsAway = new Names();
  const outsideMedia = new Names();
  const noDescription = new Names();
  const fields = new Names();
  const textFields = new Names();
  const notForPhones = new Names();
  const ours = new Set(facts.origins.filter(Boolean).map((o) => o.toLowerCase()));
  const policy = urlOf(facts.privacyUrl);
  const onPolicyHost = policy && onItsHost(policy);

  let title: string | null = null;
  let drawnByScript = false;
  /** What the page's scripts hold, which any of its pages may use, and what each page holds itself. */
  const inScripts = newHeld();
  const pages = new Map<string, Held>();

  /** A file the page uses. */
  const uses = (address: string, base: URL, kind: "code" | "media" | "plain") => {
    const a = addressOf(address, base);
    if (!a) return;
    if (a.at === "folder") {
      if (!has(a.path)) missing.add(a.path || "index.html");
    } else if (a.at === "top") top.add(a.path);
    else if (kind === "media") outsideMedia.add(a.url.host);
    else if (kind === "code" && !isAllowed(a.url, ours)) outsideFiles.add(shortUrl(a.url));
  };

  const asks = (kind: FieldKind, file: string) => (kind === "words" ? textFields : fields).add(builtLine(W.fieldIn, { field: FIELD_WORDS[kind], file }));

  function* readCss(css: string, base: URL): Generator<unknown, void> {
    for (const found of readStyles(css)) {
      if (found) uses(found.address, base, found.use === "picture" ? "media" : "code");
      yield;
    }
  }

  function* readJs(js: string, file: string, held: Held): Generator<unknown, void> {
    for (const kind of readScriptFields(js)) {
      if (kind) asks(kind, file);
      yield;
    }
    for (const found of readOutsideCode(js)) {
      const a = found && addressOf(found.address, new URL(HERE));
      if (a?.at === "outside" && !isAllowed(a.url, ours)) (found!.loaded ? outsideFiles : outsideInScripts).add(shortUrl(a.url));
      yield;
    }
    for (const path of readTopFiles(js)) {
      if (path) topInScripts.add(path);
      yield;
    }
    if (js.includes("yg-waitlist")) {
      held.part = true;
      if (facts.pageKey && js.includes(facts.pageKey)) held.key = true;
    }
    if ([...ours].some((o) => js.includes(`${o}/sites.js`))) held.script = true;
    yield;
    if (policy && onPolicyHost && !held.privacy) {
      held.privacy = yield* scriptHolds(js, onPolicyHost, (found) => {
        const u = urlOf(`https:${found}`);
        return u !== null && leadsTo(policy, u);
      });
    }
  }

  for (const [path, data] of files) {
    yield;
    const ext = extensionOf(path);
    const here = new URL(encodeURI(path).replace(/[?#]/g, encodeURIComponent), HERE);
    if (ext === "css") {
      yield* readCss(text(data), here);
      continue;
    }
    if (ext === "js" || ext === "mjs") {
      yield* readJs(text(data), path, inScripts);
      continue;
    }
    const isPage = ext === "html" || ext === "htm";
    // An SVG or XML file can hold a form too, opened on its own.
    if (!isPage && ext !== "svg" && ext !== "xml") continue;
    let base = here;
    const held = newHeld();
    if (isPage) pages.set(path, held);
    let forPhones = false;
    let scripts = false;
    let hasWords = false;
    const seen = { letters: 0 };
    for (const t of readTags(text(data), seen, !isPage)) {
      yield;
      if (!t) continue;
      const kind = fieldKind(t.name, t.attr, t.form);
      if (kind) asks(kind, path);
      if (!isPage) continue;
      const src = t.attr("src");
      const href = t.attr("href");
      const rel = t.attr("rel") ?? "";
      if (t.name === "base") {
        if (href !== undefined && base === here) base = baseOf(href, here);
      } else if (t.name === "title") {
        if (path === "index.html" && title === null && !t.inSvg) title = titleOf(t.text);
      } else if (t.name === "meta") {
        if (t.attr("name")?.toLowerCase() === "viewport" && /width/i.test(t.attr("content") ?? "")) forPhones = true;
        const a = /^\s*refresh\s*$/i.test(t.attr("http-equiv") ?? "") ? addressOf(refreshOf(t.attr("content") ?? ""), base) : null;
        if (a?.at === "outside") sendsAway.add(shortUrl(a.url));
        else if (a?.at === "folder" && !has(a.path)) deadLinks.add(a.path);
        else if (a?.at === "top") topLinks.add(a.path);
      } else if (t.name === "script") {
        const type = t.attr("type") ?? "";
        const a = src === undefined ? null : addressOf(src, base);
        const waitlists = a?.at === "outside" && ours.has(a.url.origin) && a.url.pathname === "/sites.js";
        if (waitlists) held.script = true;
        else if (!DATA.test(type)) scripts = true;
        if (src !== undefined) uses(src, base, "code");
        else if (/importmap/i.test(type)) {
          for (const m of t.text.matchAll(/"(https?:\/\/[^"\s]{1,300})"/g)) {
            uses(m[1]!, base, "code");
            yield;
          }
          // Data, such as what a search engine reads, draws nothing.
        } else if (!DATA.test(type)) yield* readJs(t.text, path, held);
      } else if (t.name === "style") yield* readCss(t.text, base);
      else if (t.name === "link") {
        if (href === undefined || !USES_FILE.test(rel)) continue;
        if (ICONS.test(rel)) {
          const a = addressOf(href, base);
          if (a?.at === "top" || (a?.at === "folder" && !has(a.path))) icons.add(a.path);
          else uses(href, base, "media");
        } else uses(href, base, /^image$/i.test(t.attr("as") ?? "") ? "media" : "code");
      } else if (t.name === "a" || t.name === "area") {
        const a = href === undefined ? null : addressOf(href, base);
        if (a?.at === "folder" && a.path && !has(a.path)) deadLinks.add(a.path);
        else if (a?.at === "top") topLinks.add(a.path);
        else if (a?.at === "outside" && policy && leadsTo(policy, a.url)) held.privacy = true;
      } else if (t.name === "yg-waitlist") {
        held.part = true;
        if (facts.pageKey && (t.attr("page-key") ?? t.attr("key")) === facts.pageKey) held.key = true;
      } else {
        if (/^(?:h[1-6]|p|li)$/.test(t.name)) hasWords = true;
        if (t.name === "img" && t.attr("alt") === undefined) noDescription.add(lastPart(src) || path);
        if (MEDIA.has(t.name)) {
          for (const address of [src, t.attr("poster"), t.name === "object" ? t.attr("data") : undefined]) if (address !== undefined) uses(address, base, "media");
          for (const address of srcsetOf(t.attr("srcset") ?? "")) uses(address, base, "media");
        }
        if (t.name === "use" || t.name === "image") uses(href ?? t.attr("xlink:href") ?? "", base, "media");
        const style = t.attr("style");
        if (style?.includes("url(")) yield* readCss(style, base);
      }
    }
    if (!isPage) continue;
    if (!forPhones) notForPhones.add(path);
    // What a build tool leaves for its script to fill: next to no words, and no heading or paragraph of its own.
    if (path === "index.html" && scripts && !hasWords && seen.letters < 150) drawnByScript = true;
  }

  const out: BuiltPageCheck[] = [];
  const say = (code: BuiltPageCheckCode, result: BuiltPageCheckResult, message: string, names?: Names) =>
    out.push({ code, result, message: builtLine(message, { names: names?.line ?? "", place: facts.privacyPlace, url: facts.privacyUrl }), ...(names?.any ? { names: names.first } : {}) });

  if (title) say("title", "passed", W.title);
  else say("title", "stops", W.noTitle);

  if (top.any) say("files", "stops", W.fromTheTop, top);
  if (missing.any) say("files", "stops", W.missingFiles, missing);
  if (topInScripts.any) say("files", "advice", W.topInScripts, topInScripts);
  if (!top.any && !missing.any && !topInScripts.any) say("files", "passed", W.files);
  if (icons.any) say("files", "advice", W.icons, icons);
  if (deadLinks.any) say("files", "advice", W.deadLinks, deadLinks);
  if (topLinks.any) say("files", "advice", W.topLinks, topLinks);

  // The waitlist, its key and its script have to meet on one page.
  const withWaitlist = [...pages.values()].map((p) => ({ part: p.part || inScripts.part, key: p.key || inScripts.key, script: p.script || inScripts.script })).filter((p) => p.part);
  if (!facts.pageKey) say("waitlist", "stops", W.noPageKey);
  else if (!withWaitlist.length) say("waitlist", "stops", W.noWaitlist);
  else if (!withWaitlist.some((p) => p.key)) say("waitlist", "stops", W.otherWaitlist);
  else if (!withWaitlist.some((p) => p.key && p.script)) say("waitlist", "stops", W.noScript);
  else say("waitlist", "passed", W.waitlist);

  if (!policy) say("privacy", "stops", W.noPolicy);
  else if (!pages.get("index.html")?.privacy && !inScripts.privacy) say("privacy", "stops", W.noPrivacyLink);
  else say("privacy", "passed", W.privacy);

  if (fields.any) say("own_form", "stops", W.ownForm, fields);
  if (textFields.any) say("own_form", "advice", W.ownText, textFields);
  if (!fields.any && !textFields.any) say("own_form", "passed", W.noOwnForm);

  if (outsideFiles.any) say("outside_files", "stops", W.outsideFiles, outsideFiles);
  if (outsideInScripts.any) say("outside_files", "advice", W.outsideInScripts, outsideInScripts);
  if (!outsideFiles.any && !outsideInScripts.any) say("outside_files", "passed", W.noOutsideFiles);

  if (sendsAway.any) say("sends_away", "stops", W.sendsAway, sendsAway);

  if (noDescription.any) say("picture_description", "advice", W.noDescription, noDescription);
  if (outsideMedia.any) say("outside_media", "advice", W.outsideMedia, outsideMedia);
  if (notForPhones.any) say("phone", "advice", W.notForPhones, notForPhones);
  if (drawnByScript) say("drawn_by_script", "unchecked", W.drawnByScript);
  say("contrast", "unchecked", W.contrast);

  const order: BuiltPageCheckResult[] = ["stops", "advice", "unchecked", "passed"];
  return { title, checks: out.sort((a, b) => order.indexOf(a.result) - order.indexOf(b.result)) };
}

/** What one page, or the scripts they share, hold of what every page needs. */
interface Held {
  part: boolean;
  key: boolean;
  script: boolean;
  privacy: boolean;
}
const newHeld = (): Held => ({ part: false, key: false, script: false, privacy: false });

const MEDIA = new Set(["img", "source", "video", "audio", "track", "embed", "object", "iframe", "input"]);

/** A title as its tab shows it, 200 characters at most, never half of one. */
function titleOf(held: string): string | null {
  const words = unescapeHtml(held.slice(0, 5_000)).replace(/\s+/g, " ").trim();
  return [...words].slice(0, 200).join("").trim() || null;
}

function lastPart(src: string | undefined): string {
  if (!src || /^\s*data:/i.test(src)) return "";
  return src.split(/[?#]/)[0]!.split("/").pop() ?? "";
}

/** Where a refresh goes: what follows its seconds, with or without `url=` and quotes, or "" for the page itself. */
function refreshOf(content: string): string {
  const after = /^[\s\d.]*[;,\s]\s*(.*)$/s.exec(content.slice(0, ADDRESS_MAX))?.[1] ?? "";
  return after.replace(/^url\s*=\s*/i, "").replace(/^(["'])(.*?)\1.*$/s, "$2").replace(/^["']/, "").trim();
}

function baseOf(href: string, here: URL): URL {
  try {
    return new URL(href, here);
  } catch {
    return here;
  }
}

/** Another site's address a page may still use: this copy's waitlist script and looks, and reCAPTCHA, which the waitlist loads. */
function isAllowed(url: URL, ours: ReadonlySet<string>): boolean {
  if (ours.has(url.origin)) return url.pathname === "/sites.js" || /^\/looks\/[^/]+\/look\.css$/.test(url.pathname);
  return url.protocol === "https:" && (url.host === "www.google.com" || url.host === "www.gstatic.com") && url.pathname.startsWith("/recaptcha/");
}
