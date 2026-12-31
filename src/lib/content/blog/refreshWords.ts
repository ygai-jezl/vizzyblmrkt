import type { ProposalKind, ReviewEvidence, ReviewStep } from "@/lib/types/articleRefresh";

/**
 * How a refresh review's steps, changes and evidence are said (BLOG_REFRESH_ENABLED): the same
 * words on the article and to Vizzy. Pure and safe in the browser.
 */

export const STEP_SAID: Record<ReviewStep, string> = {
  read: "reading the article",
  sources: "opening its sources",
  research: "looking for newer research",
  brand: "reading your brand map, product facts and Search Console",
  propose: "writing up what to change",
};

export const KIND_SAID: Record<ProposalKind, string> = {
  newer_figure: "Newer figure",
  answer_search: "A search that lands here",
  new_question: "A question asked now",
  product_fact: "Your product changed",
  note: "Your team's note",
  dead_source: "Dead link · keeps the date",
  source_link: "Moved link · keeps the date",
  own_newer: "Your figure, updated",
  own_withdrawn: "Your figure, withdrawn",
};

/** Said when what a review would change is no longer as the review read it: the article, or one of the brand's own figures. */
export const NOTHING_FITS_SAID = "What these would change has moved on since the review, so none of them fits now. Press Review for refresh again.";
export const SKIPPED_SAID = (n: number) => `${n === 1 ? "1 wasn't made: what it would change has" : `${n} weren't made: what they would change has`} moved on since the review.`;

const host = (url: string | null) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};

/** One line of evidence, in words a person checks it by. */
export function evidenceLine(e: ReviewEvidence): string {
  switch (e.kind) {
    case "new_fact":
      return `${e.detail.split(",")[0] || host(e.url)}${e.year ? `, ${e.year}` : ""}: "${e.text}"`;
    case "page_search":
      // Blanked when its connection was disconnected (freshnessErase.ts).
      if (!e.text) return "A search from Search Console, taken out with its connection";
      return `Search Console: "${e.text}", ${e.detail}`;
    case "dead_link":
      return `${host(e.url)} no longer opens`;
    case "source_moved":
      return `${host(e.url)}: ${e.detail}`;
    case "source_changed":
      return e.detail;
    case "product_fact":
      return `Your material${e.detail ? `, ${e.detail}` : ""}`;
    case "note":
      return "What we've seen";
    case "their_point":
      return `${e.detail || "A competitor"} covers a point yours doesn't: "${e.text}"`;
    case "own_figure":
      return `Your figures: ${e.text}${e.detail ? `, ${e.detail}` : ""}`;
    case "press_source":
      return e.cite
        ? `${e.cite.own ? `${e.cite.via}'s own research` : `${e.cite.publisher}, via ${e.cite.via}`}${e.year ? `, ${e.year}` : ""}: "${e.text}"`
        : `${e.detail}${e.year ? `, ${e.year}` : ""}: "${e.text}"`;
    default:
      return `"${e.text}", ${e.detail}`;
  }
}

/** In place of new words, for a change that only takes words out. */
export const TAKEN_OUT_SAID = "Taken out.";

/** What takes the place of some words, and how the ones beside them read when they are taken out. */
export const putSaid = (s: { new: string; reads?: string }): string => s.new || (s.reads ? `${TAKEN_OUT_SAID} What stays there reads: “${s.reads}”` : TAKEN_OUT_SAID);

/** A save from a page that was behind an Apply: the server kept the applied copy, and the page now shows it (keepAppliedCopy). */
export const KEPT_APPLIED_SAID = "This page was behind: it now shows the refresh changes you applied. Restore in Versions brings back the copy from before.";
