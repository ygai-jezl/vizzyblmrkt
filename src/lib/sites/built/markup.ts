/**
 * Reads a built page's code for the checks (./checks.ts): its tags and their attributes, the files
 * its styles name, and the fields its scripts draw. The code is whatever someone sent, up to 5 MB a
 * file, and the app's one thread reads it, so every reader here goes through its text once, in a
 * straight line, and never builds a tree. (A tree of a megabyte of open tags took node-html-parser
 * over a minute.) Each is a generator that yields after every small step, with what it found or
 * null, so ./turns.ts can let others run in between and end one that takes too long.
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
    // Half a character (a surrogate) is none, as in a browser.
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
  });
}

const TAG_NAME = /[a-z][^\s/>]{0,60}/iy;
/** One attribute: its name, then maybe its value in double quotes, single quotes or none. */
const ATTRIBUTE = /[\s/]*([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;
/** A tag with more than this is no page's: the rest is passed over to the next ">". */
const ATTRIBUTES_MAX = 1_000;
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

/** The attributes from `at`, just past a tag's name, where the tag ends, and whether it closes itself with "/>". */
function attributesAt(html: string, at: number): { attrs: Map<string, string>; end: number; closed: boolean } {
  const attrs = new Map<string, string>();
  let i = at;
  for (let n = 0; n < ATTRIBUTES_MAX; n++) {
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
  // A slash that ends a value with no quotes, as in <a href=x/>, is the value's.
  return { attrs, end: end < 0 ? html.length : end + 1, closed: end > i && html[end - 1] === "/" };
}

/**
 * Every tag in a page, in order. `seen.letters` counts the letters of its text a visitor would read
 * (not what is in scripts, styles or its title). Comments are passed over. `drawing` is for an SVG
 * or XML file, where any tag may close itself.
 */
export function* readTags(html: string, seen = { letters: 0 }, drawing = false): Generator<Tag | null, void> {
  let inForm = false;
  let inSvg = drawing;
  let i = 0;
  const closing = new Map<string, RegExp>();
  while (i < html.length) {
    const open = html.indexOf("<", i);
    seen.letters += lettersIn(html, i, open < 0 ? html.length : open);
    if (open < 0) break;
    yield null;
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
    const { attrs, end, closed } = attributesAt(html, TAG_NAME.lastIndex);
    i = end;
    if (html[open + 1] === "/") {
      if (name === "form") inForm = false;
      if (name === "svg") inSvg = drawing;
      continue;
    }
    let text = "";
    // In a drawing <title/> is empty. In a page's own HTML the slash means nothing, and it holds what follows.
    if (HOLDS_TEXT.has(name) && !(closed && inSvg)) {
      const close = closing.get(name) ?? new RegExp(`</${name}`, "gi");
      closing.set(name, close);
      close.lastIndex = i;
      const at = close.exec(html)?.index ?? html.length;
      if (name === "title" || name === "style" || name === "script") text = html.slice(i, at);
      i = at;
    }
    yield { name, attr: (n) => attrs.get(n), inForm, inSvg, text };
    if (name === "form") inForm = attrs.get("role")?.toLowerCase() !== "search";
    if (name === "svg" && !closed) inSvg = true;
  }
}

function lettersIn(html: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) if (html.charCodeAt(i) > 32) n += 1;
  return n;
}

export type StyleUse = "import" | "font" | "picture";

/** An address a style sheet names, and what for. */
export interface StyleAddress {
  address: string;
  use: StyleUse;
}

/** Every address a style sheet names: another sheet it imports, a font, or a picture. */
export function* readStyles(source: string): Generator<StyleAddress | null, void> {
  const css = withoutComments(source);
  const token = /@font-face|@import|url\(|\}/gi;
  let inFont = false;
  for (;;) {
    const m = token.exec(css);
    if (!m) return;
    yield null;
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
        yield { address: css.slice(start + 1, Math.min(end, start + VALUE_MAX)), use: at === "@import" ? "import" : inFont ? "font" : "picture" };
        i = end + 1;
      } else if (at === "url(") {
        const end = css.indexOf(")", start);
        if (end < 0) return;
        yield { address: css.slice(start, Math.min(end, start + VALUE_MAX)).trim(), use: inFont ? "font" : "picture" };
        i = end + 1;
      } else if (/^url\(/i.test(css.slice(start, start + 4))) {
        // @import url(...): the address, quoted or not.
        const end = css.indexOf(")", start);
        if (end < 0) return;
        yield { address: css.slice(start + 4, Math.min(end, start + VALUE_MAX)).trim().replace(/^["']|["']$/g, ""), use: "import" };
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

/**
 * The kinds of field that ask a person for something. `details` is a name, an address or a message
 * in a form; `words` is any other text field, which may be a quiz or a calculator, so a person has
 * to look.
 */
export type FieldKind = "email" | "phone" | "password" | "card" | "file" | "details" | "words";

const BY_TYPE: Record<string, FieldKind> = { email: "email", tel: "phone", password: "password", file: "file" };
/** Inputs that take a choice, or do something, and never someone's details. */
const NO_DETAILS = new Set(["hidden", "checkbox", "radio", "range", "button", "submit", "reset", "image", "color", "date", "time", "month", "week", "datetime-local", "search"]);
const HINTS: ReadonlyArray<[FieldKind, RegExp]> = [
  ["card", /\bcc-|card.?(?:number|no\b)|\bcvv\b|\bcvc\b|\biban\b|sort.?code|account.?number/i],
  ["password", /passw|passcode|one-time-code|mot de passe|contrase/i],
  ["email", /(?<!voic)e-?mail|correo|@example\.|メール/i],
];
/** What a visitor looks something up with, which asks for nothing of their own. */
const SEARCH = /(?:^|[\s_-])(?:search|query|filter)|(?:^|\s)q(?=\s|$)/i;
/** A phone number, and not a kind of phone or how many. */
const PHONE = /\bphone(?!s\b|[ _-]?(?:model|case|type|brand|make|size|count))|telephone|\bmobile\b(?![ _-](?:app|menu|model|nav|version))|\btel\b|téléphone|telefon|teléfono|電話/i;
/** One hint, on its own, that asks for a name or a workplace. "Plant name" doesn't. */
const NAMES_THEM = /^(?:(?:your|my|contact|customer|user|billing|shipping) ?)?(?:(?:first|last|full|given|family|sur|nick|f|l) ?)?(?:name|company|organi[sz]ation)s?\W*$|^(?:vorname|nachname|prénom|nom|nombre|apellidos?|nome|cognome|お名前|名前)\W*$/i;
/** Words anywhere in a hint that ask for an address, a birthday or a message. */
const ASKS_THEM = /\b(?:street|address|post ?code|postal ?code|zip ?code|zip|pin ?code|birthday|bday|dob|date of birth|message|comments?|enquiry|inquiry)\b/i;

/** What a field asks for, or null for one that asks for nothing of the person's own. */
export function fieldKind(name: string, attr: (n: string) => string | undefined, inForm: boolean): FieldKind | null {
  if (name !== "input" && name !== "textarea") return null;
  const type = (name === "textarea" ? "text" : (attr("type") ?? "text")).trim().toLowerCase();
  if (Object.hasOwn(BY_TYPE, type)) return BY_TYPE[type]!;
  if (NO_DETAILS.has(type)) return null;
  const hints = ["autocomplete", "name", "id", "placeholder", "aria-label"].map((n) => (attr(n) ?? "").slice(0, 200));
  const said = hints.join(" ");
  const hinted = HINTS.find(([, re]) => re.test(said));
  if (hinted) return hinted[0];
  if (SEARCH.test(said)) return null;
  if (PHONE.test(said)) return "phone";
  if (type === "number" || /^(?:numeric|decimal)$/i.test(attr("inputmode") ?? "")) return null;
  const details = hints.map((h) => h.replace(/[\s_[\]-]+/g, " ").trim()).some((h) => NAMES_THEM.test(h) || ASKS_THEM.test(h));
  if (details) return inForm ? "details" : "words";
  return inForm ? "words" : null;
}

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
const HINT_PROP = /(?<=[,{\s])["']?(type|name|id|placeholder|auto[cC]omplete|input[mM]ode|aria-label)["']?\s{0,40}:\s{0,40}["'`]([^"'`]{0,200})["'`]/g;
/** Props only a field takes. */
const FIELD_ONLY = /[,{\s]["']?(?:placeholder|onChange|onInput|onBlur|defaultValue|required|auto[cC]omplete|minLength|maxLength|onUpdate:modelValue|formControlName)["']?\s{0,40}[:(,}]/;

/**
 * The fields a script draws, as build tools write them: React's and its like's
 * `jsx("input",{type:"email"})`, a template's `<input type="email">`, Svelte's
 * `attr(e,"type","email")`, and `document.createElement("input")` with its type set. A field a
 * script puts together some other way isn't found, so what the check says is that none was found.
 */
export function* readScriptFields(js: string): Generator<FieldKind | null, void> {
  for (const m of js.matchAll(TYPE_PROP)) yield propsOfField(js, m.index) ? BY_TYPE[m[1]!]! : null;
  yield null;
  for (const m of js.matchAll(FIELD_DRAWN)) {
    const said = new Map([...propsAt(js, m.index + m[0].length - 1).matchAll(HINT_PROP)].map((p) => [p[1]!.toLowerCase(), p[2]!]));
    yield Object.hasOwn(BY_TYPE, said.get("type") ?? "") ? null : fieldKind(m[1]!, (n) => said.get(n), false);
  }
  yield null;
  for (const m of js.matchAll(FILLED_IN)) yield m[1]!.startsWith("cc-") ? "card" : m[1] === "email" ? "email" : m[1] === "tel" ? "phone" : "password";
  yield null;
  for (const m of js.matchAll(TYPE_SET)) yield BY_TYPE[m[1]!]!;
  yield null;
  if (MAKES_INPUT.test(js)) for (const m of js.matchAll(TYPE_ASSIGNED)) yield BY_TYPE[m[1]!]!;
  yield null;
  // Markup kept in a script's text.
  for (const m of js.matchAll(/<(input|textarea)(?=[\s/>])/gi)) {
    const at = m.index + m[0].length;
    const { attrs } = attributesAt(js.slice(at, at + 1_000).replace(/\\(["'`])/g, "$1"), 0);
    yield fieldKind(m[1]!.toLowerCase(), (n) => attrs.get(n), false);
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
export function* readOutsideCode(js: string): Generator<{ address: string; loaded: boolean } | null, void> {
  for (const m of js.matchAll(ADDRESS)) {
    const address = m[1]!;
    const before = js.slice(Math.max(0, m.index - 48), m.index);
    const code = LEADS_TO_CODE.test(address);
    if (m[0][0] !== "(" && /\b(?:from|import)\s{0,40}(?:\(\s{0,40})?$/.test(before) && isImport(js.slice(Math.max(0, m.index - 400), m.index))) yield { address, loaded: true };
    else yield code ? { address, loaded: /\.src\s{0,40}=\s{0,40}$/.test(before) } : null;
  }
}

/** Whether the text just before an address is an import, and not words such as "adapted from" or one in a string. */
function isImport(text: string): boolean {
  const before = text.replace(/\s+/g, " ").trimEnd();
  // The nearest one that is a word of its own: an older one belongs to another line.
  let at = before.lastIndexOf("import");
  while (at > 0 && /[\w$."'`]/.test(before[at - 1]!)) at = before.lastIndexOf("import", at - 1);
  return at >= 0 && /^ ?(?:\(|[\w$*{}, ]*\bfrom)?$/.test(before.slice(at + "import".length));
}

/**
 * Files a script names from the top of the site, such as `src:"/hero.png"`; not the end of a longer
 * address, `base+"/hero.png"`. A script can still put a folder in front some other way.
 */
export function* readTopFiles(js: string): Generator<string | null, void> {
  for (const m of js.matchAll(/(?<!\+\s{0,3})["'`](\/[^/"'`\s\\?#][^"'`\s\\?#]{0,200})(?:[?#][^"'`]{0,100})?["'`]/g)) {
    yield /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|m?js|json|woff2?|ttf|otf|webmanifest)$/i.test(m[1]!) ? m[1]! : null;
  }
}
