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
  /** Where a sentence has a stop in it that may have ended one: "in the U.S. Midwest". */
  unsure?: number[];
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

/** A full stop that ends a title or a short form, not a sentence: "approx. 140", "z. B. 140", "Nov. 3", "ul. Długiej". */
const SHORT_FORM = new RegExp(
  `(?:^|[\\s(])(?:${[
    "Dr|dr|Dra|Mr|Mrs|Ms|M|MM|Mme|Mlle|Sr|Sra|Srta|Sig|sig|Dott|dott|Prof|St|Ste|Hr|Fr|dhr|mevr|vs|e\\.g|i\\.e|cf|c|ca|Ca|pp?|lt",
    "[Aa]pprox|[Aa]prox|[Ee]nv|[Ff]ig|[Ss]ec|[Vv]ol|[Mm]ax|[Mm]in|[Mm]ind|[Ii]ncl|[Ee]xcl|[Ii]nkl|[Ee]xkl|[Ee]kskl|[Nn]úm|pág|págs|pag|Avda|Av|Nr|nr|resp",
    "[Ee]vtl|[Vv]gl|[Gg]gf|einschl|zzgl|sog|insb|insbes|bzw|z|z\\.\\s?[BT]|d\\.\\s?h|[uv]\\.\\s?a|i\\.\\s?d\\.\\s?R|Tel",
    "p\\.\\s?ex|p\\.\\s?ej|ad\\s?es|bijv|zgn|o\\.a|m\\.n|[dt]\\.w\\.z|i\\.v\\.m|m\\.b\\.t|bl\\.a|f\\.eks|t\\.ex|dvs|np|tj|tzn|tzw|godz|woj|kl|ul|św|např|tzv|örn|Sok|Mah|ул|напр|см|т\\.\\s?[ек]",
    "Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec",
  ].join("|")})\\.\\s*$`,
);
/**
 * A stop that may end a sentence or not, and only what follows says which: "in the U.S. Midwest" and
 * "in the U.S. Few called.", "J. Smith", "Acme Inc.", "8 a.m.", "de EE. UU.", "w 2026 r.", "24 Std.".
 */
const MAYBE_STOP = /(?:(?<![\p{L}\p{M}\p{N}'’])(?:\p{L}|(\p{Lu})\1\.\s?(\p{Lu})\2|Inc|Ltd|Co|Corp|Bros|Jr|al|Std|Str|Cad|im|им|ok))\.\s*$/u;
/** A sentence that ends with a short form, whose stop belongs to it: "in the U.S.", "Acme Inc.", "etc." */
export const ENDS_SHORT = /(?:(?<![\p{L}\p{M}\p{N}'’])(?:(?:\p{L}\.\s?)+\p{L}|(\p{Lu})\1\.\s?(\p{Lu})\2|Inc|Ltd|Co|Corp|Bros|Jr|etc|usw|osv|atd|itd))\.(?=["”’»)\]*_]*$)/u;
/** "EE. UU.": the first half never ends one. */
const DOUBLED = /(?<![\p{L}\p{M}])(\p{Lu})\1\.\s*$/u;
/** "in der 1. Woche": the stop makes the number an ordinal, in the languages that write one so. After an article or "am" it is nothing else. */
const ORDINALS = /^(?:de|tr|da|nb|nn|no|fi|et|lv|cs|sk|sl|hr|sr|bs|pl|hu|is)\b/;
const ORDINAL = /(?:^|[\s(])\d{1,2}\.\s*$/;
const SURE_ORDINAL = /(?:^|[\s(])(?:der|die|das|de[mns]|am|im|zu[mr]|vom|beim|seit|jede[mnrs]?|(?:ihr|sein|unser|mein|ein)(?:e[mnrs]?)?)\s+\d{1,2}\.\s*$/i;
/** What a sentence after such a stop starts with, in the languages most articles are in. Any other word runs on from it. */
const STARTERS = new Set(
  [
    "The A An This That These Those It Its He She They We You I In On At By For From With Of To As And But Or So If When While Where What Why How Who Which Most Many Some Few All Each Every Both One Two Three No Not Only Our Your Their His Her My There Here Then Now Yet Still Even Also After Before Since Until During Because Although Though However Once Over Under Another Others Other Nobody Nothing Everyone Such More Less Half Today Almost Nearly About People Several Any Much Between Among Without Within Neither Either Whether Perhaps Maybe Meanwhile Instead Overall Sometimes Often Usually Is Are Was Were Does Did Has Have",
    "El La Los Las Un Una Unos Unas Lo En De Del Al Por Para Con Sin Es Son Y O Pero Si Cuando Como Cada Muchos Muchas Pocos Pocas Algunos Algunas Casi Más Todos Todas Este Esta Estos Estas Esto Eso Su Sus Hay Ya También Según Tras Después Antes Entre Otros Otras Solo Sólo Así Además",
    "Le Les Une Des Du Dans Sur Sous Pour Par Avec Sans Et Ou Mais Quand Comme Chaque Beaucoup Peu Certains Certaines Tous Toutes Tout Ce Cet Cette Ces Cela Il Elle Ils Elles On Nous Vous Je Son Sa Ses Leur Leurs Notre Nos Votre Vos Selon Après Avant Depuis Plus Moins Aucun Aucune Presque Ainsi Puis",
    "Der Die Das Den Dem Ein Eine Einen Einem Einer Im Am Auf Aus Bei Beim Mit Nach Von Vom Vor Zu Zum Zur Für Über Unter Und Oder Aber Wenn Als Wie Was Wer Wo Warum Viele Wenige Einige Manche Alle Jede Jeder Jedes Diese Dieser Dieses Es Er Sie Wir Ihr Ich Man Ihre Unsere Kein Keine Nicht Nur Auch Noch Schon Da Dann Dort Hier Heute Fast Seit Während Weil Mehr Weniger Andere",
    "Gli Uno Di Nel Nella Su Per Tra Fra E Ma Se Quando Come Ogni Molti Molte Pochi Poche Alcuni Alcune Tutti Tutte Questo Questa Questi Queste Non Anche Secondo Dopo Prima Quasi Più È",
    "Os As Um Uma Em Na Nas Do Dos Das Com Sem Mas Muitos Muitas Poucos Poucas Alguns Algumas Isso Isto Não Já Também Segundo Após Quase Mais É",
    "Het Een Op Aan Met Van Voor Door Uit Onder Maar Wanneer Hoe Wat Wie Waar Waarom Veel Weinig Sommige Elke Elk Deze Dit Dat Er Hij Zij Ze Wij Jij Ik Hun Onze Geen Niet Alleen Ook Nog Dan Daar Toch Bijna Meer Minder Volgens",
  ].flatMap((words) => words.split(" ")),
);
const startsAnother = (next: string) => STARTERS.has(/^[\s*_"“”’«»‹„)\]]*(\p{L}+)/u.exec(next)?.[1] ?? "");
/** The words a family name may start with: "J. Van Dam", "M. De Luca". */
const PARTICLE = /^\s*(?:Van|Von|De|Di|Da|Du|Le|La|Del|Den|Der|Dos|El|Ten|Ter)\s+\p{Lu}/u;
/** What opens before a sentence's first number: bold, a quote, a bracket, a money sign, or Turkish's percent. */
const OPENS = "[*_\"“«‹(%\\p{Sc}]{0,4}";
const STARTS_WITH_NUMBER = new RegExp(`^${OPENS}[\\d{]`, "u");
const NUMBER_AFTER_STOP = new RegExp(`([.!?…]["”’»)\\]*_]*\\s+${OPENS})(\\p{Nd})`, "gu");
/** A short form only with a number after it: "stand No. 5". "No." alone is an answer. */
const NUMBERED = /\p{L}\s+[Nn]o\.\s*$/u;
/** A letter alone before a stop: a number after it starts a sentence, unlike one after "in the U.S.". */
const LETTER = /(?:^|[^.\p{L}\p{M}])\p{L}\.\s*$/u;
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
  const add = (kind: Piece["kind"], from: number, to: number, line: Span, more: Pick<Piece, "cells" | "unsure"> = {}) => {
    const at = trimmed(from, to);
    if (at) out.push({ ...at, kind, line, ...more });
  };
  /** Whether a sentence runs on past the stop `said` ends with into `next`, and whether that is only likely. */
  const runsOn = (said: string, next: string, number: boolean): "yes" | "maybe" | null => {
    if (SHORT_FORM.test(said) || (number && NUMBERED.test(said)) || (DAY.test(said) && dayMonths(lang).some((m) => next.startsWith(m)))) return "yes";
    if (DOUBLED.test(said) && /^(\p{Lu})\1\./u.test(next)) return "yes";
    if (MAYBE_STOP.test(said)) {
      // A bracket after it is part of the same sentence: the note code adds.
      if (next.startsWith("(")) return "yes";
      if (LETTER.test(said) && PARTICLE.test(next)) return "maybe";
      return startsAnother(next) || (number && LETTER.test(said)) ? null : "maybe";
    }
    if (number || !ORDINALS.test(lang) || !ORDINAL.test(said) || startsAnother(next)) return null;
    return lang.startsWith("de") && SURE_ORDINAL.test(said) ? "yes" : "maybe";
  };
  const sentences = (from: number, to: number) => {
    const start = from + (MARKER.exec(text.slice(from, to))?.[0].length ?? 0);
    const parts = [...segmenter.segment(masked(text.slice(start, to)))];
    let open = start;
    let said = "";
    let unsure: number[] = [];
    parts.forEach((p, i) => {
      said += p.segment;
      const stop = start + p.index + p.segment.length;
      const next = parts[i + 1];
      if (next) {
        const on = runsOn(said, next.segment, STARTS_WITH_NUMBER.test(text.slice(start + next.index).trimStart()));
        if (on === "maybe") unsure.push(stop);
        if (on) return;
      }
      // Bold or a quote that closes right after the stop belongs to the sentence it closes.
      const end = Math.max(open, stop + (/^["”’»)\]*_]+(?=\s|$)/.exec(text.slice(stop, to))?.[0].length ?? 0));
      add("sentence", open, end, { from, to }, unsure.length ? { unsure } : {});
      open = end;
      said = "";
      unsure = [];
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
    add("row", from, to, { from, to }, { cells });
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

/** The bold label words start with: "**Answer:** ", "**Speed**: ". */
export const LABEL = /^\*\*[^*{}\n]{1,40}(?:[:：]\*\*|\*\*[:：])\s*/;

/**
 * The text without one piece. A row goes whole, a list item left with nothing takes what is beneath
 * it, a label stays while it has other words after it, and bold that ran past the sentence still
 * opens or closes.
 */
export function cutPiece(text: string, p: Piece): string {
  if (p.kind === "row") return removeFrom(text, p.line.from, p.line.to - p.line.from);
  const first = !text.slice(p.line.from, p.from).replace(MARKER, "").trim();
  const last = !text.slice(p.to, p.line.to).trim();
  const label = first && !last ? LABEL.exec(text.slice(p.from, p.to))?.[0].length : 0;
  if (label) return cutPiece(text, { ...p, from: p.from + label });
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
 * stand after, a mark opens in it and closes outside, it runs on into the next quoted line, only its
 * label or its footnote would stay, or it may not be one whole sentence.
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
  if (MAYBE_SHORT.test(unmarked(before)) || (!last && (asks(before) || MAYBE_SHORT.test(unmarked(said)))) || (last && (/^\*\*[^*]+\*\*[:.]?$/.test(before) || /[:：]$/.test(unmarked(before))))) return false;
  const next = text.slice(p.line.to + 1).split("\n", 1)[0]!;
  const over = text.slice(0, p.line.from).split("\n").filter((l) => l.trim() && !BOX_GAP.test(l));
  const above = over.at(-1) ?? "";
  // The first words under "How many clinics book online?" are its answer: the ones after them would be taken for it.
  if (!before && !LIST_ITEM.test(line) && asks((/^\s*>/.test(line) ? over.findLast((l) => !BOX_LABEL.test(l)) : above) ?? "")) return false;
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
/** A line of a box with nothing on it, and one with only its label. */
const BOX_GAP = /^\s*(?:>\s*)+$/;
const BOX_LABEL = /^\s*(?:>\s*)+\*\*[^*]+\*\*:?\s*$/;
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
    if (BOX_LABEL.test(l)) return !next || !inBox(next);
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
