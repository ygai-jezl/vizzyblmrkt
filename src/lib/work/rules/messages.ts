/**
 * What a person typed in a recorded chat, read from its newest compaction summary (Work task 68).
 * A summary has a section that lists every message the person sent. In most real ones the same
 * section also holds rules copied from AGENTS.md, settings and memory, questions the agent asked and
 * notes from the coding tool, so read whole it would hand a team its own written rules back as if
 * someone had just said them. Only a line that opens with a quote counts, or one whose label says
 * when it was said, and reading stops where a block of anything else begins. A summary in another
 * shape teaches less, never something nobody typed. Pure, and never kept: the learner reads it, and
 * nothing here is stored.
 */

/** The most of one chat's messages a run reads, newest first. */
export const CHAT_MESSAGE_CHARS = 6_000;

const QUOTE = /["“”]/;
const HEADING = /^([ \t]*)(#{1,6}[ \t]+)?\**(?:(\d{1,2})[.)][ \t]*)?\**[ \t]*all user messages\b/i;
/** What a label or a heading says where rules somebody else wrote begin. */
const COPIED = /constraint|standing|security|still in (?:effect|force)|\brules?\b|\bsettings?\b|\bmemory\b|\bdenie[ds]\b|\bguide(?:lines?)?\b|guardrail|convention|\bpreferences?\b|\bboundar|\.(?:md|json)\b/i;
/** A label that opens a block, rather than a few words about one message. */
const OPENS_A_BLOCK = /[:(]|in (?:force|effect)|\bapply\b/i;
/** A label that says when the messages after it were sent, or what came with them, and nothing else about them. */
const WHEN = /\b(?:earlier|before|after|previous(?:ly)?|prior|since|then|later|latest|(?:most )?recent|mid-?turn|messages?|screenshots?|(?:session|day|part) \d+|(?:this|the last) (?:chat|part|portion|segment|session|stretch|task|window))\b/i;
/** What is said about a quote that is not the person's: a question put to them, or what an agent, a tool or a hook wrote. */
const BY_OTHERS = /question|answer|hook|system|reminder|automatic|tool|agent|assistant|claude|teammate|skill|hand-?off/i;
/** And before one, a paste too. */
const PASTED = /notification|output|paste/i;
/** What a coding tool sends in a person's place, which a summary lists among their messages. */
const SENT_BY_TOOL = /^(?:(?:tool loaded\.?\s*)+$|continue from where you left off\.?$|this session is being continued|stop hook feedback|base directory for this skill|caveat: the messages below|\[(?:request interrupted|system)|<\/?[a-z]+-[a-z-]+>)/i;
const LABEL_CHARS = 200;
/** As far into a line as a heading or a label can reach. Anyone with a Work key can send a summary, so nothing here reads one long line again and again. */
const START_CHARS = 300;
/** Messages on one line, and lines in one message, that are read. */
const LINE_QUOTES = 40;
const MESSAGE_LINES = 60;
/** How many sections on from this one a heading's number may be: a summary can leave one out. */
const NEXT_SECTIONS = [1, 2, 3];

/** The lines of the section that lists the person's messages, or null when the summary has none. */
function sectionOf(summary: string): string[] | null {
  const lines = summary.split(/\r?\n/);
  const starts = lines.map((l) => l.slice(0, START_CHARS));
  const at = starts.findIndex((l) => HEADING.test(l));
  if (at < 0) return null;
  const [, indent = "", hashes, number] = HEADING.exec(starts[at]!)!;
  // The next section carries a number just past this one's, or is a heading as high as this one. A
  // message that starts with a number is further in, or in quotes.
  const next = number ? new RegExp(`^[ \\t]{0,${indent.length}}(?:#{1,6}[ \\t]+)?\\**(?:${NEXT_SECTIONS.map((n) => Number(number) + n).join("|")})[.)][ \\t]*\\**[ \\t]*[^\\s"“”*]`) : null;
  const higher = hashes ? new RegExp(`^[ \\t]*#{1,${hashes.trim().length}}[ \\t]+\\S`) : null;
  let end = at + 1;
  while (end < lines.length && !next?.test(starts[end]!) && !higher?.test(starts[end]!)) end += 1;
  return lines.slice(at + 1, end);
}

const ITEM = /^\s*(?:[-*•]|\d{1,3}[.)])\s/;
const quotes = (line: string): number => line.match(/["“”]/g)?.length ?? 0;

/** The section's lines, with a message that goes on over several put on one. One whose quote never closes before the next item stays as it is. */
function itemsOf(section: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < section.length; i++) {
    const line = section[i]!;
    let end = i;
    if (quotes(line) === 1) {
      let to = i + 1;
      while (to < section.length && to - i < MESSAGE_LINES && !quotes(section[to]!)) to += 1;
      if (to < section.length && quotes(section[to]!) % 2 === 1 && !ITEM.test(section[to]!)) end = to;
    }
    out.push(section.slice(i, end + 1).join(" "));
    i = end;
  }
  return out;
}

/** Where the quote that opens at `at` ends: a message can quote something itself. */
function endOfQuote(line: string, at: number): number {
  let depth = 0;
  for (let i = at; i < line.length; i++) {
    if (!QUOTE.test(line[i]!)) continue;
    const opens = i === at || (/[\s([]/.test(line[i - 1]!) && /[^\s.,;:!?)\]]/.test(line[i + 1] ?? " "));
    depth += opens ? 1 : -1;
    if (depth === 0) return i;
  }
  // Quotes that don't pair up: the message ends at the next one.
  const next = line.slice(at + 1).search(QUOTE);
  return next < 0 ? -1 : at + 1 + next;
}

/** The messages in a line that opens with a quote: "one"; "two" is two, and what is said about them isn't one. */
function quotedIn(line: string): string[] {
  const out: string[] = [];
  let rest = line;
  for (let n = 0; n < LINE_QUOTES && rest && QUOTE.test(rest[0]!); n++) {
    const end = endOfQuote(rest, 0);
    if (end < 0) break;
    const said = rest.slice(1, end).replace(/\s+/g, " ").trim();
    rest = rest.slice(end + 1).trim();
    // A question the agent asked and the answer picked from its choices: neither is typed.
    if (/^(?:[([][^()[\]]{0,200}[)\]]\s*)?(?:->|→|=>?|:)/.test(rest)) return [];
    const about = rest.slice(0, LABEL_CHARS).split(QUOTE)[0]!;
    if (said.length > 1 && !SENT_BY_TOOL.test(said) && !BY_OTHERS.test(about) && !COPIED.test(about)) out.push(said);
    const more = /^(?:\([^()"“”]*\)\s*)?(?:[;,/+]|and\b|then\b)\s*(?=["“])/i.exec(rest);
    if (!more) break;
    rest = rest.slice(more[0].length);
  }
  return out;
}

/** Whether a line's words before its first quote only say when it was said, or what the person did as they said it: "(mid-turn)", "(ran /model)", "Earlier:". */
function onlyIntroduces(label: string): boolean {
  if (label.length > LABEL_CHARS) return false;
  const bracketed = /^[([][^()[\]]*[)\]]$/.test(label);
  if (bracketed && /^.ran \//i.test(label)) return true;
  if (COPIED.test(label) || BY_OTHERS.test(label) || PASTED.test(label)) return false;
  return bracketed || (label.endsWith(":") && (WHEN.test(label) || /^user:$/i.test(label)));
}

/**
 * The person's own messages in one summary, oldest first, as they stand in its quote marks; null
 * when none can be read from it, which is a chat that couldn't be read and never one that said nothing.
 */
export function ownMessages(summary: string): string[] | null {
  const section = sectionOf(summary);
  if (!section) return null;
  const out: string[] = [];
  /** How far in the label of a block being passed over stands: what is under it stands further in. */
  let under: number | null = null;
  for (const raw of itemsOf(section)) {
    if (!raw.trim()) continue;
    const indent = raw.search(/\S/);
    if (under !== null && indent > under) continue;
    under = null;
    const line = raw
      .trim()
      .replace(/^(?:[-*•]|\d{1,3}[.)])\s+/, "")
      .replace(/^#+\s*/, "")
      .replaceAll("*", "")
      .trim();
    if (!line) continue;
    const quote = line.search(QUOTE);
    if (quote === 0) {
      out.push(...quotedIn(line));
      continue;
    }
    const label = (quote < 0 ? line : line.slice(0, quote)).trim();
    if (quote > 0 && onlyIntroduces(label)) {
      out.push(...quotedIn(line.slice(quote)));
      continue;
    }
    // A note in brackets is about its own quote.
    if (quote > 0 && /^[([]/.test(label)) continue;
    // Everything after a block of somebody else's words opens is theirs, quoted or not.
    if (label.length < LABEL_CHARS && COPIED.test(label) && OPENS_A_BLOCK.test(label)) break;
    if (quote > 0 || (WHEN.test(label) && !BY_OTHERS.test(label))) continue;
    if (ITEM.test(raw)) {
      if (line.endsWith(":")) under = indent;
    } else if (line.endsWith(":") || /^\s*(?:\*\*|#)/.test(raw)) break;
  }
  return out.length ? out : null;
}

/** One recorded chat as the learner reads it. */
export interface ChatSaid {
  /** Its session, and a forked chat's too once they are put together. */
  ids: string[];
  /** Whose Work key recorded it. */
  by: string;
  /** When it began, the earliest of them. */
  startedAt: string;
  /** When someone last wrote in it, the latest of them. */
  lastAt: string;
  messages: string[];
}

const folded = (m: string) => m.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Two messages that agree for this long are the same one, which a summary can cut short. */
const LONG_CHARS = 80;
/** How much two chats' messages in a row have to say, each counted once, before sharing them is no habit. */
const SHARED_CHARS = 80;
/** The messages of a chat that are looked at for it: a fork shares the ones it opens with. */
const COMPARED = 200;

/** Two folded messages, one of which a summary may have cut short. */
const same = (a: string, b: string): boolean => a === b || (a.length >= LONG_CHARS && b.length >= LONG_CHARS && a.slice(0, LONG_CHARS) === b.slice(0, LONG_CHARS));

/**
 * The messages a chat shares with one it was forked from, as where they start and how many, or null
 * when it is no fork of it. A fork opens with every message of the chat it came from, but each
 * chat's summary is written on its own, and can cut a long one short or leave the first out. So they
 * are one chat when they open with the same two messages, or share a run anywhere that says enough.
 * One message in common, however long, or a few said out of habit ("merged", "yes, push it"), is a
 * person repeating themselves, which is what is counted.
 */
function sharedWith(parent: readonly string[], chat: readonly string[]): { from: number; of: number } | null {
  let best: { from: number; of: number } | null = null;
  for (let i = 0; i < Math.min(parent.length, COMPARED); i++) {
    for (let j = 0; j < Math.min(chat.length, COMPARED); j++) {
      // Inside a run already measured from its start.
      if (i > 0 && j > 0 && same(parent[i - 1]!, chat[j - 1]!)) continue;
      let n = 0;
      while (n < COMPARED && i + n < parent.length && j + n < chat.length && same(parent[i + n]!, chat[j + n]!)) n += 1;
      if (n < 2 || n <= (best?.of ?? 0)) continue;
      const says = [...new Set(chat.slice(j, j + n))].join("").length;
      if ((i === 0 && j === 0) || says >= SHARED_CHARS) best = { from: j, of: n };
    }
  }
  return best;
}

/**
 * The chats, with a chat and its forks put together as one, so one ask never looks like two. The
 * first to begin leads, and each fork adds only what was said in it.
 */
export function oneChatEach(chats: readonly ChatSaid[]): ChatSaid[] {
  const out: Array<{ chat: ChatSaid; parts: string[][] }> = [];
  for (const chat of [...chats].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.ids[0]!.localeCompare(b.ids[0]!))) {
    const words = chat.messages.map(folded);
    const [fork] = out.flatMap((parent) => (parent.chat.by === chat.by ? parent.parts.flatMap((p) => sharedWith(p, words) ?? []).slice(0, 1).map((shared) => ({ parent, shared })) : []));
    if (!fork) {
      out.push({ chat: { ...chat, ids: [...chat.ids], messages: [...chat.messages] }, parts: [words] });
      continue;
    }
    const { parent, shared } = fork;
    parent.parts.push(words);
    parent.chat.ids.push(...chat.ids);
    if (chat.lastAt > parent.chat.lastAt) parent.chat.lastAt = chat.lastAt;
    parent.chat.messages.push(...chat.messages.filter((_, i) => i < shared.from || i >= shared.from + shared.of));
  }
  return out.map((o) => o.chat);
}

/** The newest of a chat's messages that fit, oldest first. A newest one longer than that is cut to fit. */
export function newestThatFit(messages: readonly string[], max: number = CHAT_MESSAGE_CHARS): string[] {
  const out: string[] = [];
  let left = max;
  for (const m of [...messages].reverse()) {
    if (m.length > left) {
      if (out.length === 0) out.unshift(m.slice(0, max));
      break;
    }
    out.unshift(m);
    left -= m.length;
  }
  return out;
}
