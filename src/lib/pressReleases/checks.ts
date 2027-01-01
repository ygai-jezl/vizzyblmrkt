import { languageName } from "@/lib/i18n/locale";
import { isNotEnglish } from "@/lib/i18n/writingLanguage";
import { knownNumbers, unsourcedNumbers } from "@/lib/sites/vizzy/floor";
import { LINK, plainAddress } from "./links";
import { dayWords } from "./text";
import { hasWords, RELEASE_LIMITS, type Release } from "./types";
import { RELEASE_CHECK_WORDS as SAY } from "./words";

/**
 * What to look at before a press release goes out (learning line release_checks): fixed rules, the
 * same for every brand. None of them stops anybody, as a person may know better. What does stop an
 * approval is in missing.ts. Worked out from the release alone, so its page and Vizzy say the same.
 * Pure and client-safe.
 */

export interface ReleaseCheck {
  name: "numbers" | "news" | "links" | "date" | "headline" | "about" | "contact" | "raise" | "language";
  /** False: somebody should look at it. */
  ok: boolean;
  say: string;
  /** The number in question, as `unsure` holds it, for the button that says it is right. */
  number?: string;
}

/** What a release says, as it is stored or as it is sent to be saved. */
type Words = Pick<Release, "headline" | "opening" | "about"> & {
  blocks: ReadonlyArray<{ kind: "words"; text: string } | { kind: "quote"; words: string; person: string; role: string }>;
};
/** What the company says in its own voice. What somebody is quoted as saying may be as warm as they like. */
const told = ({ headline, opening, blocks, about }: Words) => [headline, opening, ...blocks.map((b) => (b.kind === "words" ? b.text : "")), about].join("\n");
const everything = (release: Words) => [told(release), ...release.blocks.flatMap((b) => (b.kind === "quote" ? [b.words, b.person, b.role] : []))].join("\n");

const ADDRESS = /https?:\/\/[^\s()<>]+/g;
/** Words whose numbers say something: no web address, and no name with a digit in it, such as B2B. */
const sayingNumbers = (text: string) => text.replace(LINK, "$1").replace(ADDRESS, " ").replace(/(?<=\p{Script=Latin})\p{Nd}[\p{L}\p{Nd}]*/gu, " ");

const UNDER_TWENTY = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const TIMES: Record<string, number> = { dozen: 12, hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
const TIMES_WORDS = Object.keys(TIMES).join("|");
/** "One" and "a" count only before a hundred or the like: on their own they are seldom a number ("one of the riders"). */
const IN_WORDS = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:(${TENS.join("|")})(?:[ -](${UNDER_TWENTY.slice(0, 9).join("|")}))?|(${UNDER_TWENTY.slice(1).join("|")}))(?:[ -](${TIMES_WORDS}))?|(?:an?|one) (${TIMES_WORDS}))(?![\\p{L}\\p{N}])`, "giu");
/** English numbers in words as figures, so that "twelve" and "12" are the same number. */
const inFigures = (text: string) =>
  text.replace(IN_WORDS, (_all, ...[tens, one, small, times, single]: Array<string | undefined>) => {
    const at = (list: readonly string[], word = "") => list.indexOf(word.toLowerCase()) + 1;
    const count = tens ? (at(TENS, tens) + 1) * 10 + at(UNDER_TWENTY, one) : small ? at(UNDER_TWENTY, small) : 1;
    return String(count * (TIMES[(times ?? single ?? "").toLowerCase()] ?? 1));
  });

/**
 * The numbers in a release that what it was written from doesn't have, in any script or way of
 * writing them, and in words where it is in English. Its own day doesn't count.
 */
export function numbersNotGiven(release: Words & Pick<Release, "date" | "language">, given: string): string[] {
  const known = knownNumbers([given, inFigures(given), release.date && dayWords(release.date, "en")].join("\n"));
  const said = sayingNumbers(everything(release));
  return [...new Set(unsourcedNumbers(isNotEnglish(release.language) ? said : inFigures(said), known))].slice(0, RELEASE_LIMITS.unsure);
}

/** The ones on the list that the release still says. */
export const stillUnsure = (release: Words, unsure: readonly string[]): string[] => {
  const text = sayingNumbers(everything(release));
  const said = knownNumbers(`${text}\n${inFigures(text)}`);
  return unsure.filter((n) => said.has(n));
};

/** A number as the release writes it: "£1,200" for 1200, or "twelve" for 12. A short one comes with the words beside it: "1" says little, and "Monday 1 February" says which. */
const asWritten = (release: Words, number: string): string => {
  const text = sayingNumbers(everything(release));
  const figures = [...text.matchAll(/(?:(?<!\p{L})\p{L}+ )?(\p{Sc}?\p{Nd}[\p{Nd}.,٫٬，．\u00a0\u202f]*(?:[ \u00a0\u202f]?[%٪％])?)(?: \p{L}+(?![\p{L}\p{N}]))?/gu)].map(([beside, said]) => [said!, /^\p{Nd}{1,2}[.,]?$/u.test(said!) ? beside : said!] as const);
  const inWords = (text.match(IN_WORDS) ?? []).map((said) => [said, said] as const);
  return [...figures, ...inWords].find(([said]) => knownNumbers(inFigures(said)).has(number))?.[1].replace(/[.,]$/, "") ?? number;
};

/** What an advert says and news doesn't. English, as is every list here. */
const ADVERT = [
  "best-in-class", "world-class", "world-leading", "industry-leading", "market-leading", "leading provider", "number one choice", "second to none", "one of a kind", "one-of-a-kind",
  "cutting-edge", "cutting edge", "state-of-the-art", "groundbreaking", "ground-breaking", "revolutionary", "revolutionise", "revolutionize", "revolutionising", "revolutionizing", "game-changing", "game-changer", "next-level",
  "unparalleled", "unrivalled", "unrivaled", "unbeatable", "unmatched", "amazing", "incredible", "awesome", "stunning", "breathtaking", "must-have", "the ultimate", "perfect solution",
  "excited to announce", "thrilled to announce", "proud to announce", "delighted to announce", "pleased to announce",
  "buy now", "order now", "shop now", "act now", "book now", "sign up today", "click here", "don't miss", "limited time", "limited-time", "special offer", "hurry", "risk-free", "no obligation", "100% free",
];
const wholeWords = (phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");
const ADVERT_RES = ADVERT.map((phrase) => [phrase, wholeWords(phrase)] as const);
const advertWordsIn = (text: string): string[] => {
  const t = text.toLowerCase().replace(/[’‘]/g, "'").replace(/[‐‑]/g, "-").replace(/\s+/g, " ");
  return ADVERT_RES.filter(([, re]) => re.test(t)).map(([phrase]) => phrase);
};

/** News about money from investors. Money raised for a good cause can read the same, so what it says starts with "If". */
const RAISE = /\b(?:pre-?seed|seed (?:round|funding|investment)|series [a-h]\b|(?:funding|investment|equity) round|round of (?:funding|investment)|rais(?:e|es|ed|ing) (?:(?:a|an|over|more|than|nearly|almost|another|up|to|its|our|first) )*\p{Sc}|venture capital|angel invest\w*|new investors?|crowdfund\w*|share offer|equity (?:funding|investment|raise))/iu;

/** Links whose words are neither the company's name nor the address itself. Search engines take those in a press release for spam. */
const keywordLinksIn = (text: string, company: string): string[] =>
  [...text.matchAll(LINK)].filter(([, on, to]) => ![plainAddress(to!), plainAddress(to!).split("/")[0]!, company.trim().toLowerCase()].includes(plainAddress(on!))).map(([, on]) => on!);

/** The day as the page says it: "1 February", with its year when that isn't this one. */
const sayDay = (day: string, today: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }), timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

const MOST = 3;

/** `contact`: whether the brand names somebody the press can reach. `today`: the day it is for the brand, as 2027-02-03. */
export function checksOn(release: Release, { contact, today }: { contact: boolean; today: string }): ReleaseCheck[] {
  if (!hasWords(release)) return [];
  const out: ReleaseCheck[] = [];
  const look = (name: ReleaseCheck["name"], say: string, more: Pick<ReleaseCheck, "number"> = {}) => void out.push({ name, ok: false, say, ...more });
  const fine = (name: ReleaseCheck["name"], say: string) => void out.push({ name, ok: true, say });
  const text = told(release);
  const english = !isNotEnglish(release.language);

  const unsure = stillUnsure(release, release.unsure);
  unsure.forEach((number) => look("numbers", SAY.number(asWritten(release, number)), { number }));
  if (!unsure.length) fine("numbers", SAY.numbers);

  const advert = english ? advertWordsIn(text).slice(0, MOST) : [];
  advert.forEach((word) => look("news", SAY.advert(word)));
  const loud = /[!！]/.test(text);
  if (loud) look("news", SAY.loud);
  if (!english) look("language", SAY.unread(languageName(release.language)));
  else if (!advert.length && !loud) fine("news", SAY.news);

  const keyword = keywordLinksIn(everything(release), release.company);
  keyword.slice(0, MOST).forEach((on) => look("links", SAY.link(on)));
  if (!keyword.length && everything(release).search(ADDRESS) >= 0) fine("links", SAY.links);

  if (release.date && release.date < today) look("date", SAY.passed(sayDay(release.date, today)));
  const characters = [...release.headline].length;
  if (characters > RELEASE_LIMITS.headline) look("headline", SAY.long(characters));
  if (!release.about) look("about", SAY.about(release.company));
  if (!contact) look("contact", SAY.contact);
  if (english && RAISE.test(everything(release))) look("raise", SAY.raise);
  return out;
}
