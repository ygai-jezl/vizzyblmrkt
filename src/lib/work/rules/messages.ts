/**
 * What a person typed in a recorded chat, read from its newest compaction summary (Work task 68).
 * A summary has a section that lists every message the person sent. In most real ones the same
 * section also holds rules copied from AGENTS.md, settings and memory, so read whole it would hand
 * a team its own written rules back as if someone had just said them. Only what stands in quote
 * marks counts, and reading stops where the copied rules begin. Pure, and never kept: the learner
 * reads it, and nothing here is stored.
 */

/** The most of one chat's messages a run reads, newest first. */
export const CHAT_MESSAGE_CHARS = 6_000;

const QUOTE = /["“”]/;
const HEADING = /^([ \t]*)(#{1,6}[ \t]+)?\**(?:(\d{1,2})[.)][ \t]*)?\**[ \t]*all user messages\b/i;
/** What a label or a heading says where rules somebody else wrote begin. */
const COPIED = /constraint|standing|security|still in (?:effect|force)|verbatim|instructions?\b/i;
const COPIED_HEADING = /\brules\b|\bsettings\b|\bmemory\b|\bdenied\b/i;
/** A label that opens a block, rather than a few words about one message. */
const OPENS_A_BLOCK = /[:(]|in (?:force|effect)|\bapply\b/i;
/** A quote further into the line than this is quoted inside a remark, not a message. */
const QUOTE_BY = 60;
const LABEL_CHARS = 200;

/** The lines of the section that lists the person's messages, or null when the summary has none. */
function sectionOf(summary: string): string[] | null {
  const lines = summary.split(/\r?\n/);
  const at = lines.findIndex((l) => HEADING.test(l));
  if (at < 0) return null;
  const [, indent = "", hashes, number] = HEADING.exec(lines[at]!)!;
  // The next section carries the next number, or is a heading as high as this one. A message that
  // starts with a number is further in, or in quotes.
  const next = number ? new RegExp(`^[ \\t]{0,${indent.length}}(?:#{1,6}[ \\t]+)?\\**${Number(number) + 1}[.)][ \\t]*\\**[ \\t]*[^\\s"“”*]`) : null;
  const higher = hashes ? new RegExp(`^[ \\t]*#{1,${hashes.trim().length}}[ \\t]+\\S`) : null;
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (next?.test(line) || higher?.test(line)) break;
    out.push(line);
  }
  return out;
}

/**
 * The person's own messages in one summary, oldest first, as they stand in its quote marks; null
 * when it has no list of them, which is a chat that couldn't be read and never one that said nothing.
 */
export function ownMessages(summary: string): string[] | null {
  const section = sectionOf(summary);
  if (!section) return null;
  const out: string[] = [];
  for (const raw of section) {
    const line = raw
      .trim()
      .replace(/^(?:[-*•]|\d{1,3}[.)])\s+/, "")
      .replace(/^#+\s*/, "")
      .replaceAll("*", "");
    if (!line) continue;
    const quote = line.search(QUOTE);
    const label = quote < 0 ? line : line.slice(0, quote);
    // Everything after a block of copied rules opens is somebody else's words, quoted or not.
    if (quote !== 0 && label.length < LABEL_CHARS && ((COPIED.test(label) && OPENS_A_BLOCK.test(line)) || (quote < 0 && line.endsWith(":") && COPIED_HEADING.test(line)))) break;
    if (quote < 0 || quote > QUOTE_BY) continue;
    for (const m of line.matchAll(/["“]([^"“”]{2,})["”]/g)) {
      const said = m[1]!.replace(/\s+/g, " ").trim();
      if (said) out.push(said);
    }
  }
  return out;
}

/** One recorded chat as the learner reads it. */
export interface ChatSaid {
  /** Its session, and a forked chat's too once they are put together. */
  ids: string[];
  /** Whose Work key recorded it. */
  by: string;
  /** When it began, the earliest of them. */
  startedAt: string;
  messages: string[];
}

const folded = (m: string) => m.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** How many messages two chats open with in common. */
function sharedOpening(a: readonly string[], b: readonly string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && folded(a[n]!) === folded(b[n]!)) n += 1;
  return n;
}

/**
 * Two messages in common at the start, or one too long to have been typed twice, is a fork: one
 * short message in common is a person opening two chats the same way, which is a repeat worth
 * counting.
 */
const isFork = (messages: readonly string[], shared: number): boolean => shared >= 2 || (shared === 1 && messages[0]!.length >= 200);

/**
 * The chats, with a chat and its forks put together as one: a fork opens with every message of the
 * chat it came from, which would make one ask look like two. The first to begin leads, and each
 * fork adds only what was said in it.
 */
export function oneChatEach(chats: readonly ChatSaid[]): ChatSaid[] {
  const out: Array<ChatSaid & { opening: string[] }> = [];
  for (const chat of [...chats].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.ids[0]!.localeCompare(b.ids[0]!))) {
    const parent = out.find((o) => o.by === chat.by && isFork(chat.messages, sharedOpening(o.opening, chat.messages)));
    if (!parent) {
      out.push({ ...chat, ids: [...chat.ids], messages: [...chat.messages], opening: chat.messages });
      continue;
    }
    parent.ids.push(...chat.ids);
    parent.messages.push(...chat.messages.slice(sharedOpening(parent.opening, chat.messages)));
  }
  return out.map(({ opening: _opening, ...chat }) => chat);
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
