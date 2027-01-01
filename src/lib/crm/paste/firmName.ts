import { registrableDomain } from "@/lib/domains/registrableDomain";

/**
 * Paste keeps everything: whether a column under a heading such as Investor, Angel group or Name
 * holds the firms' names, judged row by row by the web address beside each and by who is on the row.
 * Pure, no AI, and the same for every brand. A heading alone can't say: an Investor column can hold a
 * person, a yes or the firm, and Name is usually a person's.
 */

/** Words an address or a set of initials leaves out. */
const SMALL_WORDS = new Set(["the", "and", "of", "for", "in"]);

/** An email address or a link, which is nobody's name. */
const ADDRESS = /^\S+@\S+\.\S+$|:\/\/|^www\./i;

/** Where a name ends when more is put after it: a bracket, a comma, a dash, a slash or an at. */
const THEN = /[(,/|@]|\s[-\u2013\u2014]\s|\sat\s/i;

/** What a firm's name ends in on paper, which is no part of what it is called: Ltd, LLP. */
const ON_PAPER = /[\s,]+(ltd|limited|llp|llc|lp|plc|inc|incorporated|corp|corporation|gmbh)\.?\s*$/i;
export const calledShort = (name: string): string => name.replace(ON_PAPER, "");

/** Letters no accent comes off, as addresses write them. */
const WHOLE_LETTERS: Readonly<Record<string, string>> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
/** And those German and Nordic addresses may spell out: Müller at mueller.com, and at muller.com. */
const SPELLED_OUT: Readonly<Record<string, string>> = { ä: "ae", ö: "oe", ü: "ue", ø: "oe", å: "aa" };

/** A name's words, in any script: lower case, accents off or spelled out, "&" and "@" read out, and no The before them. */
function wordsOf(name: string, spelledOut: boolean): string[] {
  const letters = name.normalize("NFC").toLowerCase();
  const words = (spelledOut ? letters.replace(/[äöüøå]/g, (x) => SPELLED_OUT[x]!) : letters)
    .replace(/[ßæœøłđðþı]/g, (x) => WHOLE_LETTERS[x]!)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "")
    .replace(/[&+]/g, " and ")
    .replace(/@/g, " at ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return words[0] === "the" ? words.slice(1) : words;
}

/** The surest answer over both ways to write a name's letters. */
const surest = <T extends number>(judge: (words: (name: string) => string[]) => T): T => {
  const [a, b] = [false, true].map((spelledOut) => judge((name) => wordsOf(name, spelledOut))) as [T, T];
  return a > b ? a : b;
};

/** A web address's own name: harbour-row for www.harbour-row.co.uk. */
const labelOf = (site: string) => registrableDomain(site)?.split(".")[0] ?? "";

/** Whether an address is two or more of a name's words and nothing else, in any order and with or without a plural s. */
function madeOf(address: string, name: readonly string[]): boolean {
  const words = name.slice(0, 8).map((w) => [...new Set([w, `${w}s`, w.replace(/s$/, "")])].filter(Boolean));
  // Read up to here with these words used, each as often as the name has it: looked at once, so a name of many short words stays quick.
  const seen = new Set<number>();
  const read = (at: number, used: number): boolean => {
    if (at === address.length) return (used & (used - 1)) !== 0;
    const state = at * 256 + used;
    if (seen.has(state)) return false;
    seen.add(state);
    return words.some((forms, i) => !(used & (1 << i)) && forms.some((w) => address.startsWith(w, at) && read(at + w.length, used | (1 << i))));
  };
  return read(0, 0);
}

/**
 * How well a name fits a web address.
 *
 * - 4: the address is the name: harbourrow.com for Harbour Row.
 * - 3: it is two or more of its words and nothing else (harbourrow.com for Harbour Row Capital), or its
 *   initials, three or more (nvp.com).
 * - 2: it has all of the name in it (joinharbourrow.com), or is its first word (acme.com for Acme
 *   Ventures).
 * - 1: it may be. It starts with the name's first word (harbourcap.com), or has that or its first two
 *   inside (redkitevc.com for Red Kite Ventures), or is a later word of it, or two initials. So does the
 *   address of many a firm someone works at: Mark Example at marketinghub.com.
 * - 0: it isn't. A short word found inside a longer address is never enough, and an address's ending
 *   never counts. Nor does what comes after a name by itself: harbourrow.com in Jo Example (Harbour Row).
 *
 * With Ltd or LLP at its end a name fits as it does without: nvp.com for North Vale Partners LLP.
 */
export function siteFit(name: string, site: string): 0 | 1 | 2 | 3 | 4 {
  const label = labelOf(site);
  const written = label.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!written || ADDRESS.test(name.trim())) return 0;
  const fit = (address: string, words: readonly string[]): 0 | 1 | 2 | 3 | 4 => {
    if (!address || !words.length) return 0;
    const first = words[0]!;
    const whole = words.join("");
    const initials = [words, words.filter((w) => !SMALL_WORDS.has(w))].map((ws) => ws.map((w) => w[0]).join(""));
    if (address === whole) return 4;
    if (madeOf(address, words) || initials.some((x) => x.length >= 3 && [address, ...label.split("-")].includes(x))) return 3;
    if (address === first || (words.length >= 2 && whole.length >= 5 && address.includes(whole))) return 2;
    if (words.includes(address) || initials.some((x) => x.length === 2 && x === address)) return 1;
    const openings = [first, words.slice(0, 2).join("")];
    return (first.length >= 4 && address.startsWith(first)) || openings.some((x) => x.length >= 5 && address.includes(x)) ? 1 : 0;
  };
  // The Barn is at thebarn.com, or at barn.com.
  const addresses = /^the\b/i.test(name.trim()) ? [written, written.replace(/^the/, "")] : [written];
  const best = (part: string) => surest((words) => Math.max(...addresses.flatMap((a) => [part, calledShort(part)].map((p) => fit(a, words(p).slice(0, 12))))) as 0 | 1 | 2 | 3 | 4);
  const whole = best(name);
  const end = name.search(THEN);
  return end > 0 && best(name.slice(end)) >= whole ? best(name.slice(0, end)) : whole;
}

/** One value of a column that could be the firms' names, with what its row says. */
export interface NameCell {
  row: number;
  value: string;
  /** The web address on its row. */
  domain: string | null;
  /** What other columns call the person on its row (a Name only when someone is there whom no other column names), and their own email address and LinkedIn handle. */
  first: string | null;
  last: string | null;
  full: string | null;
  email: string | null;
  handle: string | null;
  /** A job title is on its row. */
  titled: boolean;
  /** Someone is on its row whom no other column names: a way to reach them, or a job title. */
  unnamed: boolean;
}

export interface NameColumn {
  column: number;
  /** Its heading is only Name, which could be anybody's: a person's, or a thing's (a campaign or a grant) where another says whose it is. */
  plain?: boolean;
  cells: readonly NameCell[];
  /** What it says where a Company column names the firm: only for how many of its names fit. */
  done?: readonly NameCell[];
}

export interface FirmNames {
  /** Each row whose firm is named, and the columns that name it, the one it takes first: null when they only name a thing of the firm's. */
  rows: ReadonlyMap<number, readonly (number | null)[]>;
  /** Those columns, each with a name that fits its web address when it has one, for the card. */
  examples: ReadonlyMap<number, string>;
  /** The rows are the firms' campaigns, grants or the like, as another heading says whose each one is. */
  things: boolean;
}

/** Whether two words are one, or one is short for the other: Jo and Joanna, J and Jo. */
const akin = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/** Whether each of some words is among others, in their order, long or short. */
function within(words: readonly string[], others: readonly string[]): boolean {
  let at = 0;
  return words.every((w) => {
    while (at < others.length && !akin(w, others[at]!)) at += 1;
    return (at += 1) <= others.length;
  });
}

/**
 * How surely a value is someone's whole name. 2: the same words, either way round or with no spaces, or
 * one last word, and all of one's words in the other (J. Example, Jo Quinn Example). 1: one word of it, or
 * it with more before it (Dr Jo Example, but Studio Jo Example too).
 */
function nameFit(value: readonly string[], whole: readonly string[]): 0 | 1 | 2 {
  if ([whole, [...whole].reverse()].some((w) => w.join("") === value.join(""))) return 2;
  if (value.length === 1) return whole.includes(value[0]!) ? 1 : 0;
  if (!akin(value.at(-1)!, whole.at(-1)!)) return 0;
  if (within(value, whole)) return 2;
  return !within(whole, value) ? 0 : akin(value[0]!, whole[0]!) ? 2 : 1;
}

/**
 * How surely a value is what the person on its row is called.
 *
 * - 2: it is. Another column has their whole name, and this is it. Or both its names are in their
 *   LinkedIn, or their email at the firm: q.tester@ for Quinn Tester.
 * - 1: it could be. One of its words is theirs, by another column, their email or LinkedIn: jo@ for Jo
 *   Example, or je@. Or it is their whole name with more before it.
 * - 0: nothing says so. Where their whole name is there and this isn't it, sharing a word with it says
 *   nothing: Quill Capital, and Rose Quill.
 */
export function calledSo(c: Omit<NameCell, "row" | "titled" | "unnamed">): 0 | 1 | 2 {
  return surest((words) => {
    // "Example, Jo" is Jo Example.
    const [value, full, first, last] = [c.value, c.full, c.first, c.last].map((v) => words((v ?? "").replace(/^([^,]+),\s*([^,]+)$/, "$2 $1"))) as [string[], string[], string[], string[]];
    if (!value.length) return 0;
    const shares = (names: readonly string[]) => names.some((n) => value.includes(n));
    const whole = full.length > 1 ? full : first.length && last.length ? [...first, ...last] : [];
    if (whole.length) return nameFit(value, whole);

    const [box, host] = (c.email ?? "").toLowerCase().split("@") as [string, string | undefined];
    const [mailbox, handle] = [box.split("+")[0]!, c.handle ?? ""].map((v) => words(v.replace(/\d+/g, " "))) as [string[], string[]];
    const [f, l] = [value[0]!, value.at(-1)!];
    const both = (names: readonly string[]) => value.length > 1 && ([f, l].every((w) => names.includes(w)) || [value.join(""), f + l, f[0] + l, f + l[0], l + f, l + f[0]].includes(names.join("")));
    const atFirm = !!host && !!c.domain && registrableDomain(host) === registrableDomain(c.domain);
    if (both(handle) || (atFirm && both(mailbox))) return 2;
    const short = [...mailbox, ...handle].some((n) => n.length >= 2 && f.startsWith(n));
    const initials = value.length > 1 && mailbox.join("") === value.map((w) => w[0]).join("");
    return short || initials || both(mailbox) || shares([...full, ...first, ...last, ...mailbox, ...handle]) ? 1 : 0;
  });
}

/** A name as compared with another: Fern Hill Ltd is Fern Hill. */
const said = (name: string) => wordsOf(calledShort(name), false).join(" ");

/** Whether one of two names begins with a word of the other, a plural s or not: Cobble Gate offer and Cobble Gate Trust, or Quill spring sale and Studio Quill. */
function alike(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => wordsOf(v, false).map((w) => w.replace(/s$/, ""))) as [string[], string[]];
  return x.length > 0 && y.length > 0 && (y.includes(x[0]!) || x.includes(y[0]!));
}

/**
 * Which rows' firms are named, and by which column, or null: how well each name fits its web address
 * (siteFit) against how surely it is a person's (calledSo).
 *
 * - The address itself names the firm, whoever goes by it: Lee Tester at leetester.com.
 * - One that has the name in it, or is its first word, does unless it is what the person is called.
 * - Once more than half of a column's names beside an address fit, the rest name their firms too, but
 *   for any that could be a person's. So could a Name on a row with someone no other column names, and
 *   any name there beside a job title. Nor does that go for a Name that is nothing like its address, where
 *   another heading has another name beside any of them, like the address or like theirs: it could be a
 *   campaign.
 *
 * Of several columns, each row takes the one that is its address, then one under a heading that says
 * whose it is, then a Name: Elm Yard under Client, not Elm Yard rebrand under
 * Name. When two are level it is the name that fits better, then, of headings that say whose it is, one
 * most of whose names fit (Poppy Ceramics under Brand, not Poppy Sample among the people under Client),
 * then the first given. A Name isn't its address first where it could be someone's, or where at most
 * half of the Names fit. And of one firm's rows, only those whose name is like its address, if any is.
 *
 * A thing's name is no firm's, unless it is the address, where the list says whose the things are: beside
 * more than half of them another heading has another name, like the address or like the thing's, and they
 * aren't what someone on the row goes by. Nor is one that only may fit, wherever such a name is beside it.
 *
 * `another`: a Company column has another name beside one of them.
 */
export function firmNames(columns: readonly NameColumn[], another = false): FirmNames | null {
  const all = columns.flatMap(({ column, plain = false, cells, done = [] }) => {
    const judge = (c: NameCell) => {
      const fit = c.domain ? siteFit(c.value, c.domain) : 0;
      const goBy = calledSo(c) > 0;
      const called = calledSo(c) || (c.unnamed && (plain || c.titled) ? 1 : 0);
      const sure = fit >= 2 && fit > called;
      const could = !called && !ADDRESS.test(c.value);
      return { row: c.row, value: c.value, domain: c.domain, column, thing: plain, fit, goBy, called, sure, could, fits: sure || (could && !c.unnamed && fit === 1) };
    };
    const judged = cells.map(judge);
    const beside = [...judged, ...done.map(judge)].filter((c) => c.domain);
    const most = beside.filter((c) => c.fits).length * 2 > beside.length;
    return judged.map((c) => {
      const first = c.fit === 4 && !(c.called > 0 || !most) ? 2 : plain ? 0 : 1;
      return { ...c, names: c.sure || (c.could && most), by: [first, c.fit, plain ? 0 : most ? 2 : 1] };
    });
  });
  type Judged = (typeof all)[number];

  // Whose the things are: what each one's row says under a heading that says so.
  const whose = new Map<number, Judged[]>();
  for (const c of all) if (!c.thing) whose.set(c.row, [...(whose.get(c.row) ?? []), c]);
  const others = (t: Judged) => (whose.get(t.row) ?? []).filter((w) => said(w.value) !== said(t.value));
  const about = (t: Judged) => others(t).some((w) => w.fit > 0 || alike(w.value, t.value));
  const paired = all.filter((c) => c.thing && whose.has(c.row));
  const told = paired.filter((c) => !c.goBy && about(c)).length * 2 > paired.length;
  const campaigns = another || all.some((c) => c.thing && about(c));
  const onlyThings = (c: Judged) => c.thing && c.fit < 4 && ((campaigns && !c.fit) || (!c.sure && about(c)) || (told && others(c).length > 0));

  // Each row's names for its firm, the best first, and those that are only a thing's.
  const names = new Map<number, Judged[]>();
  const things = new Map<number, Judged[]>();
  for (const c of all.filter((c) => c.names).sort((a, b) => b.by.map((n, i) => n - a.by[i]!).find((n) => n) ?? 0)) {
    const to = onlyThings(c) ? things : names;
    to.set(c.row, [...(to.get(c.row) ?? []), c]);
  }
  // A firm's rows can say two things: those like its address, however little (Red Kite Ventures, and Red Kite), before those that aren't, a thing's last.
  const rank = (c: Judged) => (c.thing && c.fit < 4 && whose.size ? 0 : 2) + Math.min(c.fit, 1);
  const best = new Map<string, number>();
  for (const [c] of names.values()) if (c!.domain) best.set(c!.domain, Math.max(rank(c!), best.get(c!.domain) ?? 0));
  for (const [row, [c]] of names) if (c!.domain && rank(c!) < best.get(c!.domain)!) names.delete(row);

  const rows = new Map<number, Array<number | null>>();
  for (const [row, cs] of names) rows.set(row, cs.map((c) => c.column));
  for (const [row, cs] of things) rows.set(row, [...(rows.get(row) ?? [null]), ...cs.map((c) => c.column)]);
  if (!rows.size) return null;
  const examples = new Map<number, string>();
  for (const [c] of [...names.values()].sort(([a], [b]) => Number(b!.sure) - Number(a!.sure) || a!.row - b!.row)) if (!examples.has(c!.column)) examples.set(c!.column, c!.value);
  return { rows, examples, things: told };
}
