import { knownNumbers, numbersIn, unsourcedAt } from "@/lib/sites/vizzy/floor";

/**
 * The figures in a slide's words that nothing it was written from gives, as they are written. Digits in
 * any script count, with a unit on them or not. A number in a name does not, as in Q4 or B2B, and a sum
 * of money has to be in the same currency. Pure.
 */
export function unfounded(words: string, sources: readonly string[]): string[] {
  const said = words.replace(NAMES, (name) => " ".repeat(name.length));
  const all = sources.join("\n");
  const known = knownNumbers(all);
  // "40" on a slide may be the 40% of the post. The other way round it may not.
  for (const number of [...known]) known.add(number.replace(/%$/, ""));
  const missing = unsourcedAt(said, known).map(({ raw, at }) => withSign(said, at, raw));
  const given = moneyIn(all);
  const other = moneyIn(said).filter(({ sign, number }) => given.some((each) => each.number === number) && !given.some((each) => each.number === number && each.sign === sign));
  return [...new Set([...missing, ...other.map(({ written }) => written)])];
}

/** A letter with a number on it is a name, and round the clock is no count. */
const NAMES = /\p{Script=Latin}[\p{Script=Latin}\p{Nd}]*\p{Nd}+|(?<!\p{Nd})24\/7(?!\p{Nd})/gu;

const SUM = /(\p{Sc})[ \u00A0]?(\p{Nd}[\p{Nd}.,]*)|(\p{Nd}[\p{Nd}.,]*)[ \u00A0]?(\p{Sc})/gu;
function moneyIn(text: string): { sign: string; number: string; written: string }[] {
  return [...text.matchAll(SUM)].flatMap(([written, before, one, two, after]) => numbersIn(one ?? two ?? "").map((number) => ({ sign: before ?? after!, number, written: written.replace(/[.,]$/, "") })));
}

/** With its currency, when that stands right before it or after it. */
function withSign(text: string, at: number, raw: string): string {
  const before = /\p{Sc}[ \u00A0]?$/u.exec(text.slice(0, at))?.[0] ?? "";
  const after = before ? "" : (/^[ \u00A0]?\p{Sc}/u.exec(text.slice(at + raw.length))?.[0] ?? "");
  return `${before}${raw.trim()}${after}`;
}
