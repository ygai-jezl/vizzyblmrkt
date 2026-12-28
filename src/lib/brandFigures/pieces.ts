import { OTHER_DATE_LINE } from "@/lib/content/blog/labels";
import { removeFrom, withoutEmptyTables } from "@/lib/content/blog/removeText";
import { readTable } from "@/lib/content/markdownTable";

/**
 * An article in the pieces a figure is stated in: a sentence, a table's row, or a line that can't
 * carry a note. Used to put a figure's note where its sentence ends, and to take a whole piece out so
 * what is left still reads. Pure and client safe.
 */

interface Span {
  from: number;
  to: number;
}

export interface Piece extends Span {
  /** bare: a heading, a table's header or a line of code, which can't carry a note. */
  kind: "sentence" | "row" | "bare";
  /** The paragraph or list item a sentence is in; the whole line for the others. */
  line: Span;
  /** A row's cells. */
  cells?: Span[];
}

const FENCE = /^\s*(?:```|~~~)/;
export const HEADING = /^\s{0,3}(#{1,6})\s/;
/** What a quoted line or a list item starts with, which is no part of its first sentence. */
export const MARKER = /^\s*(?:>\s*)*(?:(?:[-*+]|\d{1,3}[.)])\s+)?/;
/** A line drawn across the page: written right under a sentence, it is no part of it. */
const RULE = /^\s{0,3}([-*_=])(?:\s*\1){2,}\s*$/;
/** A table's row, in a box too. */
export const ROW = /^\s*(?:>\s*)*\|/;
/** What ends a sentence, with the marks that close around it and a footnote's number. */
export const STOP_END = /[.!?。！？…:;।॥؟۔]+(?:["”’»)\]*_]|\[\^?[\w-]{1,8}\])*$/u;
/** The line that says when the article was last updated, in any language with words of ours. */
export const isDateLine = (line: string): boolean => /^\W*last\s+updated\b/i.test(line) || OTHER_DATE_LINE.test(line);

/** A full stop that ends a title or a short form, not a sentence: "approx. 140", "z. B. 140", "Nov. 3". */
const SHORT_FORM =
  /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|M|Mme|Sr|Sra|Sig|sig|Prof|St|vs|Inc|Ltd|Co|[Aa]pprox|[Aa]prox|e\.g|i\.e|cf|c|ca|Ca|[Ee]nv|[Ff]ig|[Ss]ec|[Vv]ol|pp?|[Mm]ax|[Mm]in|[Mm]ind|Nr|nr|np|lt|[Ii]nkl|[Ee]vtl|bijv|[Nn]úm|bzw|z|z\.\s?B|p\.\s?ex|p\.\s?ej|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.\s*$/;
/** What opens before a sentence's first number: bold, a quote, a bracket, a money sign, or Turkish's percent. */
const OPENS = "[*_\"“«‹(%\\p{Sc}]{0,4}";
const STARTS_WITH_NUMBER = new RegExp(`^${OPENS}[\\d{]`, "u");
const NUMBER_AFTER_STOP = new RegExp(`([.!?…]["”’»)\\]*_]*\\s+${OPENS})(\\p{Nd})`, "gu");
/** Short forms only with a number after them: "in the U.S. 140 clinics", "stand No. 5". "No." alone is an answer. */
const BEFORE_NUMBER = /(?:\b(?:U\.S|U\.S\.A|U\.K|E\.U)|\p{L}\s+[Nn]o)\.\s*$/u;
/** "am 3. November": the stop after a day belongs to the date, in the languages that write one there. */
const DAY = /(?:^|\s)\d{1,2}\.\s*$/;

/** The same length with each link as plain letters. */
export const withoutLinks = (text: string): string => text.replace(/!?\[(?:[^\]\\]|\\.)*\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)/g, (m) => "X".repeat(m.length));

/**
 * The same length with links, inline code and references as plain letters, so nothing inside one ends
 * a sentence, and with a capital where a number starts one: "Few called. 140 clinics did." is two.
 */
export const masked = (text: string) =>
  withoutLinks(text)
    .replace(/`[^`\n]+`/g, (m) => "X".repeat(m.length))
    .replace(/\{\{[^{}\n]{1,60}\}\}/g, (m) => "X".repeat(m.length))
    // A footnote's number closes the sentence it follows.
    .replace(/([.!?。！？…।॥؟۔]["”’»)\]*_]{0,4})((?:\[\^?[\w-]{1,8}\])+)/g, (_, stop: string, notes: string) => stop + ")".repeat(notes.length))
    .replace(NUMBER_AFTER_STOP, (_, before: string, digit: string) => before + "X".repeat(digit.length))
    .replace(/\n/g, " ");

const MONTHS = new Map<string, string[]>();
/** A language's months as a day's date writes them. None for English, which puts no stop after a day. */
function dayMonths(language: string): string[] {
  const known =
    MONTHS.get(language) ??
    (language.startsWith("en")
      ? []
      : Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(language, { month: "long", day: "numeric", timeZone: "UTC" }).formatToParts(new Date(Date.UTC(2026, i, 1))).find((p) => p.type === "month")?.value ?? "").filter(Boolean));
  MONTHS.set(language, known);
  return known;
}

/** Each piece, in order, without the space around it. */
export function piecesOf(text: string, language: string): Piece[] {
  const lang = language || "en";
  const out: Piece[] = [];
  const segmenter = new Intl.Segmenter(lang, { granularity: "sentence" });
  const trimmed = (from: number, to: number): Span | null => {
    const s = text.slice(from, to);
    return s.trim() ? { from: from + s.length - s.trimStart().length, to: from + s.trimEnd().length } : null;
  };
  const add = (kind: Piece["kind"], from: number, to: number, line: Span, cells?: Span[]) => {
    const at = trimmed(from, to);
    if (at) out.push({ ...at, kind, line, ...(cells ? { cells } : {}) });
  };
  const sentences = (from: number, to: number) => {
    const start = from + (MARKER.exec(text.slice(from, to))?.[0].length ?? 0);
    const parts = [...segmenter.segment(masked(text.slice(start, to)))];
    let open = start;
    let said = "";
    parts.forEach((p, i) => {
      said += p.segment;
      const next = parts[i + 1];
      if (next) {
        const number = STARTS_WITH_NUMBER.test(text.slice(start + next.index).trimStart());
        if (SHORT_FORM.test(said) || (number && BEFORE_NUMBER.test(said)) || (DAY.test(said) && dayMonths(lang).some((m) => next.segment.startsWith(m)))) return;
      }
      const stop = start + p.index + p.segment.length;
      // Bold or a quote that closes right after the stop belongs to the sentence it closes.
      const end = Math.max(open, stop + (/^["”’»)\]*_]+(?=\s|$)/.exec(text.slice(stop, to))?.[0].length ?? 0));
      add("sentence", open, end, { from, to });
      open = end;
      said = "";
    });
  };
  const row = (from: number, to: number) => {
    const line = text.slice(from, to);
    const cells: Span[] = [];
    let start = MARKER.exec(line)?.[0].length ?? 0;
    for (const m of [...line.matchAll(/(?<!\\)\|/g), { index: line.length }]) {
      const cell = trimmed(from + start, from + m.index);
      if (cell) cells.push(cell);
      start = m.index + 1;
    }
    add("row", from, to, { from, to }, cells);
  };

  const lines = text.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += l.length + 1;
  }
  const span = (i: number): [number, number] => [starts[i]!, starts[i]! + lines[i]!.length];
  let inCode = false;
  let block: Span | null = null;
  const close = () => {
    if (block) sentences(block.from, block.to);
    block = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const [from, to] = span(i);
    const fence = FENCE.test(line);
    const table = fence || inCode ? null : readTable(lines, i);
    if (table) {
      close();
      add("bare", from, to, { from, to });
      for (let r = i + 2; r < table.next; r++) row(...span(r));
      i = table.next - 1;
    } else if (fence || inCode || HEADING.test(line)) {
      close();
      if (fence) inCode = !inCode;
      add("bare", from, to, { from, to });
    } else if (!line.trim() || RULE.test(line)) {
      close();
    } else if (ROW.test(line)) {
      close();
      row(from, to);
    } else if (block && !(MARKER.exec(line)?.[0] ?? "").trim()) {
      // A sentence can run over a line's end.
      block.to = to;
    } else {
      close();
      block = { from, to };
    }
  }
  close();
  return out;
}

/** Where the lines beneath a list item that belong to it end: `line.to` when none do. */
export function subItemsEnd(text: string, line: Span): number {
  const indent = (l: string) => l.length - l.trimStart().length;
  const first = text.slice(line.from, line.to);
  if (!/^\s*(?:[-*+]|\d{1,3}[.)])\s/.test(first)) return line.to;
  let end = line.to;
  for (let from = line.to + 1; from <= text.length; ) {
    const next = text.indexOf("\n", from);
    const to = next < 0 ? text.length : next;
    const l = text.slice(from, to);
    if (l.trim() && indent(l) <= indent(first)) break;
    if (l.trim()) end = to;
    from = to + 1;
  }
  return end;
}

/**
 * The text without one piece. A row goes whole, a list item left with nothing takes what is beneath
 * it, and bold that ran past the sentence still opens or closes.
 */
export function cutPiece(text: string, p: Piece): string {
  if (p.kind === "row") return removeFrom(text, p.line.from, p.line.to - p.line.from);
  const first = !text.slice(p.line.from, p.from).replace(MARKER, "").trim();
  const last = !text.slice(p.to, p.line.to).trim();
  if (first && last) return removeFrom(text, p.from, subItemsEnd(text, p.line) - p.from);
  const before = text.slice(0, p.from);
  const after = text.slice(p.to);
  const odd = (from: number, to: number) => (text.slice(from, to).match(/\*\*/g)?.length ?? 0) % 2 === 1;
  const bold = !odd(p.from, p.to) ? "" : odd(p.line.from, p.from) ? "closes" : "opens";
  if (first) return before + (bold ? "**" : "") + after.trimStart();
  // Japanese and Chinese put no space between sentences.
  const gap = !last && /\s$/.test(before) ? " " : "";
  if (bold === "opens") return `${before}**${after.trimStart()}`;
  return before.trimEnd() + (bold ? "**" : "") + gap + (last ? after : after.trimStart());
}

/** A stop after a single letter, or a short form that can end a sentence: "a.m.", "etc.". */
const MAYBE_SHORT = /(?:^|[\s(.])(?:\p{L}|etc|usw|osv|atd|itd)\.$/u;
/** The longest passage taken out as one sentence: some languages write no stop code can find. */
const MAX_CUT = 400;

/**
 * Whether what is left reads once this piece is out. False sends it to a person: it leads into what
 * follows or follows a lead, it answers a question, in its paragraph or right above it, that others
 * stand after, a mark opens in it and closes outside, it runs on into the next quoted line, only its label or its footnote would stay, or it may not be the whole sentence.
 */
export function cutsCleanly(text: string, p: Piece): boolean {
  if (p.kind === "row") return true;
  const said = text.slice(p.from, p.to);
  const line = text.slice(p.line.from, p.line.to);
  const times = (mark: RegExp) => said.match(mark)?.length ?? 0;
  const pairs: Array<[RegExp, RegExp]> = [[/“/g, /”/g], [/«/g, /»/g], [/\(/g, /\)/g], [/\[/g, /\]/g], [/「/g, /」/g]];
  if (said.length > MAX_CUT || /[:：]$/.test(unmarked(said)) || /\[\^?[\w-]{1,8}\](?!\()/.test(said) || /^\s*\[\^?[\w-]{1,8}\](?![(:])/.test(text.slice(p.to, p.line.to))) return false;
  if (pairs.some(([a, b]) => times(a) !== times(b)) || times(/"/g) % 2 || times(/(?<!\*)\*(?!\*)/g) % 2 || times(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu) % 2) return false;
  const before = text.slice(p.line.from, p.from).replace(MARKER, "").trim();
  const last = !text.slice(p.to, p.line.to).trim();
  if (MAYBE_SHORT.test(unmarked(before)) || (!last && asks(before)) || (last && (/^\*\*[^*]+\*\*[:.]?$/.test(before) || /[:：]$/.test(unmarked(before))))) return false;
  const next = text.slice(p.line.to + 1).split("\n", 1)[0]!;
  const above = text.slice(0, p.line.from).trimEnd().split("\n").at(-1)!;
  // The first words under "How many clinics book online?" are its answer: the ones after them would be taken for it.
  if (!before && !LIST_ITEM.test(line) && asks(above)) return false;
  if (/^\s*>/.test(line)) {
    // An item of a list starts words of its own.
    const runsOn = (a: string, b: string) => !LIST_ITEM.test(b) && /^\s*>\s*[^\s>]/.test(a) && /^\s*>\s*[^\s>]/.test(b) && !STOP_END.test(a.trim());
    if ((last && runsOn(line, next)) || (!before && text[p.line.from - 1] === "\n" && runsOn(text.slice(0, p.line.from - 1).split("\n").at(-1)!, line))) return false;
  }
  // The only thing a lead led to. A list or a table keeps its other rows, and goes with its lead when it has none.
  return !(!before && last && /[:：]$/.test(unmarked(above)) && !LIST_ITEM.test(line));
}

const level = (line: string) => HEADING.exec(line)?.[1]!.length ?? 0;
const unmarked = (line: string) => line.trim().replace(/[*_"”’»]+$/, "");
const asks = (line: string) => /[?？؟]$/.test(unmarked(line));
const LIST_ITEM = /^\s*(?:>\s*)*(?:[-*+]|\d{1,3}[.)])\s/;
const inBox = (line: string) => /^\s*>/.test(line);
/** A line of a box with nothing on it. */
const BOX_GAP = /^\s*(?:>\s*)+$/;
/** How far in a line's own words start, its box aside. */
const depth = (line: string) => /^\s*/.exec(line.replace(/^\s*(?:>\s?)+/, ""))![0].length;

/** The headings and questions of a text, which promise something beneath them. */
export const headingsAndQuestions = (text: string): string[] => text.split("\n").filter((l) => level(l) > 0 || asks(l));

/** Which lines are headings, questions, a box's label or lead ins ("Here is what we found:") with nothing of theirs beneath. */
function emptyLeads(all: readonly string[]): number[] {
  const at = all.flatMap((l, i) => (l.trim() && !BOX_GAP.test(l) ? [i] : []));
  return at.filter((n, i) => {
    const l = all[n]!;
    const next = at[i + 1] === undefined ? undefined : all[at[i + 1]!]!;
    if (level(l)) return !next || (level(next) > 0 && level(next) <= level(l));
    if (asks(l)) return !next || level(next) > 0 || (/^\s*\*\*/.test(next) && asks(next));
    if (inBox(l) && /^\s*(?:>\s*)+\*\*[^*]+\*\*:?\s*$/.test(l)) return !next || !inBox(next);
    // A list item that leads into the ones beneath it, not the one after it.
    if (LIST_ITEM.test(l) && /[:：]$/.test(unmarked(l))) return !next || (LIST_ITEM.test(next) && depth(next) <= depth(l)) || !/^\s|^>/.test(next);
    return /[:：]$/.test(unmarked(l)) && (!next || !/^\s*(?:[-*+>|]|\d{1,3}[.)]\s|```|~~~|\*\*)/.test(next));
  });
}

/** Words came out of `before` to make `after`: without the tables, headings and leads that left with nothing. */
export function withoutEmptied(before: string, after: string): string {
  const lines = before.split("\n");
  const already = new Set(emptyLeads(lines).map((i) => lines[i]!));
  let left = withoutEmptyTables(after).body.split("\n");
  for (;;) {
    const gone = new Set(emptyLeads(left).filter((i) => !already.has(left[i]!)));
    // Code keeps its blank lines.
    if (!gone.size) return left.join("\n").replace(/(?<![^\n])(```|~~~)[\s\S]*?\n\1|\n{3,}/g, (m) => (m.trim() ? m : "\n\n")).replace(/^\n+/, "");
    left = left.filter((_, i) => !gone.has(i));
    // What is left of a box with nothing on any of its lines.
    left = left.filter((l, i) => {
      if (!BOX_GAP.test(l)) return true;
      let [a, b] = [i, i];
      while (a > 0 && inBox(left[a - 1]!)) a -= 1;
      while (b < left.length - 1 && inBox(left[b + 1]!)) b += 1;
      return left.slice(a, b + 1).some((x) => !BOX_GAP.test(x));
    });
  }
}
