import { languageName } from "@/lib/i18n/locale";
import { isNotEnglish } from "@/lib/i18n/writingLanguage";
import { withoutDay } from "./given";
import { LINK, plainAddress, siteOf } from "./links";
import { numbersGiven, numbersSaid } from "./numbers";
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

type InTime = Words & Pick<Release, "date" | "language">;
/** The numbers a release gives. Its own day isn't one of them, wherever it is said. */
const numbersIn = (release: InTime) => numbersSaid(release.date ? withoutDay(everything(release), release.date, release.language) : everything(release), release.language);

/**
 * The numbers in a release that what it was written from doesn't have. What it says already (`stands`)
 * gives only the very numbers in it: one still waiting for somebody can't vouch for another way to say
 * it. The year it goes out in is no news, where it is written as a year.
 */
export function numbersNotGiven(release: InTime, given: string, stands = ""): string[] {
  const known = new Set([...numbersGiven(given, release.language), ...numbersSaid(stands, release.language, true).flatMap(({ is }) => is)]);
  const year = release.date.slice(0, 4);
  return [...new Set(numbersIn(release).flatMap(({ is, plain }) => is.filter((n) => !known.has(n) && !(plain && n === year))))].slice(0, RELEASE_LIMITS.unsure);
}

/** The ones on its list that the release still gives, each as it writes it: "£1,200" for 1200. */
export function stillUnsure(release: InTime, unsure: readonly string[]): Array<{ number: string; said: string }> {
  if (!unsure.length) return [];
  const all = numbersIn(release);
  return unsure.flatMap((number) => all.filter(({ is }) => is.includes(number)).slice(0, 1).map(({ said }) => ({ number, said })));
}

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
  [...text.matchAll(LINK)].filter(([, on, to]) => ![plainAddress(to!), siteOf(to!), company.trim().toLowerCase()].includes(plainAddress(on!))).map(([, on]) => on!);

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
  unsure.forEach(({ number, said }) => look("numbers", SAY.number(said), { number }));
  if (!unsure.length) fine("numbers", english ? SAY.numbers : SAY.figures);

  const advert = english ? advertWordsIn(text).slice(0, MOST) : [];
  advert.forEach((word) => look("news", SAY.advert(word)));
  const loud = /[!！]/.test(text);
  if (loud) look("news", SAY.loud);
  if (!english) look("language", SAY.unread(languageName(release.language)));
  else if (!advert.length && !loud) fine("news", SAY.news);

  const keyword = keywordLinksIn(everything(release), release.company);
  keyword.slice(0, MOST).forEach((on) => look("links", SAY.link(on)));
  if (!keyword.length && /https?:\/\//i.test(everything(release))) fine("links", SAY.links);

  if (release.date && release.date < today) look("date", SAY.passed(sayDay(release.date, today)));
  const characters = [...release.headline].length;
  if (characters > RELEASE_LIMITS.headline) look("headline", SAY.long(characters));
  if (!release.about) look("about", SAY.about(release.company));
  if (!contact) look("contact", SAY.contact);
  if (english && RAISE.test(everything(release))) look("raise", SAY.raise);
  return out;
}
