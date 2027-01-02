import { nameKey } from "@/lib/audience/fieldMatch";

/**
 * How a list's words are read (RAISE_BRIEF_ENABLED): rounds, sectors and places all go through this,
 * each with its own words. Code only, no AI, and never a guess:
 *
 * - An item ("Health", "UK") counts as read only when every word of it is known. One that doesn't can
 *   still name something, and so add a fit, but it never rules a firm out: "Health and other sectors".
 * - After "except", and words like it, all that comes next is left out, to the end of the sentence or
 *   the bracket. After "no" or "not" only that item is, or the rest of its bracket: nobody can tell
 *   whether "No crypto, health" backs health, so what comes after that comma counts for neither.
 * - What is left out rules a firm out only by a sector's, a round's or a country's own name. A part of
 *   one is shown beside the fit: "Any sector (no crypto)", "United Kingdom (outside London)".
 *
 * Pure and client safe.
 */

/** What a list says about one thing. */
export interface Said<K extends string> {
  /** Each key named, with the words to show for it. */
  yes: ReadonlyMap<K, string>;
  /** What a wide word can cover too ("Tech" for Health): no fit, and never ruled out by it. */
  maybe: ReadonlySet<K>;
  /** Those it names where nobody can tell whether it backs them or leaves them out, so taking any isn't said of them. */
  doubt: ReadonlySet<K>;
  /** The list's own words for taking any, or null. */
  any: string | null;
  /** The keys it leaves out by name. */
  not: ReadonlySet<K>;
  /** All that it leaves out, in its own words ("no crypto"), or null. */
  less: string | null;
  /** The parts nobody could read, in its own words. */
  unread: readonly string[];
}

export type Verdict = "fits" | "out" | "unknown";

/**
 * Whether what a list says fits what is asked. Leaving out one of them rules the firm out. Else it
 * fits when it names one of them, or takes any and says nothing doubtful of one. Naming only others
 * rules it out too, when every part of the list could be read and no wide word in it can mean one of
 * them.
 */
export function verdictOf<K extends string>(said: Said<K>, asked: readonly K[]): Verdict {
  if (asked.some((k) => said.not.has(k))) return "out";
  if (asked.some((k) => said.yes.has(k)) || (said.any !== null && !asked.some((k) => said.doubt.has(k)))) return "fits";
  return said.yes.size && !said.unread.length && !asked.some((k) => said.maybe.has(k)) ? "out" : "unknown";
}

/** Whether a list says anything that could be read. */
export const saysAnything = (said: Said<string>): boolean => said.yes.size > 0 || said.any !== null || said.less !== null;

/** A text's words, "&", "+", and what keeps two items or two sentences apart. A full stop stays with the word before it. */
const SCAN = /[$\u00a3\u20ac\u20b9]?[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['\u2019.][\p{L}\p{N}\p{M}]+)*\.?|[&+]|[,/()[\]{};|\n\r\t\u2022\u00b7]/gu;
const isWord = (raw: string) => /^[$\u00a3\u20ac\u20b9\p{L}\p{N}&+]/u.test(raw);
/** A sentence's full stop comes after a whole word, never after "N." or "excl.". */
const ENDS_SENTENCE = /[\p{L}\p{M}]{5,}\.$/u;

/** One word as it is compared: lower case, accents and a plural s off, "&" as "and", "A.I." as "ai", "don't" as "do not". */
function comparedAs(raw: string): string[] {
  const words = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace("&", "and")
    .replace("+", "plus")
    .replace(/n['\u2019]t\b/g, " not")
    .replace(/['\u2019]s\b/g, "")
    .replace(/^(?:[a-z]\.)+[a-z]?$/, (m) => m.replace(/\./g, ""))
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(nameKey);
  // A word in another script is still a word, and nobody here can read it.
  return words.length ? words : [raw.toLowerCase()];
}

/** A text's words as they are compared. */
export const wordsIn = (text: string): string[] => [...text.matchAll(SCAN)].flatMap(([raw]) => (isWord(raw) ? comparedAs(raw) : []));

/** Phrases by their first word, the longest first, so "home care" is read before "home". */
export type Lexicon<T> = ReadonlyMap<string, ReadonlyArray<{ words: readonly string[]; means: T }>>;

/** A lexicon from each meaning's phrases. The first meaning to claim a phrase keeps it. */
export function lexiconOf<T>(entries: Iterable<readonly [T, readonly string[]]>): Lexicon<T> {
  const byFirst = new Map<string, Array<{ words: readonly string[]; means: T }>>();
  const taken = new Set<string>();
  for (const [means, phrases] of entries) {
    for (const p of phrases) {
      const words = wordsIn(p);
      const key = words.join(" ");
      if (!key || taken.has(key)) continue;
      taken.add(key);
      const list = byFirst.get(words[0]!) ?? [];
      list.push({ words, means });
      byFirst.set(words[0]!, list);
    }
  }
  for (const list of byFirst.values()) list.sort((a, b) => b.words.length - a.words.length);
  return byFirst;
}

/** One phrase found: what it means, and where its words are. */
export interface Hit<T> {
  means: T;
  from: number;
  to: number;
}

/** Every phrase in some words, left to right, the longest at each place, never overlapping. */
export function phrasesIn<T>(words: readonly string[], lexicon: Lexicon<T>): Hit<T>[] {
  const out: Hit<T>[] = [];
  for (let i = 0; i < words.length; ) {
    const hit = lexicon.get(words[i]!)?.find((p) => p.words.every((w, j) => words[i + j] === w));
    if (hit) out.push({ means: hit.means, from: i, to: i + hit.words.length });
    i += hit?.words.length ?? 1;
  }
  return out;
}

/** A list's words on one line, at most `max` characters: cut between two words, so a name or an address is never shown in part. */
export function cutWords(line: string, max: number): string {
  if (line.length <= max) return line;
  const room = line.slice(0, max - 1);
  const at = room.lastIndexOf(" ");
  return `${(at > 0 ? room.slice(0, at) : room).replace(/[\s,]+$/, "")}…`;
}

const keys = (words: string) => new Set(words.split(" ").map(nameKey));

/** Words between two things a list names. */
export const JOINS = keys("and or plus");
/** Words that add nothing to what is beside them: "Health companies", "with a focus on climate", "UK based". Never one that opens a list up, such as "other", "etc" or "mostly". */
const SMALL = keys(
  "a an the of in on for to at by with from within across into as is are be we our they their who that which such like including include incl eg ie also both only exclusively strictly solely do does did have has ca will wo would " +
    "company business startup founder team firm fund funding investor investing invest investment back backing backed product service solution platform tool system infrastructure application " +
    "sector industry vertical space market category area field theme thesis focus focused focussed focusing interest interested look looking seek seeking based led enabled driven powered stage round region country state city location geography hq",
);
/** What "all" or "any" can be said of, and still mean every one: "all sectors", "any UK region" says nothing more. */
const OF_ALL = keys("to of in the a for very sector industry vertical category area field theme type kind space market focus company business startup stage round region country state city location geography geographic");
const isFigure = (w: string) => /^\d+(k|m|mm|mn|bn|b)?$/.test(w);

/** Whether nothing but "and" is beside a phrase: "Space and defence" names space, "the health space" doesn't. */
export function standsAlone(words: readonly string[], h: Pick<Hit<unknown>, "from" | "to">): boolean {
  const joins = (w: string | undefined) => w === undefined || JOINS.has(w);
  return joins(words[h.from - 1]) && joins(words[h.to]);
}

/** How a word is meant: as what the firm backs, as what it leaves out, or nobody can tell which. */
export type How = "in" | "out" | "unsure";

/** What is between two commas, slashes or brackets. */
export interface Item<T> {
  /** As the list has it, without what it leaves out: "" when it only does that. */
  text: string;
  words: readonly string[];
  /** Each word as the list writes it: "UK", "excl.". */
  raw: readonly string[];
  how: readonly How[];
  hits: ReadonlyArray<Hit<T>>;
  /** What is before it: a comma, a slash or a bracket, or "" at the start of a sentence. */
  after: string;
  /** What the bracket it is in is about: the UK, in "UK (all regions)". */
  of: Item<T> | null;
}

const EXCEPT = keys("except excepting exception excluding exclude excluded excl ex outside without");
/** The two words of one: "apart from". */
const EXCEPT_2 = new Set(["apart from", "aside from", "other than"].map((p) => wordsIn(p).join(" ")));
const NO = keys("no not never nothing avoid avoiding");
/** After "not", these open a list up: "not limited to health". */
const NOT_ONLY = keys("only just limited exclusively necessarily");
/** "But" leaves out only what is named straight after one of these: "anything but crypto", never "all sectors but prefers climate". */
const ANYTHING = keys("any anything all every everything everyone");

/** What the word at `i` starts to leave out: all that comes next, the rest of its item, or only the next thing. `named`: whether the words at a place name something. */
function leavesOut(words: readonly string[], i: number, named: (i: number) => boolean): "except" | "no" | "next" | null {
  const w = words[i]!;
  if (w === "non") return "next";
  // "Seed but not Pre-seed".
  if (w === "but") return i + 1 < words.length && !named(i + 1) ? leavesOut(words, i + 1, named) : words.slice(0, i).some((x) => ANYTHING.has(x)) ? "except" : null;
  if (EXCEPT.has(w) || EXCEPT_2.has(`${w} ${words[i + 1]}`)) return "except";
  return NO.has(w) && !NOT_ONLY.has(words[i + 1] ?? "") ? "no" : null;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** Without the number in front ("1. Idea") and the sentence's full stop. */
const tidy = (text: string) => oneLine(text).replace(/^\d{1,2}[.)] /, "").replace(/(?<=[\p{L}\p{N}]{3})\.$/u, "");

/** How what follows is meant: "except" leaves out all of it, and after "no" a comma can end that. */
type Meant = "in" | "except" | "no" | "unsure";
/**
 * A cell's items, each with what its words name and how they are meant, and all that the cell leaves
 * out. `find`: what an item's words name. A word inside a phrase that was found leaves nothing out by
 * itself: "no code", "not for profit".
 */
export function cellOf<T>(cell: string, find: (words: readonly string[], raw: readonly string[]) => Hit<T>[]): { items: Item<T>[]; less: string | null } {
  // "N/A" beside other words would be read as two letters.
  const text = cell.replace(/(?<![\p{L}\p{N}])n\/a(?![\p{L}\p{N}])/giu, (m) => " ".repeat(m.length));
  const items: Item<T>[] = [];
  const left: Array<{ from: number; to: number; words: number }> = [];
  let words: Array<{ word: string; raw: string; from: number; to: number }> = [];
  let after = "";
  let of: Item<T> | null = null;
  /** How the next word is meant, and that of what is around each open bracket. */
  let how = "in" as Meant;
  let open: Array<{ how: Meant; of: Item<T> | null }> = [];
  /** Whether the last word read was left out, so the next one goes on with it. */
  let leaving = false;

  const read = () => {
    if (!words.length) return;
    const plain = words.map((w) => w.word);
    const hits = find(plain, words.map((w) => w.raw));
    const named = (i: number) => hits.some((h) => i >= h.from && i < h.to);
    const said: How[] = [];
    for (let i = 0; i < words.length; ) {
      const leaves = named(i) ? null : leavesOut(plain, i, named);
      if (leaves === "next") {
        const end = hits.find((h) => h.from === i + 1)?.to ?? i + 2;
        while (i < Math.min(end, words.length)) said[i++] = "out";
        continue;
      }
      if (leaves && how !== "except") how = leaves;
      said[i++] = how === "except" || how === "no" ? "out" : how;
    }
    words.forEach((w, i) => {
      if (said[i] !== "out") return void (leaving = false);
      const last = left.at(-1);
      if (leaving && last) Object.assign(last, { to: w.to, words: last.words + 1 });
      else left.push({ from: w.from, to: w.to, words: 1 });
      leaving = true;
    });
    const kept = words.filter((_, i) => said[i] !== "out");
    items.push({ text: kept.length ? tidy(text.slice(kept[0]!.from, kept.at(-1)!.to)) : "", words: plain, raw: words.map((w) => w.raw.replace(/\.$/, "")), how: said, hits, after, of });
    words = [];
  };
  const endSentence = () => {
    [after, of, how, open, leaving] = ["", null, "in", [], false];
  };

  for (const m of text.matchAll(SCAN)) {
    const [raw] = m;
    if (isWord(raw)) {
      words.push(...comparedAs(raw).map((word) => ({ word, raw, from: m.index, to: m.index + raw.length })));
      if (!ENDS_SENTENCE.test(raw)) continue;
      read();
      endSentence();
      continue;
    }
    read();
    if ("([{".includes(raw)) {
      open.push({ how, of });
      of = items.at(-1) ?? null;
    } else if (")]}".includes(raw)) {
      ({ how, of } = open.pop() ?? { how: "in", of: null });
      leaving = false;
    } else if (raw === ",") {
      if (how === "no" && !open.length) how = "unsure";
    } else if (raw !== "/") {
      endSentence();
      continue;
    }
    after = raw;
  }
  read();

  const less = left
    // "No" by itself leaves nothing out.
    .filter((l) => l.words > 1)
    .map((l) => tidy(text.slice(l.from, l.to)).replace(/^but\s+(?=(?:no|not|never|except|excluding|without)\b)/i, "").replace(/^but\b/i, "except"))
    .map((l) => (l.split("(").length > l.split(")").length ? `${l})` : l));
  return { items, less: less.join(", ") || null };
}

/** Whether every word of an item that isn't left out is one we know: in a phrase that counts, a figure, or a word that adds nothing. */
export const allRead = <T>(item: Item<T>, counts: (h: Hit<T>) => boolean, more?: ReadonlySet<string>): boolean =>
  item.words.every((w, i) => item.how[i] === "out" || (item.how[i] === "in" && (JOINS.has(w) || SMALL.has(w) || isFigure(w) || !!more?.has(w) || item.hits.some((h) => i >= h.from && i < h.to && counts(h)))));

/** Puts together what a cell says. `label`: a key's own name, which is what is shown wherever the list gives it. */
export function saying<K extends string>(label: (k: K) => string) {
  const [yes, own] = [new Map<K, string>(), new Set<K>()];
  const [maybe, not, doubt] = [new Set<K>(), new Set<K>(), new Set<K>()];
  const unread: string[] = [];
  const weak: string[] = [];
  let any: string | null = null;
  return {
    maybe,
    not,
    doubt,
    /** It names `k`. `byName`: by the key's own name, else in `words`. */
    names(k: K, words: string, byName: boolean) {
      if (own.has(k)) return;
      if (byName) own.add(k);
      const had = yes.get(k);
      yes.set(k, byName ? label(k) : !had ? words : had.split(", ").includes(words) ? had : `${had}, ${words}`);
    },
    /**
     * What is left of an item once its names are taken. `any`: it says the firm takes any, in full
     * ("sector agnostic") or in one everyday word ("all", "open"), which counts only when the list
     * names nothing else.
     */
    rest<T>(item: Item<T>, says: { named: boolean; read: boolean; any: "full" | "weak" | null }) {
      if (!item.text) return;
      if (item.how.includes("unsure") || (says.named && !says.read)) unread.push(item.text);
      if (item.how.includes("unsure")) return;
      if (says.any === "full") any ??= item.text;
      if (says.named || says.any === "full") return;
      const words = item.words.filter((_, i) => item.how[i] === "in");
      const nothing = words.every((w) => JOINS.has(w) || SMALL.has(w) || isFigure(w));
      if (says.any === "weak" && item.words.every((w, i) => item.how[i] !== "in" || JOINS.has(w) || OF_ALL.has(w) || item.hits.some((h) => i >= h.from && i < h.to))) {
        // "UK (all regions)" is still only the UK.
        if (!item.of) weak.push(item.text);
      } else if (!(words.every(isFigure) || (nothing && (item.of || item.how.includes("out"))))) unread.push(item.text);
    },
    /** `narrowed`: another word says which ones are meant, so taking any isn't said of all of them ("Generalist tech fund"). */
    said({ less, narrowed = false }: { less: string | null; narrowed?: boolean }): Said<K> {
      if (any !== null && narrowed) {
        unread.push(any);
        any = null;
      }
      if (weak.length && any === null) {
        if (yes.size || unread.length) unread.push(...weak);
        else any = weak[0]!;
      }
      for (const k of not) {
        yes.delete(k);
        maybe.delete(k);
      }
      return { yes, maybe, doubt, any, not, less, unread };
    },
  };
}
