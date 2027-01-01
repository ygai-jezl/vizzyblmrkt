import { knownNumbers, unsourcedAt } from "@/lib/sites/vizzy/floor";
import { plainHeadline } from "../types";

/**
 * The figures in a slide's words that nothing it was written from gives, as they are written. Digits in
 * any script count, with a unit on them or not, and so do ten thousand and six days. 310k is 310,000, so it isn't
 * the 310 of the post. A sum of money has to be in a currency the post uses. What the post writes in
 * another way is still given: 1.5 million for 1,500,000, and 3 for three. A number in a name doesn't
 * count, as in Q4 or v2.0. `asWritten` is a text that is more about how to write than about the brand,
 * such as its skills: a figure of it counts only where the slide says it as it stands there. Pure.
 */
export function unfounded(words: string, sources: readonly string[], asWritten = ""): string[] {
  const all = inOne(sources.join("\n"));
  const given = figuresIn(all);
  const known = knownIn(all, given);
  const currencies = new Set([...all.matchAll(ANY_MONEY)].map(([sign]) => signOf(sign)));

  const text = inOne(plainHeadline(words)).replace(/[\u00A0\u202F]/g, " ").replace(NAMES, (name) => (isSum(name) || /^x\p{Nd}+$/iu.test(name) ? name : " ".repeat(name.length)));
  // Two numbers with a space between them, such as 6 330ml, are read as the Sites builder reads them.
  const unknown = new Set(unsourcedAt(text, known).map(({ at }) => at));
  const holds = ({ values, sized, at, sign }: Figure) => {
    if (!values.some((value) => known.has(value)) && (sized || unknown.has(at))) return false;
    if (!sign) return true;
    const sums = given.filter((each) => each.sign && each.values.some((value) => values.includes(value)));
    return currencies.has(sign) && (!sums.length || sums.some((each) => each.sign === sign));
  };
  // A headline may break its line between any two words. What stands in two places has an empty line between.
  const flat = text.replace(/(?<!\n)\n(?!\n)/g, " ");
  const spelled = spelledIn(flat).flatMap(({ value, written, long, at }) => {
    if (at === undefined || known.has(String(value))) return [];
    const to = at + written.length;
    if (long && value >= 100) return [{ written, at, to, sign: null }];
    // "Two ovens" is how people talk. "Six days a week" is a claim, as 6 days is.
    const time = value < 2 ? null : TIME_AFTER.exec(flat.slice(to, to + 24));
    return time ? [{ written: `${written}${time[0]}`, at, to, sign: null }] : [];
  });
  const made = [...figuresIn(text).filter((figure) => !holds(figure)), ...spelled];
  const skill = asWritten && inOne(plainHeadline(asWritten)).replace(/\s+/g, " ");
  return [...new Set(made.filter((each) => !skill || !standsIn(skill, flat, each)).map(({ written }) => written))];
}

/**
 * Whether a text has a figure as the slide says it: the same sum of money or telephone number, and any
 * other with the same word after it, or before it when none follows. "Under 60 characters" gives no 60 cafes.
 */
function standsIn(text: string, slide: string, { written, at, to, sign }: Pick<Figure, "written" | "at" | "to" | "sign">): boolean {
  const run = [...slide.matchAll(NUMBER_RUN)].find(({ 0: all, index }) => index <= at && at < index + all.length);
  const [from, end] = run ? [run.index, Math.max(to, run.index + run[0].length)] : [at, to];
  const figure = slide.slice(from, end);
  const next = /^[ -]?\p{L}+/u.exec(slide.slice(end, end + 40))?.[0];
  const before = /\p{L}+ $/u.exec(slide.slice(Math.max(0, from - 40), from))?.[0];
  const phrase = sign ? written : (figure.match(/\p{Nd}/gu)?.length ?? 0) > 6 ? figure : next ? figure + next : before ? before + figure : null;
  if (!phrase) return false;
  return new RegExp(String.raw`(?<![\p{L}\p{Nd}][.,:]?)${phrase.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}(?![.,:]?[\p{L}\p{Nd}])`, "iu").test(text);
}
/** 020 7946 0991, 9:30 or 12/05/2027: numbers that are one. */
const NUMBER_RUN = /\p{Nd}+(?:(?:[.,:/-]|[ ()]{1,2})\p{Nd}+)*/gu;

interface Figure {
  /** What it may be worth, in digits: 5m is five metres, or five million. */
  values: string[];
  /** A word after it says how large it is, or that it's a share, so its digits alone aren't it. */
  sized: boolean;
  sign: string | null;
  written: string;
  /** From its first digit to the end of its size. */
  at: number;
  to: number;
}

function figuresIn(text: string): Figure[] {
  return unsourcedAt(text, new Set()).map(({ joined, raw, at }) => {
    const end = at + raw.length;
    const before = MONEY_BEFORE.exec(text.slice(Math.max(0, at - 12), at))?.[0] ?? "";
    const word = joined.endsWith("%") ? "" : (WORD_AFTER.exec(text.slice(end, end + 24))?.[0] ?? "");
    const unit = word.trim();
    const size = SIZES.find(([words]) => words.test(unit))?.[1];
    // A small letter is a unit too, unless it's money.
    const perhaps = !size && /^[mb]$/.test(unit) ? (unit === "m" ? 1e6 : 1e9) : undefined;
    const times = (by: number) => plain(String(Math.round(Number(joined) * by * 1e3) / 1e3));
    const money = (from: number) => MONEY_AFTER.exec(text.slice(from, from + 24));
    const after = before ? null : money(end + (size || perhaps ? word.length : 0));
    const sign = before || after?.[1];
    const values = size === "%" ? [`${plain(joined)}%`] : size ? [times(size)] : perhaps ? [...(sign ? [] : [plain(joined)]), times(perhaps)] : [plain(joined)];
    return { values, sized: !!size || !!(perhaps && sign), sign: sign ? signOf(sign) : null, written: `${before}${raw}${size || (perhaps && sign) ? word : ""}${after?.[0] ?? ""}`.trim(), at, to: end + (size || perhaps ? word.length : 0) };
  });
}

/** Every number the sources give, however they write it. */
function knownIn(text: string, given: readonly Figure[]): Set<string> {
  // With its size, a number is another one: 4.2k gives no 4.2.
  const unsized = given.reduce((now, { sized, at, to }) => (sized ? `${now.slice(0, at)}${" ".repeat(to - at)}${now.slice(to)}` : now), text);
  const known = new Set<string>([...given.flatMap(({ values }) => values), ...spelledIn(text).map(({ value }) => String(value))]);
  for (const number of knownNumbers(unsized)) known.add(number).add(plain(number));
  // "40" on a slide may be the 40% of the post. The other way round it may not.
  for (const number of [...known]) known.add(number.replace(/%$/, ""));
  return known;
}

/** 5.00 is 5, and 3.50 is 3.5. */
const plain = (number: string) => (/\.\d*0%?$/.test(number) ? number.replace(/\.?0+(%?)$/, "$1") : number);

/** 1万2000 is one number. */
const inOne = (text: string) => text.replace(/(\p{Nd}+)[万萬](\p{Nd}{1,4})(?!\p{Nd})/gu, (_, tens: string, rest: string) => String(Number(tens) * 1e4 + Number(rest)));

/** A letter with a number on it is a name, and round the clock is no count. */
const NAMES = /\p{Script=Latin}[\p{Script=Latin}\p{Nd}]*\p{Nd}+(?:\.\p{Nd}+)*|(?<!\p{Nd})24\/7(?!\p{Nd})/gu;

/** Words and signs for the same money. */
const MONEY: Record<string, string> = {
  $: String.raw`\$|usd|aud|cad|nzd|sgd|hkd|dollars?|d[oó]lares|ドル`,
  "€": "€|eur|euros?|ユーロ",
  "£": "£|gbp|pounds?|quid",
  "¥": "[¥￥円元]|jpy|cny|rmb|yen|yuan",
  "₹": "₹|inr|rs|rupees?",
  kr: "kr|sek|nok|dkk|kronor|kroner",
  chf: "chf|franken",
  rand: "zar|rand",
  rm: "rm|myr|ringgit",
};
const CODE = Object.values(MONEY).join("|");
const SPACE = String.raw`[ \u00A0\u202F]?`;
const MONEY_BEFORE = new RegExp(String.raw`(?:\p{Sc}|(?<![\p{L}\p{Nd}])(?:${CODE})\.?|(?<![\p{L}\p{Nd}])R)${SPACE}$`, "iu");
const MONEY_AFTER = new RegExp(String.raw`^\.?${SPACE}(?:de |d['’]|US |U\.S\. )?(\p{Sc}|(?:${CODE})(?!\p{L}))`, "iu");
const ANY_MONEY = new RegExp(String.raw`\p{Sc}|(?<!\p{L})(?:${CODE})(?!\p{L})|(?<![\p{L}\p{Nd}])R(?=[ ]?\p{Nd}{2})`, "giu");
const isSum = (name: string) => new RegExp(String.raw`^(?:(?:${CODE})\p{Nd}|R\p{Nd}{2})`, "iu").test(name);
/** One name for each currency, however it's written. */
function signOf(sign: string): string {
  const word = sign.replace(/[.\s]+$/, "").toLowerCase();
  return word === "r" ? "rand" : (Object.keys(MONEY).find((key) => new RegExp(`^(?:${MONEY[key]})$`, "iu").test(word)) ?? word);
}

/** The word right after a number, which may say how large it is. */
const WORD_AFTER = new RegExp(String.raw`^${SPACE}(?:mil millones|per cent|pour cent|por ciento|por cento|パーセント|[千万萬만億亿억]|\p{Script=Latin}+)(?!\p{Nd})`, "u");
/** What makes a number larger, or a share. A capital M is a million, and a small one is more often a unit. */
const SIZES: readonly [RegExp, number | "%"][] = [
  [/^(?:k|thousand|tausend|tsd|mille|mila|mil|千)$/iu, 1e3],
  [/^(?:万|萬|만)$/u, 1e4],
  [/^(?:M|[Mm]n|[Mm]io|[Mm](?:illions?|illionen|illones|ill[oó]n|ilh[aã]o|ilh[oõ]es|ilion[ei]))$/u, 1e6],
  [/^(?:億|亿|억)$/u, 1e8],
  [/^(?:B|bn|[Bb]illions?|[Mm]illiards?|[Mm]illiarden?|[Mm]rd|mil millones)$/u, 1e9],
  [/^(?:percent|per cent|prozent|procent|pour cent|por ciento|por cento|パーセント)$/iu, "%"],
];

/** Numbers as people spell them out, in the languages most brands write in. A word that means something else too only lets a small number through. */
const SPELLED: readonly [number, string][] = [
  [1, "one|eine?|una?"], [2, "two|deux|zwei|dos|due|二|两"], [3, "three|trois|drei|tres|tre|três|三"], [4, "four|quatre|vier|cuatro|quattro|quatro|四"], [5, "five|cinq|fünf|cinco|cinque|五"],
  [6, "six|sechs|seis|sei|六"], [7, "seven|sept|sieben|siete|sette|sete|七"], [8, "eight|huit|acht|ocho|otto|oito|八"], [9, "nine|neuf|neun|nueve|nove|九"], [10, "ten|dix|zehn|diez|dieci|dez|十"],
  [11, "eleven|onze|elf|once|undici"], [12, "twelve|douze|zwölf|doce|dodici|doze|dozen"], [13, "thirteen|treize|dreizehn|trece"], [14, "fourteen|quatorze|vierzehn|catorce"], [15, "fifteen|quinze|fünfzehn|quince"],
  [16, "sixteen|seize|sechzehn|dieciséis"], [17, "seventeen|dix-sept|siebzehn|diecisiete"], [18, "eighteen|dix-huit|achtzehn|dieciocho"], [19, "nineteen|dix-neuf|neunzehn|diecinueve"], [20, "twenty|vingt|zwanzig|veinte|venti|vinte"],
  [30, "thirty|trente|dreißig|treinta|trenta|trinta"], [40, "forty|quarante|vierzig|cuarenta|quarenta"], [50, "fifty|cinquante|fünfzig|cincuenta|cinquanta"], [60, "sixty|soixante|sechzig|sesenta"], [70, "seventy|soixante-dix|siebzig|setenta"],
  [80, "eighty|quatre-vingts|quatre-vingt|achtzig|ochenta"], [90, "ninety|quatre-vingt-dix|neunzig|noventa"], [100, "hundred|cent|cents|hundert|cien|ciento|cento|cem"], [1e3, "thousand|mille|tausend|mil|mila"], [1e6, "million|millions|millionen|millón|millones|milione|milioni|milhão|milhões"],
];
const WORTH = new Map(SPELLED.flatMap(([number, words]) => words.split("|").map((word) => [word, number] as const)));
const LATIN = [...WORTH.keys()].filter((word) => /^\p{Script=Latin}/u.test(word)).sort((a, b) => b.length - a.length).join("|");
const IN_WORDS = new RegExp(String.raw`(?<![\p{L}\p{Nd}])(?:${LATIN})(?:(?: | ?-|-| and | et | y | e )(?:${LATIN})(?!\p{L}))*(?!\p{L})|[二两三四五六七八九十](?![二三四五六七八九十百千])`, "giu");
const ONE_WORD = new RegExp(String.raw`(?<!\p{L})(?:${LATIN})(?!\p{L})|[二两三四五六七八九十]`, "giu");

/** What a number counts when it says how long or how often, in the languages above that write with spaces. */
const TIME_AFTER = /^[ -](?:seconds?|minutes?|hours?|days?|nights?|weeks?|months?|years?|times|secondes|heures?|jours?|nuits|semaines?|mois|ans|ann[ée]es|fois|sekunden|minuten|stunden?|tagen?|nächten?|wochen?|monaten?|jahren?|segundos|minut[oi]s?|horas?|d[ií]as?|noches|semanas?|mes[ei]s|años|veces|secondi|ore|giorni|notti|settimane|mesi|anni|volte|noites|anos|vezes)(?!\p{L})/iu;

/** Whether a word goes on with the number before it: "twenty five", "two hundred". "Three ten-minute walks" has two numbers. */
function goesOn(before: { word: string; worth: number }, worth: number): boolean {
  if (worth > 100) return before.worth !== worth;
  if (worth === 100) return before.worth >= 1e3 || (before.worth < 20 && before.worth !== 10);
  return before.worth >= 100 || (before.worth >= 20 && worth < (/^(?:soixante|quatre-vingts?)$/i.test(before.word) ? 20 : 10));
}

/** Each number that is spelled out, and every word of it by itself: "once five" is two. `at` is where it starts, for the whole of it. */
function spelledIn(text: string): { value: number; written: string; long: boolean; at?: number }[] {
  return [...text.matchAll(IN_WORDS)].flatMap(({ 0: run, index }) => {
    const numbers: { word: string; worth: number; at: number }[][] = [];
    for (const { 0: word, index: at } of run.matchAll(ONE_WORD)) {
      const worth = WORTH.get(word.toLowerCase());
      if (!worth) continue;
      const last = numbers.at(-1);
      if (last && goesOn(last.at(-1)!, worth)) last.push({ word, worth, at });
      else numbers.push([{ word, worth, at }]);
    }
    return numbers.flatMap((words) => {
      let [whole, now] = [0, 0];
      for (const { worth } of words) {
        if (worth === 100) now = (now || 1) * 100;
        else if (worth > 100) [whole, now] = [whole + (now || 1) * worth, 0];
        else now += worth;
      }
      const [first, last] = [words[0]!, words.at(-1)!];
      const written = run.slice(first.at, last.at + last.word.length);
      const long = words.length > 1;
      return [{ value: whole + now, written, long, at: index + first.at }, ...(long ? words.map(({ worth }) => ({ value: worth, written, long: false })) : [])];
    });
  });
}
