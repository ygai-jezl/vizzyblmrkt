import { readByUse, type UseResult } from "@/lib/connectors/byUse";
import type { ConnectorJob } from "@/lib/connectors/grants";
import { MANIFESTS } from "@/lib/connectors/manifests";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { figureSpans } from "@/lib/raise/said/figures";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

/**
 * Keeps a brand's cap table figures out of what Vizzy writes to decks, investor updates, FAQ
 * answers and room answers, by matching the brand's own current figures from its cap table tool
 * (the owner's choice: numbers, never words, so ordinary words never block a write). It is the one
 * place raise code reads a cap table, and it gives back where a figure matched and which kind of
 * figure it is, never a figure (src/lib/raise/capTableStaysOut.test.ts holds both).
 *
 * - It reads through readByUse, all of a connection's cap table streams at once, only from a
 *   connection that gives `equity.cap_table` and feeds planning: the same rule every read follows.
 *   With none there is nothing to match. One write reads at most once (kept for a minute per request).
 * - A read that fails or is busy matches nothing, so the write goes through unchecked (the owner
 *   accepted that), with one log line of the tool's host and the code.
 * - What matches: every cap figure but money raised (left out on purpose, as decks show it) and the
 *   count of SAFEs, and no count under 10,000, which would match anything. A figure in words
 *   matches when the cap figure, rounded to the precision the words show, is it: $19,850,000 is
 *   "$20M" and "$19.9M", never "$19M". Money matches only in its own currency or with none shown
 *   ("$" for any dollar). A price per share matches only exactly, with a currency. A number typed or
 *   charted matches only exactly.
 * - Only figures new in the write are matched: one already there before it (a figure the founder
 *   typed) never blocks a change that keeps it.
 */

/** The use a cap table tool gives. */
export const CAP_TABLE_USE = "equity.cap_table";

/** The cap figures matched: every one but money raised and the count of SAFEs. */
const MATCHED = ["capFullyDiluted", "capAuthorizedShares", "capPoolReserved", "capPoolAvailable", "capFmvPerShare", "capPostMoney", "capConvertiblesInvested", "capNotesOutstanding"] as const satisfies readonly MeaningKey[];
/** Counts below this would match ordinary numbers. */
const SMALL_COUNT = 10_000;
/** Counts that add up across rows (each share class, each plan), matched as a total too. */
const ADDS_UP: ReadonlySet<string> = new Set(["capAuthorizedShares", "capPoolReserved", "capPoolAvailable"]);
/** How long one request keeps its read. */
const KEEP_MS = 60_000;

/** What one place of a write holds. */
export interface CapPlace {
  /** Where it goes, as the refusal names it: "slides.3.points.2", "answer", "wins.1". */
  where: string;
  /** Its words. */
  text?: string;
  /** Its numbers as typed or charted, with their unit and currency when known. */
  values?: ReadonlyArray<{ value: number | null; unit?: string; currency?: string | null }>;
}

export interface CapMatchDeps {
  db?: FirestoreLike;
  /** The job the read is for: raise_deck for decks, updates and the FAQ, raise_room for room answers. */
  job?: ConnectorJob;
  /** The read (tests pass their own): readByUse by default. */
  read?: (ctx: TenantContext) => Promise<UseResult>;
  log?: (line: string, detail: { host: string; code: string }) => void;
  now?: () => number;
}

/** Where a cap figure matched, and which kind it is. Never the figure. */
export interface CapTableIssue {
  where: string;
  /** The meaning matched, such as capPostMoney. */
  meaning: MeaningKey;
  /** In words, for the person and Vizzy: "That's your post money valuation from Carta. ..." */
  words: string;
}

type CapValue = { meaning: MeaningKey; connector: string; money: boolean; currency: string | null; value: number };
type Figure = { value: number; precision: number; currency: string | null; percent: boolean };

const kept = new WeakMap<TenantContext, Map<unknown, { at: number; values: Promise<CapValue[]> }>>();
const DEFAULT_READ = Symbol("readByUse");

/** The brand's cap figures, read once a request: none when no connection gives them or the read fails. */
function capValues(ctx: TenantContext, deps: CapMatchDeps): Promise<CapValue[]> {
  const now = deps.now?.() ?? Date.now();
  const key = deps.read ?? deps.db ?? DEFAULT_READ;
  const byCtx = kept.get(ctx) ?? new Map<unknown, { at: number; values: Promise<CapValue[]> }>();
  kept.set(ctx, byCtx);
  const had = byCtx.get(key);
  if (had && now - had.at < KEEP_MS) return had.values;
  const values = readValues(ctx, deps);
  byCtx.set(key, { at: now, values });
  return values;
}

const hostOf = (connectorId: string): string => {
  const url = MANIFESTS.find((m) => m.id === connectorId)?.connect.map((c) => ("url" in c && typeof c.url === "string" ? c.url : null)).find(Boolean);
  try {
    return url ? new URL(url).host : connectorId;
  } catch {
    return connectorId;
  }
};

async function readValues(ctx: TenantContext, deps: CapMatchDeps): Promise<CapValue[]> {
  const log = deps.log ?? ((line, detail) => console.warn(line, detail));
  let r: UseResult;
  try {
    r = await (deps.read ?? ((c: TenantContext) => readByUse(c, CAP_TABLE_USE, { measures: MATCHED, by: "day", period: "last_7_days", across: true }, { db: deps.db, job: deps.job ?? "raise_deck" })))(ctx);
  } catch {
    log("[raise] cap table match read nothing, so the write goes unchecked", { host: "unknown", code: "failed" });
    return [];
  }
  for (const f of r.failed) log("[raise] cap table match read nothing, so the write goes unchecked", { host: f.connectorId ? hostOf(f.connectorId) : "unknown", code: f.code });
  const out: CapValue[] = [];
  for (const read of r.reads) {
    const totals = new Map<string, CapValue>();
    for (const row of read.rows) {
      for (const meaning of MATCHED) {
        const value = row.m[meaning];
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        const money = MEANINGS[meaning].unit === "money";
        const currency = money ? (row.keys.currency ?? null) : null;
        out.push({ meaning, connector: read.connector, money, currency, value });
        if (ADDS_UP.has(meaning)) {
          const t = totals.get(meaning);
          totals.set(meaning, { meaning, connector: read.connector, money, currency, value: (t?.value ?? 0) + value });
        }
      }
    }
    for (const t of totals.values()) if (!out.some((v) => v.meaning === t.meaning && v.value === t.value)) out.push(t);
  }
  return out.filter((v) => v.money || v.value >= SMALL_COUNT);
}

const SIGNS: Record<string, string> = { $: "$", us$: "USD", usd: "USD", c$: "CAD", ca$: "CAD", cad: "CAD", a$: "AUD", au$: "AUD", aud: "AUD", nz$: "NZD", nzd: "NZD", s$: "SGD", sgd: "SGD", "£": "GBP", gbp: "GBP", "€": "EUR", eur: "EUR", "₹": "INR", inr: "INR" };
const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, mln: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7 };
const RAW = /^(us\$|ca\$|au\$|nz\$|[cas]\$|[£$€₹]|usd|gbp|eur|cad|aud|nzd|inr|sgd)?(\d+)(?:\.(\d+))?(?:e\+?(\d{1,2}))?(%|percent|pc|x|k|thousand|mln|mm|mn|m|million|bn|b|billion|lakhs?|crores?)?$/;

/** One figure as written, with the precision it shows: "$19.9M" is 19,900,000 to the nearest 100,000. */
function figureOf(raw: string): Figure | null {
  const m = RAW.exec(raw.toLowerCase().replace(/[\s,]/g, ""));
  if (!m) return null;
  const [, sign, whole, frac = "", exp = "0", unit] = m;
  if (unit === "x") return null;
  const scale = (unit && SCALES[unit]) || 1;
  const precision = 10 ** (Number(exp) - frac.length) * scale;
  const value = Number(`${whole}.${frac || "0"}`) * 10 ** Number(exp) * scale;
  return { value, precision, currency: sign ? (SIGNS[sign] ?? null) : null, percent: unit === "%" || unit === "percent" || unit === "pc" };
}

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const BIG: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
const WORD = `(?:${[...Object.keys(SMALL), ...Object.keys(BIG), "point"].join("|")})`;
/** Starting with a number, never a bare scale word: "a million shops" is no figure, "one million" is. */
const WORDS = new RegExp(`\\b(?:${Object.keys(SMALL).join("|")})(?:(?:[\\s-]+(?:and[\\s-]+)?)${WORD})*\\b(?:\\s*(?:per\\s?cent|percent|pc)\\b)?`, "gi");

/**
 * A number in words, with the precision its last scale word shows: "twenty million" to the nearest
 * million, "nineteen point eight five million" to the nearest ten thousand, "sixty two percent".
 */
function wordFigure(raw: string): Figure | null {
  const percent = /(?:per\s?cent|percent|pc)$/i.test(raw);
  let total = 0;
  let current = 0;
  let precision = 1;
  // The digits said after "point", one word each, until a scale word or the end.
  let decimals: string | null = null;
  const fraction = () => (decimals ? Number(`0.${decimals}`) : 0);
  for (const w of raw.toLowerCase().replace(/(?:per\s?cent|percent|pc)$/, "").split(/[\s-]+/).filter((x) => x && x !== "and")) {
    if (w === "point") {
      decimals = "";
    } else if (decimals !== null && w in SMALL && SMALL[w]! < 10) {
      decimals += String(SMALL[w]);
    } else if (decimals !== null && w in BIG) {
      total += (current + fraction()) * BIG[w]!;
      precision = 10 ** -decimals.length * BIG[w]!;
      current = 0;
      decimals = null;
    } else if (decimals !== null) {
      break;
    } else if (w in SMALL) {
      current += SMALL[w]!;
      precision = 1;
    } else if (w === "hundred") {
      current = (current || 1) * 100;
      precision = 100;
    } else if (w in BIG) {
      total += (current || 1) * BIG[w]!;
      current = 0;
      precision = BIG[w]!;
    }
  }
  if (decimals !== null) {
    current += fraction();
    precision = 10 ** -decimals.length;
  }
  const value = total + current;
  return value > 0 ? { value, precision, currency: null, percent } : null;
}

/** Every figure in some words: digits as the figure rule reads them (never a year or a date), and numbers in words. */
function figuresIn(text: string): Figure[] {
  const out: Figure[] = [];
  let rest = text;
  for (const s of figureSpans(text, true)) {
    const f = figureOf(text.slice(s.at, s.end));
    if (f) out.push(f);
    // A scale word that belongs to a figure in digits ("2 million") is no figure of its own.
    rest = rest.slice(0, s.at) + " ".repeat(s.end - s.at) + rest.slice(s.end);
  }
  for (const m of rest.matchAll(WORDS)) {
    const f = wordFigure(m[0]);
    if (f) out.push(f);
  }
  return out;
}

const sameCurrency = (shown: string | null, cap: string | null) => shown === null || (shown === "$" ? cap !== null && /^(?:USD|CAD|AUD|NZD|SGD)$/.test(cap) : shown === cap);
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function textMatches(f: Figure, c: CapValue): boolean {
  if (f.percent || f.value <= 0) return false;
  if (c.meaning === "capFmvPerShare") return f.currency !== null && sameCurrency(f.currency, c.currency) && near(f.value, c.value);
  if (c.money ? !sameCurrency(f.currency, c.currency) : f.currency !== null) return false;
  return near(Math.round(c.value / f.precision) * f.precision, f.value);
}

function valueMatches(v: { value: number; unit?: string; currency?: string | null }, c: CapValue): boolean {
  if (v.unit === "percent" || !near(v.value, c.value)) return false;
  if (c.money) return v.unit !== "count" && sameCurrency(v.currency ?? null, c.currency);
  return v.unit !== "money";
}

const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

/** The words for a matched figure. No dashes, never the figure. */
export function capTableWords(meaning: MeaningKey, connector: string): string {
  return `That's your ${lower(MEANINGS[meaning].name)} from ${connector}. Cap table figures stay out of decks, updates, FAQ answers and room answers.`;
}

/**
 * Where a write would put one of the brand's cap figures, if anywhere: one issue for each place,
 * naming the kind of figure. `before` is what was there before the write, whose figures never
 * block. Empty when nothing matches, no connection gives a cap table, or it couldn't be read.
 */
export async function capTableIssues(ctx: TenantContext, write: { places: readonly CapPlace[]; before?: readonly CapPlace[] }, deps: CapMatchDeps = {}): Promise<CapTableIssue[]> {
  const places = write.places.filter((p) => p.text?.trim() || p.values?.some((v) => typeof v.value === "number"));
  if (!places.length) return [];
  const caps = await capValues(ctx, deps);
  if (!caps.length) return [];
  const had: number[] = [];
  for (const p of write.before ?? []) {
    if (p.text) had.push(...figuresIn(p.text).map((f) => f.value));
    for (const v of p.values ?? []) if (typeof v.value === "number") had.push(v.value);
  }
  const isNew = (value: number) => !had.some((h) => near(h, value));
  const issues: CapTableIssue[] = [];
  for (const p of places) {
    const hit =
      (p.text ? figuresIn(p.text).filter((f) => isNew(f.value)).flatMap((f) => caps.filter((c) => textMatches(f, c))) : [])[0] ??
      (p.values ?? []).flatMap((v) => (typeof v.value === "number" && isNew(v.value) ? caps.filter((c) => valueMatches({ ...v, value: v.value! }, c)) : []))[0];
    if (hit) issues.push({ where: p.where, meaning: hit.meaning, words: capTableWords(hit.meaning, hit.connector) });
  }
  return issues;
}

/** Issues as lines for a refusal: "slides.3.headline: That's your ...". */
export const capTableIssueLines = (issues: readonly CapTableIssue[]): string[] => issues.map((i) => `${i.where}: ${i.words}`);
