import { knownNumbers, numbersIn, unsourcedAt } from "@/lib/sites/vizzy/floor";

/**
 * The figures in a slide's words that nothing it was written from gives, as they are written. Digits in
 * any script count, with a unit on them or not. 310k is 310,000, so it isn't the 310 of the post, and a
 * sum of money has to be one there too, in the same currency. A number in a name doesn't count, as in
 * Q4 or B2B. What the sources spell out, as in three ovens, is a figure as well. Pure.
 */
export function unfounded(words: string, sources: readonly string[]): string[] {
  const said = inFull(words.replace(NAMES, (name) => (new RegExp(`^(?:${CODE})\\p{Nd}`, "iu").test(name) ? name : " ".repeat(name.length))));
  const all = inFull(inDigits(sources.join("\n"))).text;
  const known = knownNumbers(all);
  // "40" on a slide may be the 40% of the post. The other way round it may not.
  for (const number of [...known]) known.add(number.replace(/%$/, ""));
  const given = moneyIn(all);
  const sums = moneyIn(said.text);
  const found = [
    ...unsourcedAt(said.text, known).map(({ raw, at }) => {
      const sum = sums.find((each) => at >= each.at && at < each.at + each.written.length);
      return sum ? said.written(sum.at, sum.written) : said.written(at, raw);
    }),
    ...sums.filter(({ sign, number }) => !given.some((each) => each.number === number && each.sign === sign)).map(({ at, written }) => said.written(at, written)),
  ];
  return [...new Set(found)];
}

/** A letter with a number on it is a name, and round the clock is no count. */
const NAMES = /\p{Script=Latin}[\p{Script=Latin}\p{Nd}]*\p{Nd}+|(?<!\p{Nd})24\/7(?!\p{Nd})/gu;

/** Words and signs for the same money, which a name never starts with. */
const MONEY: Record<string, string> = {
  $: String.raw`\$|usd|aud|cad|nzd|sgd|hkd|dollars?|d[oó]lares`,
  "€": "€|eur|euros?",
  "£": "£|gbp|pounds?|quid",
  "¥": "[¥￥円元]|jpy|cny|rmb|yen|yuan",
  "₹": String.raw`₹|inr|rs\.?|rupees?`,
  kr: "kr|sek|nok|dkk|kronor|kroner",
  chf: "chf|franken",
  rand: String.raw`zar|rand|r(?=[ \u00A0]?\p{Nd}{2})`,
  rm: "rm|myr|ringgit",
};
const CODE = Object.values(MONEY).join("|");
const NUMBER = String.raw`\p{Nd}(?:[\p{Nd}.,٫٬]*\p{Nd})?`;
const SUM = new RegExp(String.raw`(\p{Sc}|(?<![\p{L}\p{Nd}])(?:${CODE}))[ \u00A0]?(${NUMBER})|(${NUMBER})[ \u00A0]?(\p{Sc}|(?:${CODE})(?![\p{L}\p{Nd}]))`, "giu");

interface Sum {
  sign: string;
  number: string;
  written: string;
  at: number;
}
function moneyIn(text: string): Sum[] {
  return [...text.matchAll(SUM)].flatMap((found): Sum[] => {
    const [written, before, one, two, after] = found;
    const sign = (before ?? after)!;
    const same = Object.keys(MONEY).find((key) => new RegExp(`^(?:${MONEY[key]})`, "iu").test(before ? `${sign}${one}` : sign)) ?? sign;
    const number = numbersIn(one ?? two ?? "")[0];
    return number ? [{ sign: same, number, written, at: found.index }] : [];
  });
}

/** What makes a number larger, or a share, when it stands right after it. Of two readings the one both sides share is fine. */
const SIZES: readonly [RegExp, number | "%"][] = [
  [/^(?:k|thousand|tausend|tsd|mille|mila|mil(?! mill)|千)$/iu, 1e3],
  [/^(?:万|萬|만)$/u, 1e4],
  [/^(?:M|[Mm]n|[Mm]io|[Mm](?:illions?|illionen|illones|ill[oó]n|ilh[aã]o|ilh[oõ]es|ilion[ei]))$/u, 1e6],
  [/^(?:億|亿|억)$/u, 1e8],
  [/^(?:B|bn|[Bb]illions?|[Mm]illiards?|[Mm]illiarden?|[Mm]rd|mil millones)$/u, 1e9],
  [/^(?:percent|per cent|prozent|procent|pour cent|por ciento|por cento|パーセント)$/iu, "%"],
];
const SIZED = new RegExp(String.raw`(${NUMBER})([ \u00A0]?)(mil millones|per cent|pour cent|por ciento|por cento|パーセント|[千万萬만億亿억]|[\p{Script=Latin}]+)(?![\p{Nd}])`, "gu");

/** The text with each number in full, and how any piece of it was written before. */
function inFull(text: string): { text: string; written: (at: number, piece: string) => string } {
  const changes: { from: number; to: number; was: string }[] = [];
  let shift = 0;
  const full = text.replace(SIZED, (found, number: string, _space: string, word: string, at: number) => {
    const before = text.slice(0, at);
    // Five metres, and five million pounds.
    const size = word === "m" && /\p{Sc}[ \u00A0]?$/u.test(before) ? 1e6 : SIZES.find(([words]) => words.test(word))?.[1];
    const plain = size && numbersIn(number)[0];
    if (!plain) return found;
    const now = size === "%" ? `${number}%` : String(Math.round(Number(plain) * size * 1e3) / 1e3);
    changes.push({ from: at + shift, to: at + shift + now.length, was: found });
    shift += now.length - found.length;
    return now;
  });
  return {
    text: full,
    written: (at, piece) => {
      const change = changes.find(({ from, to }) => from < at + piece.length && to > at);
      return (change ? `${full.slice(at, Math.max(at, change.from))}${change.was}${full.slice(change.to, Math.max(change.to, at + piece.length))}` : piece).trim();
    },
  };
}

/** Small numbers as people spell them out, in the languages most brands write in. A word that means something else too only lets a small number through. */
const SPELLED: readonly [number, string][] = [
  [1, "one"], [2, "two|deux|zwei|dos|due|二|两"], [3, "three|trois|drei|tres|tre|três|三"], [4, "four|quatre|vier|cuatro|quattro|quatro|四"], [5, "five|cinq|fünf|cinco|cinque|五"],
  [6, "six|sechs|seis|sei|六"], [7, "seven|sept|sieben|siete|sette|sete|七"], [8, "eight|huit|acht|ocho|otto|oito|八"], [9, "nine|neuf|neun|nueve|nove|九"], [10, "ten|dix|zehn|diez|dieci|dez|十"],
  [11, "eleven|onze|elf|once|undici"], [12, "twelve|douze|zwölf|doce|dodici|doze|dozen"], [15, "fifteen|quinze|fünfzehn|quince"], [20, "twenty|vingt|zwanzig|veinte|venti|vinte"],
  [30, "thirty|trente|dreißig|treinta|trenta|trinta"], [40, "forty|quarante|vierzig|cuarenta"], [50, "fifty|cinquante|fünfzig|cincuenta"], [60, "sixty|soixante|sechzig|sesenta"], [70, "seventy|siebzig|setenta"],
  [80, "eighty|achtzig|ochenta"], [90, "ninety|neunzig|noventa"], [100, "hundred|cent|hundert|cien|cento|cem"],
];
const numberOf = new Map(SPELLED.flatMap(([number, words]) => words.split("|").map((word) => [word, number] as const)));
const LATIN = [...numberOf.keys()].filter((word) => /^\p{Script=Latin}/u.test(word)).join("|");
const IN_WORDS = new RegExp(String.raw`(?<![\p{L}\p{Nd}])(${LATIN})(?:[- ](one|two|three|four|five|six|seven|eight|nine)(?!\p{L}))?(?!\p{L})|[二两三四五六七八九十](?![二三四五六七八九十百千])`, "giu");

function inDigits(text: string): string {
  return text.replace(IN_WORDS, (found, word?: string, unit?: string) => {
    const number = numberOf.get((word ?? found).toLowerCase())!;
    if (!unit) return String(number);
    const more = numberOf.get(unit.toLowerCase())!;
    return number >= 20 && number < 100 ? String(number + more) : `${number} ${more}`;
  });
}
