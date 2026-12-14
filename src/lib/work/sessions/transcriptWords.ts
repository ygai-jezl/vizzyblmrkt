import { possessive } from "../screenWords";
import { dayOf } from "../words";
import { REMOVED_KINDS, removedTotal, type RemovedCounts, type RemovedKind } from "./scan";

/**
 * The words and numbers of coding session transcripts (K's Work slice, decisions S10 to S18, plan
 * screens 9 and 10): the limits, why a transcript isn't kept, what the scans removed, how long a
 * transcript is kept, the session page's labels and the hook's out of date card. Pure, for the
 * server, the browser and the help pages, which quote them.
 */

/** The hook's package and the version that carries the scan the server takes. */
export const HOOK_PACKAGE = "@yougrowai/node";
export const HOOK_VERSION = "0.7.0";

const MiB = 1024 * 1024;

export const TRANSCRIPT_LIMITS = {
  /** A part as sent, gzipped. */
  partBytes: 4 * MiB,
  /** A part unzipped: reading stops past it. */
  unzippedBytes: 16 * MiB,
  /** One line; a longer one is cut to a label. */
  lineBytes: 1 * MiB,
  /** Parts one instance takes at once; another waits 30 seconds. */
  uploadsAtOnce: 2,
  retryAfterSeconds: 30,
  /** What one session keeps, gzipped. */
  sessionBytes: 200_000_000,
  /** What one key keeps in a day, gzipped. */
  keyDayBytes: 1_000_000_000,
  /** What one organisation keeps in a month, gzipped. */
  organisationMonthBytes: 20_000_000_000,
  /** How long a part is kept. */
  keepDays: 180,
  /** A page of a transcript: this many items, or this many characters. */
  pageItems: 200,
  pageChars: 40_000,
  /** Pages a key reads in an hour. */
  readsHour: 120,
  /** The longest phrase Find looks for. */
  findChars: 200,
} as const;

export const TRANSCRIPT_COPY = {
  title: "Transcript",
  kind: "Coding session",
  messages: "Messages",
  toolCalls: "Tool calls",
  toolResults: "Tool results",
  messagesAlways: "Messages always show",
  find: "Find in this part",
  older: "Older",
  newer: "Newer",
  about: "About this session",
  notes: "Summaries and notes",
  claude: "Claude",
  toolCall: "Tool call",
  toolResult: "Tool result",
  compactedAuto: "Compacted automatically",
  compactedByHand: "Compacted by hand",
  summaryKept: "Its summary is kept as a note on the session.",
  noneFound: "Nothing in this part matches.",
  empty: "This part holds no messages. Show tool calls or tool results to see the rest.",
  gone: `This part was deleted ${TRANSCRIPT_LIMITS.keepDays} days after it was kept.`,
  allGone: `This transcript was deleted ${TRANSCRIPT_LIMITS.keepDays} days after it was kept.`,
  asData: "Its words are the session's, kept as data: Vizzy and coding agents read them that way too.",
  removeSession: "Remove this session",
  removeSessionHint: "Deletes the record, its notes and its transcript at once.",
  facts: { task: "Task", repo: "Repo", branch: "Branch", prs: "Pull requests", commits: "Commits", notes: "Notes", transcript: "Transcript", ranOn: "Ran on" },
  // Work keys: the organisation's setting and a key's tick (screen 10).
  orgTitle: "Keep full transcripts of coding sessions",
  orgOff: "Off, sessions keep their summaries and notes, and no transcript is kept.",
  orgOwnersOnly: "Owners only.",
  keyTick: "Keep full transcripts",
  turnOn: "Turn on",
  turnOff: "Turn off",
  saving: "Saving…",
} as const;

/** Why a session's transcript isn't kept. */
export type TranscriptOffWhy = "copy" | "region" | "organisation" | "standalone" | "key";

/** "Transcripts aren't kept in Europe on this copy." and the rest, for the hook's answer, whoami and the pages. */
export function transcriptOffLine(why: TranscriptOffWhy, o: { region: string; organisation: string | null }): string {
  const organisation = o.organisation ?? "This organisation";
  switch (why) {
    case "copy":
      return "Transcripts aren't kept on this copy.";
    case "region":
      return `Transcripts aren't kept in ${o.region} on this copy.`;
    case "organisation":
      return `${organisation} doesn't keep full transcripts of coding sessions. Its owners can turn them on, on Work keys.`;
    case "standalone":
      return "Transcripts are kept only for an organisation with owners, and this brand has no organisation yet.";
    case "key":
      return "Keep full transcripts is off for the Work key on this computer.";
  }
}

/** An organisation nobody owns can't turn transcripts on: only its owners may (the row and the make dialog). */
export function transcriptNoOwnersLine(organisation: string): string {
  return `${organisation} has no owners yet, so nobody can turn this on. Whoever runs this copy of YouGrow adds one.`;
}

/** The make dialog's line when the organisation keeps no transcripts, so a key made now never will. */
export function transcriptKeyOffLine(organisation: string, owner: boolean): string {
  const off = `Full transcripts are off for ${organisation}, so this key won't keep them.`;
  return owner ? off : `${off} Its owners can turn them on, on Work keys.`;
}

/** The make dialog's button that turns transcripts on for the whole organisation, for its owners. */
export const transcriptTurnOnForWords = (organisation: string) => `Turn on for ${organisation}`;

/** The line that updates the hook, with this copy's address when it is known. */
export function hookUpdateLine(origin: string | null): string {
  return `npx -y ${HOOK_PACKAGE}@${HOOK_VERSION} work-hook install${origin ? ` ${origin}` : ""}`;
}

/** The line that takes the hook, its key and its files off a computer. */
export const HOOK_UNINSTALL_LINE = `npx -y ${HOOK_PACKAGE}@${HOOK_VERSION} work-hook uninstall`;

/** The line that saves an Antigravity key for the YouGrow plugin's hooks (website builder slice 4, from 0.7.0). */
export function antigravityHookLine(origin: string | null): string {
  return `${hookUpdateLine(origin)} --for antigravity`;
}

/** The line that takes the Antigravity hook's key and files off a computer, and leaves Claude Code's. */
export const HOOK_UNINSTALL_ANTIGRAVITY_LINE = `${HOOK_UNINSTALL_LINE} --for antigravity`;

/** The line that prints the hooks a repo commits, so its cloud sessions are recorded. */
export const HOOK_CLOUD_ENTRIES_LINE = `npx -y ${HOOK_PACKAGE}@${HOOK_VERSION} work-hook entries --cloud`;

/** What a part refused for its scan version says. */
export function hookOldLine(origin: string | null): string {
  return `Update the hook: run ${hookUpdateLine(origin)}`;
}

/** The refusals the part route answers, beside why transcripts are off. */
export const TRANSCRIPT_MESSAGES = {
  not_transcript: "That part isn't Claude Code transcript lines, so Work kept none of it.",
  other_session: "That part holds lines from another chat, so Work kept none of it.",
  part_too_big: `That part is more than Work takes: ${TRANSCRIPT_LIMITS.partBytes / MiB} MiB gzipped, ${TRANSCRIPT_LIMITS.unzippedBytes / MiB} MiB unzipped.`,
  part_order: "That isn't the part Work takes next. Send the part its answer names.",
  part_offset: "That part starts before where the kept parts reach.",
  session_full: "This session's transcript is 200 MB, the most Work keeps for one session.",
  key_day_full: "The Work key on this computer has kept 1 GB of transcripts today, the most Work keeps from one key in a day.",
  organisation_month_full: "This organisation has kept 20 GB of transcripts this month, the most Work keeps in a month.",
  uploads_busy: "Work is taking other parts just now. Send this one again in 30 seconds.",
  transcripts_app: "Transcripts come from Claude Code's hook only.",
} as const;
export type TranscriptRefusal = keyof typeof TRANSCRIPT_MESSAGES;

// --- What the scans removed --------------------------------------------------------------------

const REMOVED_ONE: Record<RemovedKind, [string, string]> = {
  private_key: ["private key", "private keys"],
  api_key: ["API key", "API keys"],
  token: ["token", "tokens"],
  password: ["password", "passwords"],
  secret: ["secret", "secrets"],
  secret_file: ["file", "files"],
  email: ["email address", "email addresses"],
  phone: ["phone number", "phone numbers"],
  card: ["card number", "card numbers"],
  bank_account: ["bank account", "bank accounts"],
  image: ["image", "images"],
};

const andWords = (items: readonly string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** "6 API keys, 1 private key, 3 email addresses and the contents of 1 file". */
export function removedWords(c: RemovedCounts): string {
  const bits = REMOVED_KINDS.filter((k) => (c[k] ?? 0) > 0).map((k) => {
    const n = c[k]!;
    const [one, many] = REMOVED_ONE[k];
    const what = `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
    return k === "secret_file" ? `the contents of ${what}` : what;
  });
  return andWords(bits);
}

/**
 * What the session page says the scans removed: "11 things removed before it left Tom's computer:
 * 6 API keys, 1 private key, 3 email addresses and the contents of 1 file. The server found nothing
 * more." A cloud session ran on no computer of theirs, so it says "before it was sent".
 */
export function removedLine(o: { hook: RemovedCounts; serverCaught: number; person: string; mine: boolean; cloud: boolean }): string {
  const n = removedTotal(o.hook);
  const where = o.cloud ? "before it was sent" : `before it left ${o.mine ? "your" : possessive(o.person)} computer`;
  const first = n ? `${n.toLocaleString("en-GB")} ${n === 1 ? "thing" : "things"} removed ${where}: ${removedWords(o.hook)}.` : `Nothing was removed ${where}.`;
  const server = o.serverCaught ? `The server removed ${o.serverCaught.toLocaleString("en-GB")} more.` : "The server found nothing more.";
  return `${first} ${server}`;
}

/** "Kept in Europe until 27 May, then deleted." */
export function keptUntilLine(o: { region: string; deleteAfter: string | null; timeZone: string }): string {
  if (!o.deleteAfter) return `Kept in ${o.region} for ${TRANSCRIPT_LIMITS.keepDays} days, then deleted.`;
  return `Kept in ${o.region} until ${dayOf(o.deleteAfter, o.timeZone)}, then deleted.`;
}

/** "4.1 MB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000)).toLocaleString("en-GB")} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

/** "7 parts, 2,350 lines, 4.1 MB stored". */
export function transcriptSizeLine(t: { parts: number; lines: number; storedBytes: number }): string {
  return `${t.parts.toLocaleString("en-GB")} ${t.parts === 1 ? "part" : "parts"}, ${t.lines.toLocaleString("en-GB")} ${t.lines === 1 ? "line" : "lines"}, ${sizeWords(t.storedBytes)} stored`;
}

/** "Part 3 of 7 · page 2 of 4". */
export function pageWords(o: { part: number; parts: number; page: number; pages: number }): string {
  return `Part ${o.part} of ${o.parts} · page ${o.page} of ${Math.max(1, o.pages)}`;
}

// --- The out of date hook, in Review -----------------------------------------------------------

export type HookAlert = "old_scan" | "caught";

/**
 * The card its person's Review shows (decision S18): "Your hook on Laptop is out of date, so its
 * transcripts stopped on 2 Dec." when the server refused a part for its scan version, and "Your
 * hook on Laptop missed something Work removed on 2 Dec." when the server removed what it missed.
 */
export function hookAlertTitle(alert: HookAlert, keyName: string, day: string): string {
  return alert === "old_scan" ? `Your hook on ${keyName} is out of date, so its transcripts stopped on ${day}.` : `Your hook on ${keyName} missed something Work removed on ${day}.`;
}

/** The card's detail: the line that updates it, run in the person's own terminal. */
export function hookAlertDetail(origin: string | null, o: { antigravity?: boolean } = {}): string {
  return `Update it in your own terminal: ${o.antigravity ? antigravityHookLine(origin) : hookUpdateLine(origin)}`;
}
