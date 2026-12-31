/**
 * A pull request's own release note, when its description has one (Work task 39). The help page
 * suggests the line for a brand's PR template, so the team writes the words users see:
 *
 *   Release note: You can export people to a CSV file.
 *   Release note: none
 *
 * or a section headed Release note, Release notes, Changelog, What's new, For users or User facing
 * (changes), at any heading level, up to the next heading. `none`, `n/a` and the like mean the pull
 * request has nothing for users. Pure.
 */

export const MAX_RELEASE_NOTE = 500;

export type ReleaseNote = { kind: "note"; text: string } | { kind: "none" };

const LINE_RE = /^\s*(?:[-*]\s*)?(?:\*\*|__)?release[ _-]?notes?(?:\*\*|__)?\s*:(?:\*\*|__)?\s*(.*)$/i;
const HEADING_RE = /^\s{0,3}#{1,6}\s+(?:release[ _-]?notes?|changelog|what'?s new|for users|user[ -]facing(?: changes?)?)\s*(?::\s*)?(?:#+\s*)?$/i;
const ANY_HEADING_RE = /^\s{0,3}#{1,6}\s+\S/;
const NONE_RE = /^(?:none|n\/?a|na|no|nothing|not user[ -]facing|-+|_+)\.?$/i;

function cut(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (one.length <= MAX_RELEASE_NOTE) return one;
  let out = "";
  for (const point of one) {
    if (out.length + point.length > MAX_RELEASE_NOTE) break;
    out += point;
  }
  return out.trimEnd();
}

function noteOf(raw: string): ReleaseNote | null {
  const text = cut(raw.replace(/<!--[\s\S]*?-->/g, " "));
  if (!text) return null;
  return NONE_RE.test(text) ? { kind: "none" } : { kind: "note", text };
}

/** The release note in a description, or null when it has none (or only an empty one). */
export function releaseNoteOf(body: string): ReleaseNote | null {
  if (!body) return null;
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const m = LINE_RE.exec(line);
    if (m) {
      // The words may follow on the next lines, as in a template with the line left as a prompt.
      const rest = [m[1] ?? ""];
      for (let j = i + 1; j < lines.length && lines[j]!.trim() && !ANY_HEADING_RE.test(lines[j]!) && !LINE_RE.test(lines[j]!); j += 1) rest.push(lines[j]!);
      const note = noteOf(rest.join(" "));
      if (note) return note;
      continue;
    }
    if (HEADING_RE.test(line)) {
      const under: string[] = [];
      for (let j = i + 1; j < lines.length && !ANY_HEADING_RE.test(lines[j]!); j += 1) under.push(lines[j]!.replace(/^\s*[-*]\s+/, ""));
      const note = noteOf(under.join(" "));
      if (note) return note;
    }
  }
  return null;
}
