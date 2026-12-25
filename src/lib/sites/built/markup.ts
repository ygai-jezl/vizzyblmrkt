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
  /** Whether it sits inside a <form>, other than one that searches. */
  inForm: boolean;
  /** Whether it is part of a drawing, where a <title> names the drawing and not the page. */
  inSvg: boolean;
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

/** A value no longer than one is read: a long list of picture sizes ends at a whole one. */
function shortened(name: string, value: string): string {
  if (value.length <= VALUE_MAX) return value;
  const start = value.slice(0, VALUE_MAX);
  return name === "srcset" ? start.slice(0, Math.max(0, start.lastIndexOf(","))) : start;
}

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
    if (attrs.size < 100 && name.length <= 60 && !attrs.has(name)) attrs.set(name, unescapeHtml(shortened(name, m[2] ?? m[3] ?? m[4] ?? "")));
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
  let inSvg = false;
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
      if (name === "svg") inSvg = false;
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
    visit({ name, attr: (n) => attrs.get(n), inForm, inSvg, text });
    if (name === "form") inForm = attrs.get("role")?.toLowerCase() !== "search";
    if (name === "svg" && html[end - 2] !== "/") inSvg = true;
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
];
/** What a visitor looks something up with, which asks for nothing of their own. */
const SEARCH = /(?:^|[\s_-])(?:search|query|filter)|(?:^|\s)q(?=\s|$)/i;
/** A phone number, and not a kind of phone. */
const PHONE = /\bphone(?![ _-]?(?:model|case|type|brand|make|size))|telephone|\bmobile\b(?![ _-](?:app|menu|model|nav|version))|\btel\b|téléphone|telefon|teléfono|電話/i;

/** What a field asks for, or null for one that asks for nothing of the person's own. */
export function fieldKind(name: string, attr: (n: string) => string | undefined, inForm: boolean): FieldKind | null {
  if (name !== "input" && name !== "textarea") return null;
  const type = (name === "textarea" ? "text" : (attr("type") ?? "text")).trim().toLowerCase();
  if (Object.hasOwn(BY_TYPE, type)) return BY_TYPE[type]!;
  if (NO_DETAILS.has(type)) return null;
  const said = ["autocomplete", "name", "id", "placeholder", "aria-label"].map((n) => attr(n) ?? "").join(" ").slice(0, 600);
  const hinted = HINTS.find(([, re]) => re.test(said));
  if (hinted) return hinted[0];
  if (SEARCH.test(said)) return null;
  if (PHONE.test(said)) return "phone";
  return inForm ? "text" : null;
}

/** At most this many of anything looked at closely in one script. */
const LOOKS = 400;
/** How far back a field's props may start. */
const PROPS_MAX = 1_500;
/*
 * Space between two parts of a script is \s{0,40} in every pattern here, never \s*: a run with no end
 * can be read again from each of its places, which takes hours over a few megabytes of spaces.
 */
const TYPE_PROP = /\btype["']?\s{0,40}:\s{0,40}(?:[^,{}"'`]{0,60}["'`]text["'`]\s{0,40}:\s{0,40})?["'`](email|tel|password|file)["'`]/g;
const FILLED_IN = /\bauto[cC]omplete["']?\s{0,40}[:=,]\s{0,40}\\?["'`](cc-[a-z-]{2,20}|email|tel|(?:current|new)-password|one-time-code)\\?["'`]/g;
/** Svelte's and Solid's way and setAttribute's, a call that sets the type; and Angular's, a list of names and values. */
const TYPE_SET = /["'`]type["'`]\s{0,40},\s{0,40}["'`](email|tel|password|file)["'`]\s{0,40}(?:\)|,\s{0,40}["'`](?:placeholder|formControlName|name|id|required|autocomplete|ngModel|aria-label)["'`])/g;
const MAKES_INPUT = /createElement\(\s{0,40}["'`]input["'`]\s{0,40}\)/;
const TYPE_ASSIGNED = /\.type\s{0,40}=\s{0,40}["'`](email|tel|password|file)["'`]/g;
/** A field drawn with its props: `"input",{` or `"input",assign({},{`. */
const FIELD_DRAWN = /["'`](input|textarea)["'`]\s{0,40},\s{0,40}(?:[\w$.]{1,40}\(\s{0,40}(?:\{\}\s{0,40},\s{0,40})?)?\{/g;
const HINT_PROP = /(?<=[,{\s])["']?(type|name|id|placeholder|auto[cC]omplete|aria-label)["']?\s{0,40}:\s{0,40}["'`]([^"'`]{0,200})["'`]/g;
/** Props only a field takes. */
const FIELD_ONLY = /[,{\s]["']?(?:placeholder|onChange|onInput|onBlur|defaultValue|required|auto[cC]omplete|minLength|maxLength|onUpdate:modelValue|formControlName)["']?\s{0,40}[:(,}]/;

/**
 * The fields a script draws, as build tools write them: React's and its like's
 * `jsx("input",{type:"email"})`, a template's `<input type="email">`, Svelte's
 * `attr(e,"type","email")`, and `document.createElement("input")` with its type set. A field a
 * script puts together some other way isn't found, so what the check says is that none was found.
 */
export function readScriptFields(js: string, visit: (kind: FieldKind) => void): void {
  let left = LOOKS;
  for (const m of js.matchAll(TYPE_PROP)) {
    if (left-- <= 0) break;
    if (propsOfField(js, m.index)) visit(BY_TYPE[m[1]!]!);
  }
  left = LOOKS;
  for (const m of js.matchAll(FIELD_DRAWN)) {
    if (left-- <= 0) break;
    const said = new Map([...propsAt(js, m.index + m[0].length - 1).matchAll(HINT_PROP)].map((p) => [p[1]!.toLowerCase(), p[2]!]));
    const kind = Object.hasOwn(BY_TYPE, said.get("type") ?? "") ? null : fieldKind(m[1]!, (n) => said.get(n), false);
    if (kind) visit(kind);
  }
  for (const m of js.matchAll(FILLED_IN)) {
    visit(m[1]!.startsWith("cc-") ? "card" : m[1] === "email" ? "email" : m[1] === "tel" ? "phone" : "password");
  }
  for (const m of js.matchAll(TYPE_SET)) visit(BY_TYPE[m[1]!]!);
  if (MAKES_INPUT.test(js)) for (const m of js.matchAll(TYPE_ASSIGNED)) visit(BY_TYPE[m[1]!]!);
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

/** The props an element is drawn with, from their opening brace: only its own, not those inside them. */
function propsAt(js: string, open: number): string {
  let depth = 0;
  let out = "";
  for (let i = open; i < Math.min(js.length, open + PROPS_MAX); i++) {
    const c = js[i]!;
    if (c === "}" && --depth === 0) return `${out}}`;
    if (depth <= 1 && c !== "}") out += c;
    if (c === "{") depth += 1;
  }
  return out;
}

/**
 * Whether the text at `at` is among a field's props: an input's, or a component's or a list's that
 * holds something only a field has. A component that only has a type, such as an icon, is no field.
 */
function propsOfField(js: string, at: number): boolean {
  let depth = 0;
  for (let i = at - 1; i >= Math.max(0, at - PROPS_MAX); i--) {
    const c = js[i];
    if (c === "}") depth += 1;
    else if (c === "{" && depth-- === 0) {
      const before = js.slice(Math.max(0, i - 120), i);
      if (/["'`]input["'`]\s*,\s*(?:[\w$.]{1,40}\(\s*(?:\{\}\s*,\s*)?)?$/.test(before)) return true;
      const props = propsAt(js, i);
      const component = /(?:\bjsxs?|\bjsxDEV|\bcreateElement)\)?\(\s*[\w$.]{1,60}\s*,\s*$/.test(before);
      return FIELD_ONLY.test(props) || (component && props.includes("..."));
    }
  }
  return false;
}

/** A web address a script holds, as it is written there. */
const ADDRESS = /["'`(]((?:https?:)?\/\/[^"'`\s()\\<>]{3,300})/g;
/** What a script's address leads to when it is code: a script, a style, or a font. */
const LEADS_TO_CODE = /(?:\.(?:m?js|css|woff2?|ttf|otf)|\/(?:js|css2?))(?:$|[?#])/i;

/**
 * Scripts, styles and fonts on other sites that a script names. `loaded` when it says so plainly: an
 * import (`import x from "https://…"`, `import("https://…")`) or a script's address being set
 * (`s.src="https://….js"`). The rest are only in its text, so the page may not use them.
 */
export function readOutsideCode(js: string, visit: (address: string, loaded: boolean) => void): void {
  let left = LOOKS;
  for (const m of js.matchAll(ADDRESS)) {
    const address = m[1]!;
    const before = js.slice(Math.max(0, m.index - 48), m.index);
    const imported = m[0][0] !== "(" && /\b(?:from|import)\s{0,40}(?:\(\s{0,40})?$/.test(before);
    if (!imported && !LEADS_TO_CODE.test(address)) continue;
    if (left-- <= 0) return;
    if (imported && isImport(js.slice(Math.max(0, m.index - 400), m.index))) visit(address, true);
    else if (LEADS_TO_CODE.test(address)) visit(address, /\.src\s{0,40}=\s{0,40}$/.test(before));
  }
}

/** Whether the text just before an address is an import, and not words such as "adapted from" or one in a string. */
function isImport(before: string): boolean {
  return /(?:^|[^\w$."'`])import\s*(?:\(\s*|[\w$*{},\s]*\bfrom\s*)?$/.test(before);
}

/** Files a script asks for from the top of the site, such as `src:"/hero.png"`; not the end of a longer address, `base+"/hero.png"`. */
export function readTopFiles(js: string, visit: (path: string) => void): void {
  let left = LOOKS;
  for (const m of js.matchAll(/(?<!\+\s{0,3})["'`](\/[^/"'`\s\\?#][^"'`\s\\?#]{0,200})(?:[?#][^"'`]{0,100})?["'`]/g)) {
    if (!/\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|m?js|json|woff2?|ttf|otf|webmanifest)$/i.test(m[1]!)) continue;
    if (left-- <= 0) return;
    visit(m[1]!);
  }
}
