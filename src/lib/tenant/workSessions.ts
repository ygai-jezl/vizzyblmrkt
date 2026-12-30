import { createHash } from "node:crypto";
import { AggregateField } from "firebase-admin/firestore";
import { isAlreadyExists } from "./firestore";
import { isIndexNotReady, TenantIsolationError, TenantValidationError } from "./errors";
import { provisionedRegions, regionStore, type OrganisationStores } from "./organisationConnections";
import type { TranscriptStores } from "./workTranscripts";
import type { CollectionLike, DocRefLike, FirestoreLike, QueryLike } from "./types";
import type { Region } from "@/lib/types/tenant";
import { workSessionNoteId } from "@/lib/work/sessions/ids";
import { WORK_SESSION_ID, WORK_SESSION_LIMITS, WORK_SESSION_NOTE_ID, WorkSessionNoteSchema, WorkSessionSchema, type WorkSession, type WorkSessionNote, type WorkSessionStream } from "@/lib/work/sessions/types";
import { WORK_KEY_ID, WORK_TASK_ID } from "@/lib/work/types";

/**
 * Coding sessions' only store (K's Work slice, decisions S2 and S14): `work_sessions` and
 * `work_session_notes`, in the regional database of the brand each session's key was made in.
 *
 * - A session is written in one transaction a change, read fresh, and checked against its shape
 *   whole; its id, organisation, brand, region, key and person never change but by a brand move.
 * - A note is created once, numbered in the same transaction as its session (its id is worked out
 *   from the session and the number), and never changed but for removing its text.
 * - Removing a session deletes its record and every note by id in one transaction (at most 201
 *   writes). Its transcript parts are another store's (src/lib/tenant/workTranscripts.ts), deleted
 *   beside it; an organisation's erase deletes them here, before each page of records goes.
 * - Erase, a brand move and a task's delete reach sessions here: eraseOrganisationWork,
 *   repointBrandWork and deleteWorkTask in src/lib/tenant/work.ts call the helpers at the end.
 *
 * Queries: by id; equality on organisationId with taskIds array-contains (a task's sessions),
 * which Firestore serves by merging single field indexes; equality on organisationId, linkedAny
 * and lastDay, one read a day of the last 7 (Today's "Not linked to a task yet"); equality on
 * keyId, with state (the keys page), and with lastDay for today and yesterday (a key's active
 * sessions); equality on organisationId and startDay (a day's new sessions, a count), with linkedAny
 * too (those not linked to a task, the weekly retro's count); equality on
 * organisationId and sessionId for a session's notes. All sorted in memory, so no composite index.
 * A read capped in document id order (a hash) would keep arbitrary sessions, not the newest, so
 * the reads that want the newest are cut by day first. Never holds the key, a full path on the
 * computer, an IP or an address.
 */

export const WORK_SESSIONS = "work_sessions";
export const WORK_SESSION_NOTES = "work_session_notes";
const ORG_FIELD = "organisationId";
/** One page of an equality read. */
const PAGE = 300;

export type WorkSessionStores = OrganisationStores & TranscriptStores;

function invalid(message: string): never {
  throw new TenantValidationError(`bad_work_session:${message}`);
}

function firstIssue(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.map(String).join(".")}:${issue.message}` : "invalid";
}

const sessionRef = (store: FirestoreLike, id: string): DocRefLike => store.collection(WORK_SESSIONS).doc(id);
const noteRef = (store: FirestoreLike, id: string): DocRefLike => store.collection(WORK_SESSION_NOTES).doc(id);

/** The stored session, parsed; null when missing or another organisation's. Throws on one that doesn't parse. */
function parseSession(organisationId: string | null, id: string, data: Record<string, unknown> | undefined): WorkSession | null {
  if (!data) return null;
  if (organisationId !== null && data[ORG_FIELD] !== organisationId) return null;
  const parsed = WorkSessionSchema.safeParse({ ...data, id });
  if (!parsed.success) throw new TenantValidationError(`bad_work_session:stored:${firstIssue(parsed.error)}`);
  return parsed.data;
}

function parseNote(organisationId: string | null, id: string, data: Record<string, unknown> | undefined): WorkSessionNote | null {
  if (!data) return null;
  if (organisationId !== null && data[ORG_FIELD] !== organisationId) return null;
  const parsed = WorkSessionNoteSchema.safeParse({ ...data, id });
  if (!parsed.success) throw new TenantValidationError(`bad_work_session:stored_note:${firstIssue(parsed.error)}`);
  return parsed.data;
}

function checked(s: WorkSession): Record<string, unknown> {
  const parsed = WorkSessionSchema.safeParse(s);
  if (!parsed.success) invalid(firstIssue(parsed.error));
  const { id: _id, ...doc } = parsed.data;
  return doc as unknown as Record<string, unknown>;
}

/** The fields that make a session whose it is: a change never moves them (only a brand move does, below). */
const FIXED = ["id", ORG_FIELD, "brandId", "region", "keyId", "userId", "app", "agentSessionId", "createdAt", "source"] as const;

// --- Reads -------------------------------------------------------------------------------------

/** A session by id in one region; null when missing or another organisation's (null organisation: any). */
export async function getWorkSession(organisationId: string | null, id: string, region: Region, stores: WorkSessionStores = {}): Promise<WorkSession | null> {
  if (!WORK_SESSION_ID.test(id)) return null;
  const snap = await sessionRef(regionStore(region, stores), id).get();
  return snap.exists ? parseSession(organisationId, id, snap.data()) : null;
}

/** A session by id in whichever region holds it, naming the regions that didn't answer. */
export async function findWorkSession(organisationId: string, id: string, stores: WorkSessionStores = {}): Promise<{ session: WorkSession | null; unanswered: Region[] }> {
  if (!WORK_SESSION_ID.test(id) || !organisationId) return { session: null, unanswered: [] };
  const regions = provisionedRegions();
  const settled = await Promise.allSettled(regions.map((r) => getWorkSession(organisationId, id, r, stores)));
  const unanswered: Region[] = [];
  let session: WorkSession | null = null;
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") session ??= s.value;
    else unanswered.push(regions[i]!);
  });
  return { session, unanswered };
}

/** Every page of an equality read in one region, in document id order. */
async function allPages(build: () => QueryLike, limit: number): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const out: Array<{ id: string; data: Record<string, unknown> }> = [];
  let after: string | null = null;
  for (;;) {
    let q = build().orderBy("__name__", "asc");
    if (after) q = q.startAfter(after);
    const snap = await q.limit(Math.min(PAGE, limit - out.length)).get();
    for (const d of snap.docs) out.push({ id: d.id, data: d.data() });
    if (snap.docs.length < PAGE || out.length >= limit) break;
    after = snap.docs[snap.docs.length - 1]!.id;
  }
  return out;
}

function sessionsOf(organisationId: string | null, docs: ReadonlyArray<{ id: string; data: Record<string, unknown> }>): { rows: WorkSession[]; unreadable: number } {
  const rows: WorkSession[] = [];
  let unreadable = 0;
  for (const d of docs) {
    try {
      const s = parseSession(organisationId, d.id, d.data);
      if (s) rows.push(s);
    } catch {
      unreadable += 1;
    }
  }
  return { rows, unreadable };
}

const newestFirst = (a: WorkSession, b: WorkSession) => b.lastAt.localeCompare(a.lastAt) || a.id.localeCompare(b.id);

export interface WorkSessionRead {
  rows: WorkSession[];
  unanswered: Region[];
  unreadable: number;
}

async function acrossRegions(read: (region: Region) => Promise<{ rows: WorkSession[]; unreadable: number }>): Promise<WorkSessionRead> {
  const regions = provisionedRegions();
  const settled = await Promise.allSettled(regions.map((r) => read(r)));
  const out: WorkSessionRead = { rows: [], unanswered: [], unreadable: 0 };
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") {
      out.rows.push(...s.value.rows);
      out.unreadable += s.value.unreadable;
    } else {
      console.warn(`[work_sessions] reading ${regions[i]} failed:`, s.reason instanceof Error ? s.reason.message.slice(0, 200) : "unknown");
      out.unanswered.push(regions[i]!);
    }
  });
  out.rows.sort(newestFirst);
  return out;
}

/** The sessions linked to a task, in every region (a session lives in its key's brand's region), newest first. */
export async function listWorkSessionsOfTask(organisationId: string, taskId: string, stores: WorkSessionStores = {}): Promise<WorkSessionRead> {
  if (!organisationId || !WORK_TASK_ID.test(taskId)) return { rows: [], unanswered: [], unreadable: 0 };
  return acrossRegions(async (region) => {
    const docs = await allPages(() => regionStore(region, stores).collection(WORK_SESSIONS).where(ORG_FIELD, "==", organisationId).where("taskIds", "array-contains", taskId), 500);
    return sessionsOf(organisationId, docs);
  });
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/**
 * The days a session's `lastDay` can name for a time between `from` and `to`, newest first. It is
 * kept in its key's brand's zone, which runs from 12 hours behind UTC to 14 ahead, so the UTC days
 * around them are read: equality on each, never a range, so no composite index.
 */
export function lastDaysBetween(from: Date, to: Date): string[] {
  const first = Date.parse(new Date(from.getTime() - 12 * HOUR_MS).toISOString().slice(0, 10));
  const last = Date.parse(new Date(to.getTime() + 14 * HOUR_MS).toISOString().slice(0, 10));
  const out: string[] = [];
  for (let t = last; t >= first; t -= DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** The last instant any zone's `day` reaches: its end 12 hours behind UTC. */
const dayEndsBy = (day: string) => Date.parse(`${day}T00:00:00.000Z`) + 36 * HOUR_MS;

/**
 * A key's sessions, in its brand's region, of one state when given, newest first. With `days`, only
 * those last active on one of them (lastDaysBetween gives a window's): a day at a time, so a key's
 * many older sessions never push out the one active now.
 */
export async function listWorkSessionsOfKey(
  keyId: string,
  region: Region,
  opts: { state?: WorkSession["state"]; limit?: number; days?: readonly string[] } = {},
  stores: WorkSessionStores = {},
): Promise<WorkSession[]> {
  if (!WORK_KEY_ID.test(keyId)) return [];
  const query = (day: string | null) => () => {
    let q: QueryLike = regionStore(region, stores).collection(WORK_SESSIONS).where("keyId", "==", keyId);
    if (opts.state) q = q.where("state", "==", opts.state);
    if (day) q = q.where("lastDay", "==", day);
    return q;
  };
  if (!opts.days) return sessionsOf(null, await allPages(query(null), opts.limit ?? 500)).rows.sort(newestFirst);
  const byId = new Map<string, WorkSession>();
  for (const day of opts.days) for (const s of sessionsOf(null, await allPages(query(day), opts.limit ?? 500)).rows) byId.set(s.id, s);
  return [...byId.values()].sort(newestFirst);
}

/** How many sessions a key has recorded, in its brand's region. */
export async function countWorkSessionsOfKey(keyId: string, region: Region, stores: WorkSessionStores = {}): Promise<number> {
  if (!WORK_KEY_ID.test(keyId)) return 0;
  const snap = await regionStore(region, stores).collection(WORK_SESSIONS).where("keyId", "==", keyId).count().get();
  return snap.data().count;
}

/** How many sessions an organisation started on a day, in every region. Equality alone. */
export async function countWorkSessionsStarted(organisationId: string, day: string, stores: WorkSessionStores = {}): Promise<{ count: number; unanswered: Region[] }> {
  return countStarted(organisationId, day, false, stores);
}

/**
 * How many of the sessions an organisation started on a day are not linked to a task and not
 * marked as not task work (`linkedAny` false), closed ones too, in every region: a count, with no
 * document read (the weekly retro's week). Equality alone.
 */
export async function countUnlinkedWorkSessionsStarted(organisationId: string, day: string, stores: WorkSessionStores = {}): Promise<{ count: number; unanswered: Region[] }> {
  return countStarted(organisationId, day, true, stores);
}

async function countStarted(organisationId: string, day: string, unlinked: boolean, stores: WorkSessionStores): Promise<{ count: number; unanswered: Region[] }> {
  const regions = provisionedRegions();
  const settled = await Promise.allSettled(
    regions.map(async (r) => {
      let q: QueryLike = regionStore(r, stores).collection(WORK_SESSIONS).where(ORG_FIELD, "==", organisationId).where("startDay", "==", day);
      if (unlinked) q = q.where("linkedAny", "==", false);
      return (await q.count().get()).data().count;
    }),
  );
  let count = 0;
  const unanswered: Region[] = [];
  settled.forEach((s, i) => (s.status === "fulfilled" ? (count += s.value) : unanswered.push(regions[i]!)));
  return { count, unanswered };
}

/**
 * Sessions not linked to a task and not marked as not task work, active or paused, last active in
 * the 7 days to `now`, newest first, for Today's "Not linked to a task yet": the newest `limit`
 * (10) that `keep` takes (the reader opens them). In each region it reads a day at a time, newest
 * first (at most 300 a day, an organisation's new sessions in a day), and stops once a day can't
 * hold anything newer than the newest it has.
 */
export async function listUnlinkedWorkSessions(
  organisationId: string,
  opts: { now: Date; limit?: number; keep?: (s: WorkSession) => boolean },
  stores: WorkSessionStores = {},
): Promise<WorkSessionRead> {
  const limit = opts.limit ?? WORK_SESSION_LIMITS.unlinkedShown;
  const days = lastDaysBetween(new Date(opts.now.getTime() - WORK_SESSION_LIMITS.unlinkedDays * DAY_MS), opts.now);
  const read = await acrossRegions(async (region) => {
    const out = { rows: [] as WorkSession[], unreadable: 0 };
    for (const day of days) {
      if (out.rows.length >= limit && Date.parse(out.rows.sort(newestFirst)[limit - 1]!.lastAt) >= dayEndsBy(day)) break;
      const docs = await allPages(
        () => regionStore(region, stores).collection(WORK_SESSIONS).where(ORG_FIELD, "==", organisationId).where("linkedAny", "==", false).where("lastDay", "==", day),
        WORK_SESSION_LIMITS.unlinkedDayRead,
      );
      const r = sessionsOf(organisationId, docs);
      out.rows.push(...r.rows.filter((s) => s.state !== "closed" && s.noTask === null && s.taskIds.length === 0 && (opts.keep?.(s) ?? true)));
      out.unreadable += r.unreadable;
    }
    return out;
  });
  return { ...read, rows: read.rows.slice(0, limit) };
}

/**
 * One brand's newest sessions that Claude Code has summarised, whatever their state, last active in
 * the `days` to `now`, newest first, for the rules learner (Work task 68). Its region alone, each day
 * by equality as above, so no index, and a week of days at once; a brand that has recorded no chat
 * costs one read.
 * `unsummarised`: the chats on the days it read that have no summary, which is every short one.
 */
export async function listSummarisedSessionsOfBrand(
  organisationId: string,
  brandId: string,
  region: Region,
  opts: { now: Date; days: number; limit: number },
  stores: WorkSessionStores = {},
): Promise<{ rows: WorkSession[]; unsummarised: number; unreadable: number }> {
  const out = { rows: [] as WorkSession[], unsummarised: 0, unreadable: 0 };
  if (!organisationId || !brandId) return out;
  const ofBrand = () => regionStore(region, stores).collection(WORK_SESSIONS).where(ORG_FIELD, "==", organisationId).where("brandId", "==", brandId);
  if ((await ofBrand().limit(1).get()).docs.length === 0) return out;
  const from = new Date(opts.now.getTime() - opts.days * DAY_MS);
  const days = lastDaysBetween(from, opts.now);
  const full = (day: string) => out.rows.length >= opts.limit && Date.parse(out.rows.sort(newestFirst)[opts.limit - 1]!.lastAt) >= dayEndsBy(day);
  for (let at = 0; at < days.length && !full(days[at]!); at += 7) {
    const week = days.slice(at, at + 7);
    const read = await Promise.all(week.map(async (day) => sessionsOf(organisationId, await allPages(() => ofBrand().where("lastDay", "==", day), WORK_SESSION_LIMITS.newPerOrganisationDay))));
    for (const [i, r] of read.entries()) {
      if (full(week[i]!)) break;
      const active = r.rows.filter((s) => s.lastAt >= from.toISOString());
      const summarised = active.filter((s) => s.notes.summaryId !== null);
      out.rows.push(...summarised);
      out.unsummarised += active.length - summarised.length;
      out.unreadable += r.unreadable;
    }
  }
  return { ...out, rows: out.rows.sort(newestFirst).slice(0, opts.limit) };
}

/** A session's notes, oldest first (at most 200), and how many didn't read. */
export async function listWorkSessionNotes(organisationId: string, sessionId: string, region: Region, stores: WorkSessionStores = {}): Promise<{ rows: WorkSessionNote[]; unreadable: number }> {
  if (!organisationId || !WORK_SESSION_ID.test(sessionId)) return { rows: [], unreadable: 0 };
  const docs = await allPages(() => regionStore(region, stores).collection(WORK_SESSION_NOTES).where(ORG_FIELD, "==", organisationId).where("sessionId", "==", sessionId), WORK_SESSION_LIMITS.notes);
  const rows: WorkSessionNote[] = [];
  let unreadable = 0;
  for (const d of docs) {
    try {
      const n = parseNote(organisationId, d.id, d.data);
      if (n) rows.push(n);
    } catch {
      unreadable += 1;
    }
  }
  return { rows: rows.sort((a, b) => a.n - b.n), unreadable };
}

/** A note by id in one region; null when missing or another organisation's. */
export async function getWorkSessionNote(organisationId: string, id: string, region: Region, stores: WorkSessionStores = {}): Promise<WorkSessionNote | null> {
  if (!organisationId || !WORK_SESSION_NOTE_ID.test(id)) return null;
  const snap = await noteRef(regionStore(region, stores), id).get();
  return snap.exists ? parseNote(organisationId, id, snap.data()) : null;
}

// --- Writes ------------------------------------------------------------------------------------

export type WorkSessionChange = { ok: true; session: WorkSession; before: WorkSession | null } | { ok: false; why: "not_found" } | { ok: false; why: "unchanged"; session: WorkSession };

/**
 * Start or change a session in one transaction in its region. `plan` sees the freshest record (or
 * null when there is none) and returns the record as it should be, or null to leave it. A new
 * record is created (never overwriting one made at the same moment); a changed one keeps the
 * fields that say whose it is. The whole record is checked against its shape before it is written.
 * `organisationId` null finds the record whatever organisation holds it (the hook's own key path).
 */
export async function changeWorkSession(
  organisationId: string | null,
  id: string,
  region: Region,
  plan: (current: WorkSession | null) => WorkSession | null,
  stores: WorkSessionStores = {},
): Promise<WorkSessionChange> {
  if (!WORK_SESSION_ID.test(id)) return { ok: false, why: "not_found" };
  const store = regionStore(region, stores);
  try {
    return await store.runTransaction(async (txn): Promise<WorkSessionChange> => {
      const snap = await txn.get(sessionRef(store, id));
      const current = snap.exists ? parseSession(organisationId, id, snap.data()) : null;
      if (snap.exists && !current) return { ok: false, why: "not_found" };
      const next = plan(current);
      if (!next) return current ? { ok: false, why: "unchanged", session: current } : { ok: false, why: "not_found" };
      if (next.id !== id || next.region !== region) invalid("id");
      if (current) {
        for (const k of FIXED) if (JSON.stringify(next[k]) !== JSON.stringify(current[k])) invalid(`fixed:${k}`);
        txn.set(sessionRef(store, id), checked(next));
      } else {
        if (organisationId !== null && next.organisationId !== organisationId) invalid("organisationId");
        txn.create(sessionRef(store, id), checked(next));
      }
      return { ok: true, session: WorkSessionSchema.parse(next), before: current };
    });
  } catch (err) {
    if (isAlreadyExists(err)) throw new TenantIsolationError(`${WORK_SESSIONS}/${id} already exists`);
    throw err;
  }
}

/** A note as its writer gives it: the store numbers it, files it beside its session, and hashes it. */
export interface NewWorkSessionNote {
  kind: WorkSessionNote["kind"];
  trigger: WorkSessionNote["trigger"];
  text: string;
  removed: Record<string, number>;
  by: WorkSessionNote["by"];
  tool: WorkSessionNote["tool"];
  /** What the chat found but didn't do; null on a closing note that didn't say. Left out, nothing is kept about it. */
  found?: string[] | null;
  at: string;
}

export type WorkSessionNoteAdded = { ok: true; note: WorkSessionNote; session: WorkSession; before: WorkSession } | { ok: false; why: "not_found" | "full" };

/**
 * Keep a note on a session: its number is the next in the session, and the note and the session's
 * own count (and whatever `then` changes on it, such as closing it on a closing note) are written in
 * ONE transaction in the session's region. A session keeps at most 200 notes.
 */
export async function addWorkSessionNote(
  organisationId: string,
  sessionId: string,
  region: Region,
  input: NewWorkSessionNote,
  then: (session: WorkSession, note: WorkSessionNote) => WorkSession,
  stores: WorkSessionStores = {},
): Promise<WorkSessionNoteAdded> {
  if (!organisationId || !WORK_SESSION_ID.test(sessionId)) return { ok: false, why: "not_found" };
  const store = regionStore(region, stores);
  return store.runTransaction(async (txn): Promise<WorkSessionNoteAdded> => {
    const snap = await txn.get(sessionRef(store, sessionId));
    const session = snap.exists ? parseSession(organisationId, sessionId, snap.data()) : null;
    if (!session) return { ok: false, why: "not_found" };
    if (session.notes.n >= WORK_SESSION_LIMITS.notes) return { ok: false, why: "full" };
    const n = session.notes.n + 1;
    const id = workSessionNoteId(sessionId, n);
    const parsed = WorkSessionNoteSchema.safeParse({
      id,
      organisationId,
      brandId: session.brandId,
      region: session.region,
      sessionId,
      taskIds: session.taskIds,
      kind: input.kind,
      n,
      trigger: input.trigger,
      text: input.text,
      hash: createHash("sha256").update(input.text).digest("hex"),
      chars: input.text.length,
      removed: input.removed,
      by: input.by,
      tool: input.tool,
      textRemoved: null,
      ...(input.found !== undefined ? { found: input.found } : {}),
      at: input.at,
    });
    if (!parsed.success) invalid(`note:${firstIssue(parsed.error)}`);
    const note = parsed.data;
    const counted: WorkSession = {
      ...session,
      notes: {
        n,
        lastAt: input.at,
        closingId: note.kind === "closing" ? id : session.notes.closingId,
        summaryId: note.kind === "compaction" ? id : session.notes.summaryId,
      },
      updatedAt: input.at,
    };
    const next = then(counted, note);
    for (const k of FIXED) if (JSON.stringify(next[k]) !== JSON.stringify(session[k])) invalid(`fixed:${k}`);
    const { id: _id, ...doc } = note;
    txn.create(noteRef(store, id), doc as unknown as Record<string, unknown>);
    txn.set(sessionRef(store, sessionId), checked(next));
    return { ok: true, note, session: WorkSessionSchema.parse(next), before: session };
  });
}

export type WorkSessionNoteTextRemoved = { ok: true; note: WorkSessionNote } | { ok: false; why: "not_found" | "removed" };

/**
 * Remove a note's text (a key, a password or someone's personal details in it): the text is
 * blanked, and its number, kind, hash, who wrote it and when stay, with who removed it. People only.
 */
export async function removeWorkSessionNoteText(organisationId: string, sessionId: string, noteId: string, region: Region, removed: { by: string; at: string }, stores: WorkSessionStores = {}): Promise<WorkSessionNoteTextRemoved> {
  if (!organisationId || !WORK_SESSION_NOTE_ID.test(noteId)) return { ok: false, why: "not_found" };
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(removed.by)) invalid("by");
  const store = regionStore(region, stores);
  return store.runTransaction(async (txn): Promise<WorkSessionNoteTextRemoved> => {
    const snap = await txn.get(noteRef(store, noteId));
    const note = snap.exists ? parseNote(organisationId, noteId, snap.data()) : null;
    if (!note || note.sessionId !== sessionId) return { ok: false, why: "not_found" };
    if (note.textRemoved) return { ok: false, why: "removed" };
    // What it found are words of the note too, so they go with it.
    const gone = { text: "", textRemoved: removed, ...(note.found ? { found: null } : {}) };
    txn.update(noteRef(store, noteId), gone);
    return { ok: true, note: { ...note, ...gone } };
  });
}

/**
 * Delete a session and every note it has, by id, in ONE transaction in its region: a note added at
 * the same moment either lands before (and goes) or finds no session. Answers the record as it was.
 * `only` checks the record read in that transaction: when it says no (the session was linked to
 * another task meanwhile), nothing is deleted and the answer is `changed`, with the record.
 */
export async function deleteWorkSession(
  organisationId: string,
  id: string,
  region: Region,
  stores: WorkSessionStores = {},
  only?: (current: WorkSession) => boolean,
): Promise<{ ok: true; session: WorkSession } | { ok: false; why: "not_found" } | { ok: false; why: "changed"; session: WorkSession }> {
  if (!organisationId || !WORK_SESSION_ID.test(id)) return { ok: false, why: "not_found" };
  const store = regionStore(region, stores);
  return store.runTransaction(async (txn) => {
    const snap = await txn.get(sessionRef(store, id));
    const session = snap.exists ? parseSession(organisationId, id, snap.data()) : null;
    if (!session) return { ok: false as const, why: "not_found" as const };
    if (only && !only(session)) return { ok: false as const, why: "changed" as const, session };
    for (let n = 1; n <= session.notes.n; n++) txn.delete(noteRef(store, workSessionNoteId(id, n)));
    txn.delete(sessionRef(store, id));
    return { ok: true as const, session };
  });
}

// --- With a task, an organisation and a brand move ---------------------------------------------

export interface TaskSessionsUnlinked {
  /** Sessions linked only to the task: removed with it, notes and all. */
  removed: WorkSession[];
  /** Sessions linked to others too: they lost the task's link and its workstream. */
  unlinked: Array<{ session: WorkSession; stream: WorkSessionStream }>;
  /** Regions whose sessions couldn't be read or changed: their links stay until the task's next delete reaches them. */
  failed: Region[];
}

/**
 * After a task is deleted (decision S14): a session linked only to it is removed with it, and one
 * linked to other tasks loses that link. Every region is read, because a session lives in its
 * key's brand's region, whichever region the task is in. Each session in its own transaction,
 * which decides on the record it reads: a session linked to another task since the list was read
 * only loses this link.
 *
 * `parts` deletes a session's transcript parts before its record goes, and says whether they went:
 * when they didn't, the session is kept and only loses the link, so no record is gone while its
 * parts stay (a resumed chat of the same id would find them). When they went but the session was
 * linked to another task meanwhile, so it stays, its record says its transcript starts again from
 * the next part (why `task_deleted`), never that it keeps parts that are gone.
 */
export async function unlinkTaskSessions(organisationId: string, taskId: string, stores: WorkSessionStores = {}, o: { parts?: (s: WorkSession) => Promise<boolean> } = {}): Promise<TaskSessionsUnlinked> {
  const out: TaskSessionsUnlinked = { removed: [], unlinked: [], failed: [] };
  const read = await listWorkSessionsOfTask(organisationId, taskId, stores);
  out.failed.push(...read.unanswered);
  const onlyThis = (x: WorkSession) => x.taskIds.length === 1 && x.taskIds[0] === taskId;
  for (const s of read.rows) {
    try {
      let partsGone = false;
      if (onlyThis(s) && (!o.parts || (partsGone = await o.parts(s)))) {
        const r = await deleteWorkSession(organisationId, s.id, s.region, stores, onlyThis);
        if (r.ok) out.removed.push(r.session);
        if (r.ok || r.why === "not_found") continue;
        // Linked to another task since the read: it stays, and loses only this task's link.
      }
      const r = await changeWorkSession(
        organisationId,
        s.id,
        s.region,
        (cur) => {
          if (!cur || !cur.taskIds.includes(taskId)) return null;
          const taskIds = cur.taskIds.filter((x) => x !== taskId);
          const next = { ...cur, taskIds, streams: cur.streams.filter((x) => x.taskId !== taskId), linkedAny: taskIds.length > 0 || cur.noTask !== null };
          return partsGone ? { ...next, transcript: transcriptStartingAgain(cur.transcript) } : next;
        },
        stores,
      );
      const stream = s.streams.find((x) => x.taskId === taskId);
      if (r.ok && stream) out.unlinked.push({ session: r.session, stream });
    } catch (err) {
      console.warn(`[work_sessions] unlinking a deleted task from ${s.id} failed:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
      if (!out.failed.includes(s.region)) out.failed.push(s.region);
    }
  }
  return out;
}

/**
 * A session's transcript once its parts were deleted with a task while the session stays: no part
 * kept, so the hook's next part is part 1, sent from where it reached (the offset and the secret
 * file calls waiting for their results stay, so nothing it sent before comes back).
 */
function transcriptStartingAgain(t: WorkSession["transcript"]): WorkSession["transcript"] {
  if (!t) return t;
  return { ...t, on: false, why: "task_deleted", parts: 0, storedBytes: 0, keptBytes: 0, lines: 0, removed: {}, serverCaught: 0, monthBytes: 0, firstAt: null, lastAt: null, deleteAfter: null };
}

/** Delete every document of one organisation in one collection, a page at a time. */
async function deleteAllWhere(col: () => CollectionLike, organisationId: string, still: () => Promise<void>): Promise<number> {
  let n = 0;
  for (;;) {
    await still();
    const page = await col().where(ORG_FIELD, "==", organisationId).limit(PAGE).get();
    if (page.empty) break;
    // One by one: a page of long documents is more than a transaction takes (10 MiB).
    await Promise.all(page.docs.map((d) => col().doc(d.id).delete()));
    n += page.docs.length;
  }
  return n;
}

/**
 * Erase an organisation's sessions and notes in one region's database (eraseOrganisationWork, every
 * region). `parts` deletes a session's transcript parts, before each page of sessions goes, so a
 * failure leaves the records to find again and throws. `still` is asked before each page, and throws
 * when the organisation's id isn't the caller's to clear any more.
 */
export async function eraseWorkSessionsIn(
  store: FirestoreLike,
  organisationId: string,
  parts?: (sessionId: string) => Promise<unknown>,
  still: () => Promise<void> = async () => {},
): Promise<{ sessions: number; notes: number }> {
  const notes = await deleteAllWhere(() => store.collection(WORK_SESSION_NOTES), organisationId, still);
  let sessions = 0;
  for (;;) {
    await still();
    const page = await store.collection(WORK_SESSIONS).where(ORG_FIELD, "==", organisationId).limit(PAGE).get();
    if (page.empty) break;
    if (parts) for (const d of page.docs) await parts(d.id);
    await Promise.all(page.docs.map((d) => store.collection(WORK_SESSIONS).doc(d.id).delete()));
    sessions += page.docs.length;
  }
  return { sessions, notes };
}

/**
 * The transcript bytes an organisation's sessions kept in `month` (YYYY-MM, UTC), in every region:
 * equality on organisationId and transcript.month (the month of a session's newest part), summed
 * by Firestore over transcript.monthBytes. That reads index entries, one read a thousand sessions,
 * through the composite index (organisationId, transcript.month, transcript.monthBytes) in
 * firestore.indexes.json. While that index is missing or still building, and on a store with no
 * aggregation, it reads only each session's monthBytes (a projection), every page, summed as it
 * goes: a cap there would keep an arbitrary set in document id order and undercount past it, so the
 * organisation's 20 GB would not hold. A session resumed in a new month counts there from its first
 * part that month. Regions that don't answer are named.
 */
export async function sumWorkTranscriptBytes(organisationId: string, month: string, stores: WorkSessionStores = {}): Promise<{ bytes: number; unanswered: Region[] }> {
  const regions = provisionedRegions();
  const settled = await Promise.allSettled(
    regions.map(async (region) => {
      const base = regionStore(region, stores).collection(WORK_SESSIONS).where(ORG_FIELD, "==", organisationId).where("transcript.month", "==", month);
      if (base.aggregate) {
        try {
          const snap = await base.aggregate({ bytes: AggregateField.sum("transcript.monthBytes") }).get();
          const bytes = snap.data().bytes;
          return typeof bytes === "number" ? bytes : 0;
        } catch (e) {
          if (!isIndexNotReady(e)) throw e;
          console.warn(`[work] month of transcripts read page by page in ${region}: its index is missing or building`);
        }
      }
      return pagedMonthBytes(base);
    }),
  );
  let bytes = 0;
  const unanswered: Region[] = [];
  settled.forEach((x, i) => (x.status === "fulfilled" ? (bytes += x.value) : unanswered.push(regions[i]!)));
  return { bytes, unanswered };
}

/** A region's month of transcript bytes from every matching session's monthBytes, a page at a time. */
async function pagedMonthBytes(base: QueryLike): Promise<number> {
  let bytes = 0;
  let after: string | null = null;
  for (;;) {
    let q = (base.select ? base.select("transcript.monthBytes") : base).orderBy("__name__", "asc");
    if (after) q = q.startAfter(after);
    const snap = await q.limit(PAGE).get();
    for (const d of snap.docs) {
      const t = d.data().transcript as { monthBytes?: unknown } | null | undefined;
      if (typeof t?.monthBytes === "number") bytes += t.monthBytes;
    }
    if (snap.docs.length < PAGE) return bytes;
    after = snap.docs[snap.docs.length - 1]!.id;
  }
}

/** A session's workstream on a task it no longer works on, whose open row on the Log needs a Done row. */
export interface DroppedStream {
  sessionId: string;
  stream: WorkSessionStream;
}

/** Rounds a session's move reads again for a link made since its rows were written, before it moves anyway. */
const MOVE_ROUNDS = 3;
/** Sessions moved at once, each in its own transaction. */
const MOVES_AT_ONCE = 10;

/** A session's open workstreams on tasks that stay behind: each needs a Done row in the organisation it leaves. */
function streamsLeaving(sessionId: string, data: Record<string, unknown>, arrived: ReadonlySet<string>): DroppedStream[] {
  if (data.state === "closed" || !Array.isArray(data.streams)) return [];
  return (data.streams as WorkSessionStream[]).filter((x) => !arrived.has(x.taskId)).map((stream) => ({ sessionId, stream }));
}

const streamKey = (d: DroppedStream) => `${d.sessionId}\n${d.stream.taskId}`;

/**
 * Move one session in its own transaction, from what that transaction reads, so a link or an Unlink
 * the old organisation made since the page was read is kept, never written over. A workstream that
 * leaves and has no Done row yet (a link made meanwhile) stops the move: its row is written, then
 * the session is read again. After MOVE_ROUNDS it moves anyway, and the row follows. Answers
 * whether it moved.
 */
async function moveSession(
  store: FirestoreLike,
  id: string,
  o: { brandId: string; from: string; to: string; arrived: ReadonlySet<string>; ended: Set<string>; dropped: (streams: DroppedStream[]) => Promise<void> },
): Promise<boolean> {
  const ref = store.collection(WORK_SESSIONS).doc(id);
  for (let round = 1; ; round++) {
    const r = await store.runTransaction(async (txn): Promise<{ moved: boolean; late: DroppedStream[]; again: boolean }> => {
      const snap = await txn.get(ref);
      const data = snap.exists ? snap.data() : undefined;
      // Gone, moved already (a run before this one), or not the brand's: nothing to move.
      if (!data || data[ORG_FIELD] !== o.from || data.brandId !== o.brandId) return { moved: false, late: [], again: false };
      const late = streamsLeaving(id, data, o.arrived).filter((d) => !o.ended.has(streamKey(d)));
      if (late.length && round < MOVE_ROUNDS) return { moved: false, late, again: true };
      const taskIds = Array.isArray(data.taskIds) ? (data.taskIds as string[]) : [];
      const streams = Array.isArray(data.streams) ? (data.streams as Array<{ taskId: string }>) : [];
      const kept = taskIds.filter((t) => o.arrived.has(t));
      txn.update(ref, {
        [ORG_FIELD]: o.to,
        taskIds: kept,
        streams: streams.filter((x) => o.arrived.has(x.taskId)),
        linkedAny: kept.length > 0 || (data.noTask ?? null) !== null,
      });
      return { moved: true, late, again: false };
    });
    if (r.late.length) {
      await o.dropped(r.late);
      for (const d of r.late) o.ended.add(streamKey(d));
    }
    if (!r.again) return r.moved;
  }
}

/**
 * After a brand moved organisation (repointBrandWork, in the brand's own region): the sessions made
 * with a key in the brand, and their notes, move with it. A moving session keeps its links only to
 * the tasks that moved with the brand (`arrived`); links to tasks that stayed behind go. Before each
 * page moves, `dropped` gets the open sessions' workstreams on the tasks that stayed, so the old
 * organisation's Log ends them: once moved, no one there can reach the session to close it. Each
 * session then moves in its own transaction, from a fresh read (moveSession), so a link made in the
 * old organisation while the rows were written is kept, or ended too. Transcript parts stay where
 * they are: their names hold no organisation. Safe to run again. `goOn` is asked before each piece of it,
 * and throws when the move has had its time.
 */
export async function repointBrandSessions(
  store: FirestoreLike,
  brandId: string,
  fromOrganisationId: string,
  toOrganisationId: string,
  arrived: ReadonlySet<string>,
  dropped: (streams: DroppedStream[]) => Promise<void> = async () => {},
  goOn: () => void = () => {},
): Promise<{ sessions: number; notes: number }> {
  const its = (kept: CollectionLike) => kept.where(ORG_FIELD, "==", fromOrganisationId).where("brandId", "==", brandId);
  const sessions = await allPages(() => its(store.collection(WORK_SESSIONS)), Number.MAX_SAFE_INTEGER);
  let moved = 0;
  for (let i = 0; i < sessions.length; i += PAGE) {
    const page = sessions.slice(i, i + PAGE);
    const leaving = page.flatMap((d) => streamsLeaving(d.id, d.data, arrived));
    await dropped(leaving);
    const o = { brandId, from: fromOrganisationId, to: toOrganisationId, arrived, ended: new Set(leaving.map(streamKey)), dropped };
    for (let j = 0; j < page.length; j += MOVES_AT_ONCE) {
      goOn();
      const done = await Promise.all(page.slice(j, j + MOVES_AT_ONCE).map((d) => moveSession(store, d.id, o)));
      moved += done.filter(Boolean).length;
    }
  }
  const itsNotes = its(store.collection(WORK_SESSION_NOTES));
  const notes = await allPages(() => itsNotes.select?.("brandId") ?? itsNotes, Number.MAX_SAFE_INTEGER);
  for (let i = 0; i < notes.length; i += PAGE) {
    goOn();
    const page = notes.slice(i, i + PAGE);
    await store.runTransaction(async (txn) => {
      for (const d of page) txn.update(store.collection(WORK_SESSION_NOTES).doc(d.id), { [ORG_FIELD]: toOrganisationId });
    });
  }
  return { sessions: moved, notes: notes.length };
}
