import { isAllowedLink } from "@/lib/connect/links";
import { scanText } from "@/lib/work/sessions/scan";

/**
 * A pull request's words made fit to send to the model and to keep as evidence (Work task 39).
 * Pure. Out, in this order:
 *
 * - keys, tokens, passwords, email addresses, phone numbers, card and bank numbers (scanText,
 *   the same scan Work's coding sessions go through), each left as a [removed: …] label;
 * - HTML comments (PR templates' prompts), code blocks, images and HTML tags;
 * - checklists (`- [x] Ran the tests`) and trailers (`Co-authored-by:`, `Signed-off-by:`);
 * - @handles;
 * - links that aren't on the product's own link domains (a link's words stay);
 * - every `<` and `>`, so nothing in a pull request can close the fence its words are sent in.
 *
 * Honest limit: a person's name written in a sentence can still get through. The prompts say never
 * to name people, and a person reads every line before anything is approved.
 */

/** Characters of one pull request's words sent to the model, at most. */
export const MAX_MODEL_CHARS = 2_000;

const URL_RE = /\bhttps?:\/\/[^\s)<>\]]+/gi;

function cutTo(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  for (const point of text) {
    if (out.length + point.length > max) break;
    out += point;
  }
  return out.trimEnd();
}

function dropHandles(text: string): string {
  return text.replace(/(^|[^\w.@/-])@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\b(?![.@][A-Za-z])/g, "$1");
}

function keepLinks(text: string, linkDomains: string[]): string {
  return text
    .replace(/\[([^\]\n]*)\]\(([^)\s]+)[^)]*\)/g, (_m, words: string, url: string) => (isAllowedLink(url, linkDomains) ? `${words} (${url})` : words))
    .replace(URL_RE, (url) => (isAllowedLink(url, linkDomains) ? url : ""));
}

/** A pull request's description, cleaned, line breaks kept, cut to `max` characters. */
export function cleanPullBody(body: string, linkDomains: string[], max = MAX_MODEL_CHARS): string {
  if (!body) return "";
  let text = scanText(body).text;
  text = text
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/(^|\n)\s*(```|~~~)[\s\S]*?(?:\n\s*\2[^\n]*|$)/g, "$1")
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, " ")
    .replace(/<\/?[A-Za-z][^>\n]*>/g, " ");
  text = keepLinks(text, linkDomains);
  text = dropHandles(text);
  const lines = text
    .split("\n")
    .filter((l) => !/^\s*[-*+]\s*\[[ xX]\]/.test(l))
    .filter((l) => !/^\s*(co-authored-by|signed-off-by|reviewed-by|reported-by|work task)\s*:/i.test(l))
    .map((l) => l.replace(/[<>]/g, " ").replace(/[ \t]+/g, " ").trimEnd());
  const joined = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return cutTo(joined, max);
}

/** A pull request's title, cleaned, on one line. */
export function cleanPullTitle(title: string): string {
  return dropHandles(scanText(title).text).replace(/[<>]/g, " ").replace(/\s+/g, " ").trim();
}

/** Evidence kept on a draft: one line, cleaned, at most 240 characters. */
export const MAX_EVIDENCE = 240;
export function evidenceOf(text: string): string {
  return cutTo(text.replace(/\s+/g, " ").trim(), MAX_EVIDENCE);
}
