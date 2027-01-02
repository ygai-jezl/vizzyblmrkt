import { isNotEnglish } from "@/lib/i18n/writingLanguage";
import { numbersIn } from "@/lib/sites/vizzy/floor";
import { withoutAddresses } from "./links";

/**
 * The numbers a text gives, each read as what it comes to, so that what an AI wrote can be held to
 * what it was given (checks.ts) however either is written: "£1.2m", "1.2 million" and "1,200,000"
 * are one number, and so are "twelve" and "12". In any script, and in any language's words for a
 * million or a per cent. A number in words alone ("twelve", "hundreds of", "doubled") is read in
 * English only. Fixed rules, the same for every brand. Pure and client-safe.
 */

export interface NumberSaid {
  /** As it is written, with what is written onto it: "£1.2m", "R350", "330ml". A short one comes with the words beside it: "1" says little, and "Monday 1 February" says which. */
  said: string;
  /** What it comes to: "1200000", "20%", "17:30", or "hundreds". A day in figures is three numbers. */
  is: string[];
  /** Other ways to say just that, for whoever writes from it: 50% is half, and 5pm is 5. Never a round one: 300 doesn't give "hundreds". */
  gives: string[];
  /** Written as a year is: digits alone, or a day in figures. */
  plain?: boolean;
}

/** The longest a number is kept (types.ts). */
const MOST = 40;
const GAP = "[ \\u00a0\\u2009\\u202f]";
const MARKS = ".,٫٬，．'’";
const END = "(?![\\p{L}\\p{M}\\p{N}])";

/** "1,200", "1 200,50", "1.2". A space sets thousands apart only before three digits. */
const NUMBER = `(?:\\p{Nd}{1,3}(?:${GAP}\\p{Nd}{3})+(?!\\p{Nd})(?:[${MARKS}]\\p{Nd}+)*|\\p{Nd}+(?:[${MARKS}]\\p{Nd}+)*)`;
/** "3/2/2027", "2027-02-03" or "03.02.2027". */
const DAY = "(?<!\\p{Nd})(?<d1>\\p{Nd}{1,4})(?<dot>[./-])(?<d2>\\p{Nd}{1,2})\\k<dot>(?<d3>\\p{Nd}{1,4})(?!\\p{Nd})";
/** "9:30", and "9h30" as French writes it. */
const TIME = `(?<!\\p{Nd})(?<h>\\p{Nd}{1,2})(?::|${GAP}?h${GAP}?)(?<min>\\p{Nd}{2})(?!\\p{Nd})`;
/** "午後5時30分", "오전 9시 30분", "9点半". */
const CLOCK = `(?:(?<late>午後|下午|晚上|오후|저녁)${GAP}?)?(?<!\\p{Nd})(?<hour>\\p{Nd}{1,2})${GAP}?[時时點点시]${GAP}?(?:(?<minutes>\\p{Nd}{1,2})${GAP}?[分분]|[半반])`;
/** "5pm", "9.30 a.m.". In English only: "am" is a word in German. */
const HALF_DAY = `${GAP}?[ap]\\.?m${END}`;
/** What stands between the two ends of a range: "10-15%", "between 5 and 10 million", "5 bis 10 Prozent". */
const TO = new RegExp(`^${GAP}?(?:[\\p{Pd}~\uff5e]|to|and|or|bis|und|à|et|a|y|e|do|i|до|и|tot)${GAP}?$`, "iu");
/** One that starts as a phone number does, with enough digits to be one. */
const PHONE = `(?<!\\p{Nd})(?<phone>\\(?(?:\\+|(?=0))\\p{Nd}(?:[ \\u00a0()./-]{0,2}\\p{Nd}){7,13})(?!\\p{Nd})`;
/** A currency sign after its number, and not before the next one: "35 £". */
const SIGN = `${GAP}?\\p{Sc}(?!${GAP}?\\p{Nd})`;
/** A name with a digit in the middle: B2B, H2O. "USD5bn" is money. */
const NAME = `(?<![\\p{Script=Latin}\\p{Nd}])(?<name>\\p{Script=Latin}{1,3}\\p{Nd}(?!(?:k|m|bn|mn)${END})\\p{Script=Latin}{1,2}${END})`;

const ONES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const NTHS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"];
const TEENTHS = ["tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth"];
const TIETHS = TENS.map((w) => w.replace(/y$/, "ieth"));
const COUNT = new Map<string, number>([ONES, NTHS].flatMap((all) => all.map((w, i) => [w, i + 1] as const)).concat([TEENS, TEENTHS].flatMap((all) => all.map((w, i) => [w, i + 10] as const)), [TENS, TIETHS].flatMap((all) => all.map((w, i) => [w, i * 10 + 20] as const))));
const TIMES = new Map<string, number>([["dozen", 12], ["hundred", 100], ["thousand", 1e3], ["million", 1e6], ["billion", 1e9], ["trillion", 1e12]]);
/** Years by the ten or the hundred, which are as much a number: "two decades", "over a century". */
const AGES = new Map<string, number>([["decade", 10], ["decades", 10], ["century", 100], ["centuries", 100]]);
const MANY = new Map<string, number>([...TIMES, ...[...TIMES].slice(1).map(([w, n]) => [`${w}th`, n] as const), ...AGES]);
const either = (words: Iterable<string>) => `(?:${[...words].join("|")})${END}`;
const [A_TIMES, AN_AGE, UP_TO_99] = [either(TIMES.keys()), either(AGES.keys()), `(?:${either(TENS)}(?:[ -]${either(ONES)})?|${either(TEENS)}|${either(ONES)})`];
/** "Twenty first-time riders" are twenty. */
const AN_NTH = `(?:${either(TENS)}(?:-${either(NTHS)}| ${either(NTHS)}(?!-\\p{L}))|${either([...TIETHS, ...TEENTHS, ...NTHS, ...[...TIMES.keys()].slice(1).map((w) => `${w}th`)])})`;
const AFTER_TIMES = `(?<=${[...TIMES.keys()].join("|")})`;
const AND_A_HALF = `(?: and a half${END})`;
/** "Twelve", "a dozen", "half a million", "two hundred and fifty thousand", "one and a half million", "two decades", "its twenty-first". What follows a number adds to it only after a hundred, a thousand and so on: "three five-year deals" are two numbers, and so are "a hundred one-off repairs". */
const IN_WORDS = [
  AN_NTH,
  `(?:half )?an? ${AN_AGE}${AND_A_HALF}?`,
  `(?:(?:half an? |(?:an? )?half[ -]|an? )?${A_TIMES}|${UP_TO_99}${AND_A_HALF}?)(?:[ -]${A_TIMES}|${AFTER_TIMES}(?:[ -]${UP_TO_99}(?!-\\p{L})| and ${UP_TO_99}))*(?:[ -]${AN_AGE}|[ -]${either([...TIMES.keys()].slice(1).map((w) => `${w}th`))}|${AFTER_TIMES}(?:[ -]| and )${AN_NTH})?${AND_A_HALF}?`,
].join("|");
/** On their own these are seldom a number: "one of the riders", "the first village". */
const SELDOM = /^(?:one|first|second|third)$/i;

const OUR = "(?:the|its|our|their|his|her|that|what)";
/** "Double the riders", and not "a double garage". */
const OF_IT = `(?= (?:${OUR}|last|capacity|output|production|sales|revenue|turnover|profits?|income|staff)${END})`;
/** "It doubles output", and not a game, two parts or another use: "mixed doubles", "both halves", "doubles as a café". */
const MAKES_IT = `(?<!(?<!\\p{L})(?:mixed|both|two|three|the|in|into|plays?|played|playing|\\p{L}+['’]s?) \\p{L}+)(?! (?:as|up|back|down|of|match(?:es)?|tournaments?|titles?|finals?|teams?|players?|partners?|courts?|events?)${END})`;
const MORE = "(?:of|more|less|fewer)";
const WILL = "(?<=(?:to|will|would|can|could|may|might) )";
/** How many, said without a number, and the per cent it is where that is the same. */
const ABOUT: ReadonlyArray<readonly [is: string, said: string, percent?: readonly number[]]> = [
  ...["dozens", "hundreds", "thousands", "millions", "billions", "decades", "centuries"].map((w) => [w, w] as const),
  ["scores", "scores of"],
  ["0", "zero"],
  ["30", "half an hour"],
  ["double", `doubled|doubling|twice|two-?fold|double${OF_IT}|doubles${MAKES_IT}|${WILL}double`],
  ["triple", `tripled|tripling|trebled|trebling|three-?fold|(?:triple|treble)${OF_IT}|(?:triple|treble)s${MAKES_IT}|${WILL}(?:triple|treble)`],
  ["quadruple", `quadrupled|quadrupling|four-?fold|quadruple${OF_IT}|quadruples${MAKES_IT}|${WILL}quadruple`],
  ["fivefold", "five-?fold"],
  ["tenfold", "ten-?fold"],
  ["a hundredfold", "(?:a )?hundred-?fold"],
  ["half", `halved|halving|halves${MAKES_IT}|${WILL}halve|(?:by|in) half|half[ -](?:of|the|its|our|their|all|as|what|price)`, [50]],
  ["two thirds", "two[ -]thirds", [66, 67]],
  ["a third", `by (?:a|one)[ -]third|(?:a|one)[ -]third ${MORE}`, [33]],
  ["three quarters", "three[ -]quarters", [75]],
  ["a quarter", `by (?:a|one)[ -]quarter|(?:a|one)[ -]quarter ${MORE}`, [25]],
];
const IN_ENGLISH = `(?<![\\p{L}\\p{N}])(?:(?<about>${ABOUT.map(([, said]) => said).join("|")})${END}|(?<words>${IN_WORDS})(?<share> per ?cent)?${END})`;
/** Which of those stands at a place in a text. */
const ABOUT_AT = ABOUT.map(([is, said, percent = []]) => ({ is: [is], gives: percent.map((n) => `${n}%`), here: new RegExp(`(?:${said})${END}`, "iuy") }));
const aboutAt = (text: string, at: number) =>
  ABOUT_AT.find(({ here }) => {
    here.lastIndex = at;
    return here.test(text);
  });

/** Scripts that put no space after a word. In any other, a word ends where its letters do. */
const STRAIGHT_ON = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}\p{Script=Thai}]$/u;
const anyOf = (words: Iterable<string>) =>
  [...words]
    .sort((a, b) => b.length - a.length)
    .map((w) => `${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s/g, GAP)}${/\p{L}$/u.test(w) && !STRAIGHT_ON.test(w) ? END : ""}`)
    .join("|");

interface Reader {
  find: RegExp;
  /** What each word after a number makes of it: 1,000 for "thousand" and "Tausend", 10,000 for "万". */
  times: ReadonlyMap<string, number>;
  /** It writes a half as 0,5, so 12.02 may be 12 February. */
  commas: boolean;
}
/** Words for a per cent that the runtime doesn't give: the ones that come first, and other ways to write it. */
const SHARE_FIRST = `(?:yüzde|ร้อยละ|百分之)${GAP}?`;
const SHARES = ["في المئة", "في المائة", "بالمئة", "بالمائة", "la sută", "சதவிகிதம்"];
const readers = new Map<string, Reader>();

/** What finds the numbers in a language, whose own words for a million and a per cent come from the runtime. */
function readerFor(language: string, english: boolean): Reader {
  const key = `${language} ${english}`;
  const had = readers.get(key);
  if (had) return had;
  const times = new Map(TIMES);
  const percents = new Set(["%", "٪", "％", ...SHARES]);
  for (const locale of new Set(["en", "en-GB", language])) {
    for (const compactDisplay of ["short", "long"] as const) {
      const compact = new Intl.NumberFormat(locale, { notation: "compact", compactDisplay, numberingSystem: "latn", maximumFractionDigits: 0 });
      for (let power = 3; power <= 12; power++) {
        for (const n of [1, 2, 5]) {
          const parts = compact.formatToParts(n * 10 ** power);
          const said = parts.find((p) => p.type === "compact")?.value.toLowerCase() ?? "";
          const shown = Number(parts.flatMap((p) => (p.type === "integer" ? [p.value] : [])).join(""));
          // A letter alone is read apart, as "5 m" can be metres. "Mio." may lose its dot, and "Bio" is another word without it.
          if (!shown || (said.replace(/\P{L}/gu, "").length < 2 && !STRAIGHT_ON.test(said))) continue;
          for (const way of /^(?:bio|mia)\.$/.test(said) ? [said] : [said, said.replace(/\.$/, "")]) times.set(way, (n * 10 ** power) / shown);
        }
      }
    }
    const percent = new Intl.NumberFormat(locale, { style: "unit", unit: "percent", unitDisplay: "long" });
    for (const n of [1, 2, 5]) {
      const said = percent.formatToParts(n).find((p) => p.type === "unit")?.value.toLowerCase() ?? "%";
      // "Per cento" and "percento" are both written.
      for (const way of [said, said.replace(/^(p(?:e|o|ou)r) ?/, "$1 "), said.replace(/^(p(?:e|o|ou)r) /, "$1")]) percents.add(way);
    }
  }
  // "5千万円" is 50 million: a hundred and a thousand of them come before a ten thousand.
  const tenThousands = [...times].filter(([w, by]) => by >= 1e4 && STRAIGHT_ON.test(w));
  for (const [few, n] of [["百", 100], ["千", 1e3], ["백", 100], ["천", 1e3]] as const) for (const [w, by] of [["", 1] as const, ...tenThousands]) times.set(few + w, n * by);
  const figure = [
    `(?:(?<![\\p{Script=Latin}\\p{Nd}])(?<front>\\p{Script=Latin}*\\p{Sc}${GAP}?|${SHARE_FIRST}|\\p{Script=Latin}+|[%٪]))?(?<n>${NUMBER})`,
    `(?:(?:${GAP}|-)?(?<times>${anyOf(times.keys())})|(?<gap>${GAP}?)(?<letter>bn|mn|k|m|b)(?=(?<sign>${SIGN})?)(?![\\p{L}\\p{N}²³]))?`,
    `(?:(?<percent>${GAP}?(?:${anyOf(percents)}))|(?<after>${SIGN})|${english ? `(?<half>${HALF_DAY})|` : ""}(?<unit>\\p{Script=Latin}+))?`,
  ].join("");
  const time = english ? `${TIME}(?<halfday>${HALF_DAY})?` : TIME;
  const commas = new Intl.NumberFormat(language).format(0.5).includes(",");
  const made = { find: new RegExp([DAY, time, CLOCK, PHONE, NAME, figure, ...(english ? [IN_ENGLISH] : [])].join("|"), "giu"), times, commas };
  readers.set(key, made);
  return made;
}

/** Digits in any script as 0 to 9. What stands between them stays. */
const plainDigits = (text: string) => text.replace(/\p{Nd}+/gu, (run) => numbersIn(run)[0]!);
/** One way to write it: no nought in front of a short one, and none after its last decimal. */
function oneWay(digits: string): string {
  const [whole = "", part = ""] = digits.split(".");
  const decimals = part.replace(/0+$/, "");
  return `${whole.length > 2 ? whole : Number(whole)}${decimals && `.${decimals}`}`;
}
/** "1,200.50", "1.200,50" and "1 200,50" as 1200.50. A mark before three digits sets thousands apart, unless only noughts or another mark come before it. */
function inDigits(written: string): string {
  const plain = plainDigits(written).replace(/[^\d.,٫，．]/g, "");
  const marks = plain.match(/\D/g) ?? [];
  const mark = marks.at(-1);
  const at = mark ? plain.lastIndexOf(mark) : plain.length;
  const [whole, part] = [plain.slice(0, at), plain.slice(at + 1)];
  const decimal = marks.filter((m) => m === mark).length === 1 && (part.length !== 3 || /^0+$/.test(whole) || marks.length > 1 || mark === "٫");
  return decimal ? `${whole.replace(/\D/g, "")}.${part}` : plain.replace(/\D/g, "");
}
const multiplied = (digits: string, by: number) => String(Number((Number(digits) * by).toFixed(2)));

/** "Two hundred and fifty thousand" as 250000. */
function wordsAsNumber(said: string): number {
  let all = 0;
  let part = 0;
  /** What a half after this is half of: "two and a half", "a decade and a half". */
  let one = 1;
  for (const w of said.toLowerCase().split(/[ -]/)) {
    const times = MANY.get(w);
    if (w === "half") part += one / 2;
    else if (!times) part += COUNT.get(w) ?? 0;
    else if (times < 1e3) part = (part || 1) * times;
    else {
      all += (part || 1) * times;
      part = 0;
    }
    if (times) one = times;
  }
  return all + part;
}
/** What the times and hundreds at its end come to: 1,000,000 for "ten million". */
const timesAtItsEnd = (said: string) => (new RegExp(`(?:(?:^|[ -])(?:${[...TIMES.keys()].join("|")}))+$`, "i").exec(said)?.[0].match(/\p{L}+/gu) ?? []).reduce((all, w) => all * TIMES.get(w.toLowerCase())!, 1);
/** A share in words: 50% is half. */
const inParts = (percent: number): string[] => ABOUT.flatMap(([is, , as]) => (as?.includes(Math.floor(percent)) ? [is] : []));
/** The ways to write a time, the first as it is: 17:30, 17.30, 5:30 and 5.30 are one, and so are 17:00, 5pm and 5. */
const timeWays = (hour: number, minutes: string, half = ""): string[] =>
  [hour, half ? (hour % 12) + (/p/i.test(half) ? 12 : 0) : hour % 12 || 12].flatMap((h) => (minutes === "00" ? [String(h)] : [`${h}:${minutes}`, oneWay(`${h}.${minutes}`)]));

/** One number as it is found. */
interface Found extends Pick<NumberSaid, "is" | "gives"> {
  /** How much it is before its million or its per cent, and those. The first number of a range shares them. */
  n?: number;
  by?: number;
  share?: string;
  /** What follows adds to it: "1万" before "2000人". */
  goesOn?: boolean;
  /** Its letter is a unit, or a word of its own: "5 m long". */
  apart?: boolean;
}
type Groups = Record<string, string | undefined>;

const IS_SHARE = new RegExp(`[%٪]|${SHARE_FIRST}`, "iu");
const LETTERS: Readonly<Record<string, number>> = { k: 1e3, m: 1e6, mn: 1e6, b: 1e9, bn: 1e9 };
/** What a figure comes to, and what else it can be taken for when it is what somebody gave. */
function ofFigure({ front = "", n = "", times, gap, letter, sign, percent, after, half, unit }: Groups, { times: words, commas }: Omit<Reader, "find">): Found {
  const isMoney = /\p{Sc}/u.test(front) || Boolean(sign ?? after);
  // "5m" is 5 million, "5 m" 5 metres unless it is money, and "5b" a door.
  const byLetter = letter && (isMoney || (!gap && !/^b$/i.test(letter))) ? LETTERS[letter.toLowerCase()]! : 0;
  const by = times ? (words.get(times.toLowerCase().replace(/\s/g, " ")) ?? 1) : byLetter;
  const apart = Boolean(letter && gap && !by);
  const digits = inDigits(n);
  const pieces = n.split(new RegExp(GAP, "u")).map((piece) => oneWay(inDigits(piece)));
  // "6 330ml bottles" are two numbers.
  if (pieces.length === 2 && /^\p{Nd}\P{Nd}/u.test(n) && unit) return { is: pieces, gives: [], apart };
  const share = percent || IS_SHARE.test(front) ? "%" : "";
  const value = by ? multiplied(digits, by) : oneWay(digits);
  const time = by || share ? null : /^(1?\d|2[0-4])(?:\.([0-5]\d))?$/.exec(digits);
  const ways = time && (time[2] || half) ? timeWays(Number(time[1]), time[2] ?? "00", half) : [];
  // "Am 12.02." gives the 12 of "12. Februar".
  const day = commas && !by && !share && !isMoney && !unit ? /^(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])$/.exec(digits) : null;
  return {
    // "9.30" may be a price, and "9.30am" can't.
    is: [half && time ? ways[0]! : `${value}${share}`],
    gives: [
      ...ways,
      ...(share ? inParts(Number(value)) : []),
      ...(day ? [oneWay(day[1]!), oneWay(day[2]!)] : []),
      // 50p is £0.50.
      ...(/^(?:p|c|ct)$/.test(unit ?? "") ? [multiplied(digits, 0.01)] : isMoney && Number(value) < 1 ? [multiplied(digits, 100)] : []),
      // A race of 5k, or a pole of 5m.
      ...(byLetter && !isMoney ? [oneWay(digits)] : []),
      // "12 250g" may be 12 of them.
      ...(pieces.length > 1 && (unit || share) ? pieces : []),
    ],
    ...(!unit && !half && { n: Number(digits) }),
    by: by || 1,
    share,
    goesOn: Boolean(times && STRAIGHT_ON.test(times)),
    apart,
  };
}

/** What one number comes to. Null for what only looks like one. */
function ofGroups(g: Groups, reader: Omit<Reader, "find">, text: string, at: number): Found | null {
  if (g.name) return null;
  if (g.d1) return { is: [g.d1, g.d2!, g.d3!].map((n) => oneWay(plainDigits(n))), gives: [] };
  if (g.h) {
    const ways = timeWays(Number(plainDigits(g.h)), plainDigits(g.min!), g.halfday);
    return { is: [ways[0]!], gives: ways };
  }
  if (g.hour) {
    const ways = timeWays(Number(plainDigits(g.hour)), g.minutes ? plainDigits(g.minutes).padStart(2, "0") : "30", g.late && "pm");
    return { is: [ways[0]!], gives: ways };
  }
  if (g.phone) return { is: [plainDigits(g.phone).replace(/\D/g, "")], gives: [] };
  if (g.about) return aboutAt(text, at) ?? null;
  if (!g.words) return ofFigure(g, reader);
  const [n, by, share] = [wordsAsNumber(g.words), timesAtItsEnd(g.words), g.share ? "%" : ""];
  return share || !SELDOM.test(g.words) ? { is: [`${n}${share}`], gives: share ? inParts(n) : [], n: n / by, by, share } : null;
}

/** A number as it is shown. A short one comes with the words beside it, and German writes a day as "12. Februar". */
function shown(text: string, at: number, end: number, inEnglish: boolean): string {
  const said = text.slice(at, end);
  if (!/^\p{Nd}{1,2}$/u.test(said)) return said;
  const before = /(?<![\p{L}\p{N}])\p{L}+ $/u.exec(text.slice(Math.max(0, at - MOST), at))?.[0] ?? "";
  const after = (inEnglish ? /^ \p{L}+(?![\p{L}\p{N}])/u : /^\.? \p{L}+(?![\p{L}\p{N}])/u).exec(text.slice(end, end + MOST))?.[0] ?? "";
  return `${before}${said}${after}`;
}

/** Every number in a text, in order. `inEnglish`: read the English words for one too. */
export function numbersSaid(text: string, language: string, inEnglish = !isNotEnglish(language)): NumberSaid[] {
  const { find, ...reader } = readerFor(language, inEnglish);
  const read = withoutAddresses(text);
  const out: NumberSaid[] = [];
  let last: (Found & { at: number; end: number }) | null = null;
  for (const found of read.matchAll(find)) {
    const g = found.groups!;
    let at = found.index;
    const before = last;
    last = null;
    const one = ofGroups(g, reader, read, at);
    if (!one) continue;
    const end = at + (one.apart ? `${g.front ?? ""}${g.n}` : found[0]).length;
    const { n, by = 1, share = "" } = one;
    if (before?.n !== undefined && n !== undefined) {
      const between = read.slice(before.end, at);
      if (before.goesOn && between.trim() === "" && n * by < before.by!) {
        // "1万2000人" is 12,000 of them.
        one.is = [`${Number(before.is[0]) + n * by}${share}`];
        at = before.at;
        out.pop();
      } else if (before.by === 1 && !before.share && (by > 1 || share) && before.n < n && TO.test(between)) {
        // The first of "5 to 10 million" is five million, and of "10-15%" ten per cent.
        const first = out.pop()!;
        out.push({ said: read.slice(before.at, end), is: [`${multiplied(String(before.n), by)}${share}`], gives: [...first.is, ...first.gives, ...(share ? inParts(before.n) : [])] });
      }
    }
    last = { ...one, at, end };
    out.push({ said: shown(read, at, end, inEnglish), is: one.is.map((is) => is.slice(0, MOST)), gives: one.gives, ...((g.d1 || /^\p{Nd}+$/u.test(read.slice(at, end))) && { plain: true }) });
  }
  return out;
}

/** Every number a text gives to whoever writes from it. Its English words count whatever language it is in. */
export const numbersGiven = (text: string, language: string): ReadonlySet<string> => new Set(numbersSaid(text, language, true).flatMap(({ is, gives }) => [...is, ...gives]));
