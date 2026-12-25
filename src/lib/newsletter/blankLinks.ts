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
    const rest = line.split(/(?<=[.!?])\s+/).filter((s) => !isBlank(s)).join(" ");
    if (rest.trim()) kept.push(rest);
  }
  return { body: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(), leftOut };
}
