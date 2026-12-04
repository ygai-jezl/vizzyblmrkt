import { MAX_PRESS_PER_PAGE, MAX_PRESS_SOURCES, type PressLeftOut } from "@/lib/types/contentPlan";

/**
 * What an article's brief says about the press (PUBLISHER_SOURCES_ENABLED): its section's words, and
 * a line for each figure left out of the sources, saying why. Pure and client safe, so the panel and
 * the help page quote the same words.
 */

export const PRESS_TITLE = "What the press says";
export const PRESS_SOURCES_TITLE = "Sources you can cite";
/** Beside a page a publication named, once we read it and found its figure there. */
export const READ_FIGURE_FOUND = "read, figure found";
export const PRESS_LEFT_OUT_TITLE = "Left out";
export const NO_PRESS_SOURCES = "None yet: no figure the press reported was found on its original.";
/** The line under the section: what the article takes from the press, and what it never does. */
export const PRESS_WORDS_LINE = "Their words are never copied. A figure is cited to its original, never to the publication that reported it and never to a competitor.";

/** "Example Research: read, figure found. Reported by Runners Weekly." or "Runners Weekly's own research." */
export function pressOriginLine(s: { kind: "their_own" | "named"; publisher: string; via: { publisher: string } }): string {
  return s.kind === "their_own" ? `${s.via.publisher}'s own research.` : `${s.publisher}: ${READ_FIGURE_FOUND}. Reported by ${s.via.publisher}.`;
}

/** Why one figure the press reported isn't among the sources, in one line. */
export function leftOutLine(l: Pick<PressLeftOut, "figure" | "via" | "domain" | "reason" | "name">): string {
  const what = l.figure ? `${l.figure} from ${l.via}` : l.via;
  switch (l.reason) {
    case "competitor":
      return `${what}: its original is ${l.name}, a competitor.`;
    case "competitor_publisher":
      return `${l.via}: its site is ${l.name}'s, a competitor, so nothing from it is used.`;
    case "platform":
      return `${what}: its original is on ${l.domain}, a platform, not a source.`;
    case "not_on_page":
      return `${what}: we read ${l.domain} and the figure isn't on the page.`;
    case "not_read":
      return `${what}: ${l.domain} couldn't be read, or asks robots not to read it.`;
    case "not_checked":
      return `${what}: not checked, as research reads only the first few pages the press names.`;
    case "old":
      return `${what}: two or more years old.`;
    case "enough":
      return `${what}: not needed, as the article already has ${MAX_PRESS_SOURCES} sources from the press.`;
    case "address":
      return `${what}: its address can't be cited.`;
    case "competitor_research":
      return `${what}: it names ${l.name}, a competitor, so it may be their research.`;
    case "page_full":
      return `${what}: its page already gives the article ${MAX_PRESS_PER_PAGE} figures.`;
  }
}

/** Under the left out lines, when there were more than the brief lists. */
export function leftOutMoreLine(n: number): string {
  return `And ${n} more.`;
}

/** The section's badge: how many of the press's points the article covers, once it is written. */
export function pressBadge(total: number, covered: number, state: "unchecked" | "older" | "checked"): string {
  if (!total) return "No points read yet";
  if (state === "unchecked") return "Checked once the article is written";
  if (state === "older") return "Checked again when the article is next written";
  return `You cover ${covered} of ${total} of the press's points`;
}
