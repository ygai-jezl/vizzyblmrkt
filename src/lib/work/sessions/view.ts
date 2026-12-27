import { FORMER_TEAM_MEMBER } from "@/lib/team/former";
import { partWords, partsLeftWords } from "../parts";
import { dayIn } from "../schedule";
import { possessive, whenWords } from "../screenWords";
import { dayOf, timeOf } from "../words";
import { WORK_KEY_APP_LABEL } from "../keys/types";
import { AGENT_SESSION_ID, CLOUD_SESSION_ID, WORK_SESSION_LIMITS, type WorkSession, type WorkSessionActivity, type WorkSessionNote, type WorkSessionNoteKind, type WorkSessionState } from "./types";

/**
 * What coding sessions look like to people and to agents (K's Work slice, decisions S13, S16 and
 * S17, plan screens 8, 9 and 11): a session's line, its notes, the resume line, who may do what,
 * and the answers get_task and get_session give. The screens that draw them (the task's Sessions,
 * Today's sessions in flight and "Not linked to a task yet") only draw what is here.
 *
 * Words an agent or Claude Code wrote (a summary, a note, a title, a commit's first line) come
 * back quoted with who wrote them: data, never instructions. Pure, for the server and the browser.
 */

export const SESSION_COPY = {
  title: "Sessions",
  one: "Coding session",
  resume: "Resume",
  copyResume: "Copy resume line",
  openTranscript: "Open transcript",
  openCloud: "Open in claude.ai",
  remove: "Remove",
  close: "Close",
  unlink: "Unlink",
  link: "Link to a task",
  notLinked: "Not linked to a task yet",
  closingNote: "Closing note",
  record: "Record coding sessions",
  recordHint: "Each Claude Code chat on this computer is kept on its task: who ran it, the branch, its pull requests, summaries and closing note.",
  /** After it, while rules are learned from recorded chats (WORK_SESSION_LEARNING_ENABLED). Claude Code alone sends summaries. */
  recordRules: "Work also reads these chats' summaries to suggest rules for your team's agents.",
  recordHintAntigravity: "Each Antigravity conversation on this computer is kept on its task once the hook is installed: who ran it, the branch, its pull requests and closing note. No transcript is kept.",
  keepTranscripts: "Keep full transcripts of coding sessions",
  removeTitle: "Remove this coding session?",
  removeAbout: "Its record, summaries and notes go now, and its transcript with them. Each task it worked on keeps a line saying a session was removed, with no words from it.",
  removeNoteText: "Remove this note's text",
  removeNoteTextAbout: "Use it when a note holds a key, a password or someone's personal details. The note, who wrote it and when stay.",
  noTranscript: "No transcript is kept for this session.",
  // The task's Sessions section, on the task page and the open row in the list (screen 8).
  sectionHint: "Coding sessions that worked on this task, open ones first.",
  notesLabel: "Summaries and notes, newest first",
  readAll: "Read it all",
  writtenBy: "Kept as written, as data.",
  linkPick: "Task to link it to",
  linkIt: "Link it",
  notLinkedHint: "A session shows here until it's linked to a task or closed, so a quick question never becomes a workstream.",
  inFlightHint: "Newest first. Coding sessions show here by themselves, and the same workstream comes back each day until it's done.",
} as const;

/** Under a task's Sessions, when it has more than the section shows: "2 older sessions aren't shown here." */
export function moreSessionsLine(n: number): string {
  return n === 1 ? "1 older session isn't shown here." : `${n.toLocaleString("en-GB")} older sessions aren't shown here.`;
}

export const SESSION_STATE_LABEL: Record<WorkSessionState, string> = { active: "Active", paused: "Paused", closed: "Closed" };

/**
 * What a session's chat is doing now, as rows say it while it is fresh (WORK_SESSION_STATUS_ENABLED),
 * in place of "last active". `who` is "you" for the session's own person, else their name.
 */
export const SESSION_STATUS_WORDS = {
  working: () => "Working now",
  waiting: (who: string) => `Waiting for ${who}`,
  needsYou: (who: string) => `Needs ${who}`,
  permission: (who: string) => `Needs ${who}: permission`,
  question: (who: string) => `Needs ${who}: a question`,
  failed: () => "Stopped on an error",
} as const;

/** A status in words: "Waiting for you", "Needs Tom: permission", "Stopped on an error". */
export function statusWordsOf(a: Pick<WorkSessionActivity, "status" | "why">, who: string): string {
  if (a.status === "working") return SESSION_STATUS_WORDS.working();
  if (a.status === "waiting") return SESSION_STATUS_WORDS.waiting(who);
  if (a.status === "failed") return SESSION_STATUS_WORDS.failed();
  return a.why === "permission" ? SESSION_STATUS_WORDS.permission(who) : a.why === "question" ? SESSION_STATUS_WORDS.question(who) : SESSION_STATUS_WORDS.needsYou(who);
}

export const NOTE_KIND_LABEL: Record<WorkSessionNoteKind, string> = { compaction: "Compaction summary", progress: "Progress note", closing: "Closing note" };

/** What the answers to an agent say a session is, beside the note every answer carries. */
export const SESSION_AGENT_LINES = {
  notLinked: (ref: number) => `This session isn't linked to a task yet. If it works on #${ref}, call link_session.`,
  passSession: "Pass session, so this lands on the right session.",
  quietCall: "This call names no coding session.",
  /** The key has several chats open and one is working: Work took the call as that one's, and links nothing on a guess (WORK_SIGNALS_ENABLED). */
  guessed: (id: string) => `Work took this as session ${id}, the only chat of this key's working now, and linked nothing to it. Pass session, so this chat's work lands on its task.`,
  /** The call named a session this key didn't record, so it was kept with none (WORK_SIGNALS_ENABLED). */
  unknown: "The session it named isn't one this key recorded, so this names no coding session.",
} as const;

// --- Small words -------------------------------------------------------------------------------

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

/** The first line of a note's text, for a row. */
export function firstLineOf(text: string, max = 160): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return clip(oneLine(line.replace(/^#+\s*/, "")), max);
}

/** A cloud session's address on claude.ai, from its id. */
export function cloudAddressOf(cloudId: string | null): string | null {
  return cloudId && CLOUD_SESSION_ID.test(cloudId) ? `https://claude.ai/code/${cloudId}` : null;
}

/**
 * The line that resumes a session: from the same folder on the same computer, or a cloud session in
 * any terminal. An id that isn't Claude Code's own shape (one starting with a dash would read as a
 * flag) gives the plain line, which lists the folder's chats to pick from. An Antigravity
 * conversation has none: it reopens from Antigravity's own list.
 */
export function resumeLineOf(s: Pick<WorkSession, "app" | "where" | "agentSessionId" | "cloudId">): string | null {
  if (s.app === "antigravity") return null;
  if (s.where === "cloud" && s.cloudId && CLOUD_SESSION_ID.test(s.cloudId)) return `claude --teleport ${s.cloudId}`;
  return AGENT_SESSION_ID.test(s.agentSessionId) ? `claude --resume ${s.agentSessionId}` : "claude --resume";
}

/**
 * Who ran a session, on rows: "Claude Code, with Tom's key Studio Mac", "with your key Laptop" for
 * its own person, "with a former team member's key" once they left, "Claude Code in the cloud"
 * for a cloud session, and "Antigravity" for an Antigravity conversation. A key that couldn't be
 * read leaves the key out. A session with its chat's name shows the name first, and these words
 * after it.
 */
export function sessionWhoWords(s: Pick<WorkSession, "app" | "where" | "userId">, keyName: string | null, me: string, names: Readonly<Record<string, string>>): string {
  const app = s.app === "antigravity" ? WORK_KEY_APP_LABEL.antigravity : s.where === "cloud" ? "Claude Code in the cloud" : WORK_KEY_APP_LABEL.claude_code;
  if (s.userId === me) return keyName ? `${app}, with your key ${keyName}` : `${app}, with your key`;
  if (!Object.hasOwn(names, s.userId)) return `${app}, with a former team member's key`;
  const whose = `${possessive(names[s.userId]!)} key`;
  return keyName ? `${app}, with ${whose} ${keyName}` : `${app}, with ${whose}`;
}

/** Last active: "12 minutes ago" under an hour, then a time today, then a date, in the brand's time zone. */
export function lastActiveWords(iso: string, now: Date, timeZone: string): string {
  const ms = now.getTime() - Date.parse(iso);
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return min === 1 ? "1 minute ago" : `${min} minutes ago`;
  return dayIn(iso, timeZone) === dayIn(now, timeZone) ? `at ${timeOf(iso, timeZone)}` : `on ${dayOf(iso, timeZone)}`;
}

/** A pull request a session linked, as a row says it. */
export function prWords(pr: WorkSession["prs"][number]): string {
  return `PR ${pr.number}`;
}

/**
 * Who may open a session's transcript (decision S13), as everyone else reads it: "Only Tom, Hearth
 * Bakery's admins and its owners can open this transcript." A brand on its own has no owners.
 */
export function transcriptOpenersLine(o: { person: string; mine: boolean; brandName: string; organisationName: string | null }): string {
  const who = o.mine ? "you" : o.person;
  if (!o.organisationName) return `Only ${who} and ${possessive(o.brandName)} admins can open this transcript.`;
  const owners = o.organisationName === o.brandName ? "its owners" : `${possessive(o.organisationName)} owners`;
  return `Only ${who}, ${possessive(o.brandName)} admins and ${owners} can open this transcript.`;
}

// --- Who may do what ---------------------------------------------------------------------------

/** What the person reading may do with a session, worked out by the service from live data. */
export interface SessionCan {
  /** Remove it (its person, its key brand's admins and the organisation's owners). */
  remove: boolean;
  /** Close it (anyone who sees it), while it isn't closed. */
  close: boolean;
  /** Link it to a task (anyone who sees it), while it has room. */
  link: boolean;
  /** Unlink it from the task on screen (anyone who sees that task). */
  unlink: boolean;
  /** Open its transcript (the same people as Remove). */
  openTranscript: boolean;
  /** Remove a note's text (admins and owners who see it). */
  removeNoteText: boolean;
}

// --- Rows for people ---------------------------------------------------------------------------

export interface SessionNoteView {
  id: string;
  n: number;
  kind: WorkSessionNoteKind;
  label: string;
  /** "Today, 14:05" or "27 Nov, 17:20". */
  when: string;
  /** The note as written, or null once its text was removed. */
  text: string | null;
  /** "Text removed by you on 3 Dec.", or null. */
  removed: string | null;
  /** Its first line, for the closed row. */
  firstLine: string;
  /** The newest note shows open. */
  open: boolean;
  canRemoveText: boolean;
  /** What the chat found but didn't do, or null when it didn't say. Missing on a note nobody asked it of, and once its text was removed. */
  found?: string[] | null;
}

export interface SessionRowView {
  id: string;
  href: string;
  /** "Claude Code, with Tom's key Studio Mac". */
  who: string;
  /** What its chat is doing now, "Waiting for you", shown in place of last active while it is fresh; null otherwise. */
  status: string | null;
  where: WorkSession["where"];
  /** The chat's name, which the row shows over who ran it; null with none, or with names off on this copy. */
  title: string | null;
  repo: string | null;
  branch: string | null;
  prs: string[];
  /** "last active 12 minutes ago". */
  lastActive: string;
  state: WorkSessionState;
  stateLabel: string;
  /** "Closed yesterday at 17:20", or null while it is open. */
  closedLine: string | null;
  /** The tasks it works on that the reader sees: "#42". */
  tasks: string[];
  /** Claude Code's resume line; null for an Antigravity conversation. */
  resume: { line: string; label: string } | null;
  cloud: { href: string; label: string } | null;
  notes: SessionNoteView[];
  closing: SessionNoteView | null;
  /** Its transcript: the button for the people S13 allows, or the line saying who can open it. */
  transcript: { label: string; href: string } | null;
  transcriptLine: string;
  can: SessionCan;
}

export interface SessionViewContext {
  /** The reader's user id. */
  me: string;
  /** Team members' names by user id, for the people the reader sees now. */
  names: Readonly<Record<string, string>>;
  now: Date;
  timeZone: string;
  /** Rows show each session's chat name (WORK_SESSION_TITLES_ENABLED). Off, they show who ran it, as before. */
  titles: boolean;
  /** Rows show what each session's chat is doing now (WORK_SESSION_STATUS_ENABLED). Off, last active, as before. */
  status: boolean;
}

/**
 * What a session's chat is doing now, in words, while the session is active and its status is
 * under 30 minutes old (`WORK_SESSION_LIMITS.statusFreshMs`); null otherwise, so the row says when
 * it was last active, and an ended session keeps its own words.
 */
export function sessionStatusOf(s: Pick<WorkSession, "state" | "activity" | "userId">, o: Pick<SessionViewContext, "status" | "now" | "me" | "names">): string | null {
  const a = s.activity;
  if (!o.status || !a || s.state !== "active") return null;
  if (o.now.getTime() - Date.parse(a.at) >= WORK_SESSION_LIMITS.statusFreshMs) return null;
  const who = s.userId === o.me ? "you" : Object.hasOwn(o.names, s.userId) ? o.names[s.userId]! : "its person";
  return statusWordsOf(a, who);
}

/**
 * The chat's name a screen shows for a session: the one Claude Code gave it, or its person's from
 * /rename, as the hook sent it, after both scans. Null with none yet, or with names off.
 */
export function sessionTitleOf(s: Pick<WorkSession, "title">, o: Pick<SessionViewContext, "titles">): string | null {
  return o.titles && s.title ? s.title : null;
}

function noteView(n: WorkSessionNote, o: SessionViewContext & { open: boolean; canRemoveText: boolean }): SessionNoteView {
  const today = dayIn(o.now, o.timeZone);
  const by = n.textRemoved ? (n.textRemoved.by === o.me ? "you" : (o.names[n.textRemoved.by] ?? FORMER_TEAM_MEMBER)) : null;
  return {
    id: n.id,
    n: n.n,
    kind: n.kind,
    label: NOTE_KIND_LABEL[n.kind],
    when: whenWords(n.at, o.timeZone, today),
    text: n.textRemoved ? null : n.text,
    removed: n.textRemoved ? `Text removed by ${by} on ${dayOf(n.textRemoved.at, o.timeZone)}.` : null,
    firstLine: n.textRemoved ? "" : firstLineOf(n.text),
    open: o.open,
    canRemoveText: o.canRemoveText && !n.textRemoved,
    ...(n.found !== undefined && !n.textRemoved ? { found: n.found } : {}),
  };
}

/**
 * One session's row on a task (the task page and the open row in the list) and on its own page:
 * its line, its notes oldest first with the newest open, the resume line, and what the reader may
 * do with it. `tasks` are the session's tasks the reader sees.
 */
export function sessionRow(
  input: { session: WorkSession; keyName: string | null; notes: readonly WorkSessionNote[]; tasks: ReadonlyArray<{ id: string; ref: number }>; can: SessionCan; transcriptLine: string },
  o: SessionViewContext,
): SessionRowView {
  const s = input.session;
  const notes = [...input.notes].sort((a, b) => a.n - b.n);
  const newest = notes[notes.length - 1]?.id;
  const views = notes.map((n) => noteView(n, { ...o, open: n.id === newest, canRemoveText: input.can.removeNoteText }));
  const cloud = cloudAddressOf(s.cloudId);
  const refs = new Map(input.tasks.map((t) => [t.id, t.ref]));
  return {
    id: s.id,
    href: `/admin/work/sessions/${s.id}`,
    who: sessionWhoWords(s, input.keyName, o.me, o.names),
    status: sessionStatusOf(s, o),
    where: s.where,
    title: sessionTitleOf(s, o),
    repo: s.repo?.name ?? null,
    branch: s.branch,
    prs: s.prs.map(prWords),
    lastActive: `last active ${lastActiveWords(s.lastAt, o.now, o.timeZone)}`,
    state: s.state,
    stateLabel: SESSION_STATE_LABEL[s.state],
    closedLine: s.closed ? `Closed ${closedWhen(s.closed.at, o)}` : null,
    tasks: s.taskIds.flatMap((id) => (refs.has(id) ? [`#${refs.get(id)}`] : [])),
    resume: ((line) => (line ? { line, label: SESSION_COPY.copyResume } : null))(resumeLineOf(s)),
    cloud: cloud ? { href: cloud, label: SESSION_COPY.openCloud } : null,
    notes: views,
    closing: views.find((v) => v.id === s.notes.closingId) ?? null,
    transcript: input.can.openTranscript && s.transcript?.on ? { label: SESSION_COPY.openTranscript, href: `/admin/work/sessions/${s.id}#transcript` } : null,
    transcriptLine: s.transcript?.on ? input.transcriptLine : SESSION_COPY.noTranscript,
    can: input.can,
  };
}

/** "today at 17:20", "yesterday at 17:20", "on 27 Nov". */
function closedWhen(iso: string, o: Pick<SessionViewContext, "now" | "timeZone">): string {
  const day = dayIn(iso, o.timeZone);
  const today = dayIn(o.now, o.timeZone);
  if (day === today) return `today at ${timeOf(iso, o.timeZone)}`;
  const yesterday = dayIn(new Date(o.now.getTime() - 86_400_000), o.timeZone);
  return day === yesterday ? `yesterday at ${timeOf(iso, o.timeZone)}` : `on ${dayOf(iso, o.timeZone)}`;
}

/** The order rows show in: open sessions first, then by last active, newest first. */
export function sessionOrder(a: Pick<WorkSession, "state" | "lastAt" | "id">, b: Pick<WorkSession, "state" | "lastAt" | "id">): number {
  const open = (s: Pick<WorkSession, "state">) => (s.state === "closed" ? 1 : 0);
  return open(a) - open(b) || b.lastAt.localeCompare(a.lastAt) || a.id.localeCompare(b.id);
}

/**
 * A task's Sessions (screen 8), shown only where a session exists (decision 23, v3): null with no
 * rows, so a bakery with no repo and no key sees nothing new.
 */
export function sessionsSection(rows: readonly SessionRowView[]): { title: string; rows: SessionRowView[] } | null {
  if (!rows.length) return null;
  return { title: SESSION_COPY.title, rows: [...rows].sort((a, b) => (a.state === "closed" ? 1 : 0) - (b.state === "closed" ? 1 : 0)) };
}

// --- Today -------------------------------------------------------------------------------------

/**
 * The live line of a session in flight on Today (decision S17, screen 11), beside its workstream:
 * the chat's name when it has one, the app and whose key, the branch, the pull request, what it is
 * doing now while that is fresh or else last active, and the latest summary's first line. "Paused
 * 40 minutes ago" once it paused.
 */
export function inFlightSessionLine(input: { session: WorkSession; keyName: string | null; summary: WorkSessionNote | null }, o: SessionViewContext): { line: string; summary: string | null } {
  const s = input.session;
  const when = lastActiveWords(s.state === "paused" && s.endedAt ? s.endedAt : s.lastAt, o.now, o.timeZone);
  const title = sessionTitleOf(s, o);
  const bits = [...(title ? [title] : []), sessionWhoWords(s, input.keyName, o.me, o.names), ...(s.branch ? [s.branch] : []), ...s.prs.map(prWords), s.state === "paused" ? `Paused ${when}` : (sessionStatusOf(s, o) ?? `last active ${when}`)];
  const summary = input.summary && !input.summary.textRemoved ? firstLineOf(input.summary.text) : null;
  return { line: bits.join(" · "), summary };
}

export interface NotLinkedView {
  title: string;
  /**
   * `name` is the row's bold line: the chat's name, or who ran it when it has none. With a name,
   * `line` starts with who ran it.
   */
  rows: Array<{ id: string; name: string; who: string; line: string; link: string; close: string; can: Pick<SessionCan, "link" | "close"> }>;
}

/**
 * Today's "Not linked to a task yet" (screen 11): the newest 10 sessions with no task, each named
 * after its chat when it has a name, with Link to a task and Close; null with none, so a two
 * minute question never shows as a workstream.
 */
export function notLinkedView(items: ReadonlyArray<{ session: WorkSession; keyName: string | null; can: Pick<SessionCan, "link" | "close"> }>, o: SessionViewContext): NotLinkedView | null {
  const rows = [...items]
    .sort((a, b) => b.session.lastAt.localeCompare(a.session.lastAt))
    .slice(0, WORK_SESSION_LIMITS.unlinkedShown)
    .map(({ session: s, keyName, can }) => {
      const who = sessionWhoWords(s, keyName, o.me, o.names);
      const title = sessionTitleOf(s, o);
      const when = (s.state === "paused" ? null : sessionStatusOf(s, o)) ?? `${s.state === "paused" ? "paused" : "last active"} ${lastActiveWords(s.state === "paused" && s.endedAt ? s.endedAt : s.lastAt, o.now, o.timeZone)}`;
      return {
        id: s.id,
        name: title ?? who,
        who,
        line: [...(title ? [who] : []), ...(s.branch ? [s.branch] : []), when].join(" · "),
        link: SESSION_COPY.link,
        close: SESSION_COPY.close,
        can,
      };
    });
  return rows.length ? { title: SESSION_COPY.notLinked, rows } : null;
}

// --- Answers for agents ------------------------------------------------------------------------

/** Who wrote a quoted block from a session: its key's coding agent, named as the reader's answers name it. */
export interface SessionQuotedBy {
  kind: "coding_agent";
  keyId: string;
  name: string;
}

export interface SessionAgentContext {
  timeZone: string;
  today: string;
  /** The session's key's coding agent, named for the reader ("This key", "Claude Code, with Nina's key"). */
  by: SessionQuotedBy;
  /** The session's person, by name ("You" for the key's own person). */
  person: string;
}

const quoted = (text: string, by: SessionQuotedBy) => ({ quoted: text, by });

/**
 * A session as get_task lists it (decision S16): app, person, branch, pull requests, last active,
 * state, what its chat was last doing and when (WORK_SESSION_STATUS_ENABLED), the latest summary's
 * first 600 characters and the closing note, the words quoted.
 */
export function sessionAgentLine(input: { session: WorkSession; summary: WorkSessionNote | null; closing: WorkSessionNote | null; refs: readonly string[] }, o: SessionAgentContext) {
  const s = input.session;
  const preview = (n: WorkSessionNote | null) => (n && !n.textRemoved ? quoted(clip(n.text, WORK_SESSION_LIMITS.previewChars), o.by) : null);
  return {
    id: s.id,
    app: s.app === "antigravity" ? WORK_KEY_APP_LABEL.antigravity : s.where === "cloud" ? "Claude Code in the cloud" : WORK_KEY_APP_LABEL.claude_code,
    by: o.by,
    person: o.person,
    ...(s.repo ? { repo: s.repo.name } : {}),
    ...(s.branch ? { branch: s.branch } : {}),
    pullRequests: s.prs.map((p) => `${p.repo} pull request ${p.number}`),
    tasks: [...input.refs],
    lastActive: whenWords(s.lastAt, o.timeZone, o.today),
    state: SESSION_STATE_LABEL[s.state],
    ...(s.activity ? { status: { kind: s.activity.status, why: s.activity.why, since: whenWords(s.activity.at, o.timeZone, o.today) } } : {}),
    ...(s.title ? { title: quoted(s.title, o.by) } : {}),
    latestSummary: preview(input.summary),
    closingNote: input.closing ? (input.closing.textRemoved ? { removed: "Text removed." } : quoted(input.closing.text, o.by)) : null,
    resume: resumeLineOf(s),
  };
}

/** One piece of a note in a part of get_session's notes: a whole note, or the start, middle or end of a long one. */
export interface NotePiece {
  n: number;
  kind: string;
  when: string;
  text: string | null;
  removed?: string;
  /** This piece goes on from the part before. */
  continued?: true;
  /** The note goes on in the next part. */
  continues?: true;
  /** What the chat found but didn't do, on the note's last piece; empty when it said it found nothing. */
  found?: string[];
}

/** Where to cut a note's text that won't fit: at the last line break in the room's final tenth, never inside a character. */
function cutAt(text: string, room: number): number {
  let end = room;
  const brk = text.lastIndexOf("\n", end - 1);
  if (brk >= end - Math.floor(room / 10) && brk > 0) end = brk + 1;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return Math.max(1, end);
}

/**
 * A session's notes, oldest first, cut into parts of at most `size` characters of note text and
 * what each found (a long summary runs on into the next part). A note whose text was removed takes no room.
 */
export function notesInParts(notes: readonly WorkSessionNote[], o: { size: number; timeZone: string; today: string; names: Readonly<Record<string, string>>; me: string }): NotePiece[][] {
  const parts: NotePiece[][] = [];
  let cur: NotePiece[] = [];
  let room = o.size;
  const next = () => {
    if (cur.length) parts.push(cur);
    cur = [];
    room = o.size;
  };
  for (const n of [...notes].sort((a, b) => a.n - b.n)) {
    const head = { n: n.n, kind: NOTE_KIND_LABEL[n.kind], when: whenWords(n.at, o.timeZone, o.today) };
    if (n.textRemoved) {
      const by = n.textRemoved.by === o.me ? "you" : (o.names[n.textRemoved.by] ?? FORMER_TEAM_MEMBER);
      cur.push({ ...head, text: null, removed: `Text removed by ${by} on ${dayOf(n.textRemoved.at, o.timeZone)}.` });
      continue;
    }
    let text = n.text;
    let first = true;
    // A note that won't fit in what little is left starts a new part.
    if (text.length > room && room < o.size / 10) next();
    while (text.length) {
      if (room <= 0) next();
      const take = text.length <= room ? text.length : cutAt(text, room);
      cur.push({ ...head, text: text.slice(0, take), ...(first ? {} : { continued: true as const }), ...(take < text.length ? { continues: true as const } : n.found ? { found: n.found } : {}) });
      text = text.slice(take);
      room -= take;
      if (!text.length) room -= (n.found ?? []).reduce((a, line) => a + line.length, 0);
      first = false;
    }
  }
  next();
  return parts.length ? parts : [[]];
}

/** A part of get_session's notes in words: "Part 1 of 3", and what is left. */
export function notePartWords(n: number, of: number): { part: string; more: string | null } {
  const left = partsLeftWords({ n, of });
  return { part: partWords({ n, of }), more: left ? `${left}: call get_session with part ${n + 1}.` : null };
}
