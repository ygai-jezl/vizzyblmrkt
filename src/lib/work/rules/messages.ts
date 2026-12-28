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
const WHEN = /\b(?:earlier|before|previous|prior|since|then|later|latest|(?:most )?recent|mid-?turn|messages?|screenshots?|(?:this|the last) (?:chat|part|portion|segment|session|stretch|task|window))\b/i;
/** A note in brackets that says the quote after it is not the person's: a question put to them, or what a tool, a hook or a paste says. */
const NOT_THEIRS = /question|answer|hook|system|reminder|automatic|notification|output|paste|\btool\b|\bagent\b|\bassistant\b/i;
/** What a coding tool sends in a person's place, which a summary lists among their messages. */
const SENT_BY_TOOL = /^(?:tool loaded\.?\s*)+$/i;
const LABEL_CHARS = 200;
/** How many sections on from this one a heading's number may be: a summary can leave one out. */
const NEXT_SECTIONS = [1, 2, 3];

/** The lines of the section that lists the person's messages, or null when the summary has none. */
function sectionOf(summary: string): string[] | null {
  const lines = summary.split(/\r?\n/);
  const at = lines.findIndex((l) => HEADING.test(l));
  if (at < 0) return null;
  const [, indent = "", hashes, number] = HEADING.exec(lines[at]!)!;
  // The next section carries a number just past this one's, or is a heading as high as this one. A
  // message that starts with a number is further in, or in quotes.
  const next = number ? new RegExp(`^[ \\t]{0,${indent.length}}(?:#{1,6}[ \\t]+)?\\**(?:${NEXT_SECTIONS.map((n) => Number(number) + n).join("|")})[.)][ \\t]*\\**[ \\t]*[^\\s"“”*]`) : null;
  const higher = hashes ? new RegExp(`^[ \\t]*#{1,${hashes.trim().length}}[ \\t]+\\S`) : null;
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (next?.test(line) || higher?.test(line)) break;
    out.push(line);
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
  while (rest && QUOTE.test(rest[0]!)) {
    const end = endOfQuote(rest, 0);
    if (end < 0) break;
    const said = rest.slice(1, end).replace(/\s+/g, " ").trim();
    if (said.length > 1 && !SENT_BY_TOOL.test(said)) out.push(said);
    rest = rest.slice(end + 1).trim();
    // A question the agent asked and the answer picked from its choices: neither is typed.
    if (/^(?:->|→|=>?)/.test(rest)) return [];
    const more = /^(?:\([^()"“”]*\)\s*)?(?:[;,/+]|and\b|then\b)\s*(?=["“])/i.exec(rest);
    if (!more) break;
    rest = rest.slice(more[0].length);
  }
  return out;
}

/** Whether a line's words before its first quote only say when it was said, or what the person did as they said it: "(mid-turn)", "Earlier:". */
function onlyIntroduces(label: string): boolean {
  if (/^[([][^()[\]]*[)\]]$/.test(label)) return !NOT_THEIRS.test(label);
  return label.endsWith(":") && WHEN.test(label) && !COPIED.test(label) && !NOT_THEIRS.test(label);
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
  for (const raw of section) {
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
    // Everything after a block of somebody else's words opens is theirs, quoted or not.
    if (label.length < LABEL_CHARS && COPIED.test(label) && OPENS_A_BLOCK.test(label)) break;
    if (quote > 0 || (WHEN.test(line) && !NOT_THEIRS.test(line))) continue;
    if (/^\s*(?:[-*•]|\d{1,3}[.)])\s/.test(raw)) {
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

/** A message this long is a brief, and two chats that open with the same one are a chat and its fork. */
const BRIEF_CHARS = 80;
/** Messages in a row two chats share that no two chats have by habit; two do when they say this much. */
const SHARED_RUN = 3;
const SHARED_RUN_CHARS = 80;

/** Whether two chats open with the same brief, whole or as each summary cut it short. */
const sameBrief = (a: string, b: string): boolean => a.length >= BRIEF_CHARS && b.length >= BRIEF_CHARS && a.slice(0, BRIEF_CHARS) === b.slice(0, BRIEF_CHARS);

/** Two folded messages, one of which a summary may have cut short. */
const same = (a: string, b: string): boolean => a === b || sameBrief(a, b);

/**
 * Where a fork's own words begin, or null when it is no fork of this chat. A fork opens with every
 * message of the chat it came from, but each chat's summary is written on its own, and can cut a
 * long one short or leave the first out. So they are one chat when they open with the same brief,
 * or with the same two messages, or share a longer run anywhere. One short message in common, or
 * two said out of habit ("merged", "yes, push it"), is a person repeating themselves, which is what
 * is counted.
 */
function forkedAt(parent: readonly string[], chat: readonly string[]): number | null {
  let best = { from: 0, of: 0 };
  for (let i = 0; i < parent.length; i++) {
    for (let j = 0; j < chat.length; j++) {
      let n = 0;
      while (i + n < parent.length && j + n < chat.length && same(parent[i + n]!, chat[j + n]!)) n += 1;
      const opening = i === 0 && j === 0 && (n >= 2 || (n === 1 && sameBrief(parent[0]!, chat[0]!)));
      const run = n >= SHARED_RUN || (n === 2 && chat[j]!.length + chat[j + 1]!.length >= SHARED_RUN_CHARS);
      if ((opening || run) && n > best.of) best = { from: j, of: n };
    }
  }
  return best.of ? best.from + best.of : null;
}

/**
 * The chats, with a chat and its forks put together as one, so one ask never looks like two. The
 * first to begin leads, and each fork adds only what was said in it.
 */
export function oneChatEach(chats: readonly ChatSaid[]): ChatSaid[] {
  const out: Array<{ chat: ChatSaid; parts: string[][] }> = [];
  for (const chat of [...chats].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.ids[0]!.localeCompare(b.ids[0]!))) {
    const words = chat.messages.map(folded);
    let own: number | null = null;
    const parent = out.find((o) => o.chat.by === chat.by && o.parts.some((p) => (own = forkedAt(p, words)) !== null));
    if (!parent) {
      out.push({ chat: { ...chat, ids: [...chat.ids], messages: [...chat.messages] }, parts: [words] });
      continue;
    }
    parent.parts.push(words);
    parent.chat.ids.push(...chat.ids);
    if (chat.lastAt > parent.chat.lastAt) parent.chat.lastAt = chat.lastAt;
    parent.chat.messages.push(...chat.messages.slice(own ?? 0));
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
