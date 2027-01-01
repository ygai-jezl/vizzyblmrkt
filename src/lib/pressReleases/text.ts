import { getMessage } from "@/lib/i18n/messages";
import { hasWords, type Release } from "./types";
import { RELEASE_MISSING_WORDS as MISSING, SUGGESTED_QUOTE } from "./words";

/**
 * How a release reads, from its parts: every copy of it, and the text search, Review and Vizzy read,
 * is made here. The few words that aren't the brand's own ("About Wrenfold Cycles") are in the
 * message catalog as `release.*`, in the language the release is written in. Pure and client-safe.
 */

export type ReleasePart =
  | { kind: "headline"; text: string }
  /** The place and the day, then the first paragraph. */
  | { kind: "opening"; lead: string; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "quote"; words: string; said: string; agreed: boolean }
  | { kind: "heading"; text: string };

/** Where a part is missing, what it needs: "[Add the date]". */
const gap = (part: "headline" | "place" | "date" | "opening" | "quote" | "person") => `[${MISSING[part].slice(0, -1)}]`;

/** A box's paragraphs. A new line always starts one. */
const paragraphs = (text: string) => text.split("\n").map((p) => p.trim()).filter(Boolean);

/** British dates for English, as everywhere in YouGrow, unless the release is in American English. */
const datesIn = (language: string) => (language === "en" ? "en-GB" : language);

/** 2027-02-03 as the release's language writes it: "3 February 2027". */
export const dayWords = (day: string, language: string): string =>
  new Intl.DateTimeFormat(datesIn(language), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC", numberingSystem: "latn" }).format(new Date(`${day}T12:00:00Z`));

/** What opens the first line: "HEXLEY, 3 February 2027." */
export const leadOf = ({ place, date, language }: Pick<Release, "place" | "date" | "language">): string =>
  getMessage(language, "release.lead", { place: place ? place.toLocaleUpperCase(language) : gap("place"), date: date ? dayWords(date, language) : gap("date") });

const MARKS = /["“”„«»「」]/g;
/** Somebody's own quote marks around the whole quote come off: the release puts in its language's. */
export const unmarked = (words: string) => (/^["“„«「]/.test(words) && /["”“»」]$/.test(words) && words.match(MARKS)?.length === 2 ? words.slice(1, -1).trim() : words);

export function partsOf(release: Release): ReleasePart[] {
  const { language } = release;
  const paragraph = (text: string): ReleasePart => ({ kind: "paragraph", text });
  const [first = gap("opening"), ...more] = paragraphs(release.opening);
  return [
    { kind: "headline", text: release.headline || gap("headline") },
    { kind: "opening", lead: leadOf(release), text: first },
    ...more.map(paragraph),
    ...release.blocks.flatMap((b): ReleasePart[] => {
      if (b.kind === "words") return paragraphs(b.text).map(paragraph);
      const person = b.person || gap("person");
      const words = unmarked(paragraphs(b.words).join(" ")) || gap("quote");
      return [{ kind: "quote", words: getMessage(language, "release.quote", { words }), said: b.role ? getMessage(language, "release.said", { person, role: b.role }) : person, agreed: Boolean(b.agreed) }];
    }),
    ...(release.about ? [{ kind: "heading" as const, text: getMessage(language, "release.about", { name: release.company }) }, ...paragraphs(release.about).map(paragraph)] : []),
  ];
}

/** Typed words as Markdown shows them exactly: nothing in them may start a heading, a list or a quote, or be read as HTML. */
const exactly = (text: string) =>
  text
    .replace(/</g, "\\<")
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
    .replace(/^(?=>|(?:#{1,6}|[-+*])(?:\s|$)|(?:[-*_]\s*){3,}$)/, "\\");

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
          return `# ${exactly(part.text)}`;
        case "heading":
          return `## ${exactly(part.text)}`;
        case "opening":
          return lead ? `${exactly(part.lead)} ${part.text.replace(/</g, "\\<")}` : exactly(part.text);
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

/**
 * The words search finds it by. A result shows a few of them with nothing around them, so a quote
 * nobody has agreed to isn't among them at all.
 */
export const releaseToFind = (release: Release): string => {
  const said = { ...release, blocks: release.blocks.filter((b) => b.kind === "words" || b.agreed) };
  return hasWords(said) ? releaseMarkdown(said) : "";
};

/**
 * The text an AI's draft and the release somebody approved are compared as, so YouGrow can tell what
 * they changed. Without the place and the day, which a person nearly always adds, and without who
 * agreed to what: neither says anything about the writing.
 */
export const releaseDraft = (release: Release): string => (hasWords(release) ? releaseMarkdown(release, { lead: false }) : "");
