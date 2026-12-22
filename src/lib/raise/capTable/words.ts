import {
  accountUnconfirmedMessage,
  CONNECTOR_ERRORS,
  connectorMessage,
  roleRefusedMessage,
  signedInAccountGoneMessage,
  signedInAccountNeededMessage,
  signerPicksMessage,
  signInAgainMessage,
} from "@/lib/connectors/messages";
import { formatMoney, formatNumber } from "@/lib/raise/docs/text";
import { CURRENCIES, type Currency } from "@/lib/raise/docs/types";
import type { CapRound, CapTable, CapTablePart, CapTableWhy } from "./read";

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
  const code = codeOf(currency);
  if (code && isCurrency(code)) return formatMoney(n, code);
  return code ? `${code} ${formatNumber(n)}` : formatNumber(n);
}

/** A currency the tool names, as a three letter code, or null for anything else: never printed as the tool sent it. */
function codeOf(currency: string | null): string | null {
  const code = currency?.trim().toUpperCase() ?? "";
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

const count = (n: number) => formatNumber(n);
/**
 * " in USD": the currency a round's cash raised is in. The tool can list a round's cash in more than
 * one currency, and the first only is read, so the amount names its currency and is never the
 * round's total.
 */
const inCurrency = (currency: string | null) => {
  const code = codeOf(currency);
  return code ? ` in ${code}` : "";
};
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

/**
 * The longest notice a chat card shows whole (its UNCHECKED_MAX): a notice that would run past it with
 * the tool's name leaves the name out, so the card never cuts a sentence short.
 */
export const CAP_NOTICE_MAX = 240;
const fitted = (say: (tool: string) => string) => (tool: string): string => {
  const named = say(tool);
  return named.length <= CAP_NOTICE_MAX ? named : say("");
};

export const CAP_TABLE_COPY = {
  /** No connection gives the cap table and feeds planning. */
  none: "No cap table connected that members and Vizzy may both read. Connect your cap table tool in Settings › Connections, then tick both on Connected, to see its totals here.",
  /** Our own limit, or the connection's, a minute's or an hour's: which, and so when, isn't known. */
  busy: "Your cap table has been read many times recently, so it wasn't read again just now. Open this again later.",
  failed: (tool: string) => `${tool || "Your cap table tool"} couldn't be read just now. Open this again later.`,
  /** The connection isn't given to members and Vizzy, so a person can't read it here. */
  noReadGrant: (tool: string) => `Your ${tool || "cap table"} connection isn't given to members and Vizzy. An admin can tick both on its row on Settings › Connections › Connected.`,
  /** The tool is turned off on this copy of YouGrow. */
  connectorOff: (tool: string) => `${tool || "Your cap table tool"} is turned off on this copy of YouGrow, so it can't be read. Ask whoever runs it.`,
  /** When a pause the tool's own limit set ends, when known. */
  openAgainIn: (minutes: number) => (minutes <= 1 ? "Open this again in a minute." : `Open this again in about ${minutes} minutes.`),
  /** A save that stopped waiting for the read: the answers were checked without it. */
  late: "The cap table took too long to read, so these answers were checked without it.",
  /**
   * A save of an application that couldn't read the cap table whole, for whatever reason: shown with
   * Saved on the page, on Vizzy's card and in its result (capNotice) for Vizzy to say. It speaks of
   * the name too, since a save can change it. Never longer than the card shows (CAP_NOTICE_MAX).
   */
  saveNotice: fitted((tool) =>
    `We couldn't read all of ${tool ? `your cap table in ${tool}` : "your cap table"}, so some numbers weren't checked. An answer or a name with a number stays out of brand search until you change it while ${tool || "your cap table tool"} can be read. Check any figures before you share them.`),
  /** The same for a new application whose name has a number that could be one of the cap table's figures. */
  nameNotice: fitted((tool) =>
    `We couldn't read all of ${tool ? `your cap table in ${tool}` : "your cap table"}, so this application's name stays out of brand search while it has a number that could be one of its figures. Change the name while ${tool || "your cap table tool"} can be read to have it checked again.`),
  /**
   * The same three for a cause that lasts until someone acts on it (a sign in that ended, a company or
   * a list the login can't see, members and Vizzy not both ticked, amounts with no currency, a round's
   * cash in more than one entry, figures in a form YouGrow can't read, more rows than it reads at once):
   * the list's own line says what to do and who can, so these point to it rather than "just now".
   */
  saveLastingNotice: fitted((tool) =>
    `Some of ${tool ? `your cap table in ${tool}` : "your cap table"} can't be read until the reason under From your cap table changes, so some numbers weren't checked and an answer or a name with a number stays out of brand search. Check any figures before you share them.`),
  nameLastingNotice: fitted((tool) =>
    `Some of ${tool ? `your cap table in ${tool}` : "your cap table"} can't be read until the reason under From your cap table changes, so this application's name stays out of brand search while it has a number that could be one of its figures.`),
  readLastingNotice: fitted((tool) =>
    `Some of ${tool ? `your cap table in ${tool}` : "your cap table"} can't be read until the reason under From your cap table changes, so some numbers in these answers weren't checked against it. Check any figures before you share them.`),
  /** Vizzy's read of an application that couldn't read the cap table whole: in its result (capNotice), for Vizzy to say. */
  readNotice: fitted((tool) =>
    `We couldn't read all of ${tool ? `your cap table in ${tool}` : "your cap table"} just now, so some numbers in these answers weren't checked against it. Check any figures before you share them.`),
  /**
   * A member's read through Vizzy of a brand with a cap table connection, which never reads it: only that
   * this read wasn't checked, since opening the application may not check them either (a connection not
   * given to members and Vizzy, or no company chosen).
   */
  memberReadNotice: "The numbers in these answers weren't checked against your cap table in this chat. Check any figures before you share them.",
  /** A read that gave some lists but not all, for a reason that passes: what is listed was read, the rest couldn't be just now. */
  partial: (tool: string) => `Some of ${tool || "your cap table"} couldn't be read just now, so a figure that isn't listed here couldn't be checked against it.`,
  /** The same, for a reason that lasts until someone acts on it (`why`, its own words): every save until then is checked with what is listed. */
  partialUntil: (tool: string, why: string) => `${why} Until then, some of ${tool || "your cap table"} isn't listed here, and a figure that isn't listed can't be checked against it.`,
  /** The tool gave some money with no currency, which the connectors leave out (capUnpriced): it isn't listed, and no sum of rounds is given. */
  unpriced: (tool: string) => `${tool || "Your cap table tool"} gives some amounts with no currency, which YouGrow leaves out, so a figure that isn't listed here can't be checked against it.`,
  /** The same in the Room, after its rounds: the money left out is never shown, and no older round's post money stands in for it. */
  unpricedRoom: (tool: string) => `${tool || "Your cap table tool"} gives some amounts with no currency, such as a round's cash or post money, and YouGrow leaves those out.`,
  /** A round lists its cash raised in more than one entry: only the first is read, so no sum of rounds is given. */
  split: (tool: string) =>
    `${tool || "Your cap table tool"} lists some rounds' cash raised in more than one entry, and YouGrow reads only the first, so a figure that isn't listed here can't be checked against it.`,
  /** A list in a shape the connector doesn't read, whole or for one of its numbers (unreadShape, unreadMeasures): what isn't read isn't listed. */
  shape: (tool: string) => `${tool || "Your cap table tool"} gave some figures in a form YouGrow can't read, so a figure that isn't listed here can't be checked against it. Whoever runs your copy of YouGrow can look into it.`,
  /** A list with more rows than one read takes: the rest aren't listed. */
  cut: (tool: string) => `${tool || "Your cap table tool"} gave more rows than YouGrow reads at once, so a figure that isn't listed here can't be checked against it. Whoever runs your copy of YouGrow can look into it.`,
  /** The Room tab's ask for the cap table got no answer (a 500 or the network): said under the Cap table item, never silence. */
  roomLost: "Your cap table couldn't be read just now. Open the Room tab again later.",
  /** The same three in the Room, after the item's figures: what YouGrow left out, never silently. */
  shapeRoom: (tool: string) => `${tool || "Your cap table tool"} gave some figures in a form YouGrow can't read, and YouGrow leaves those out.`,
  cutRoom: (tool: string) => `${tool || "Your cap table tool"} gave more rows than YouGrow reads at once, and YouGrow leaves the rest out.`,
  splitRoom: (tool: string) => `${tool || "Your cap table tool"} lists some rounds' cash raised in more than one entry, and YouGrow shows only the first.`,
  from: (tool: string) => `From ${tool || "your cap table tool"}`,
  addExport: (tool: string) => `Add ${tool ? `${tool}'s` : "its"} export as the file.`,
  /** The label on each figure offered to an application answer. */
  asOf: (tool: string, day: string) => `from ${tool || "your cap table tool"}, as of ${capAsOf(day)}`,
} as const;

/**
 * What a refusal says, in the connectors' own words wherever they have them: the tool's role, a
 * sign in to do again, a sign in that can't see the company picked any more or a company the tool
 * didn't name (`noun`, the tool's word for it), a person's pause, the tool slowing YouGrow down (with
 * how long is left, `minutes`, when known), a lasting failure's own words (`code`), our own limit, or
 * a failure that may pass. Only a passing failure says to try again.
 */
export function capWhyWords(why: CapTableWhy, tool: string, noun = "account", more: { code?: string; minutes?: number } = {}): string {
  if (why === "role_refused") return roleRefusedMessage(tool || "cap table tool");
  if (why === "signin_again") return signInAgainMessage(tool || "Your cap table tool");
  if (why === "account_refused") return signedInAccountGoneMessage(tool || "your cap table tool", noun);
  if (why === "account_unconfirmed") return accountUnconfirmedMessage(tool || "Your cap table tool", noun);
  if (why === "paused") return CONNECTOR_ERRORS.paused;
  if (why === "no_read_grant") return CAP_TABLE_COPY.noReadGrant(tool);
  if (why === "connector_off") return CAP_TABLE_COPY.connectorOff(tool);
  if (why === "lasting") return connectorMessage(more.code, { name: tool || "Your cap table tool", chat: false });
  if (why === "slowed") return more.minutes ? `${CONNECTOR_ERRORS.rate_limited} ${CAP_TABLE_COPY.openAgainIn(more.minutes)}` : CONNECTOR_ERRORS.rate_limited;
  if (why === "busy") return CAP_TABLE_COPY.busy;
  return CAP_TABLE_COPY.failed(tool);
}

/** A tool signed in with no company chosen yet, in the connectors' own words: "Choose which company this connection reads first. Only the person who signed in to <tool> can choose the company." */
export function capUnpickedWords(tool: string, noun: string): string {
  return `${signedInAccountNeededMessage(noun)} ${signerPicksMessage(tool || "your cap table tool", noun)}`;
}

const KIND_WORDS = { priced: "Priced round", convertible: "SAFEs or notes" } as const;

/** A round by its kind and the day it closed, never a name: "Priced round, 3 Mar 2026". */
export function capRoundWords(r: Pick<CapRound, "kind" | "closed">): string {
  const day = capDay(r.closed);
  const kind = r.kind ? KIND_WORDS[r.kind] : "Latest round";
  return day ? `${kind}, ${day}` : kind;
}

/** The same round inside a sentence: "the priced round of 3 Mar 2026". */
const roundIn = (r: Pick<CapRound, "kind" | "closed">) => {
  const day = capDay(r.closed);
  const kind = r.kind ? KIND_WORDS[r.kind].replace(/^Priced/, "priced") : "latest round";
  return `the ${kind}${day ? ` of ${day}` : ""}`;
};

/** The data room's starter items that show the cap table, each with the parts its line reads. */
export const CAP_TABLE_ITEMS = {
  cap_table: ["totals", "classes"],
  option_pool: ["pool"],
  earlier_rounds: ["rounds", "values", "convertibles"],
} as const satisfies Record<string, readonly CapTablePart[]>;
export type CapTableItem = keyof typeof CAP_TABLE_ITEMS;

/** One line under each of the three items, for the team only; items with nothing to say are left out. */
export type CapTableItemLines = Partial<Record<CapTableItem, string>>;

/**
 * What a cap table that gave no figures says, and whether asking again soon may help (`again`): only
 * after a passing failure. Null when there is nothing to say (the switch off, or figures read). Pure.
 */
export function capTableStateWords(t: CapTable): { line: string; again: boolean } | null {
  if (t.state === "off" || t.state === "read") return null;
  if (t.state === "busy") return { line: CAP_TABLE_COPY.busy, again: false };
  if (t.state === "none") return { line: CAP_TABLE_COPY.none, again: false };
  if (t.state === "unpicked") return { line: capUnpickedWords(t.connector, t.noun), again: false };
  return { line: capWhyWords(t.why, t.connector, t.noun, { code: t.code, minutes: t.minutes }), again: t.why === "failed" };
}

/** The cap table's lines under the data room's items. Pure. */
export function capTableItemLines(t: CapTable): CapTableItemLines {
  const said = capTableStateWords(t);
  if (t.state !== "read") return said ? { cap_table: said.line } : {};
  const f = t.figures;
  const from = CAP_TABLE_COPY.from(t.connector);
  const out: CapTableItemLines = {};
  const refusal = (item: CapTableItem) => {
    const why = CAP_TABLE_ITEMS[item].map((p) => t.refused[p]).find(Boolean);
    return why ? capWhyWords(why, t.connector) : null;
  };

  const capParts = [f.fullyDiluted !== null ? `${count(f.fullyDiluted)} fully diluted` : null, f.shareClasses ? plural(f.shareClasses, "share class", "share classes") : null].filter(Boolean);
  out.cap_table = capParts.length ? `${from}: ${capParts.join(", ")}. ${CAP_TABLE_COPY.addExport(t.connector)}` : (refusal("cap_table") ?? undefined);

  const pool = f.pool;
  const poolParts = pool ? [pool.reserved !== null ? `${count(pool.reserved)} reserved` : null, pool.available !== null ? `${count(pool.available)} left` : null].filter(Boolean) : [];
  out.option_pool = poolParts.length ? `${from}: ${poolParts.join(", ")}.` : (refusal("option_pool") ?? undefined);

  const r = f.latestRound;
  const v = f.valuation;
  // The valuation joins the latest round when it is that round's; else it has its own sentence.
  const sameRound = !!r && !!v && r.kind === "priced" && r.closed === v.closed;
  const postMoney = v ? `${capMoney(v.postMoney, v.currency)} post money` : null;
  const roundWords = r ? [capRoundWords(r), r.cashRaised !== null ? `${capMoney(r.cashRaised, r.currency)} raised${inCurrency(r.currency)}` : null, sameRound ? postMoney : null].filter(Boolean).join(", ") : null;
  const valueWords = v && !sameRound ? `${capRoundWords({ kind: "priced", closed: v.closed })}, ${postMoney}` : null;
  const c = f.convertibles;
  const convWords = c
    ? [c.safes !== null ? plural(c.safes, "SAFE", "SAFEs") : null, c.invested !== null ? `${capMoney(c.invested, c.currency)} in SAFEs and notes` : null].filter(Boolean).join(", ")
    : "";
  const unpriced = t.unpriced ? CAP_TABLE_COPY.unpricedRoom(t.connector) : null;
  const roundsLine = [roundWords ? `${roundWords}.` : null, valueWords ? `${valueWords}.` : null, convWords ? `${convWords.charAt(0).toUpperCase()}${convWords.slice(1)}.` : null].filter(Boolean).join(" ");
  // The figures read, then the money left out for having no currency. With no figures, a refusal's
  // line (such as the tool's role, which lasts until someone changes it) comes before that sentence.
  const unpricedLine = unpriced ? `${from}: ${unpriced}` : undefined;
  out.earlier_rounds = roundsLine ? `${from}: ${[roundsLine, unpriced].filter(Boolean).join(" ")}` : (refusal("earlier_rounds") ?? unpricedLine);

  // What YouGrow left out of an item says so after its figures, never silently: a list cut short or
  // in a form the connector can't read, and a round whose cash raised is in more than one entry.
  for (const item of Object.keys(CAP_TABLE_ITEMS) as CapTableItem[]) {
    const kinds = new Set(CAP_TABLE_ITEMS[item].map((p) => t.missing?.[p]));
    const left = [
      kinds.has("shape") ? CAP_TABLE_COPY.shapeRoom(t.connector) : null,
      kinds.has("cut") ? CAP_TABLE_COPY.cutRoom(t.connector) : null,
      item === "earlier_rounds" && t.split ? CAP_TABLE_COPY.splitRoom(t.connector) : null,
    ].filter(Boolean);
    if (left.length) out[item] = out[item] ? `${out[item]} ${left.join(" ")}` : `${from}: ${left.join(" ")}`;
  }

  for (const k of Object.keys(out) as CapTableItem[]) if (!out[k]) delete out[k];
  return out;
}

/** One figure offered to an application: its line, the figure exactly as the line shows it, and its value. */
export interface CapOffered {
  /** "Name: display (from <tool>, as of 16 Dec)". */
  line: string;
  /** The figure as the line prints it ("$1,500,000", "CHF 1,500,000", "4"), so a copy of it is always known. */
  shown: string;
  value: number;
  /** Its currency when it is money, as a three letter code, else null. */
  currency: string | null;
  money: boolean;
}

/**
 * The cap table's figures offered to an application, once for the whole application, each with
 * the figure as its line shows it. Empty unless the cap table was read. Pure.
 */
export function capTableOffered(t: CapTable): CapOffered[] {
  if (t.state !== "read") return [];
  const f = t.figures;
  const label = ` (${CAP_TABLE_COPY.asOf(t.connector, t.asOf)})`;
  const out: CapOffered[] = [];
  const countOf = (name: string, n: number) => out.push({ line: `${name}: ${count(n)}${label}`, shown: count(n), value: n, currency: null, money: false });
  const moneyOf = (name: string, n: number, currency: string | null) =>
    out.push({ line: `${name}: ${capMoney(n, currency)}${label}`, shown: capMoney(n, currency), value: n, currency: codeOf(currency), money: true });
  if (f.fullyDiluted !== null) countOf("Fully diluted shares", f.fullyDiluted);
  if (f.shareClasses) countOf("Share classes", f.shareClasses);
  if (f.pool?.reserved != null) countOf("Option pool reserved", f.pool.reserved);
  if (f.pool?.available != null) countOf("Option pool left", f.pool.available);
  const r = f.latestRound;
  if (r?.cashRaised != null) moneyOf(`Cash raised${inCurrency(r.currency)} in ${roundIn(r)}`, r.cashRaised, r.currency);
  const sum = f.raisedToDate;
  if (sum) moneyOf(`Raised to date${inCurrency(sum.currency)}, the sum of the ${count(sum.rounds)} rounds read`, sum.total, sum.currency);
  const v = f.valuation;
  if (v) moneyOf(`Post money valuation after ${roundIn({ kind: "priced", closed: v.closed })}`, v.postMoney, v.currency);
  if (f.rounds) countOf("Rounds and blocks on the cap table", f.rounds);
  const c = f.convertibles;
  if (c?.invested != null) moneyOf("Invested in SAFEs and notes", c.invested, c.currency);
  if (c?.safes != null) countOf("SAFEs", c.safes);
  if (c?.notesOutstanding != null) moneyOf("Notes outstanding", c.notesOutstanding, c.currency);
  return out;
}

/** The lines of capTableOffered. Pure. */
export function capTableFigureLines(t: CapTable): string[] {
  return capTableOffered(t).map((o) => o.line);
}
