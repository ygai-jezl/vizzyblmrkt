/**
 * Reads a built page's code for the checks (./checks.ts): its tags and their attributes, the files
 * its styles name, and the fields its scripts draw. The code is whatever someone sent, up to 5 MB a
 * file, and the app's one thread reads it, so every reader here goes through its text once, in a
 * straight line, and never builds a tree: a page made to be slow takes no longer than a plain one.
 * (A tree of a megabyte of open tags took node-html-parser over a minute.)
 *
 * It reads what is written, as a browser first does. What a script makes later can't be read, and
 * the checks say so. Pure.
 */

export interface Tag {
  /** Lower case, such as `img` or `yg-waitlist`. */
  name: string;
  /** An attribute's value by its lower case name; "" for one with no value; undefined when it isn't there. */
  attr: (name: string) => string | undefined;
  /** Whether it sits inside a <form>. */
  inForm: boolean;
  /** What a <title>, <style> or <script> holds; "" for any other tag. */
  text: string;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":", sol: "/", period: ".", nbsp: " " };

/** An attribute's or a title's text with its entities read. */
export function unescapeHtml(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|([a-z]{2,6}));?/gi, (all, hex?: string, dec?: string, name?: string) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const TAG_NAME = /[a-z][^\s/>]{0,60}/iy;
/** One attribute: its name, then maybe its value in double quotes, single quotes or none. */
const ATTRIBUTE = /[\s/]*([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;
/** What these hold is text, not tags, up to their own closing tag. */
const HOLDS_TEXT = new Set(["script", "style", "title", "textarea", "xmp", "iframe", "noembed", "noframes"]);
/** An attribute's value past this is a picture written into the page, not an address or a hint. */
const VALUE_MAX = 4_000;

/** The attributes from `at`, just past a tag's name, and where the tag ends. */
function attributesAt(html: string, at: number): { attrs: Map<string, string>; end: number } {
  const attrs = new Map<string, string>();
  let i = at;
  for (;;) {
    ATTRIBUTE.lastIndex = i;
    const m = ATTRIBUTE.exec(html);
    if (!m) break;
    const name = m[1]!.toLowerCase();
    // The first of two with one name counts, as in a browser. A tag with hundreds is read past, not kept.
    if (attrs.size < 100 && name.length <= 60 && !attrs.has(name)) attrs.set(name, unescapeHtml((m[2] ?? m[3] ?? m[4] ?? "").slice(0, VALUE_MAX)));
    i = ATTRIBUTE.lastIndex;
  }
  // Past spaces, slashes and a stray "=" to the tag's end; no end means the page stops there.
  const end = html.indexOf(">", i);
  return { attrs, end: end < 0 ? html.length : end + 1 };
}

/**
 * Every tag in a page, in order, and how many letters of its text a visitor would read (not what is
 * in scripts, styles or its title). Comments are passed over.
 */
export function readTags(html: string, visit: (tag: Tag) => void): { letters: number } {
  let letters = 0;
  let inForm = false;
  let i = 0;
  const closing = new Map<string, RegExp>();
  while (i < html.length) {
    const open = html.indexOf("<", i);
    letters += lettersIn(html, i, open < 0 ? html.length : open);
    if (open < 0) break;
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    TAG_NAME.lastIndex = html[open + 1] === "/" ? open + 2 : open + 1;
    const found = TAG_NAME.exec(html);
    if (!found) {
      // <!doctype>, <?xml ?>, or a lone "<" in the words.
      const end = html[open + 1] === "!" || html[open + 1] === "?" ? html.indexOf(">", open) : open;
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    const name = found[0].toLowerCase();
    const { attrs, end } = attributesAt(html, TAG_NAME.lastIndex);
    i = end;
    if (html[open + 1] === "/") {
      if (name === "form") inForm = false;
      continue;
    }
    let text = "";
    if (HOLDS_TEXT.has(name)) {
      const close = closing.get(name) ?? new RegExp(`</${name}`, "gi");
      closing.set(name, close);
      close.lastIndex = i;
      const at = close.exec(html)?.index ?? html.length;
      if (name === "title" || name === "style" || name === "script") text = html.slice(i, at);
      i = at;
    }
    visit({ name, attr: (n) => attrs.get(n), inForm, text });
    if (name === "form") inForm = true;
  }
  return { letters };
}

function lettersIn(html: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) if (html.charCodeAt(i) > 32) n += 1;
  return n;
}

export type StyleUse = "import" | "font" | "picture";

/** Every address a style sheet names: another sheet it imports, a font, or a picture. */
export function readStyles(source: string, visit: (address: string, use: StyleUse) => void): void {
  const css = withoutComments(source);
  const token = /@font-face|@import|url\(|\}/gi;
  let inFont = false;
  for (;;) {
    const m = token.exec(css);
    if (!m) return;
    const at = m[0].toLowerCase();
    if (at === "@font-face") inFont = true;
    else if (at === "}") inFont = false;
    else {
      let i = token.lastIndex;
      const start = skipSpace(css, i);
      const quote = css[start];
      if (quote === '"' || quote === "'") {
        const end = css.indexOf(quote, start + 1);
        if (end < 0) return;
        visit(css.slice(start + 1, Math.min(end, start + VALUE_MAX)), at === "@import" ? "import" : inFont ? "font" : "picture");
        i = end + 1;
      } else if (at === "url(") {
        const end = css.indexOf(")", start);
        if (end < 0) return;
        visit(css.slice(start, Math.min(end, start + VALUE_MAX)).trim(), inFont ? "font" : "picture");
        i = end + 1;
      } else if (/^url\(/i.test(css.slice(start, start + 4))) {
        // @import url(...): the address, quoted or not.
        const end = css.indexOf(")", start);
        if (end < 0) return;
        visit(css.slice(start + 4, Math.min(end, start + VALUE_MAX)).trim().replace(/^["']|["']$/g, ""), "import");
        i = end + 1;
      }
      token.lastIndex = i;
    }
  }
}

function withoutComments(css: string): string {
  const parts: string[] = [];
  let i = 0;
  for (;;) {
    const open = css.indexOf("/*", i);
    if (open < 0) break;
    parts.push(css.slice(i, open));
    const end = css.indexOf("*/", open + 2);
    if (end < 0) return parts.join(" ");
    i = end + 2;
  }
  parts.push(css.slice(i));
  return parts.join(" ");
}

function skipSpace(text: string, at: number): number {
  let i = at;
  while (i < text.length && text.charCodeAt(i) <= 32) i += 1;
  return i;
}

/** The kinds of field that ask a person for their details. */
export type FieldKind = "email" | "phone" | "password" | "card" | "file" | "text";

const BY_TYPE: Record<string, FieldKind> = { email: "email", tel: "phone", password: "password", file: "file" };
/** Inputs that take a choice or a number, or do something, and never someone's details. */
const NO_DETAILS = new Set(["hidden", "checkbox", "radio", "range", "button", "submit", "reset", "image", "color", "number", "date", "time", "month", "week", "datetime-local", "search"]);
const HINTS: ReadonlyArray<[FieldKind, RegExp]> = [
  ["card", /\bcc-|card.?(?:number|no\b)|\bcvv\b|\bcvc\b|\biban\b|sort.?code|account.?number/i],
  ["password", /passw|passcode|\bpin.?code\b|one-time-code|mot de passe|contrase/i],
  ["email", /e-?mail|correo|@example\.|メール/i],
  ["phone", /\bphone|telephone|\bmobile\b|\btel\b|téléphone|telefon|teléfono|電話/i],
];

/** What a field asks for, or null for one that asks for nothing of the person's own. */
export function fieldKind(name: string, attr: (n: string) => string | undefined, inForm: boolean): FieldKind | null {
  if (name !== "input" && name !== "textarea") return null;
  const type = (name === "textarea" ? "text" : (attr("type") ?? "text")).trim().toLowerCase();
  if (BY_TYPE[type]) return BY_TYPE[type]!;
  if (NO_DETAILS.has(type)) return null;
  const said = ["autocomplete", "name", "id", "placeholder", "aria-label"].map((n) => attr(n) ?? "").join(" ").slice(0, 600);
  const hinted = HINTS.find(([, re]) => re.test(said));
  if (hinted) return hinted[0];
  return inForm ? "text" : null;
}

/** At most this many of anything looked at closely in one script. */
const LOOKS = 400;
/** How far back a field's props may start. */
const PROPS_MAX = 1_500;

/**
 * The fields a script draws, as build tools write them: React's and its like's
 * `jsx("input",{type:"email"})`, a template's `<input type="email">`, Svelte's
 * `attr(e,"type","email")`, and `document.createElement("input")` with its type set. A field a
 * script puts together some other way isn't found.
 */
export function readScriptFields(js: string, visit: (kind: FieldKind) => void): void {
  let left = LOOKS;
  for (const m of js.matchAll(/\btype["']?\s*:\s*(?:[^,{}"'`]{0,60}["'`]text["'`]\s*:\s*)?["'`](email|tel|password|file)["'`]/g)) {
    if (left-- <= 0) break;
    if (propsOfField(js, m.index)) visit(BY_TYPE[m[1]!]!);
  }
  for (const m of js.matchAll(/\bauto[cC]omplete["']?\s*[:=,]\s*\\?["'`](cc-[a-z-]{2,20}|email|tel|(?:current|new)-password|one-time-code)\\?["'`]/g)) {
    visit(m[1]!.startsWith("cc-") ? "card" : m[1] === "email" ? "email" : m[1] === "tel" ? "phone" : "password");
  }
  // Svelte's and Solid's way, and setAttribute's: a call that sets the type.
  for (const m of js.matchAll(/["'`]type["'`]\s*,\s*["'`](email|tel|password|file)["'`]\s*\)/g)) visit(BY_TYPE[m[1]!]!);
  if (/createElement\(\s*["'`]input["'`]\s*\)/.test(js)) {
    for (const m of js.matchAll(/\.type\s*=\s*["'`](email|tel|password|file)["'`]/g)) visit(BY_TYPE[m[1]!]!);
  }
  // Markup kept in a script's text.
  left = LOOKS;
  for (const m of js.matchAll(/<(input|textarea)(?=[\s/>])/gi)) {
    if (left-- <= 0) break;
    const at = m.index + m[0].length;
    const { attrs } = attributesAt(js.slice(at, at + 1_000).replace(/\\(["'`])/g, "$1"), 0);
    const kind = fieldKind(m[1]!.toLowerCase(), (n) => attrs.get(n), false);
    if (kind) visit(kind);
  }
}

/** Whether the text at `at` is among the props an element is drawn with, and that element is a field or a component. */
function propsOfField(js: string, at: number): boolean {
  let depth = 0;
  for (let i = at - 1; i >= Math.max(0, at - PROPS_MAX); i--) {
    const c = js[i];
    if (c === "}") depth += 1;
    else if (c === "{" && depth-- === 0) {
      const before = js.slice(Math.max(0, i - 120), i);
      // "input",{   or   "input",assign({},  or a component of the page's own: jsx(Field,{
      return /["'`]input["'`]\s*,\s*(?:[\w$.]{1,40}\(\s*(?:\{\}\s*,\s*)?)?$/.test(before) || /(?:\bjsxs?|\bjsxDEV|\bcreateElement)\)?\(\s*[\w$.]{1,60}\s*,\s*$/.test(before);
    }
  }
  return false;
}

/** Modules a script brings in from another site: `import x from "https://…"`, `import("https://…")`. */
export function readOutsideImports(js: string, visit: (address: string) => void): void {
  for (const m of js.matchAll(/\b(?:from|import)\s*\(?\s*["'`]((?:https?:)?\/\/[^"'`\s]{1,300})["'`]/g)) visit(m[1]!);
}
