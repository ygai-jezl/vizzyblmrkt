import type { FontTables } from "@/lib/content/imageStyle/render/sfntInfo";

/**
 * What a font says about letters next to each other: the space between a pair (`kern`), and the
 * letters it always swaps or joins (`fi`). Browsers do both without being asked, so a headline
 * without them looks wrong beside the brand's own site.
 *
 * Only what doesn't depend on the rest of the line: swaps of one letter, joins of a few, and
 * spaces between two. Rules that look further round are left out.
 *
 * It is someone else's file, so every number read from it counts towards one limit for as long as
 * the font is open, and every rule and pair kept in memory towards another. A font that goes past
 * either, or whose rules are damaged, is drawn without them.
 */
export interface Neighbours {
  /** The same line with the font's own swaps and joins. `spaced` lines keep their letters apart, as browsers do. */
  settle(glyphs: number[], script: string, spaced: boolean): number[];
  /** Extra space after `left` when `right` follows it, in the font's units. */
  space(left: number, right: number, script: string): number;
}

/** Swaps a font needs to look as it was drawn, then joins that are on unless someone turns them off. */
const ALWAYS = ["rvrn", "rclt", "rlig"];
const UNSPACED = ["liga", "clig"];
/** Of the 200 fonts we tried, the longest carousel took 13 million in the one with the most rules. */
const MAX_READS = 25_000_000;
/** The same fonts keep 28 thousand at most. */
const MAX_KEPT = 100_000;

type Rule = { type: number; parts: number[] };

/** Reads the file's numbers, and counts them. Whoever is about to keep some says how many. */
class Table {
  constructor(
    private readonly view: DataView,
    private readonly count: () => void,
    readonly keep: (more: number) => void,
  ) {}
  u16(at: number): number {
    this.count();
    return this.view.getUint16(at);
  }
  i16(at: number): number {
    this.count();
    return this.view.getInt16(at);
  }
  u32(at: number): number {
    this.count();
    return this.view.getUint32(at);
  }
  tag(at: number): string {
    this.count();
    return String.fromCharCode(...[0, 1, 2, 3].map((i) => this.view.getUint8(at + i)));
  }
}

export function neighboursIn(tables: FontTables): Neighbours {
  let [reads, kept] = [0, 0];
  const count = () => {
    if (++reads > MAX_READS) throw new Error("This font's rules take too long to read.");
  };
  const keep = (more: number) => {
    if ((kept += more) > MAX_KEPT) throw new Error("This font has too many rules.");
  };
  const [gsub, gpos, kern] = ["GSUB", "GPOS", "kern"].map((name) => {
    const view = tables.get(name);
    return view ? new Table(view, count, keep) : null;
  });
  const swaps = new Map<string, Swap[]>();
  const pairs = new Map<string, Pair[]>();
  const spaces = new Map<string, number>();

  const swapsFor = (script: string, spaced: boolean) => {
    const key = `${script}${spaced}`;
    let found = swaps.get(key);
    if (!found) {
      const features = spaced ? ALWAYS : [...ALWAYS, ...UNSPACED];
      found = gsub ? rulesFor(gsub, script, features, 7).flatMap((rule) => swapOf(gsub, rule) ?? []) : [];
      swaps.set(key, found);
    }
    return found;
  };
  const pairsFor = (script: string) => {
    let found = pairs.get(script);
    if (!found) {
      found = gpos ? rulesFor(gpos, script, ["kern"], 9).filter((rule) => rule.type === 2).map((rule) => pairOf(gpos, rule.parts)) : [];
      if (!found.length && kern) found = [oldPairs(kern)];
      pairs.set(script, found);
    }
    return found;
  };

  let off = false;
  /** The answer, or `without` from the first time the file can't give one. */
  const ask = <T>(answer: () => T, without: T): T => {
    if (off) return without;
    try {
      return answer();
    } catch {
      off = true;
      return without;
    }
  };

  return {
    settle: (glyphs, script, spaced) =>
      ask(() => {
        let line = glyphs;
        for (const swap of swapsFor(script, spaced)) {
          const next: number[] = [];
          for (let i = 0; i < line.length; ) {
            const made = swap(line, i);
            next.push(made ? made.glyph : line[i]!);
            i += made ? made.length : 1;
          }
          line = next;
        }
        return line;
      }, glyphs),
    space: (left, right, script) => {
      const key = `${script}${left},${right}`;
      let sum = spaces.get(key);
      if (sum === undefined) {
        sum = ask(() => pairsFor(script).reduce((all, pair) => all + pair(left, right), 0), 0);
        spaces.set(key, sum);
      }
      return off ? 0 : sum;
    },
  };
}

// ── finding the rules ──────────────────────────────────────────────────────────────────────────

/** The rules a script uses for these features, in the font's order. `extension` is the rule type that only points at another. */
function rulesFor(t: Table, script: string, features: string[], extension: number): Rule[] {
  const scripts = t.u16(4);
  const featureList = t.u16(6);
  const ruleList = t.u16(8);

  const known = new Map<string, number>();
  for (let i = 0; i < t.u16(scripts); i++) known.set(t.tag(scripts + 2 + i * 6), scripts + t.u16(scripts + 6 + i * 6));
  const at = known.get(script) ?? known.get("DFLT") ?? known.get("latn");
  if (at === undefined || t.u16(at) === 0) return [];
  const language = at + t.u16(at); // the script's own default, not one language's
  const wanted = [t.u16(language + 2)]; // one a font may say is always needed
  for (let i = 0; i < t.u16(language + 4); i++) wanted.push(t.u16(language + 6 + i * 2));

  const numbers = new Set<number>();
  for (const [i, feature] of wanted.entries()) {
    if (feature === 0xffff || feature >= t.u16(featureList)) continue;
    const record = featureList + 2 + feature * 6;
    if (i > 0 && !features.includes(t.tag(record))) continue;
    const table = featureList + t.u16(record + 4);
    for (let k = 0; k < t.u16(table + 2); k++) numbers.add(t.u16(table + 4 + k * 2));
  }

  return [...numbers].sort((a, b) => a - b).map((n) => {
    const rule = ruleList + t.u16(ruleList + 2 + n * 2);
    t.keep(1 + t.u16(rule + 4));
    let type = t.u16(rule);
    const extended = type === extension;
    const parts: number[] = [];
    for (let k = 0; k < t.u16(rule + 4); k++) {
      let part = rule + t.u16(rule + 6 + k * 2);
      if (extended) {
        type = t.u16(part + 2);
        part += t.u32(part + 4);
      }
      parts.push(part);
    }
    return { type, parts };
  });
}

/** Finds a letter in a sorted list of ranges, each three numbers long. Returns where that range is, or -1. */
function rangeOf(t: Table, first: number, count: number, glyph: number): number {
  for (let [low, high] = [0, count - 1]; low <= high; ) {
    const mid = (low + high) >> 1;
    const range = first + mid * 6;
    if (t.u16(range) > glyph) high = mid - 1;
    else if (t.u16(range + 2) < glyph) low = mid + 1;
    else return range;
  }
  return -1;
}

/** Where a letter is in a list of the letters a rule is about, or -1. */
function placeIn(t: Table, at: number, glyph: number): number {
  const count = t.u16(at + 2);
  if (t.u16(at) !== 1) {
    const range = rangeOf(t, at + 4, count, glyph);
    return range < 0 ? -1 : t.u16(range + 4) + glyph - t.u16(range);
  }
  for (let [low, high] = [0, count - 1]; low <= high; ) {
    const mid = (low + high) >> 1;
    const here = t.u16(at + 4 + mid * 2);
    if (here === glyph) return mid;
    if (here < glyph) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
}

/** Which group a letter is in, for rules that treat letters of one shape alike. 0 is everything else. */
function groupOf(t: Table, at: number, glyph: number): number {
  if (t.u16(at) === 1) {
    const i = glyph - t.u16(at + 2);
    return i >= 0 && i < t.u16(at + 4) ? t.u16(at + 6 + i * 2) : 0;
  }
  const range = rangeOf(t, at + 4, t.u16(at + 2), glyph);
  return range < 0 ? 0 : t.u16(range + 4);
}

// ── swaps and joins ────────────────────────────────────────────────────────────────────────────

type Swap = (line: number[], i: number) => { glyph: number; length: number } | null;

function swapOf(t: Table, { type, parts }: Rule): Swap | null {
  if (type !== 1 && type !== 4) return null;
  return (line, i) => {
    for (const part of parts) {
      const place = placeIn(t, part + t.u16(part + 2), line[i]!);
      if (place < 0) continue;
      if (type === 1) return { glyph: t.u16(part) === 1 ? (line[i]! + t.i16(part + 4)) & 0xffff : t.u16(part + 6 + place * 2), length: 1 };
      const set = part + t.u16(part + 6 + place * 2);
      for (let k = 0; k < t.u16(set); k++) {
        const join = set + t.u16(set + 2 + k * 2);
        const length = t.u16(join + 2);
        let same = length > 0 && i + length <= line.length;
        for (let j = 1; same && j < length; j++) same = t.u16(join + 2 + j * 2) === line[i + j];
        if (same) return { glyph: t.u16(join), length };
      }
    }
    return null;
  };
}

// ── the space between two letters ──────────────────────────────────────────────────────────────

type Pair = (left: number, right: number) => number;

/** How many bits of a rule's list of numbers are on: each stands for one number it gives. */
const numbersIn = (list: number) => [...(list & 0xff).toString(2)].filter((bit) => bit === "1").length;

function pairOf(t: Table, parts: number[]): Pair {
  return (left, right) => {
    for (const part of parts) {
      const place = placeIn(t, part + t.u16(part + 2), left);
      if (place < 0) continue;
      const [first, second] = [t.u16(part + 4), t.u16(part + 6)];
      const size = 2 * (numbersIn(first) + numbersIn(second));
      // Of the numbers a rule may give for the first letter, the one that moves what comes after.
      const move = (at: number) => (first & 4 ? t.i16(at + 2 * numbersIn(first & 3)) : 0);
      if (t.u16(part) === 1) {
        const set = part + t.u16(part + 10 + place * 2);
        for (let k = 0; k < t.u16(set); k++) {
          const record = set + 2 + k * (2 + size);
          if (t.u16(record) === right) return move(record + 2);
        }
      } else {
        const a = groupOf(t, part + t.u16(part + 8), left);
        const b = groupOf(t, part + t.u16(part + 10), right);
        if (b !== 0 && a < t.u16(part + 12) && b < t.u16(part + 14)) return move(part + 16 + (a * t.u16(part + 14) + b) * size);
      }
    }
    return 0;
  };
}

/** Older fonts keep plain pairs in a table of their own. */
function oldPairs(t: Table): Pair {
  const apple = t.u16(0) === 1;
  const count = apple ? t.u32(4) : t.u16(2);
  const found = new Map<number, number>();
  let at = apple ? 8 : 4;
  for (let i = 0; i < Math.min(count, 32); i++) {
    const length = apple ? t.u32(at) : t.u16(at + 2);
    const how = t.u16(at + 4);
    const plain = apple ? how === 0 : (how & 0xff07) === 1; // across the line, and pairs one by one
    const start = at + (apple ? 8 : 6);
    if (plain) {
      t.keep(t.u16(start));
      for (let k = 0; k < t.u16(start); k++) {
        const pair = start + 8 + k * 6;
        found.set(t.u32(pair), t.i16(pair + 4));
      }
    }
    at += length;
  }
  return (left, right) => found.get(left * 65536 + right) ?? 0;
}
