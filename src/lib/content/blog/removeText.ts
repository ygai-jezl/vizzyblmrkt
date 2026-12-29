import { dropLeadIn } from "@/lib/newsletter/blankLinks";
import { readTable } from "../markdownTable";

/**
 * Taking words out of an article so what is left still reads: a line that held nothing else goes
 * with them, and so does a table with no rows left. Used by the fact check and by the brand's own
 * figures (src/lib/brandFigures/render.ts). Pure and client safe.
 */

/** Where a list item or a table row starts, so taking its text out takes the whole line. */
export function removeFrom(body: string, at: number, length: number): string {
  const lineStart = body.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = body.indexOf("\n", at + length);
  const end = lineEnd === -1 ? body.length : lineEnd;
  const before = body.slice(lineStart, at);
  const after = body.slice(at + length, end);
  // The text was the whole line (bar a list marker, a box's ">" or a row's outer pipes): drop the line.
  if (/^\s*(?:>\s*)*(?:[-*+]|\d{1,3}[.)]|\|)?\s*$/.test(before) && /^\s*\|?\s*$/.test(after)) {
    return body.slice(0, lineStart) + body.slice(lineEnd === -1 ? body.length : lineEnd + 1);
  }
  // One sentence of several: take it out and close the gap, with no space before what ends a sentence.
  const rest = body.slice(at + length).replace(/^[ \t]+/, "");
  return body.slice(0, at).replace(/[ \t]+$/, "") + (/^[.,;:!?]/.test(rest) ? "" : " ") + rest;
}

const FENCE = /^\s*(?:```|~~~)/;

/**
 * A table with every row taken out is a heading row over nothing. It goes, with a sentence that only
 * led to it ("Here is how they compare:"), and so does one an earlier check left behind.
 */
export function withoutEmptyTables(body: string): { body: string; removed: string[] } {
  const lines = body.split("\n");
  const kept: string[] = [];
  const removed: string[] = [];
  let inCode = false;
  for (let i = 0; i < lines.length; ) {
    if (FENCE.test(lines[i]!)) inCode = !inCode;
    const table = inCode ? null : readTable(lines, i);
    if (table && !table.rows.length) removed.push([dropLeadIn(kept), lines[i]!.trim()].filter(Boolean).join("\n"));
    else kept.push(...lines.slice(i, table?.next ?? i + 1));
    i = table?.next ?? i + 1;
  }
  return { body: kept.join("\n"), removed };
}
