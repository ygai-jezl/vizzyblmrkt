/**
 * No blank links in an issue (Work task 57). The writer may leave a {{token}} for an address the
 * issue doesn't have, or a link with nothing in it; filling those in with nothing would print
 * "Read it at ." in people's inboxes. The sentence goes instead, and the issue says one was left
 * out. Pure.
 */

const TOKEN = /\{\{\s*([A-Za-z0-9_]{1,60})\s*\}\}/g;
/** [words](), [words](#) or [words](https://): a link that goes nowhere. */
const EMPTY_LINK = /\[[^\]]*\]\(\s*(?:#|https?:\/\/)?\s*\)/i;
const HEADING = /^\s*#{1,6}\s/;
/** What a list item or a quoted line starts with, which isn't part of its first sentence. */
const MARKER = /^\s*(?:>\s*)*(?:(?:[-*+]|\d{1,3}[.)])\s+)?/;
/** A whole link, token or address: the "?" and "." inside one never end a sentence. */
const WHOLE = /!?\[[^\]]*\]\([^)]*\)|\{\{[^}]*\}\}|https?:\/\/[^\s<>()]*[^\s<>().,!?;:]/g;
/** A title before a name ends in a full stop, not a sentence. */
const TITLE = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St|No|vs)\.\s*$/;
const SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" });

/** A line's sentences, as they are written: links stay whole, and "Acme Inc. at noon" is one. */
function sentencesOf(line: string): string[] {
  // The same length as the line, so a place in it is the same place in the line. A bold mark reads
  // as a quote mark, which stays with the sentence it opens or closes.
  const masked = line.replace(WHOLE, (m) => "X".repeat(m.length)).replace(/[*_]/g, '"');
  const out: string[] = [];
  for (const { segment, index } of SENTENCES.segment(masked)) {
    const text = line.slice(index, index + segment.length);
    if (out.length && TITLE.test(out[out.length - 1]!)) out[out.length - 1] += text;
    else out.push(text);
  }
  return out;
}

/** What a line that is only a blank link holds besides it: punctuation, bold marks, an arrow or an emoji, never a word. */
const onlyLink = (line: string) => !/[\p{L}\p{N}]/u.test(line.replace(TOKEN, "").replace(/\[[^\]]*\]\([^)]*\)/g, ""));
/** A sentence that only introduces the line under it: "Read the full guide here:", or an arrow or pointing hand. */
const LEADS_IN = /(?::|\u2192|\u2193|\u27A1|\u2B07|\u{1F447}|\u{1F449})[\uFE0F\u{1F3FB}-\u{1F3FF}*_\s]*$/u;

/** Takes the words that only led to what came next (a link, a table), once that has gone. Returns them, "" for none. */
export function dropLeadIn(kept: string[]): string {
  let at = kept.length - 1;
  while (at >= 0 && !kept[at]!.trim()) at--;
  const line = kept[at];
  if (line === undefined || HEADING.test(line) || !LEADS_IN.test(line)) return "";
  const marker = MARKER.exec(line)![0];
  const sentences = sentencesOf(line.slice(marker.length));
  const rest = wholeBold(sentences.slice(0, -1).join("").trim());
  kept.splice(at, 1, ...(rest ? [marker + rest] : []));
  return (sentences.at(-1) ?? "").trim();
}

/** Bold that lost its other half with a sentence would print its asterisks. */
const wholeBold = (s: string) => ((s.match(/\*\*/g)?.length ?? 0) % 2 ? s.replace(/\*\*/g, "") : s);

export function withoutBlankLinks(body: string, values: Record<string, string>): { body: string; leftOut: boolean } {
  const filled = (token: string) => Object.prototype.hasOwnProperty.call(values, token) && !!values[token]?.trim();
  const isBlank = (s: string) => EMPTY_LINK.test(s) || [...s.matchAll(TOKEN)].some((m) => !filled(m[1]!));
  let leftOut = false;
  const kept: string[] = [];
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    if (!isBlank(line)) {
      kept.push(line);
      continue;
    }
    if (HEADING.test(line)) {
      // A heading keeps its words: the headline is the subject line.
      kept.push(line.replace(TOKEN, (m, token: string) => (filled(token) ? m : "")).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[ \t]{2,}/g, " ").trimEnd());
      continue;
    }
    leftOut = true;
    const marker = MARKER.exec(line)![0];
    const rest = wholeBold(sentencesOf(line.slice(marker.length)).filter((s) => !isBlank(s)).join("").trim());
    // A list item with no words left goes with its number or dash.
    if (rest) kept.push(marker + rest);
    else if (!marker.trim() && onlyLink(line)) dropLeadIn(kept);
  }
  return { body: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(), leftOut };
}
