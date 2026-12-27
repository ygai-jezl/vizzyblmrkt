import type { ContentNode } from "@/lib/types/contentPlan";
import { splitBlogTitle } from "@/components/admin/workspace/create/preview/contentPreviewHelpers";

/**
 * The top of a newsletter hub: its headline, which is the subject line the send starts from, even
 * when a small label sits above it ("AUDIENCE INFRASTRUCTURE", then "# Automated growth"). Used by
 * This week, the Weekly page, the preview and the issue's sections, so all four name the same
 * line (Work task 57). Pure + client-safe.
 */

/** A heading's or a name's words on one line, with no Markdown marks. */
export const plainLine = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/[[\]<>`*_#]/g, "").trim();

export interface IssueHead {
  /** The lines from the start to the headline, the label included. "" when there is no headline. */
  head: string;
  /** The headline as plain text, or null when the body starts with ordinary words. */
  headline: string | null;
  /** Everything after the headline. */
  rest: string;
}

/** Closing marks ("## Title ##") need a space before them, so a name such as C# keeps its own. */
const HEADING = /^(#{1,6})\s+(.+?)(?:\s+#+)?$/;
const BOLD_LINE = /^(?:\*\*([^*]+)\*\*|__([^_]+)__)$/;
/** A bold line counts as a heading below every "#" one. */
const BOLD_LEVEL = 7;
/** How far down the headline may sit: a label or two above it, never the middle of the issue. */
const TOP_LINES = 4;
const LABEL_CHARS = 60;

/** A headline's words with no Markdown marks, "#" kept: by here it is part of a name. */
const headlineWords = (s: string) =>
  s
    .replace(/`{1,3}/g, "")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[>*_~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A short line that doesn't end like a sentence or a greeting. */
const isLabel = (line: string) => line.length <= LABEL_CHARS && !/[.,!?:;…]$/.test(line);
/** THE SMALL LABEL: capitals only, which a headline or a first line hardly ever is. */
const isCapitals = (words: string) => words === words.toUpperCase() && words !== words.toLowerCase();

export function issueHead(body: string): IssueHead {
  const text = (body ?? "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  let best: { at: number; level: number; words: string } | null = null;
  let read = 0;
  // Whether every line so far is a label by its look alone.
  let labelsAbove = true;
  for (let i = 0; i < lines.length && read < TOP_LINES; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const heading = HEADING.exec(line);
    const bold = heading ? null : BOLD_LINE.exec(line);
    const words = headlineWords(heading ? heading[2]! : bold ? (bold[1] ?? bold[2])! : line);
    if (heading || bold) {
      const level = heading ? heading[1]!.length : BOLD_LEVEL;
      // Below other words only a title ("# ") is the headline, unless those words are plainly a
      // label: "Big news this week" over "## What's new" is the headline, not a label above one.
      if (words && (read === 0 || level === 1 || labelsAbove) && (!best || level < best.level)) best = { at: i, level, words };
    }
    // Ordinary words end the top: only a label may sit above the headline, and nothing below it counts.
    else if (best || !isLabel(line)) break;
    read++;
    labelsAbove &&= isCapitals(words);
  }
  if (!best) return { head: "", headline: null, rest: text.trim() };
  return { head: lines.slice(0, best.at + 1).join("\n").trim(), headline: best.words, rest: lines.slice(best.at + 1).join("\n").trim() };
}

/** The subject line a newsletter hub starts with: its headline, else its first line. */
export function issueSubject(node: ContentNode): string {
  return (issueHead(node.body).headline ?? splitBlogTitle(node).title).slice(0, 140);
}
