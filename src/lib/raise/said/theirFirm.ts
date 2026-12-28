import { getDomainWithoutSuffix } from "tldts";
import { ENDINGS, firmWords, otherScript, run } from "./firmWords";
import { isFirmGeneric } from "./introNames";

/** A fund's number: "Fund II", "Fund 3". */
const NUMBER = /^(?:\d{1,2}|i{1,3}|iv|vi{0,3}|ix|x)$/;
/** What people put in Firm when it names none. */
const NONE = new Set(["", "na", "none", "tbc", "tbd", "unknown"]);
/** How much of a name is read: enough to tell two firms apart, and quick when Firm holds a long note. */
const READ = 80;

const isPlain = (w: string): boolean => isFirmGeneric(w) || ENDINGS.has(w) || NUMBER.test(w);
/** Whether run together letters are only words that name no one firm: "venturecapital". */
function allPlain(s: string): boolean {
  const reached = new Set([0]);
  for (let i = 0; i < s.length; i++) if (reached.has(i)) for (let n = i + 1; n <= s.length; n++) if (isPlain(s.slice(i, n))) reached.add(n);
  return reached.has(s.length);
}

/** Whether two names can be one firm's, however they are spaced or shortened. */
function oneFirm(a: string[], b: string[]): boolean {
  const own = (words: string[]) => run(words.filter((w) => !isPlain(w)));
  const half = (x: string[], y: string[]) =>
    // One starts the other: "Larch" and "Larch River Partners", "J Fund" and "JFund".
    x.some((_, i) => run(x.slice(0, i + 1)) === run(y)) ||
    // Run together with a word any firm can have: "TealVC" and "Teal Ventures".
    (own(x).length > 1 && run(y).startsWith(own(x)) && allPlain(run(y).slice(own(x).length))) ||
    // Written without spaces, with its kind of company before or after: "山田ファンド" and "山田ファンド株式会社".
    (otherScript(x) && run(x).length > 1 && run(y).includes(run(x))) ||
    // Initials, the last words left out or not: "M&F" and "Moss and Fern Capital". Two are many firms', so only
    // three or more can stand beside another word: "LRP Capital" and "Larch River Partners".
    x.some((_, i) => i > 0 && [run(y), ...(i > 1 ? [own(y)] : [])].includes(x.slice(0, i + 1).map((w) => Array.from(w)[0]).join("")));
  return half(a, b) || half(b, a) || (own(a) !== "" && own(a) === own(b));
}

/**
 * Whether the company someone is linked to can be the firm their Firm names. When an investor moves
 * only their Firm changes, so what Companies knows is then about the firm they left. True when the
 * two can be one firm's names, by the company's name or its web address, and when nothing can tell:
 * a Firm that names none ("-", "TBC", "the fund"), or names in two scripts. Anything else is another
 * firm: a draft then goes without the company's facts, and the Intro panel says why. Pure.
 */
export function canBeTheirFirm(firm: string | null | undefined, company: { name?: string | null; domain?: string | null }): boolean {
  const words = (name: string | null | undefined) => firmWords((name ?? "").slice(0, READ));
  const named = words(firm);
  if (NONE.has(named.join("")) || (named.length === 1 && isPlain(named[0]!))) return true;
  const theirs = [words(company.name), words(getDomainWithoutSuffix(company.domain ?? ""))].filter((w) => w.length);
  if (!theirs.length || theirs.some((w) => oneFirm(named, w))) return true;
  return theirs.every((w) => otherScript(named) !== otherScript(w));
}

/** The fund someone is at, as an intro names it: the company they're linked to, unless their Firm names another. Pure. */
export function fundNameOf(firm: string | null, linked: { name?: string | null; domain?: string | null } | null): string | null {
  const name = linked && canBeTheirFirm(firm, linked) ? (linked.name ?? "").trim() : "";
  return name || firm;
}
