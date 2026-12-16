import { roleRefusedMessage, signInAgainMessage } from "@/lib/connectors/messages";
import { formatMoney, formatNumber } from "@/lib/raise/docs/text";
import { CURRENCIES, type Currency } from "@/lib/raise/docs/types";
import type { CapTable, CapTablePart, CapTableWhy } from "./read";

/**
 * What the cap table says in the Raise kit, in the team's words. The tool's name comes from the
 * connection, never from here. Lines show only on the team's own Room tab and application pages:
 * never on a deck, an update, Ask the room or anything an investor opens. Pure.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "3 Mar 2026" from a day, empty when it doesn't read. */
export function capDay(day: string | null): string {
  const m = day ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (!m) return "";
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : "";
}

/** "16 Dec", the day the figures are as of, from a day. */
export function capAsOf(day: string): string {
  return capDay(day).replace(/ \d{4}$/, "");
}

const isCurrency = (c: string): c is Currency => (CURRENCIES as readonly string[]).includes(c);

/** An amount in the currency the tool names: "$500,000", "€2,000,000", "CHF 750,000" outside the kit's own currencies. */
export function capMoney(n: number, currency: string | null): string {
  const code = currency?.toUpperCase() ?? null;
  if (code && isCurrency(code)) return formatMoney(n, code);
  return code && /^[A-Z]{3}$/.test(code) ? `${code} ${formatNumber(n)}` : formatNumber(n);
}

const count = (n: number) => formatNumber(n);
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

export const CAP_TABLE_WORDS = {
  /** No connection gives the cap table and feeds planning. */
  none: "No cap table connected that members and Vizzy may both read. Connect your cap table tool in Settings › Connections, then tick both on Connected, to see its totals here.",
  busy: "The cap table was read a moment ago. Open this again in a minute to read it again.",
  failed: (tool: string) => `${tool || "Your cap table tool"} couldn't be read just now. Open this again later.`,
  from: (tool: string) => `From ${tool || "your cap table tool"}`,
  addExport: (tool: string) => `Add ${tool ? `${tool}'s` : "its"} export as the file.`,
  /** The label on each figure offered to an application answer. */
  asOf: (tool: string, day: string) => `from ${tool || "your cap table tool"}, as of ${capAsOf(day)}`,
} as const;

/** What a refusal says: the tool's role, a sign in to do again, or anything else. */
export function capWhyWords(why: CapTableWhy, tool: string): string {
  if (why === "role_refused") return roleRefusedMessage(tool || "cap table tool");
  if (why === "signin_again") return signInAgainMessage(tool || "Your cap table tool");
  return CAP_TABLE_WORDS.failed(tool);
}

/** The data room's starter items that show the cap table, each with the parts its line reads. */
export const CAP_TABLE_ITEMS = {
  cap_table: ["totals", "classes"],
  option_pool: ["pool"],
  earlier_rounds: ["rounds", "values", "convertibles"],
} as const satisfies Record<string, readonly CapTablePart[]>;
export type CapTableItem = keyof typeof CAP_TABLE_ITEMS;

/** One line under each of the three items, for the team only; items with nothing to say are left out. */
export type CapTableLines = Partial<Record<CapTableItem, string>>;

/** The cap table's lines under the data room's items. Pure. */
export function capTableLines(t: CapTable): CapTableLines {
  if (t.state === "off") return {};
  if (t.state === "busy") return { cap_table: CAP_TABLE_WORDS.busy };
  if (t.state === "none") return { cap_table: CAP_TABLE_WORDS.none };
  if (t.state === "unread") return { cap_table: capWhyWords(t.why, t.connector) };
  const f = t.figures;
  const from = CAP_TABLE_WORDS.from(t.connector);
  const out: CapTableLines = {};
  const refusal = (item: CapTableItem) => {
    const why = CAP_TABLE_ITEMS[item].map((p) => t.refused[p]).find(Boolean);
    return why ? capWhyWords(why, t.connector) : null;
  };

  const capParts = [f.fullyDiluted !== null ? `${count(f.fullyDiluted)} fully diluted` : null, f.shareClasses ? plural(f.shareClasses, "share class", "share classes") : null].filter(Boolean);
  out.cap_table = capParts.length ? `${from}: ${capParts.join(", ")}. ${CAP_TABLE_WORDS.addExport(t.connector)}` : (refusal("cap_table") ?? undefined);

  const pool = f.pool;
  const poolParts = pool ? [pool.reserved !== null ? `${count(pool.reserved)} reserved` : null, pool.available !== null ? `${count(pool.available)} left` : null].filter(Boolean) : [];
  out.option_pool = poolParts.length ? `${from}: ${poolParts.join(", ")}.` : (refusal("option_pool") ?? undefined);

  const r = f.latestRound;
  const roundWords = r
    ? [
        r.name ?? "The latest round",
        r.cashRaised !== null ? `${capMoney(r.cashRaised, r.currency)} raised` : null,
        r.postMoney !== null ? `${capMoney(r.postMoney, r.postMoneyCurrency)} post money` : null,
        r.closed ? `closed ${capDay(r.closed)}` : null,
      ]
        .filter(Boolean)
        .join(", ")
    : null;
  const c = f.convertibles;
  const convWords = c
    ? [c.safes !== null ? plural(c.safes, "SAFE", "SAFEs") : null, c.invested !== null ? `${capMoney(c.invested, c.currency)} in SAFEs and notes` : null].filter(Boolean).join(", ")
    : "";
  const roundsLine = [roundWords ? `${roundWords}.` : null, convWords ? `${convWords.charAt(0).toUpperCase()}${convWords.slice(1)}.` : null].filter(Boolean).join(" ");
  out.earlier_rounds = roundsLine ? `${from}: ${roundsLine}` : (refusal("earlier_rounds") ?? undefined);

  for (const k of Object.keys(out) as CapTableItem[]) if (!out[k]) delete out[k];
  return out;
}

/**
 * The figures an application answer may use from the cap table, as "Name: display (from Carta, as
 * of 16 Dec)", for the answers that ask about rounds, money raised or valuation only (asksAboutMoney).
 * Empty unless the cap table was read. Pure.
 */
export function capTableFigureLines(t: CapTable): string[] {
  if (t.state !== "read") return [];
  const f = t.figures;
  const label = ` (${CAP_TABLE_WORDS.asOf(t.connector, t.asOf)})`;
  const out: string[] = [];
  if (f.fullyDiluted !== null) out.push(`Fully diluted shares: ${count(f.fullyDiluted)}`);
  if (f.shareClasses) out.push(`Share classes: ${count(f.shareClasses)}`);
  if (f.pool?.reserved != null) out.push(`Option pool reserved: ${count(f.pool.reserved)}`);
  if (f.pool?.available != null) out.push(`Option pool left: ${count(f.pool.available)}`);
  const r = f.latestRound;
  if (r) {
    const name = r.name ?? "the latest round";
    if (r.cashRaised !== null) out.push(`Cash raised in ${name}: ${capMoney(r.cashRaised, r.currency)}${r.closed ? `, closed ${capDay(r.closed)}` : ""}`);
    if (r.postMoney !== null) out.push(`Post money valuation after ${name}: ${capMoney(r.postMoney, r.postMoneyCurrency)}`);
  }
  if (f.rounds) out.push(`Rounds and blocks on the cap table: ${count(f.rounds)}`);
  const c = f.convertibles;
  if (c?.invested != null) out.push(`Invested in SAFEs and notes: ${capMoney(c.invested, c.currency)}`);
  if (c?.safes != null) out.push(`SAFEs: ${count(c.safes)}`);
  if (c?.notesOutstanding != null) out.push(`Notes outstanding: ${capMoney(c.notesOutstanding, c.currency)}`);
  return out.map((l) => `${l}${label}`);
}
