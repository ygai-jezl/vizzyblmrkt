import { z } from "zod";
import { isCanonicalInstant } from "@/lib/ontology/events";
import { isDay, SESSION_APPS, WhoSchema, WORK_KEY_ID, WORK_SESSION_ID, WORK_TASK_ID, WorkSourceSchema } from "../types";

export { WORK_SESSION_ID };

/**
 * Coding sessions (K's Work slice, plan decisions S1 to S19): one Claude Code chat, or from website
 * builder slice 4 one Antigravity conversation, recorded by the hook on a person's computer through
 * their Work key, kept on the tasks it worked on.
 *
 * - `work_sessions`: one document a session, in the regional database of the brand its key was
 *   made in, written only through src/lib/tenant/workSessions.ts. Its id is worked out from the key
 *   and Claude Code's own session id, so a resume or a retried start finds the same record.
 * - `work_session_notes`: one document a summary or note, beside its session. A compaction summary
 *   runs to 40,000 characters, and 200 of them would pass Firestore's 1 MiB a document, so notes
 *   are kept apart. Created once, never changed but for removing a note's text.
 * - A session is a record, never a gate: it approves, chooses, closes and builds nothing.
 * - Never held: the key, a full path on the computer (only the folder's own name), an IP or an
 *   email address. A repo is `owner/name`, never a URL with a user or password in it.
 *
 * Pure: zod and plain data, so screens can use it in the browser.
 */

export const WORK_SESSION_NOTE_ID = /^wn_[a-z2-7]{20}$/;
/**
 * Claude Code's own session id (a UUID on a computer), or Antigravity's conversation id; never shown
 * as anything but Claude Code's resume line. It starts with a letter or a digit, so the resume line
 * can never carry one of Claude Code's flags.
 */
export const AGENT_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
/** A cloud session's id on claude.ai, `session_` and its letters. */
export const CLOUD_SESSION_ID = /^session_[A-Za-z0-9]{1,120}$/;
/** A commit's id, short or long. */
const SHA = /^[0-9a-f]{7,64}$/;
/** A repo as `owner/name`, or a GitLab group path: never a URL, a user or a password. */
const REPO_NAME = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,9}$/;
/** A branch as git allows one, with no spaces or control characters. */
const BRANCH = /^[^\s~^:?*[\\\x00-\x1f\x7f]{1,200}$/;
/** A folder's own name, never a path. */
const FOLDER = /^[^/\\\x00-\x1f\x7f]{1,80}$/;
/** A model's name as Claude Code gives it. */
const MODEL = /^[A-Za-z0-9._:[\]/-]{1,60}$/;
const TENANT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const ORGANISATION_ID = /^org_[A-Za-z0-9_-]{1,155}$/;
const PLAIN_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

export const WORK_SESSION_LIMITS = {
  title: 120,
  model: 60,
  branch: 200,
  folder: 80,
  /** Tasks one session works on. */
  tasks: 10,
  /** Pull requests one session links. */
  prs: 10,
  /** The newest commits a session keeps, each its id and first line. */
  commits: 50,
  commitSubject: 120,
  /** Summaries and notes in one session. */
  notes: 200,
  /** A compaction summary's characters; your largest was about 31,000. */
  compactionChars: 40_000,
  /** A progress or closing note's characters. */
  noteChars: 4_000,
  /** What a chat found but didn't do, on a note: this many lines of this many characters (WORK_SIGNALS_ENABLED). */
  found: 5,
  foundChars: 200,
  /** Sessions one key has active at once; a 13th records nothing. */
  activeAtOnce: 12,
  /** New sessions a day an organisation (a key's 30 are on its own day counters). */
  newPerOrganisationDay: 300,
  /** A session counts as active now when it was active this recently (decision S5). */
  activeWindowMs: 2 * 60 * 60_000,
  /** The one chat working now is a call's session only while Work heard from it this recently (WORK_SIGNALS_ENABLED). */
  workingFreshMs: 10 * 60_000,
  /** The hook's events: 20 a minute and 600 an hour a key. */
  hookMinute: 20,
  hookHour: 600,
  /** A hook event's body: 64 KB, or 200 KB with a compaction summary. */
  eventBytes: 64_000,
  eventBytesWithSummary: 200_000,
  /** get_session's notes in parts of this many characters. */
  notePartChars: 20_000,
  /** The first characters of a summary or closing note that get_task, Today and the next session's first lines show. */
  previewChars: 600,
  /** The lines the model reads first, at most this long (plain facts). */
  contextChars: 1_500,
  /** Today's "Not linked to a task yet": the newest this many, of those last active in the last `unlinkedDays`, read a day at a time, at most `unlinkedDayRead` a day. */
  unlinkedShown: 10,
  unlinkedDays: 7,
  unlinkedDayRead: 300,
  /** get_task's sessions, newest first. */
  taskSessions: 10,
  /** A session's status shows in place of "last active" while it is this fresh; then "last active" again. */
  statusFreshMs: 30 * 60_000,
} as const;

const Canonical = z.string().refine(isCanonicalInstant, { message: "not a canonical instant (toISOString)" });
const Day = z.string().refine(isDay, { message: "not a YYYY-MM-DD day" });
const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !/[\r\n\t]/.test(s), { message: "one line" });

export const WorkSessionIdSchema = z.string().regex(WORK_SESSION_ID);
export const WorkSessionNoteIdSchema = z.string().regex(WORK_SESSION_NOTE_ID);
export const AgentSessionIdSchema = z.string().regex(AGENT_SESSION_ID);
export const RepoNameSchema = z.string().max(200).regex(REPO_NAME);
export const BranchSchema = z.string().regex(BRANCH);
export const FolderSchema = z.string().regex(FOLDER);
export const ShaSchema = z.string().regex(SHA);
export const ModelSchema = z.string().regex(MODEL);
export const SessionTitleSchema = oneLine(WORK_SESSION_LIMITS.title).min(1);
export const CommitSchema = z.object({ sha: ShaSchema, subject: oneLine(WORK_SESSION_LIMITS.commitSubject) });
export type WorkSessionCommit = z.infer<typeof CommitSchema>;
export const SessionRepoSchema = z.object({ provider: z.enum(["github", "gitlab", "other"]), name: RepoNameSchema });
export type WorkSessionRepo = z.infer<typeof SessionRepoSchema>;

export const SESSION_STATES = ["active", "paused", "closed"] as const;
export type WorkSessionState = (typeof SESSION_STATES)[number];

/**
 * What a session's chat is doing now, as the hook sends it (from 0.6.1): working on a prompt,
 * waiting when a turn ends or Claude Code idles (why `idle`), needs you for a permission or a
 * question, failed when a turn stops on an error. A kind and a why, never words.
 */
export const SESSION_STATUSES = ["working", "waiting", "needs_you", "failed"] as const;
export type WorkSessionStatus = (typeof SESSION_STATUSES)[number];
export const SESSION_STATUS_WHYS = ["idle", "permission", "question"] as const;
export type WorkSessionStatusWhy = (typeof SESSION_STATUS_WHYS)[number];
export const SessionActivitySchema = z.object({ status: z.enum(SESSION_STATUSES), why: z.enum(SESSION_STATUS_WHYS).nullable(), at: Canonical });
export type WorkSessionActivity = z.infer<typeof SessionActivitySchema>;
/** How a session learned its task (decision S4): the branch, a write tool, link_session, or a person. */
export const LINK_HOWS = ["branch", "tool", "link_session", "person"] as const;
export type WorkSessionLinkHow = (typeof LINK_HOWS)[number];
/** Why a session closed: its closing note came, or a person closed it. */
export const CLOSE_WHYS = ["closing_note", "person"] as const;
export const NOTE_KINDS = ["compaction", "progress", "closing"] as const;
export type WorkSessionNoteKind = (typeof NOTE_KINDS)[number];

/**
 * One task's workstream on the Log for this session (decision S17): the task, where its rows are
 * kept (its brand and region when it was linked) and the workstream's name, kept so every row of
 * the session's workstream carries the same name even if the task is renamed.
 */
export const SessionStreamSchema = z.object({
  taskId: z.string().regex(WORK_TASK_ID),
  brandId: z.string().regex(TENANT_ID).nullable(),
  region: z.enum(["us", "eu", "asia"]),
  workstream: oneLine(80).min(1),
});
export type WorkSessionStream = z.infer<typeof SessionStreamSchema>;

/**
 * The transcript's state (decisions S10 to S12): its parts and sizes, what the scans removed, the
 * last part Work refused and why, and when it is deleted. Null until the session's first part or
 * refusal. `on` says parts are kept, so the people decision S13 allows can open it.
 */
export const SessionTranscriptSchema = z.object({
  on: z.boolean(),
  /** Why the last part was refused, while no part since was kept. */
  why: z.string().max(40).nullable(),
  parts: z.number().int().min(0),
  /** Bytes kept in the bucket, gzipped. */
  storedBytes: z.number().int().min(0),
  /** Bytes of kept lines, before gzip. */
  keptBytes: z.number().int().min(0),
  lines: z.number().int().min(0),
  /** What the hook removed before the parts left the computer, by kind: the labels the parts hold. */
  removed: z.record(z.string().max(40), z.number().int().min(0)),
  /** What the server removed that the hook missed. */
  serverCaught: z.number().int().min(0),
  refused: z.object({ n: z.number().int().min(0), why: z.string().max(40), at: Canonical }).nullable(),
  scanVersion: z.number().int().min(0).nullable(),
  /** When the first part goes, 180 days after it was kept; each later part goes 180 days after its own. */
  deleteAfter: Canonical.nullable(),
  /** How far into Claude Code's own file the kept parts reach, in bytes: where the next part starts. */
  offset: z.number().int().min(0).default(0),
  /** The month its newest part was kept (YYYY-MM, UTC): an organisation's month of transcripts counts its `monthBytes`. */
  month: z.string().regex(/^\d{4}-\d{2}$/).nullable().default(null),
  /** Bytes kept in `month`, gzipped: a part kept in a new month starts it again. */
  monthBytes: z.number().int().min(0).default(0),
  firstAt: Canonical.nullable().default(null),
  lastAt: Canonical.nullable().default(null),
  /** Tool calls that read a secret file, waiting for their results in the next part (ids and file names). */
  secretCalls: z.array(z.object({ id: z.string().max(128), file: z.string().max(200) })).max(50).default([]),
});
export type WorkSessionTranscript = z.infer<typeof SessionTranscriptSchema>;

export const WorkSessionSchema = z
  .object({
    id: WorkSessionIdSchema,
    organisationId: z.string().regex(ORGANISATION_ID),
    /** The brand the key was made in: the session is kept in its region. */
    brandId: z.string().regex(TENANT_ID),
    region: z.enum(["us", "eu", "asia"]),
    keyId: z.string().regex(WORK_KEY_ID),
    userId: z.string().regex(PLAIN_ID),
    /** The app the chat ran in, from its key: Claude Code, or Antigravity (website builder slice 4). */
    app: z.enum(SESSION_APPS),
    agentSessionId: AgentSessionIdSchema,
    where: z.enum(["local", "cloud"]),
    cloudId: z.string().regex(CLOUD_SESSION_ID).nullable(),
    title: SessionTitleSchema.nullable(),
    model: ModelSchema.nullable(),
    repo: SessionRepoSchema.nullable(),
    branch: BranchSchema.nullable(),
    folder: FolderSchema.nullable(),
    startHead: ShaSchema.nullable(),
    head: ShaSchema.nullable(),
    startedAt: Canonical,
    lastAt: Canonical,
    /** The day it started, and the day it was last active, in the key's brand's time zone. */
    startDay: Day,
    lastDay: Day,
    endedAt: Canonical.nullable(),
    turns: z.number().int().min(0),
    compactions: z.number().int().min(0),
    state: z.enum(SESSION_STATES),
    closed: z.object({ by: WhoSchema, at: Canonical, why: z.enum(CLOSE_WHYS) }).nullable(),
    taskIds: z.array(z.string().regex(WORK_TASK_ID)).max(WORK_SESSION_LIMITS.tasks),
    streams: z.array(SessionStreamSchema).max(WORK_SESSION_LIMITS.tasks),
    /** How it was first linked to a task. */
    linked: z.object({ how: z.enum(LINK_HOWS), at: Canonical, by: WhoSchema }).nullable(),
    /** Marked as not task work, so nobody asks again. */
    noTask: z.object({ by: WhoSchema, at: Canonical }).nullable(),
    /** Linked to a task now, or marked as not task work: off Today's "Not linked to a task yet". */
    linkedAny: z.boolean(),
    prs: z.array(z.object({ provider: z.enum(["github", "gitlab"]), repo: RepoNameSchema, number: z.number().int().min(1).max(2_147_483_647) })).max(WORK_SESSION_LIMITS.prs),
    commits: z.object({ n: z.number().int().min(0), list: z.array(CommitSchema).max(WORK_SESSION_LIMITS.commits) }),
    notes: z.object({
      n: z.number().int().min(0).max(WORK_SESSION_LIMITS.notes),
      lastAt: Canonical.nullable(),
      /** The closing note, and the newest compaction summary, by id, so a task's sessions are read without every note. */
      closingId: WorkSessionNoteIdSchema.nullable(),
      summaryId: WorkSessionNoteIdSchema.nullable(),
    }),
    transcript: SessionTranscriptSchema.nullable(),
    /**
     * What its chat is doing now and when Work heard it (WORK_SESSION_STATUS_ENABLED): absent on a
     * session that never had one, null once a start cleared it.
     */
    activity: SessionActivitySchema.nullable().optional(),
    createdAt: Canonical,
    updatedAt: Canonical,
    source: WorkSourceSchema,
  })
  .superRefine((s, c) => {
    const issue = (path: string, message: string) => c.addIssue({ code: "custom", path: [path], message });
    if ((s.where === "cloud") !== (s.cloudId !== null)) issue("cloudId", "a cloud session names its claude.ai id, and only it");
    if ((s.state === "closed") !== (s.closed !== null)) issue("closed", "a closed session says who closed it, and only it");
    if (new Set(s.taskIds).size !== s.taskIds.length) issue("taskIds", "a session names each task once");
    if (s.streams.length !== s.taskIds.length || s.streams.some((x, i) => x.taskId !== s.taskIds[i])) issue("streams", "each task a session works on has its workstream, in the same order");
    if (s.linkedAny !== (s.taskIds.length > 0 || s.noTask !== null)) issue("linkedAny", "linkedAny says whether it is linked to a task or marked as not task work");
    if (s.taskIds.length > 0 && s.linked === null) issue("linked", "a linked session says how it was linked");
    if (s.source.who.kind !== "coding_agent" || s.source.who.id !== s.keyId) issue("source", "a session is written by its key's coding agent");
  });
export type WorkSession = z.infer<typeof WorkSessionSchema>;

export const WorkSessionNoteSchema = z
  .object({
    id: WorkSessionNoteIdSchema,
    organisationId: z.string().regex(ORGANISATION_ID),
    brandId: z.string().regex(TENANT_ID),
    region: z.enum(["us", "eu", "asia"]),
    sessionId: WorkSessionIdSchema,
    /** The session's tasks when it was written. */
    taskIds: z.array(z.string().regex(WORK_TASK_ID)).max(WORK_SESSION_LIMITS.tasks),
    kind: z.enum(NOTE_KINDS),
    /** Its place in the session, from 1. */
    n: z.number().int().min(1).max(WORK_SESSION_LIMITS.notes),
    /** For a compaction summary: Claude Code compacted on its own, or someone ran /compact. */
    trigger: z.enum(["auto", "manual"]).nullable(),
    /** As written, after the scans; "" once removed. */
    text: z.string().max(WORK_SESSION_LIMITS.compactionChars),
    /** SHA-256 hex of the text as kept, kept after a removal. */
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    chars: z.number().int().min(1),
    /** What the scans removed, by kind of thing, counts only. */
    removed: z.record(z.string().max(40), z.number().int().min(0)),
    by: WhoSchema,
    tool: z.enum(["work_hook", "save_session_note"]),
    textRemoved: z.object({ by: z.string().regex(PLAIN_ID), at: Canonical }).nullable(),
    /**
     * What the chat found but didn't do (WORK_SIGNALS_ENABLED), a line each, after the scan: an empty
     * list says it found nothing, null that a closing note was kept without saying. Missing on notes
     * nobody asked it of. It goes with the note's text when that is removed.
     */
    found: z.array(oneLine(WORK_SESSION_LIMITS.foundChars).min(1)).max(WORK_SESSION_LIMITS.found).nullable().optional(),
    at: Canonical,
  })
  .superRefine((n, c) => {
    const issue = (path: string, message: string) => c.addIssue({ code: "custom", path: [path], message });
    if ((n.kind === "compaction") !== (n.trigger !== null)) issue("trigger", "a compaction summary says what started it, and only it");
    if (n.kind !== "compaction" && n.text.length > WORK_SESSION_LIMITS.noteChars) issue("text", `a note is at most ${WORK_SESSION_LIMITS.noteChars} characters`);
    if (n.textRemoved === null && n.text.length === 0) issue("text", "a note has its text, until it is removed");
    if (n.textRemoved !== null && n.text !== "") issue("text", "a note whose text was removed keeps none");
    if (n.found?.length && (n.kind === "compaction" || n.textRemoved)) issue("found", "only a kept progress or closing note says what was found");
    if (n.by.kind !== "coding_agent") issue("by", "a session's notes are written by its coding agent");
  });
export type WorkSessionNote = z.infer<typeof WorkSessionNoteSchema>;

// --- The hook's events (plan section 6b) -------------------------------------------------------

/** The version of the events the hook sends. */
export const HOOK_EVENT_VERSION = 1;

const EventBase = { v: z.literal(HOOK_EVENT_VERSION), agentSessionId: AgentSessionIdSchema };

/** SessionStart: a new chat, a resume, a clear, a compaction or a fork. */
export const StartEventSchema = z.object({
  ...EventBase,
  event: z.literal("start"),
  source: z.enum(["startup", "resume", "clear", "compact", "fork"]),
  model: ModelSchema.optional(),
  title: SessionTitleSchema.optional(),
  where: z.enum(["local", "cloud"]).default("local"),
  cloudId: z.string().regex(CLOUD_SESSION_ID).optional(),
  repo: SessionRepoSchema.optional(),
  branch: BranchSchema.optional(),
  head: ShaSchema.optional(),
  folder: FolderSchema.optional(),
});

/** Stop, at most once a minute a session: last active, turns, the new commits and the chat's name when it changed. */
export const StopEventSchema = z.object({
  ...EventBase,
  event: z.literal("stop"),
  turns: z.number().int().min(0).max(1_000_000).optional(),
  head: ShaSchema.optional(),
  branch: BranchSchema.optional(),
  /** The commits since the session's start, oldest first (the hook turns git log's order round). */
  commits: z.array(CommitSchema).max(WORK_SESSION_LIMITS.commits).optional(),
  /** The chat's name (Claude Code's, or the person's from /rename), from hook 0.6.1, kept while WORK_SESSION_TITLES_ENABLED is on. */
  title: SessionTitleSchema.optional(),
  /** The turn is over and the chat waits (hook 0.6.1), kept while WORK_SESSION_STATUS_ENABLED is on. */
  status: z.literal("waiting").optional(),
});

/** What the chat is doing now, between stops (hook 0.6.1): its kind and why, never words. */
export const StatusEventSchema = z.object({
  ...EventBase,
  event: z.literal("status"),
  status: z.enum(SESSION_STATUSES),
  why: z.enum(SESSION_STATUS_WHYS).optional(),
});

/** PostCompact: Claude Code's summary, after the scan on the computer. */
export const CompactEventSchema = z.object({
  ...EventBase,
  event: z.literal("compact"),
  trigger: z.enum(["auto", "manual"]).default("auto"),
  summary: z.string().trim().min(1).max(WORK_SESSION_LIMITS.compactionChars),
});

/** SessionEnd: the end and its reason. */
export const EndEventSchema = z.object({
  ...EventBase,
  event: z.literal("end"),
  reason: z.enum(["clear", "resume", "logout", "prompt_input_exit", "other"]).catch("other"),
});

export const HookEventSchema = z.discriminatedUnion("event", [StartEventSchema, StopEventSchema, CompactEventSchema, EndEventSchema, StatusEventSchema]);
export type HookEvent = z.infer<typeof HookEventSchema>;
export type StartEvent = z.infer<typeof StartEventSchema>;
