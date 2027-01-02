import { releaseLine, type ReleaseLine } from "./lines";
import { eachLink } from "./links";
import { hasWords, type Release } from "./types";
import { RELEASE_GAPS, RELEASE_MISSING_WORDS as MISSING, SUGGESTED_QUOTE } from "./words";

/**
 * How a release reads, from its parts: every copy of it, and the text search, Review and Vizzy read,
 * is made here. The few words that aren't the brand's own ("About Wrenfold Cycles") are in the
 * language the release is written in (lines.ts). Pure and client-safe.
 */

export type ReleasePart =
  | { kind: "headline"; text: string }
  /** The place and the day, then the first paragraph. */
  | { kind: "opening"; lead: string; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "quote"; words: string; said: string; agreed: boolean }
  | { kind: "heading"; text: string };

/** What stands where a part is missing, and says what it needs: "[Add the date]". */
export const gapFor = (part: "headline" | "place" | "date" | "opening" | "quote" | "person") => `[${MISSING[part].slice(0, -1)}]`;

/**
 * A line of a release that has words of its own round the brand's, for a page that draws each part
 * by itself: “Ida Marsh, founder” is ["", "person", ", ", "role", ""]. Every second one names a part.
 */
export const around = (language: string, line: ReleaseLine): string[] => releaseLine(language, line).split(/\{(\w+)\}/);

/** A field's paragraphs. A new line always starts one. */
const paragraphs = (text: string) => text.split("\n").map((p) => p.trim()).filter(Boolean);

/** British dates for English, as everywhere in YouGrow, unless the release is in American English. */
const datesIn = (language: string) => (language === "en" ? "en-GB" : language);

/** 2027-02-03 as the release's language writes it: "3 February 2027". */
export const dayWords = (day: string, language: string): string =>
  new Intl.DateTimeFormat(datesIn(language), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC", numberingSystem: "latn" }).format(new Date(`${day}T12:00:00Z`));

/** The same where a full stop follows: Russian ends a day with one of its own, "3 февраля 2027 г." */
export const dayInLead = (day: string, language: string): string => dayWords(day, language).replace(/\.$/, "");

/** What opens the first line: "HEXLEY, 3 February 2027." */
export const leadOf = ({ place, date, language }: Pick<Release, "place" | "date" | "language">): string =>
  releaseLine(language, "lead", { place: place ? place.toLocaleUpperCase(language) : gapFor("place"), date: date ? dayInLead(date, language) : gapFor("date") });

const MARKS = /["“”„«»「」]/g;
/** Somebody's own quote marks around the whole quote come off: the release puts in its language's. */
export const unmarked = (words: string) => (/^["“„«「]/.test(words) && /["”“»」]$/.test(words) && words.match(MARKS)?.length === 2 ? words.slice(1, -1).trim() : words);

export function partsOf(release: Release): ReleasePart[] {
  const { language } = release;
  const paragraph = (text: string): ReleasePart => ({ kind: "paragraph", text });
  const [first = gapFor("opening"), ...more] = paragraphs(release.opening);
  return [
    { kind: "headline", text: release.headline || gapFor("headline") },
    { kind: "opening", lead: leadOf(release), text: first },
    ...more.map(paragraph),
    ...release.blocks.flatMap((b): ReleasePart[] => {
      if (b.kind === "words") return paragraphs(b.text).map(paragraph);
      const person = b.person || gapFor("person");
      const words = unmarked(paragraphs(b.words).join(" ")) || gapFor("quote");
      return [{ kind: "quote", words: releaseLine(language, "quote", { words }), said: b.role ? releaseLine(language, "said", { person, role: b.role }) : person, agreed: Boolean(b.agreed) }];
    }),
    ...(release.about ? [{ kind: "heading" as const, text: releaseLine(language, "about", { name: release.company }) }, ...paragraphs(release.about).map(paragraph)] : []),
  ];
}

/** A backslash before what Markdown would take for a mark of its own: one that opens anything, and the one that would end what a star, a tilde or a low line begins. */
const shown = (words: string) => words.replace(/[\\`<]|(?<!\s)[*~]|(?<!\s)_(?![\p{L}\p{N}])|&(?=#?\w+;)|\](?=\()/gu, "\\$&");
/** Words as Markdown shows them exactly. An address stays as it is, or it would lead somewhere else. */
const inLine = (text: string) => eachLink(text, (on, to) => (on === to ? to : `[${shown(on)}](${to})`), shown);

/** A whole line of them: nothing in it may start a heading, a list, a quote or a note of a link either. */
const exactly = (text: string) =>
  inLine(text)
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
    .replace(/^(?=>|(?:#{1,6}|[-+*])(?:\s|$)|(?:[-*_]\s*){3,}$|\[[^\]]+\]:)/, "\\");
/** A heading may not end in one of its own marks, which Markdown would leave out. */
const heading = (text: string) => exactly(text).replace(/(?<=\s)#+$/, "\\$&");

interface MarkdownAs {
  /** What goes over each quote nobody has agreed to. */
  suggested?: string;
  /** False leaves out the place and the day. */
  lead?: boolean;
}

export const releaseMarkdown = (release: Release, as?: MarkdownAs): string => markdownOf(partsOf(release), as);

/** A release's parts as Markdown. */
export function markdownOf(parts: readonly ReleasePart[], { suggested, lead = true }: MarkdownAs = {}): string {
  return parts
    .map((part) => {
      switch (part.kind) {
        case "headline":
          return `# ${heading(part.text)}`;
        case "heading":
          return `## ${heading(part.text)}`;
        case "opening":
          return lead ? `${exactly(part.lead)} ${inLine(part.text)}` : exactly(part.text);
        case "quote":
          return [...(suggested && !part.agreed ? [suggested, ""] : []), `> ${exactly(part.words)}`, ">", `> ${exactly(part.said)}`].join("\n");
        default:
          return exactly(part.text);
      }
    })
    .join("\n\n");
}

/**
 * The text kept on the release's piece, for Review and Vizzy to read: nothing until something is
 * written. A quote nobody has agreed to says so, so none of them can take it as said,
 * and the press contact is never in it.
 */
export const releaseBody = (release: Release): string => (hasWords(release) ? releaseMarkdown(release, { suggested: SUGGESTED_QUOTE }) : "");

/** Words that don't still ask somebody to check whether a person said them. */
export const isSeenTo = (words: string): boolean => !words.includes(RELEASE_GAPS.said);

/**
 * The words search finds it by. A result shows a few of them with nothing around them, so words
 * nobody is known to have said, in a quote or anywhere else, aren't among them at all.
 */
export const releaseToFind = (release: Release): string => {
  const seen = (words: string) => (isSeenTo(words) ? words : "");
  const said = {
    ...release,
    headline: seen(release.headline),
    opening: seen(release.opening),
    about: seen(release.about),
    blocks: release.blocks.filter((b) => (b.kind === "words" ? isSeenTo(b.text) : b.agreed)),
  };
  return hasWords(said) ? releaseMarkdown(said) : "";
};

/**
 * The text an AI's draft and the release somebody approved are compared as, so YouGrow can tell what
 * they changed. Without the place and the day, which a person nearly always adds, and without who
 * agreed to what: neither says anything about the writing.
 */
export const releaseDraft = (release: Release): string => (hasWords(release) ? releaseMarkdown(release, { lead: false }) : "");
