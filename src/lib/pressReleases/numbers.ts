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
  /** What it comes to: "1200000", "20%", "9:30", or "hundreds". A day in figures is three numbers. */
  is: string[];
  /** What it gives besides, to whoever writes from it: 300 riders are hundreds of them. */
  gives: string[];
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
const TIME = "(?<!\\p{Nd})(?<h>\\p{Nd}{1,2}):(?<min>\\p{Nd}{2})(?!\\p{Nd})";
/** One that starts as a phone number does, with enough digits to be one. */
const PHONE = `(?<!\\p{Nd})(?<phone>\\(?(?:\\+|(?=0))\\p{Nd}(?:[ \\u00a0()./-]{0,2}\\p{Nd}){7,13})(?!\\p{Nd})`;
/** A currency sign after its number, and not before the next one: "35 £". */
const SIGN = `${GAP}?\\p{Sc}(?!${GAP}?\\p{Nd})`;
/** A name with a digit in the middle: B2B, H2O. */
const NAME = `(?<![\\p{Script=Latin}\\p{Nd}])(?<name>\\p{Script=Latin}{1,3}\\p{Nd}(?![km]${END})\\p{Script=Latin}{1,2}${END})`;

const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ONES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const NTHS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth"];
const COUNT = new Map<string, number>([...ONES.map((w, i) => [w, i + 1] as const), ...NTHS.map((w, i) => [w, i + 1] as const), ...TENS.flatMap((w, i) => [[w, 20 + i * 10], [w.replace(/y$/, "ieth"), 20 + i * 10]] as const), ["half", 0.5]]);
const TIMES = new Map<string, number>([["dozen", 12], ["hundred", 100], ["thousand", 1e3], ["million", 1e6], ["billion", 1e9], ["trillion", 1e12]]);
const TIMES_WORDS = [...TIMES.keys()].join("|");
const WORD = [...[...COUNT.keys()].filter((w) => w !== "half").sort((a, b) => b.length - a.length), TIMES_WORDS].join("|");
/** "Twelve", "a dozen", "half a million", "two hundred and fifty thousand", "one and a half million", "twenty per cent". */
const IN_WORDS = `(?<words>(?:(?:half )?an? (?=(?:${TIMES_WORDS})${END}))?(?:${WORD})(?:(?:[ -]|(?<=hundred|thousand|million|billion) and )(?:${WORD})${END})*(?: and a half${END}(?: (?:${TIMES_WORDS})${END})?)?)(?<share> per ?cent)?${END}`;
/** On their own these are seldom a number: "one of the riders", "the first village". */
const SELDOM = /^(?:one|first|second|third)$/i;

/** How many, said without a number. Each is given by a text that says it too, or has a number it fits. */
const ABOUT: ReadonlyArray<readonly [is: string, said: string, fits: (n: number, percent: boolean) => boolean]> = [
  ["dozens", "dozens", (n, percent) => !percent && n >= 24 && n < 200],
  ["hundreds", "hundreds", (n, percent) => !percent && n >= 200 && n < 2e3],
  ["thousands", "thousands", (n, percent) => !percent && n >= 2e3 && n < 2e6],
  ["millions", "millions", (n, percent) => !percent && n >= 2e6],
  ["double", "doubled|doubling|twice|twofold", () => false],
  ["triple", "tripled|tripling|trebled|trebling|threefold", () => false],
  ["half", "halved|halving|half (?:of|the|its|our|their|all)", (n, percent) => percent && n === 50],
  ["two thirds", "two[ -]thirds of", (n, percent) => percent && n >= 66 && n <= 67],
  ["a third", "(?:a|one)[ -]third of", (n, percent) => percent && n >= 33 && n < 34],
  ["three quarters", "three[ -]quarters of", (n, percent) => percent && n === 75],
  ["a quarter", "(?:a|one)[ -]quarter of", (n, percent) => percent && n === 25],
];
const IN_ENGLISH = `(?<![\\p{L}\\p{N}])(?:(?<about>${ABOUT.map(([, said]) => said).join("|")})${END}|${IN_WORDS})`;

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
}
const readers = new Map<string, Reader>();

/** What finds the numbers in a language, whose own words for a million and a per cent come from the runtime. */
function readerFor(language: string, english: boolean): Reader {
  const key = `${language} ${english}`;
  const had = readers.get(key);
  if (had) return had;
  const times = new Map(TIMES);
  const percents = new Set(["%", "٪", "％"]);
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
  const figure = [
    `(?:(?<![\\p{Script=Latin}\\p{Nd}])(?<front>\\p{Script=Latin}*\\p{Sc}${GAP}?|\\p{Script=Latin}+|[%٪]))?(?<n>${NUMBER})`,
    `(?:(?:${GAP}|-)?(?<times>${anyOf(times.keys())})|(?<gap>${GAP}?)(?<letter>bn|mn|k|m|b)(?=(?<sign>${SIGN})?)(?![\\p{L}\\p{N}²³]))?`,
    `(?:(?<percent>${GAP}?(?:${anyOf(percents)}))|${SIGN}|(?<unit>\\p{Script=Latin}+))?`,
  ].join("");
  const made = { find: new RegExp([DAY, TIME, PHONE, NAME, figure, ...(english ? [IN_ENGLISH] : [])].join("|"), "giu"), times };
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
  for (const w of said.toLowerCase().split(/[ -]/)) {
    const times = TIMES.get(w);
    if (!times) part += COUNT.get(w) ?? 0;
    else if (times < 1e3) part = (part || 1) * times;
    else {
      all += (part || 1) * times;
      part = 0;
    }
  }
  return all + part;
}
const fitting = (n: number, percent = false) => ABOUT.flatMap(([is, , fits]) => (fits(n, percent) ? [is] : []));

const LETTERS: Readonly<Record<string, number>> = { k: 1e3, m: 1e6, mn: 1e6, b: 1e9, bn: 1e9 };
/** What a figure comes to, and what else it can be taken for when it is what somebody gave. */
function ofFigure({ front = "", n = "", times, gap, letter, sign, percent, unit }: Record<string, string | undefined>, words: Reader["times"]): { is: string[]; gives: string[]; /** Its letter is a unit, or a word of its own: "5 m long". */ apart: boolean } {
  const isMoney = /\p{Sc}/u.test(front) || Boolean(sign);
  // "5m" is 5 million, "5 m" 5 metres unless it is money, and "5b" a door.
  const byLetter = letter && (isMoney || (!gap && !/^b$/i.test(letter))) ? LETTERS[letter.toLowerCase()]! : 0;
  const by = times ? (words.get(times.toLowerCase().replace(/\s/g, " ")) ?? 1) : byLetter;
  const apart = Boolean(letter && gap && !by);
  const digits = inDigits(n);
  const pieces = n.split(new RegExp(GAP, "u")).map((piece) => oneWay(inDigits(piece)));
  // "6 330ml bottles" are two numbers.
  if (pieces.length === 2 && /^\p{Nd}\P{Nd}/u.test(n) && unit) return { is: pieces, gives: [], apart };
  const share = percent || /[%٪]/.test(front) ? "%" : "";
  const value = by ? multiplied(digits, by) : oneWay(digits);
  const time = by ? null : /^(1?\d|2[0-4])\.([0-5]\d)$/.exec(digits);
  return {
    is: [`${value}${share}`],
    gives: [
      ...fitting(Number(value), Boolean(share)),
      // A race of 5k, or a pole of 5m.
      ...(byLetter && !isMoney ? [oneWay(digits)] : []),
      // "9.30" can be a time.
      ...(time ? [`${Number(time[1])}:${time[2]}`] : []),
      // "12 250g" may be 12 of them.
      ...(pieces.length > 1 && (unit || share) ? pieces : []),
    ],
    apart,
  };
}

/** Every number in a text, in order. `inEnglish`: read the English words for one too. */
export function numbersSaid(text: string, language: string, inEnglish = !isNotEnglish(language)): NumberSaid[] {
  const { find, times } = readerFor(language, inEnglish);
  const read = withoutAddresses(text);
  const out: NumberSaid[] = [];
  for (const found of read.matchAll(find)) {
    const g = found.groups!;
    const add = (is: string[], gives: string[] = [], said = found[0]) => void out.push({ said, is: is.map((n) => n.slice(0, MOST)), gives });
    if (g.name) continue;
    if (g.d1) add([g.d1, g.d2!, g.d3!].map((n) => oneWay(plainDigits(n))));
    else if (g.h) {
      const [hour, minutes] = [Number(plainDigits(g.h)), plainDigits(g.min!)];
      add([`${hour}:${minutes}`], [minutes === "00" ? String(hour) : oneWay(`${hour}.${minutes}`)]);
    } else if (g.phone) add([plainDigits(g.phone).replace(/\D/g, "")]);
    else if (g.about) add([ABOUT.find(([, said]) => new RegExp(`^(?:${said})$`, "i").test(g.about!))![0]]);
    else if (g.words) {
      const n = wordsAsNumber(g.words);
      if (g.share || !SELDOM.test(g.words)) add([`${n}${g.share ? "%" : ""}`], fitting(n, Boolean(g.share)));
    } else {
      const { is, gives, apart } = ofFigure(g, times);
      const said = apart ? `${g.front ?? ""}${g.n}` : found[0];
      const end = found.index + said.length;
      const short = /^\p{Nd}{1,2}$/u.test(said);
      const before = short ? (/(?<![\p{L}\p{N}])\p{L}+ $/u.exec(read.slice(Math.max(0, found.index - MOST), found.index))?.[0] ?? "") : "";
      // German writes a day as "12. Februar".
      const after = short ? ((inEnglish ? /^ \p{L}+(?![\p{L}\p{N}])/u : /^\.? \p{L}+(?![\p{L}\p{N}])/u).exec(read.slice(end, end + MOST))?.[0] ?? "") : "";
      add(is, gives, `${before}${said}${after}`);
    }
  }
  return out;
}

/** Every number a text gives to whoever writes from it. Its English words count whatever language it is in. */
export const numbersGiven = (text: string, language: string): ReadonlySet<string> => new Set(numbersSaid(text, language, true).flatMap(({ is, gives }) => [...is, ...gives]));
