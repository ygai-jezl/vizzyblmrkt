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
/** What ends a sentence, with the marks that close around it. */
export const STOP_END = /[.!?。！？…:;]+["”’»)\]*_]*$/u;

/** A full stop that ends a title or a short form, not a sentence: "approx. 140", "z. B. 140", "Nov. 3". */
const SHORT_FORM =
  /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|St|vs|Inc|Ltd|Co|[Aa]pprox|[Aa]prox|e\.g|i\.e|cf|c|ca|Ca|[Ee]nv|[Ff]ig|[Ss]ec|[Vv]ol|pp?|[Mm]ax|[Mm]in|[Mm]ind|Nr|nr|[Nn]úm|bzw|z|z\.\s?B|p\.\s?ex|p\.\s?ej|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.\s*$/;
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
    .replace(/([.!?…]["”’»)\]*_]*\s+)(\p{Nd})/gu, (_, before: string, digit: string) => before + "X".repeat(digit.length))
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
        const number = /^[\d{]/.test(text.slice(start + next.index).trimStart());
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
    let start = 0;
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
    } else if (!line.trim()) {
      close();
    } else if (/^\s*\|/.test(line)) {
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

const level = (line: string) => HEADING.exec(line)?.[1]!.length ?? 0;
const unmarked = (line: string) => line.trim().replace(/[*_"”’»]+$/, "");
const asks = (line: string) => /[?？]$/.test(unmarked(line));

/** The headings and questions of a text, which promise something beneath them. */
export const headingsAndQuestions = (text: string): string[] => text.split("\n").filter((l) => level(l) > 0 || asks(l));

/** The headings, questions and lead ins ("Here is what we found:") with nothing of theirs beneath. */
function emptyLeads(text: string): string[] {
  const lines = text.split("\n").filter((l) => l.trim());
  return lines.filter((l, i) => {
    const next = lines[i + 1];
    if (level(l)) return !next || (level(next) > 0 && level(next) <= level(l));
    if (asks(l)) return !next || level(next) > 0 || (/^\s*\*\*/.test(next) && asks(next));
    return /[:：]$/.test(unmarked(l)) && (!next || !/^\s*(?:[-*+>|]|\d{1,3}[.)]\s|```|~~~|\*\*)/.test(next));
  });
}

/** Words came out of `before` to make `after`: without the tables, headings and leads that left with nothing. */
export function withoutEmptied(before: string, after: string): string {
  const already = new Set(emptyLeads(before));
  let text = withoutEmptyTables(after).body;
  for (;;) {
    const gone = emptyLeads(text).filter((l) => !already.has(l));
    if (!gone.length) return text.replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "");
    text = text.split("\n").filter((l) => !gone.includes(l)).join("\n");
  }
}
