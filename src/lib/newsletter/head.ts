import type { ContentNode } from "@/lib/types/contentPlan";
import { splitBlogTitle, toPlain } from "@/components/admin/workspace/create/preview/contentPreviewHelpers";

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

const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;
const BOLD_LINE = /^(?:\*\*([^*]+)\*\*|__([^_]+)__)$/;
/** A bold line counts as a heading below every "#" one. */
const BOLD_LEVEL = 7;
/** How far down the headline may sit: a label or two above it, never the middle of the issue. */
const TOP_LINES = 4;
const LABEL_CHARS = 60;

/** A short line that doesn't end like a sentence or a greeting. */
const isLabel = (line: string) => line.length <= LABEL_CHARS && !/[.,!?:;…]$/.test(line);

export function issueHead(body: string): IssueHead {
  const text = (body ?? "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  let best: { at: number; level: number; words: string } | null = null;
  let read = 0;
  for (let i = 0; i < lines.length && read < TOP_LINES; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    read++;
    const heading = HEADING.exec(line);
    const bold = heading ? null : BOLD_LINE.exec(line);
    if (heading || bold) {
      const level = heading ? heading[1]!.length : BOLD_LEVEL;
      const words = toPlain(heading ? heading[2]! : (bold![1] ?? bold![2])!);
      if (words && (!best || level < best.level)) best = { at: i, level, words };
      continue;
    }
    // Ordinary words end the top: only a label may sit above the headline, and nothing below it counts.
    if (best || !isLabel(line)) break;
  }
  if (!best) return { head: "", headline: null, rest: text.trim() };
  return { head: lines.slice(0, best.at + 1).join("\n").trim(), headline: best.words, rest: lines.slice(best.at + 1).join("\n").trim() };
}

/** The subject line a newsletter hub starts with: its headline, else its first line. */
export function issueSubject(node: ContentNode): string {
  return (issueHead(node.body).headline ?? splitBlogTitle(node).title).slice(0, 140);
}
