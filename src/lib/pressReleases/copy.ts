import { escapeHtml } from "@/lib/content/blog/markdown";
import { localeInfo } from "@/lib/i18n/locale";
import { getMessage } from "@/lib/i18n/messages";
import type { PressContact } from "@/lib/types/pressDetails";
import { eachLink } from "./links";
import { markdownOf, partsOf, type ReleasePart } from "./text";
import type { Release } from "./types";
import { RELEASE_COPY_WORDS, SUGGESTED_QUOTE } from "./words";

/**
 * A press release to paste somewhere else: a service's form, an email or a document. It has the
 * words on its page and nothing of ours, and it ends with the brand's press contact, which is added
 * here and kept in no release. While nobody has approved it, its first line says so, and so does
 * each quote nobody has agreed to. Pure and client-safe.
 */

export const COPY_KINDS = ["text", "markdown", "html"] as const;
export type CopyKind = (typeof COPY_KINDS)[number];

/** The press contact in one line: "Ida Marsh, press@wrenfold.example, 01632 960145". */
export const contactLine = ({ name, email, phone }: PressContact): string => [name, email, phone].filter(Boolean).join(", ");

const partsToCopy = (release: Release, contact: PressContact | null): ReleasePart[] => [
  ...(release.approved ? [] : [{ kind: "paragraph" as const, text: RELEASE_COPY_WORDS.draft }]),
  ...partsOf(release),
  ...(contact ? [{ kind: "heading" as const, text: getMessage(release.language, "release.contact") }, { kind: "paragraph" as const, text: contactLine(contact) }] : []),
];

/** A link as plain text shows it: its words, then its address where the words aren't that already. */
const spelledOut = (text: string) => eachLink(text, (on, to) => (on === to ? to : `${on} (${to})`));

const asText = (part: ReleasePart): string => {
  switch (part.kind) {
    case "opening":
      return `${part.lead} ${spelledOut(part.text)}`;
    case "quote":
      return [...(part.agreed ? [] : [SUGGESTED_QUOTE]), spelledOut(part.words), part.said].join("\n");
    case "paragraph":
      return spelledOut(part.text);
    default:
      return part.text;
  }
};

/** Typed words as HTML. Only a web address becomes a link, and nothing typed can become a tag. */
const html = (text: string) => eachLink(text, (on, to) => `<a href="${escapeHtml(to)}">${escapeHtml(on)}</a>`, escapeHtml);

const asHtml = (part: ReleasePart): string => {
  switch (part.kind) {
    case "headline":
      return `<h1>${escapeHtml(part.text)}</h1>`;
    case "heading":
      return `<h2>${escapeHtml(part.text)}</h2>`;
    case "opening":
      return `<p><strong>${escapeHtml(part.lead)}</strong> ${html(part.text)}</p>`;
    case "quote":
      return [...(part.agreed ? [] : [`<p>${escapeHtml(SUGGESTED_QUOTE)}</p>`]), "<blockquote>", `<p>${html(part.words)}</p>`, `<p>${escapeHtml(part.said)}</p>`, "</blockquote>"].join("\n");
    default:
      return `<p>${html(part.text)}</p>`;
  }
};

/** Which way a release's language is written. */
export const directionOf = (language: string) => localeInfo(language).dir;
/** What a copy is pasted into can't tell which way it is written, so each block says it where that isn't left to right. Only our own tags are in there. */
const turned = (copy: string, language: string) => (directionOf(language) === "rtl" ? copy.replace(/<(h1|h2|p|blockquote)>/g, '<$1 dir="rtl">') : copy);

const AS: Record<CopyKind, (parts: ReleasePart[], language: string) => string> = {
  text: (parts) => parts.map(asText).join("\n\n"),
  markdown: (parts) => markdownOf(parts, { suggested: SUGGESTED_QUOTE }),
  html: (parts, language) => turned(parts.map(asHtml).join("\n"), language),
};

export const copyOf = (release: Release, contact: PressContact | null, kind: CopyKind): string => AS[kind](partsToCopy(release, contact), release.language);
