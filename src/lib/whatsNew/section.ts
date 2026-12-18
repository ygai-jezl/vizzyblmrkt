/**
 * The What's new section as Markdown (Work task 39), and putting it into a newsletter's body. Pure.
 *
 * A section is `## heading`, then one list item per line: `- **title**: text`. Markdown marks a
 * model or a pull request could have slipped in are taken out of the words, so a line can never
 * become a heading, a link or an image.
 */

export interface SectionLine {
  title: string;
  text: string;
}

const tidy = (s: string) => s.replace(/[<>`]/g, "").replace(/\s+/g, " ").trim();
const tidyTitle = (s: string) => tidy(s.replace(/[*_#[\]]/g, ""));
const tidyText = (s: string) => tidy(s.replace(/!\[/g, "[").replace(/^#+\s*/, ""));

/** The section's Markdown, or "" with no lines. */
export function sectionMarkdown(heading: string, lines: readonly SectionLine[]): string {
  const items = lines
    .map((l) => ({ title: tidyTitle(l.title), text: tidyText(l.text) }))
    .filter((l) => l.text)
    .map((l) => (l.title ? `- **${l.title}**: ${l.text}` : `- ${l.text}`));
  if (!items.length) return "";
  return `## ${tidyTitle(heading) || "What's new"}\n\n${items.join("\n")}`;
}

const HEADING_RE = /^(#{1,6})\s+(.*)$/;

/**
 * `body` with `section` in it: in place of a section under the same heading if it has one, else
 * after the opener (any headings at the top, then the first paragraph), else alone.
 */
export function insertSection(body: string, section: string): string {
  if (!section.trim()) return body;
  const text = body.replace(/\r\n/g, "\n");
  if (!text.trim()) return section;
  const lines = text.split("\n");
  const heading = HEADING_RE.exec(section.split("\n")[0] ?? "")?.[2]?.trim().toLowerCase();
  // The same heading already there: replace it, up to the next heading of its level or higher.
  const at = heading ? lines.findIndex((l) => HEADING_RE.exec(l)?.[2]?.trim().toLowerCase() === heading) : -1;
  if (at >= 0) {
    const level = HEADING_RE.exec(lines[at]!)![1]!.length;
    let end = lines.length;
    for (let i = at + 1; i < lines.length; i++) {
      const m = HEADING_RE.exec(lines[i]!);
      if (m && m[1]!.length <= level) {
        end = i;
        break;
      }
    }
    const before = lines.slice(0, at).join("\n").trimEnd();
    const after = lines.slice(end).join("\n").trim();
    return [before, section, after].filter(Boolean).join("\n\n");
  }
  // After the opener: skip blank lines and headings, then the first paragraph.
  let i = 0;
  while (i < lines.length && (!lines[i]!.trim() || HEADING_RE.test(lines[i]!))) i++;
  while (i < lines.length && lines[i]!.trim() && !HEADING_RE.test(lines[i]!)) i++;
  const before = lines.slice(0, i).join("\n").trimEnd();
  const after = lines.slice(i).join("\n").trim();
  return [before, section, after].filter(Boolean).join("\n\n");
}
