import type { LiveRow } from "../handlers/types";
import type { McpFill, McpStream } from "../manifest";
import { todayIn } from "../period";
import type { McpToolResult } from "./client";

/**
 * Reading a tool's result as data (ADR-0019), the same way for every MCP connector: where its
 * rows are, what each key and number is, and the arguments filled on each read. Pure.
 */

/**
 * A tool result's data: its structured content when it has some, else the JSON in its first text
 * block. A server may wrap that JSON in words (a note that the content is untrusted), so the first
 * JSON object or list in the text is taken when the whole text isn't JSON. Undefined when there is
 * none.
 */
export function resultData(result: McpToolResult): unknown {
  if (result.structuredContent !== undefined && result.structuredContent !== null && typeof result.structuredContent === "object") return result.structuredContent;
  const block = result.content.find((c): c is { type: "text"; text: string } => !!c && typeof c === "object" && (c as { type?: unknown }).type === "text" && typeof (c as { text?: unknown }).text === "string");
  if (!block) return undefined;
  return jsonIn(block.text);
}

/** Openings tried in a text wrapped in words before giving up. */
const MAX_OPENINGS = 20;

/**
 * The JSON a text holds: all of it, else the first object or list inside it, whichever starts
 * first, read to its own balanced end (strings and escapes respected), so a list in words is read
 * as the list and braces in the words after it don't matter.
 */
export function jsonIn(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    /* words around it: look inside */
  }
  let tried = 0;
  for (let i = 0; i < text.length && tried < MAX_OPENINGS; i++) {
    if (text[i] !== "{" && text[i] !== "[") continue;
    tried += 1;
    const end = balancedEnd(text, i);
    if (end < 0) continue;
    try {
      return JSON.parse(text.slice(i, end + 1));
    } catch {
      /* balanced but not JSON (a brace in the words): the next opening */
    }
  }
  return undefined;
}

/** Where the object or list opening at `start` closes, or -1 when it never does or closes wrongly. */
function balancedEnd(text: string, start: number): number {
  const want: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") want.push("}");
    else if (c === "[") want.push("]");
    else if (c === "}" || c === "]") {
      if (want.pop() !== c) return -1;
      if (!want.length) return i;
    }
  }
  return -1;
}

/** The value at a path (`$` is the value itself; a number picks a place in a list), or undefined when the path isn't there. */
export function valueAt(value: unknown, path: string): unknown {
  if (path === "$") return value;
  let cur: unknown = value;
  for (const name of path.split(".")) {
    if (Array.isArray(cur) && /^\d+$/.test(name)) {
      cur = cur[Number(name)];
      continue;
    }
    if (!cur || typeof cur !== "object" || Array.isArray(cur) || !Object.prototype.hasOwnProperty.call(cur, name)) return undefined;
    cur = (cur as Record<string, unknown>)[name];
  }
  return cur;
}

/** Longest key value kept: a monitored prompt or a page address is never longer than this. */
const MAX_KEY = 500;

/** A key's value as text: a string, a number written out, or a list of them joined ("chatgpt, claude"). */
export function keyText(v: unknown): string | null {
  const one = (x: unknown) => (typeof x === "string" ? x : typeof x === "number" && Number.isFinite(x) ? String(x) : null);
  const text = Array.isArray(v) ? v.map(one).filter((x): x is string => x !== null).join(", ") : one(v);
  if (text === null) return null;
  // One line, no control characters: these are a provider's words.
  const clean = text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return clean ? clean.slice(0, MAX_KEY) : null;
}

/** A plain decimal written as text: digits, a minus sign and one point, nothing else ("1,250" and "12%" are not). */
const PLAIN_DECIMAL = /^-?\d{1,18}(?:\.\d{1,12})?$/;

/**
 * A number as a number, or null: never a string that looks like one, unless the stream says its
 * tool sends numbers as text, and then only a plain decimal. A path that names a list counts its
 * items, so a manifest can say how many engines or competitors a row lists.
 */
export const numberAt = (v: unknown, asText = false): number | null => {
  if (Array.isArray(v)) return v.length;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (asText && typeof v === "string" && PLAIN_DECIMAL.test(v.trim())) return Number(v.trim());
  return null;
};

/** Every currency code the runtime knows (ISO 4217), read once. */
let known: ReadonlySet<string> | null = null;
const knownCurrencies = () => (known ??= new Set(Intl.supportedValuesOf("currency")));

/** A currency code as ISO 4217 writes it (GBP), or null for anything that isn't a known one. */
export function currencyCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const code = v.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) && knownCurrencies().has(code) ? code : null;
}

/**
 * ISO 4217's minor unit for the currencies whose isn't 2 decimal places. A fixed list, so a
 * runtime's own currency data (which writes HUF with none) never changes an amount.
 */
const ISO_DIGITS: Readonly<Record<string, number>> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
};

/** How many of a currency's smallest unit make one (100 for GBP, 1 for JPY, 1000 for KWD), as ISO 4217 sets it unless the tool says otherwise. */
export function minorUnit(code: string, toolDigits?: Readonly<Record<string, number>>): number {
  return 10 ** (toolDigits?.[code] ?? ISO_DIGITS[code] ?? 2);
}

/** A currency's place in a row is empty: no value at all, as against a code nobody knows. */
const noCurrencyGiven = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/**
 * What a key's place in the stream means for its value: a key that joins on page is one of the
 * brand's own pages, and one that joins on day is a day in the stream's zone.
 */
export interface RowRules {
  /** Keys that join on page: an address on another site is never one of the brand's pages, so it is left empty. */
  pageKeys?: ReadonlySet<string>;
  /** Keys that join on day: a date or a timestamp, written as the day in `timeZone`. */
  dayKeys?: ReadonlySet<string>;
  /** An events stream's time key: a timestamp, written as a UTC instant (2026-12-01T09:30:00.000Z). */
  atKey?: string;
  /** Keys that join on person: an email, trimmed and in lower case, so one person's rows go together. */
  personKeys?: ReadonlySet<string>;
  /** The connection's account, a bare host for an MCP connector: the brand's own site. */
  account?: string;
  timeZone?: string;
  /** The tool sends numbers as text: plain decimals are read as numbers. */
  numbersAsText?: boolean;
  /**
   * For money: the key naming each row's currency, the stream's money measures, whether amounts are
   * in minor units, and the account's own currency for a row that names none. `keepUnpriced` keeps
   * an amount whose currency can't be read, its currency written as ANY_CURRENCY, for a check that
   * matches it in any currency (the cap check); never an amount in minor units, which needs its
   * currency to be read at all.
   */
  money?: { currencyKey: string; measures: ReadonlySet<string>; minorUnits: boolean; digits?: Readonly<Record<string, number>>; accountCurrency: string | null; keepUnpriced?: boolean };
}

/** A row's currency when the tool gave an amount but no currency that could be read, kept for a check that matches it in any currency (RowRules.money.keepUnpriced). */
export const ANY_CURRENCY = "*";

/**
 * How one measure stood across a stream's rows: how many rows there were, how many lacked it
 * altogether, how many held something that isn't a number or nothing, how many gave an amount of
 * money, and how many of those amounts were dropped for want of a currency.
 */
export type MeasureTally = { rows: number; absent: number; other: number; amounts: number; dropped: number };

/**
 * How the value at a measure's path stands in an item:
 * - absent: the path isn't there, in an object that holds other things (an item that isn't an
 *   object holds nothing at all);
 * - null: real nothing, a null or empty text, or a null, an empty object or an empty list on the
 *   way ("summary": null or {}, "post_money": null), which is how a tool says it has nothing;
 * - number: a number, as the stream reads numbers;
 * - other: anything else, such as an object, text that isn't a plain decimal, or text where an
 *   object should be ({ "amount": "1" } or "12,000,000.00" for a number, "12000000.00" for
 *   { "amount" }).
 */
function presenceAt(item: unknown, path: string, asText: boolean): "absent" | "null" | "number" | "other" {
  if (path !== "$" && !isRecord(item)) return "absent";
  let cur: unknown = item;
  const names = path === "$" ? [] : path.split(".");
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    if (cur === null || cur === undefined) return "null";
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(name)) return "other";
      if (Number(name) >= cur.length) return cur.length ? "absent" : "null";
      cur = cur[Number(name)];
      continue;
    }
    if (typeof cur !== "object") return "other";
    if (!Object.prototype.hasOwnProperty.call(cur, name)) return i > 0 && !Object.keys(cur).length ? "null" : "absent";
    cur = (cur as Record<string, unknown>)[name];
  }
  if (cur === null || cur === undefined || (typeof cur === "string" && !cur.trim())) return "null";
  return numberAt(cur, asText) !== null ? "number" : "other";
}

/**
 * The measures a stream's rows don't read, each judged on its own: absent on every row, holding
 * something that isn't a number or nothing on any row, or money whose every amount was dropped for
 * want of a currency. A stream with no rows has none: an empty list is real nothing.
 */
export function unreadMeasuresOf(tally: Readonly<Record<string, MeasureTally>>): string[] {
  return Object.entries(tally)
    .filter(([, t]) => t.rows > 0 && (t.absent === t.rows || t.other > 0 || (t.amounts > 0 && t.dropped === t.amounts)))
    .map(([measure]) => measure);
}

/** Two tallies of the same stream added together, as for a list read page by page. */
export function addTallies(a: Readonly<Record<string, MeasureTally>>, b: Readonly<Record<string, MeasureTally>>): Record<string, MeasureTally> {
  const out: Record<string, MeasureTally> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k] ?? { rows: 0, absent: 0, other: 0, amounts: 0, dropped: 0 };
    const y = b[k] ?? { rows: 0, absent: 0, other: 0, amounts: 0, dropped: 0 };
    out[k] = { rows: x.rows + y.rows, absent: x.absent + y.absent, other: x.other + y.other, amounts: x.amounts + y.amounts, dropped: x.dropped + y.dropped };
  }
  return out;
}

/**
 * A page as one of the brand's own: a path as given, or an address on the account's host or one
 * of its subdomains. Another site's address is null, so its path never joins the brand's page.
 */
export function ownPage(value: string, account: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  const site = account.toLowerCase().replace(/^www\./, "");
  const host = url.hostname.toLowerCase();
  return /^https?:$/.test(url.protocol) && site && (host === site || host.endsWith(`.${site}`)) ? value : null;
}

/** A day as YYYY-MM-DD in a zone: a plain day as given, a timestamp as its day there; null for anything else. */
export function dayOf(value: string, timeZone = "UTC"): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (!/^\d{4}-\d{2}-\d{2}[T ]/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : todayIn(new Date(ms), timeZone);
}

/**
 * A moment as a UTC instant, from a timestamp (one with no zone or offset is read as UTC, never in
 * the server's own zone); null for anything else, a plain day included.
 */
export function instantOf(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return null;
  const iso = value.replace(" ", "T");
  const ms = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** A value is set when it is anything but missing, null or empty text. */
const isSet = (v: unknown) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");

/** A plain object (not a list or null). */
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A stream's rows from a tool's data: each row's keys and numbers from their paths, a page key
 * kept only for the brand's own pages, a day key written as a day and a time key as an instant.
 * A stream read as one row (oneRow) reads the object at its rows path as its only row. Null when
 * the rows aren't where the manifest says (the provider changed its answer), so nothing is read as
 * zero. `unpriced` is true when a row gave an amount of money but no currency it could be read in,
 * so that amount was dropped; a row with no amount at all (an empty list, a null) isn't. With
 * money.keepUnpriced the amount is kept instead, its currency ANY_CURRENCY. `unread` is set when
 * there are rows but none holds any of the stream's numbers at its path, even as null (an item that
 * isn't an object holds none, and a null or empty object on the way is a null): the provider
 * answered in a shape the manifest doesn't read. It is set too when `without` leaves out every
 * item of a list that had some, as the tool then marks top items in a way the manifest doesn't
 * read. Rows where some numbers are there and others null are read; an empty list is never unread. `tally` says how each measure stood, so a reader can
 * judge each one on its own (unreadMeasuresOf).
 */
export function streamRows(
  data: unknown,
  block: Pick<McpStream, "rows" | "more" | "keys" | "measures" | "oneRow" | "without">,
  rules: RowRules = {},
): { rows: LiveRow[]; more: boolean; unpriced: boolean; unread?: true; tally: Record<string, MeasureTally> } | null {
  const found = valueAt(data, block.rows);
  // One row only when the object holds at least one of the stream's keys or numbers: a wrapped or other object isn't it.
  const given = block.oneRow ? (isRecord(found) && Object.values({ ...block.keys, ...block.measures }).some((path) => valueAt(found, path) !== undefined) ? [found] : null) : found;
  if (!Array.isArray(given)) return null;
  // A sub item a top row already counts is left out (without).
  const list = block.without ? given.filter((item) => !isSet(valueAt(item, block.without!))) : given;
  const money = rules.money;
  let unpriced = false;
  const tally: Record<string, MeasureTally> = Object.fromEntries(Object.keys(block.measures).map((k) => [k, { rows: 0, absent: 0, other: 0, amounts: 0, dropped: 0 }]));
  const rows = list.map((item) => {
    const row: LiveRow = {};
    for (const [key, path] of Object.entries(block.keys)) {
      if (money && key === money.currencyKey) {
        // Only a row that names no currency takes the account's; a code nobody knows stays unknown.
        const given = valueAt(item, path);
        row[key] = currencyCode(given) ?? (noCurrencyGiven(given) ? money.accountCurrency : null);
        continue;
      }
      const text = keyText(valueAt(item, path));
      row[key] =
        text === null
          ? null
          : rules.pageKeys?.has(key)
            ? ownPage(text, rules.account ?? "")
            : rules.dayKeys?.has(key)
              ? dayOf(text, rules.timeZone)
              : key === rules.atKey
                ? instantOf(text)
                : rules.personKeys?.has(key)
                  ? text.toLowerCase()
                  : text;
    }
    for (const [measure, path] of Object.entries(block.measures)) {
      const t = tally[measure]!;
      t.rows++;
      const how = presenceAt(item, path, rules.numbersAsText === true);
      if (how === "absent") t.absent++;
      else if (how === "other") t.other++;
      const n = numberAt(valueAt(item, path), rules.numbersAsText);
      if (!money || !money.measures.has(measure)) {
        row[measure] = n;
        continue;
      }
      if (n !== null) t.amounts++;
      // Money is a number only with its currency, never a guess: kept in any currency only for a check that matches it so.
      const currency = row[money.currencyKey];
      if (n !== null && typeof currency !== "string" && money.keepUnpriced && !money.minorUnits) {
        row[money.currencyKey] = ANY_CURRENCY;
        row[measure] = n;
        continue;
      }
      if (n !== null && typeof currency !== "string") {
        unpriced = true;
        t.dropped++;
      }
      row[measure] = n === null || typeof currency !== "string" ? null : money.minorUnits ? n / minorUnit(currency, money.digits) : n;
    }
    return row;
  });
  // A filter that empties a list that had items (every plan naming a parent) leaves none read: unread, never nothing to report.
  const emptied = !!block.without && given.length > 0 && list.length === 0;
  const unread = emptied || (list.length > 0 && Object.keys(tally).length > 0 && Object.values(tally).every((t) => t.absent === t.rows));
  return { rows, more: block.more ? valueAt(data, block.more) === true : false, unpriced, ...(unread ? { unread: true as const } : {}), tally };
}

/** What a read fills its arguments from. */
export type FillValues = Partial<Record<McpFill, string | number>>;

/** Puts a value at an argument's name, a dotted name inside the objects it names (params.name). */
export function placeArg(out: Record<string, unknown>, name: string, value: unknown): void {
  const parts = name.split(".");
  // The schema refuses these names; placing never reaches a shared prototype even so.
  if (parts.some((p) => p === "__proto__" || p === "constructor" || p === "prototype")) return;
  let cur = out;
  for (const part of parts.slice(0, -1)) {
    const next = cur[part];
    cur = next && typeof next === "object" && !Array.isArray(next) ? (next as Record<string, unknown>) : (cur[part] = {});
  }
  cur[parts.at(-1)!] = value;
}

/**
 * A call's arguments: the fixed ones, then the filled ones, a dotted name placed inside its object
 * (params.name). Null when a fill has nothing to fill it (a stream read for one page, asked without
 * one).
 */
export function callArgs(block: Pick<McpStream, "args" | "fill">, values: FillValues): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const [name, v] of Object.entries(block.args ?? {})) placeArg(out, name, Array.isArray(v) ? [...v] : v);
  for (const [name, fill] of Object.entries(block.fill ?? {})) {
    const v = values[fill];
    if (v === undefined || v === "") return null;
    placeArg(out, name, v);
  }
  return out;
}

/** True when a row of the tool's data names no currency of its own: the account's is needed. */
export function rowsLackCurrency(data: unknown, block: Pick<McpStream, "rows" | "keys" | "currency">): boolean {
  if (!block.currency) return false;
  const path = block.keys[block.currency];
  const list = valueAt(data, block.rows);
  return Array.isArray(list) && !!path && list.some((item) => noCurrencyGiven(valueAt(item, path)));
}

/** True when a stream's call needs a page: it is read for one page only. */
export const needsPage = (block: Pick<McpStream, "fill"> | undefined): boolean => Object.values(block?.fill ?? {}).some((f) => f === "page" || f === "pageUrl");

/** True when a stream's call needs one of the provider's ids: it is read for one thing only (a link, a view). */
export const needsId = (block: Pick<McpStream, "fill"> | undefined): boolean => Object.values(block?.fill ?? {}).includes("id");

/** A page on the account's host, when the account is a bare host: https://example.com/pricing. */
export function pageUrlOf(account: string, page: string | undefined): string | undefined {
  if (!page || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(account)) return undefined;
  return `https://${account}${page}`;
}
