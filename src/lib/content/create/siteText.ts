/**
 * Shared page-to-text reduction for what reads a website (brand voice, website colours,
 * templates, articles). Kept in one place so the tag-stripping and the untrusted-fence
 * hardening can never drift between callers.
 */

/**
 * Every tag taken out, with `by` in its place, in one pass. Nothing after the last ">" can be a tag,
 * so that part is left alone: a pattern that looks on from each "<" for a ">" that never comes goes
 * over the rest of the text every time.
 */
export function stripTags(text: string, by: string): string {
  const end = text.lastIndexOf(">") + 1;
  return text.slice(0, end).replace(/<[^>]+>/g, by) + text.slice(end);
}

/** Each stretch from `<tag` to the first `</tag>` after it taken out, with a space in its place, in one pass. */
function dropBlocks(html: string, tag: "script" | "style"): string {
  let out = "";
  let kept = 0;
  let opened = -1;
  for (const m of html.matchAll(new RegExp(`<${tag}|</${tag}>`, "gi"))) {
    const closes = m[0].startsWith("</");
    if (!closes && opened < 0) opened = m.index;
    if (!closes || opened < 0) continue;
    out += `${html.slice(kept, opened)} `;
    kept = m.index + m[0].length;
    opened = -1;
  }
  return out + html.slice(kept);
}

/** Strip tags/scripts to readable text. Quick on any page, however badly it is made. */
export function htmlToText(html: string): string {
  return stripTags(dropBlocks(dropBlocks(html, "script"), "style").replace(/<\/(p|div|li|h[1-6]|br|tr)>/gi, "\n"), " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Neutralize the untrusted-fence delimiter inside site text. `htmlToText` decodes entities
 * AFTER stripping tags, so an entity-encoded `&lt;/site_text&gt;` in page copy survives as a
 * literal `</site_text>` that would close the fence early. Stripping any `<site_text>`/
 * `</site_text>` token here guarantees third-party homepage content can never break out of
 * the fence.
 */
export function stripFenceDelimiters(text: string): string {
  return text.replace(/<\/?\s*site_text[^>]*>/gi, " ");
}
