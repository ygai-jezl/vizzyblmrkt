import { createHash } from "node:crypto";
import type { BuiltPageCheck, BuiltPageCheckCode, BuiltPageCheckResult } from "@/lib/types/builtPage";
import { fieldKind, readOutsideCode, readScriptFields, readStyles, readTags, readTopFiles, unescapeHtml, type FieldKind, type Tag } from "./markup";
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
 * | files                | stops when a file it uses isn't in the folder; advice for a link to a page that isn't, or a file only a script names |
 * | waitlist             | stops with no YouGrow waitlist, or not this idea's                       |
 * | privacy              | stops with no link to the brand's privacy policy                         |
 * | own_form             | stops on a form of its own asking for details, a password or a card      |
 * | outside_files        | stops on a script, font or style from another site; advice for one only a script's text names |
 * | picture_description  | advice for a picture with none                                          |
 * | outside_media        | advice: a picture, video or frame from another site won't show           |
 * | phone                | advice when it isn't set up for phones                                  |
 * | contrast             | never checked: YouGrow says so                                          |
 * | drawn_by_script      | not checked when a script draws the page: YouGrow says so                |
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

/** Goes up when a check changes, so drafts saved before are checked again. */
const CHECKS_VERSION = 1;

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

type Address = { at: "folder"; path: string } | { at: "top"; path: string } | { at: "outside"; url: URL } | null;

/** What an address in a page means: a file in its folder, one from the top of the site, or another site. */
function addressOf(address: string, base: URL): Address {
  if (NOT_A_FILE.test(address)) return null;
  let url: URL;
  try {
    url = new URL(address, base);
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
const FIELD_WORDS: Record<FieldKind, string> = W.fields;

const text = (data: Uint8Array) => new TextDecoder().decode(data);
const shortUrl = (u: URL) => `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
/** An address as the privacy link compares: no protocol, no www, no slash at the end, no part of the page. */
function plainUrl(address: string): string {
  try {
    const u = new URL(address.trim());
    return `${u.host.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return "";
  }
}

/** Every check on a page's files: what stops it first, then advice, then what YouGrow can't check, then what passed. */
export function checkBuiltPage(files: ReadonlyMap<string, Uint8Array>, facts: CheckFacts): { title: string | null; checks: BuiltPageCheck[] } {
  /** A file, or a folder with a page of its own. */
  const has = (path: string) => files.has(path) || files.has(!path || path.endsWith("/") ? `${path}index.html` : `${path}/index.html`);
  const missing = new Names();
  const topInScripts = new Names();
  const top = new Names();
  const deadLinks = new Names();
  const outsideFiles = new Names();
  const outsideInScripts = new Names();
  const outsideMedia = new Names();
  const noDescription = new Names();
  const fields = new Names();
  const notForPhones = new Names();
  const ours = new Set(facts.origins.filter(Boolean).map((o) => o.toLowerCase()));
  const privacy = plainUrl(facts.privacyUrl);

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

  const readCss = (css: string, base: URL) => readStyles(css, (address, use) => uses(address, base, use === "picture" ? "media" : "code"));

  const readJs = (js: string, file: string, held: Held) => {
    readScriptFields(js, (kind) => fields.add(builtLine(W.fieldIn, { field: FIELD_WORDS[kind], file })));
    readOutsideCode(js, (address, loaded) => {
      const a = addressOf(address, new URL(HERE));
      if (a?.at === "outside" && !isAllowed(a.url, ours)) (loaded ? outsideFiles : outsideInScripts).add(shortUrl(a.url));
    });
    // One that is in the folder is the page's own, asked for in the wrong place. One that isn't may only be named.
    readTopFiles(js, (path) => (files.has(path.slice(1)) ? top : topInScripts).add(path));
    if (js.includes("yg-waitlist")) {
      held.part = true;
      if (facts.pageKey && js.includes(facts.pageKey)) held.key = true;
    }
    if ([...ours].some((o) => js.includes(`${o}/sites.js`))) held.script = true;
    if (!held.privacy && privacy) held.privacy = linksTo(js, privacy);
  };

  for (const [path, data] of files) {
    const ext = extensionOf(path);
    const here = new URL(encodeURI(path).replace(/[?#]/g, encodeURIComponent), HERE);
    if (ext === "css") {
      readCss(text(data), here);
      continue;
    }
    if (ext === "js" || ext === "mjs") {
      readJs(text(data), path, inScripts);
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
    const { letters } = readTags(text(data), (t: Tag) => {
      const kind = fieldKindOf(t);
      if (kind) fields.add(builtLine(W.fieldIn, { field: FIELD_WORDS[kind], file: path }));
      if (!isPage) return;
      const src = t.attr("src");
      const href = t.attr("href");
      switch (t.name) {
        case "base":
          if (href !== undefined && base === here) base = baseOf(href, here);
          return;
        case "title":
          if (path === "index.html" && title === null && !t.inSvg) title = unescapeHtml(t.text).replace(/\s+/g, " ").trim().slice(0, 200) || null;
          return;
        case "meta":
          if (t.attr("name")?.toLowerCase() === "viewport" && /width/i.test(t.attr("content") ?? "")) forPhones = true;
          return;
        case "script": {
          scripts = true;
          if (src !== undefined) {
            uses(src, base, "code");
            const a = addressOf(src, base);
            if (a?.at === "outside" && ours.has(a.url.origin) && a.url.pathname === "/sites.js") held.script = true;
          } else if (/importmap/i.test(t.attr("type") ?? "")) {
            for (const m of t.text.matchAll(/"(https?:\/\/[^"\s]{1,300})"/g)) uses(m[1]!, base, "code");
          } else readJs(t.text, path, held);
          return;
        }
        case "style":
          readCss(t.text, base);
          return;
        case "link":
          if (href === undefined || !USES_FILE.test(t.attr("rel") ?? "")) return;
          // A tab's own picture from another site just doesn't show; a style or a script is the page's code.
          uses(href, base, /icon/i.test(t.attr("rel") ?? "") || /^image$/i.test(t.attr("as") ?? "") ? "media" : "code");
          return;
        case "a":
        case "area": {
          if (href === undefined) return;
          const a = addressOf(href, base);
          if (a?.at === "folder" && a.path && !has(a.path)) deadLinks.add(a.path);
          else if (a?.at === "top") deadLinks.add(a.path);
          else if (a?.at === "outside" && privacy && plainUrl(a.url.href) === privacy) held.privacy = true;
          return;
        }
        case "img":
          if (t.attr("alt") === undefined) noDescription.add(lastPart(src) || path);
          break;
        case "yg-waitlist":
          held.part = true;
          if (facts.pageKey && (t.attr("page-key") ?? t.attr("key")) === facts.pageKey) held.key = true;
          return;
      }
      if (MEDIA.has(t.name)) {
        for (const address of [src, t.attr("poster"), t.name === "object" ? t.attr("data") : undefined]) if (address !== undefined) uses(address, base, "media");
        for (const address of srcsetOf(t.attr("srcset") ?? "")) uses(address, base, "media");
      }
      if (t.name === "use" || t.name === "image") uses(href ?? t.attr("xlink:href") ?? "", base, "media");
      const style = t.attr("style");
      if (style?.includes("url(")) readCss(style, base);
    });
    if (!isPage) continue;
    if (!forPhones) notForPhones.add(path);
    if (path === "index.html" && scripts && letters < 150) drawnByScript = true;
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
  if (deadLinks.any) say("files", "advice", W.deadLinks, deadLinks);

  // The waitlist, its key and its script have to meet on one page.
  const withWaitlist = [...pages.values()].map((p) => ({ part: p.part || inScripts.part, key: p.key || inScripts.key, script: p.script || inScripts.script })).filter((p) => p.part);
  if (!facts.pageKey) say("waitlist", "stops", W.noPageKey);
  else if (!withWaitlist.length) say("waitlist", "stops", W.noWaitlist);
  else if (!withWaitlist.some((p) => p.key)) say("waitlist", "stops", W.otherWaitlist);
  else if (!withWaitlist.some((p) => p.key && p.script)) say("waitlist", "stops", W.noScript);
  else say("waitlist", "passed", W.waitlist);

  if (!privacy) say("privacy", "stops", W.noPolicy);
  else if (!pages.get("index.html")?.privacy && !inScripts.privacy) say("privacy", "stops", W.noPrivacyLink);
  else say("privacy", "passed", W.privacy);

  if (fields.any) say("own_form", "stops", W.ownForm, fields);
  else say("own_form", "passed", W.noOwnForm);

  if (outsideFiles.any) say("outside_files", "stops", W.outsideFiles, outsideFiles);
  if (outsideInScripts.any) say("outside_files", "advice", W.outsideInScripts, outsideInScripts);
  if (!outsideFiles.any && !outsideInScripts.any) say("outside_files", "passed", W.noOutsideFiles);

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

function fieldKindOf(t: Tag): FieldKind | null {
  return fieldKind(t.name, t.attr, t.inForm);
}

function lastPart(src: string | undefined): string {
  if (!src || /^\s*data:/i.test(src)) return "";
  return src.split(/[?#]/)[0]!.split("/").pop() ?? "";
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

/** Whether a script's text holds the privacy policy's address, whole and from its start. */
function linksTo(js: string, plain: string): boolean {
  const source = js.includes("\\/") ? js.replace(/\\\//g, "/") : js;
  for (let i = source.indexOf(plain); i >= 0; i = source.indexOf(plain, i + 1)) {
    const starts = source.slice(i - 2, i) === "//" || source.slice(Math.max(0, i - 6), i) === "//www.";
    if (starts && /^\/?["'`#?\\]/.test(source.slice(i + plain.length, i + plain.length + 2))) return true;
  }
  return false;
}
