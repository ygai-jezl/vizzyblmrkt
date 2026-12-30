import { beforeEach, describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { FakeFirestore } from "./testing/fakeFirestore";
import { refusingAggregates } from "./testing/refusingAggregates";
import { FakeTranscriptStore } from "./testing/fakeTranscriptStore";
import { failingFirestore } from "./testing/failingFirestore";
import { readsFirst } from "./testing/readsFirst";
import { TenantValidationError } from "./errors";
import { appendWorkLog, createWorkTask, deleteWorkTask, eraseOrganisationWork, listWorkLog, noteWorkTaskSessions, repointBrandWork, WORK_LOG, WORK_TASKS, type WorkStores } from "./work";
import {
  addWorkSessionNote,
  changeWorkSession,
  countWorkSessionsOfKey,
  countUnlinkedWorkSessionsStarted,
  countWorkSessionsStarted,
  deleteWorkSession,
  findWorkSession,
  getWorkSession,
  lastDaysBetween,
  listSummarisedSessionsOfBrand,
  listUnlinkedWorkSessions,
  listWorkSessionNotes,
  listWorkSessionsOfKey,
  listWorkSessionsOfTask,
  removeWorkSessionNoteText,
  repointBrandSessions,
  sumWorkTranscriptBytes,
  unlinkTaskSessions,
  WORK_SESSION_NOTES,
  WORK_SESSIONS,
} from "./workSessions";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG } from "@/lib/work/testing/fixtures";
import { agentId, aNote, aSession, T_SESSION } from "@/lib/work/testing/sessions";
import type { WorkSession } from "@/lib/work/sessions/types";
import { emptyTranscript } from "@/lib/work/sessions/transcript";
import { STREAM_NOTES, streamRow } from "@/lib/work/sessions/link";
import { inFlightOn } from "@/lib/work/day";
import type { WorkTask } from "@/lib/work/types";

// Coding sessions' only store (K's Work slice, decisions S2 and S14), one fake database per region.
// Made up Lumen: Nina's key in Lumen Notes (US), Sam's in Lumen Europe; Fernhill Plants is
// another organisation.

const NINA_KEY = `wk_${"ninalaptop".padEnd(20, "a")}`;
const SAM_KEY = `wk_${"samdesk".padEnd(20, "a")}`;

let us: FakeFirestore;
let eu: FakeFirestore;
let asia: FakeFirestore;
let control: FakeFirestore;
let stores: WorkStores;
const by = (eu_: FakeFirestore, us_: FakeFirestore, asia_: FakeFirestore) => (r: Region) => (r === "eu" ? eu_ : r === "us" ? us_ : asia_);

beforeEach(() => {
  us = new FakeFirestore();
  eu = new FakeFirestore();
  asia = new FakeFirestore();
  control = new FakeFirestore();
  stores = { regionDb: by(eu, us, asia), controlDb: control };
});

/** A session made through the store, as the hook's first start makes it. */
async function started(over: Partial<WorkSession> = {}): Promise<WorkSession> {
  const s = aSession({ keyId: NINA_KEY, ...over });
  const r = await changeWorkSession(ORG, s.id, s.region, (cur) => cur ?? s, stores);
  if (!r.ok) throw new Error(r.why);
  return r.session;
}

const linkedTo = (s: WorkSession, ...tasks: WorkTask[]): WorkSession => ({
  ...s,
  taskIds: tasks.map((t) => t.id),
  streams: tasks.map((t) => ({ taskId: t.id, brandId: t.brandId, region: t.region, workstream: `#${t.ref} ${t.title}` })),
  linked: { how: "branch", at: T_SESSION, by: { kind: "coding_agent", id: s.keyId } },
  linkedAny: tasks.length > 0,
});

async function save(s: WorkSession, st: WorkStores = stores): Promise<WorkSession> {
  const r = await changeWorkSession(ORG, s.id, s.region, () => s, st);
  if (!r.ok) throw new Error(r.why);
  return r.session;
}

/** The session's workstreams Doing on the Log, as the hook writes them on its start. */
async function doing(s: WorkSession): Promise<void> {
  const source = { who: { kind: "coding_agent" as const, id: s.keyId }, tool: "work_hook", session: s.id };
  await appendWorkLog(
    s.streams.map((stream) => streamRow({ organisationId: s.organisationId, sessionId: s.id, stream, state: "doing", note: STREAM_NOTES.started, day: "2026-11-26", at: T_SESSION, source })),
    stores,
    { viaKey: s.keyId },
  );
}

/** What an organisation's Log has in flight a month on, as Today reads it. */
async function inFlight(organisationId: string) {
  const log = await listWorkLog(organisationId, { from: "2026-11-01", to: "2026-12-31" }, stores);
  return inFlightOn(log.rows, "2026-12-30", "UTC", "2026-01-01").map((f) => ({ taskId: f.taskId, state: f.state, sessionId: f.sessionId }));
}

const MOVED_AT = new Date("2026-11-27T09:00:00.000Z");

describe("a session's record", () => {
  it("is made once, found again by id in its region, and checked whole before it is written", async () => {
    const s = await started();
    expect(us.raw(WORK_SESSIONS, s.id)).toMatchObject({ organisationId: ORG, keyId: NINA_KEY, state: "active" });
    expect(await getWorkSession(ORG, s.id, "us", stores)).toEqual(s);
    expect((await findWorkSession(ORG, s.id, stores)).session).toEqual(s);
    // Another organisation reads none.
    expect(await getWorkSession(OTHER_ORG, s.id, "us", stores)).toBeNull();
    expect((await findWorkSession(OTHER_ORG, s.id, stores)).session).toBeNull();
    // A shape that doesn't hold is refused, and nothing is written.
    await expect(changeWorkSession(ORG, s.id, "us", (cur) => ({ ...cur!, linkedAny: true }), stores)).rejects.toThrow(TenantValidationError);
    // Whose it is never changes.
    await expect(changeWorkSession(ORG, s.id, "us", (cur) => ({ ...cur!, userId: "uid_sam" }), stores)).rejects.toThrow(/fixed:userId/);
    await expect(changeWorkSession(ORG, s.id, "us", (cur) => ({ ...cur!, keyId: SAM_KEY }), stores)).rejects.toThrow(/fixed:keyId/);
    expect(await getWorkSession(ORG, s.id, "us", stores)).toEqual(s);
  });

  it("reads before it writes in every transaction", async () => {
    const strict = { regionDb: () => readsFirst(us), controlDb: control };
    const s = aSession({ keyId: NINA_KEY });
    expect((await changeWorkSession(ORG, s.id, "us", (cur) => cur ?? s, strict)).ok).toBe(true);
    expect((await addWorkSessionNote(ORG, s.id, "us", { kind: "progress", trigger: null, text: "Half way.", removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: "save_session_note", at: T_SESSION }, (x) => x, strict)).ok).toBe(true);
    expect((await deleteWorkSession(ORG, s.id, "us", strict)).ok).toBe(true);
  });
});

describe("a session's notes", () => {
  it("are numbered in their session, counted on it in one transaction, and read oldest first", async () => {
    const s = await started();
    const note = (text: string, kind: "compaction" | "progress" | "closing" = "progress") =>
      addWorkSessionNote(ORG, s.id, "us", { kind, trigger: kind === "compaction" ? "auto" : null, text, removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: kind === "compaction" ? "work_hook" : "save_session_note", at: T_SESSION }, (x) => x, stores);
    const a = await note("A summary.", "compaction");
    const b = await note("Half way.");
    const c = await note("Done: the export.", "closing");
    if (!a.ok || !b.ok || !c.ok) throw new Error("not kept");
    expect([a.note.n, b.note.n, c.note.n]).toEqual([1, 2, 3]);
    expect(c.session.notes).toEqual({ n: 3, lastAt: T_SESSION, closingId: c.note.id, summaryId: a.note.id });
    expect((await listWorkSessionNotes(ORG, s.id, "us", stores)).rows.map((x) => x.text)).toEqual(["A summary.", "Half way.", "Done: the export."]);
    expect((await listWorkSessionNotes(OTHER_ORG, s.id, "us", stores)).rows).toEqual([]);
  });

  it("stop at 200 a session", async () => {
    const s = await started({ notes: { n: 200, lastAt: T_SESSION, closingId: null, summaryId: null } });
    expect(await addWorkSessionNote(ORG, s.id, "us", { kind: "progress", trigger: null, text: "One more.", removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: "save_session_note", at: T_SESSION }, (x) => x, stores)).toEqual({ ok: false, why: "full" });
  });

  it("keep their record when their text is removed, and say so once", async () => {
    const s = await started();
    const r = await addWorkSessionNote(ORG, s.id, "us", { kind: "progress", trigger: null, text: "The key is in the notes file.", removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: "save_session_note", at: T_SESSION }, (x) => x, stores);
    if (!r.ok) throw new Error(r.why);
    const done = await removeWorkSessionNoteText(ORG, s.id, r.note.id, "us", { by: NINA, at: T_SESSION }, stores);
    expect(done).toMatchObject({ ok: true, note: { text: "", textRemoved: { by: NINA }, hash: r.note.hash, n: 1, kind: "progress" } });
    expect(us.raw(WORK_SESSION_NOTES, r.note.id)).toMatchObject({ text: "", hash: r.note.hash });
    expect(await removeWorkSessionNoteText(ORG, s.id, r.note.id, "us", { by: NINA, at: T_SESSION }, stores)).toEqual({ ok: false, why: "removed" });
    expect(await removeWorkSessionNoteText(ORG, `ws_${"z".repeat(20)}`, r.note.id, "us", { by: NINA, at: T_SESSION }, stores)).toEqual({ ok: false, why: "not_found" });
  });
});

describe("removing a session", () => {
  it("deletes its record and every note at once", async () => {
    const s = await started();
    for (const text of ["One.", "Two."]) await addWorkSessionNote(ORG, s.id, "us", { kind: "progress", trigger: null, text, removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: "save_session_note", at: T_SESSION }, (x) => x, stores);
    const other = await started({ agentSessionId: agentId(2) });
    await addWorkSessionNote(ORG, other.id, "us", { kind: "progress", trigger: null, text: "Kept.", removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: "save_session_note", at: T_SESSION }, (x) => x, stores);
    expect(await deleteWorkSession(ORG, s.id, "us", stores)).toMatchObject({ ok: true, session: { id: s.id } });
    expect(us.raw(WORK_SESSIONS, s.id)).toBeUndefined();
    expect(us.dump(WORK_SESSION_NOTES).map((n) => n.sessionId)).toEqual([other.id]);
    expect(await deleteWorkSession(ORG, s.id, "us", stores)).toEqual({ ok: false, why: "not_found" });
    expect(await deleteWorkSession(OTHER_ORG, other.id, "us", stores)).toEqual({ ok: false, why: "not_found" });
  });
});

describe("reads", () => {
  it("find a task's sessions in every region, newest first, and only the organisation's", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const a = await save(linkedTo(await started({ lastAt: "2026-11-26T08:00:00.000Z" }), task));
    const b = await save(linkedTo(await started({ keyId: SAM_KEY, brandId: LUMEN_EU, region: "eu", userId: "uid_sam", agentSessionId: agentId(3) }), task));
    await started({ agentSessionId: agentId(4) });
    const read = await listWorkSessionsOfTask(ORG, task.id, stores);
    expect(read.rows.map((x) => x.id)).toEqual([b.id, a.id]);
    expect((await listWorkSessionsOfTask(OTHER_ORG, task.id, stores)).rows).toEqual([]);
  });

  it("find a key's sessions and active ones, count them, and count a day's new ones in every region", async () => {
    await started();
    await started({ agentSessionId: agentId(2), state: "paused", endedAt: T_SESSION });
    await started({ keyId: SAM_KEY, brandId: LUMEN_EU, region: "eu", userId: "uid_sam", agentSessionId: agentId(3) });
    expect(await listWorkSessionsOfKey(NINA_KEY, "us", {}, stores)).toHaveLength(2);
    expect(await listWorkSessionsOfKey(NINA_KEY, "us", { state: "active" }, stores)).toHaveLength(1);
    expect(await countWorkSessionsOfKey(NINA_KEY, "us", stores)).toBe(2);
    expect((await countWorkSessionsStarted(ORG, "2026-11-26", stores)).count).toBe(3);
    expect((await countWorkSessionsStarted(ORG, "2026-11-27", stores)).count).toBe(0);
  });

  it("list open sessions with no task for Today, not closed ones nor ones marked as not task work", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const open = await started();
    const paused = await started({ agentSessionId: agentId(2), state: "paused", endedAt: T_SESSION });
    await started({ agentSessionId: agentId(3), state: "closed", closed: { by: { kind: "person", id: NINA }, at: T_SESSION, why: "person" } });
    await started({ agentSessionId: agentId(4), noTask: { by: { kind: "coding_agent", id: NINA_KEY }, at: T_SESSION }, linkedAny: true });
    await save(linkedTo(await started({ agentSessionId: agentId(5) }), task));
    expect((await listUnlinkedWorkSessions(ORG, { now: new Date(T_SESSION) }, stores)).rows.map((x) => x.id).sort()).toEqual([open.id, paused.id].sort());
    // The weekly retro counts a day's new sessions with no task and not marked as not task work, closed ones too, with no document read.
    expect(await countUnlinkedWorkSessionsStarted(ORG, "2026-11-26", stores)).toEqual({ count: 3, unanswered: [] });
    expect((await countUnlinkedWorkSessionsStarted(ORG, "2026-11-27", stores)).count).toBe(0);
    expect((await countUnlinkedWorkSessionsStarted(OTHER_ORG, "2026-11-26", stores)).count).toBe(0);
  });

  it("list Today's newest sessions with no task, never the first ones by id, and only those the reader keeps", async () => {
    // 120 paused sessions with no task, each an hour after the one before in id order, so the
    // newest have the highest ids: a read capped by id would miss them all.
    const made = Array.from({ length: 120 }, (_, i) => aSession({ keyId: NINA_KEY, agentSessionId: agentId(i + 1) })).sort((a, b) => a.id.localeCompare(b.id));
    for (const [i, base] of made.entries()) {
      const at = new Date(Date.parse("2026-11-21T00:00:00.000Z") + i * 3_600_000).toISOString();
      await started({ ...base, state: "paused", lastAt: at, lastDay: at.slice(0, 10), endedAt: at, updatedAt: at });
    }
    const now = new Date("2026-11-26T00:30:00.000Z");
    const newest = [...made].reverse().slice(0, 10).map((x) => x.id);
    expect((await listUnlinkedWorkSessions(ORG, { now }, stores)).rows.map((x) => x.id)).toEqual(newest);
    // A reader who opens only some of them sees their own newest, however many others there are.
    const theirs = new Set(made.filter((_, i) => i % 7 === 0).map((x) => x.id));
    const kept = await listUnlinkedWorkSessions(ORG, { now, keep: (x) => theirs.has(x.id) }, stores);
    expect(kept.rows.map((x) => x.id)).toEqual([...made].reverse().filter((x) => theirs.has(x.id)).slice(0, 10).map((x) => x.id));
  });

  it("read a key's active sessions a day at a time, so a chat active now is never crowded out by old ones", async () => {
    // 61 sessions left active weeks ago (their end never came), then one active today with the highest id of all.
    const old = Array.from({ length: 62 }, (_, i) => aSession({ keyId: NINA_KEY, agentSessionId: agentId(1000 + i) })).sort((a, b) => a.id.localeCompare(b.id));
    const now = old.pop()!;
    for (const s of old) await started({ ...s, lastAt: "2026-11-01T09:00:00.000Z", lastDay: "2026-11-01" });
    await started(now);
    const days = lastDaysBetween(new Date(Date.parse(T_SESSION) - 2 * 3_600_000), new Date(T_SESSION));
    expect(days).toEqual(["2026-11-26", "2026-11-25"]);
    expect((await listWorkSessionsOfKey(NINA_KEY, "us", { state: "active", days }, stores)).map((x) => x.id)).toEqual([now.id]);
  });
});

describe("a brand's newest summarised sessions", () => {
  const NOW = new Date("2026-11-26T12:00:00.000Z");
  const read = (over: Partial<{ days: number; limit: number }> = {}, brandId = LUMEN_US, organisationId = ORG) => listSummarisedSessionsOfBrand(organisationId, brandId, "us", { now: NOW, days: 28, limit: 24, ...over }, stores);
  /** A session last active `daysAgo` days before NOW, with a summary unless `bare`. */
  const chat = (n: number, daysAgo: number, over: Partial<WorkSession> = {}, bare = false) => {
    const at = new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
    const s = aSession({ keyId: NINA_KEY, agentSessionId: agentId(n), lastAt: at, lastDay: at.slice(0, 10), ...over });
    return started({ ...s, notes: bare ? s.notes : { n: 1, lastAt: at, closingId: null, summaryId: aNote(s, { n: 1 }).id } });
  };

  it("are the ones with a summary in the days asked, newest first, whatever their state", async () => {
    const a = await chat(1, 3, { state: "closed", closed: { by: { kind: "coding_agent", id: NINA_KEY }, at: T_SESSION, why: "closing_note" } });
    const b = await chat(2, 1);
    await chat(3, 2, {}, true);
    await chat(4, 29);
    expect((await read()).rows.map((s) => s.id)).toEqual([b.id, a.id]);
    expect((await read({ limit: 1 })).rows.map((s) => s.id)).toEqual([b.id]);
    expect((await read({ days: 2 })).rows.map((s) => s.id)).toEqual([b.id]);
    // The one with no summary is counted, never read as a chat that said nothing.
    expect(await read()).toMatchObject({ unsummarised: 1, unreadable: 0 });
  });

  it("are never another brand's or another organisation's", async () => {
    await chat(1, 1, { brandId: LUMEN_EU });
    expect((await read()).rows).toEqual([]);
    expect((await read({}, LUMEN_EU)).rows).toHaveLength(1);
    expect((await read({}, LUMEN_EU, OTHER_ORG)).rows).toEqual([]);
    expect((await read({}, "")).rows).toEqual([]);
  });

  it("cost one read for a brand that has recorded none", async () => {
    let queries = 0;
    const counting = { ...stores, regionDb: () => new Proxy(us, { get: (t, k) => (k === "collection" ? (n: string) => ((queries += 1), t.collection(n)) : Reflect.get(t, k)) }) };
    expect(await listSummarisedSessionsOfBrand(ORG, LUMEN_US, "us", { now: NOW, days: 28, limit: 24 }, counting)).toEqual({ rows: [], unsummarised: 0, unreadable: 0 });
    expect(queries).toBe(1);
  });

  it("say how many couldn't be read, and still give the rest", async () => {
    const good = await chat(1, 1);
    us.seed(WORK_SESSIONS, `ws_${"broken".padEnd(20, "a")}`, { organisationId: ORG, brandId: LUMEN_US, lastDay: "2026-11-25" });
    expect(await read()).toMatchObject({ rows: [{ id: good.id }], unreadable: 1 });
  });
});

describe("the month's transcript bytes", () => {
  it("counts every session an organisation kept parts for that month, past any page or cap", async () => {
    for (let i = 0; i < 6000; i++) {
      us.seed(WORK_SESSIONS, `ws_${String(i).padStart(20, "a")}`, { organisationId: ORG, transcript: { month: "2026-11", monthBytes: 3_500_000 } });
    }
    us.seed(WORK_SESSIONS, `ws_${"other".padEnd(20, "a")}`, { organisationId: OTHER_ORG, transcript: { month: "2026-11", monthBytes: 9 } });
    us.seed(WORK_SESSIONS, `ws_${"october".padEnd(20, "a")}`, { organisationId: ORG, transcript: { month: "2026-10", monthBytes: 9 } });
    const r = await sumWorkTranscriptBytes(ORG, "2026-11", stores);
    expect(r).toEqual({ bytes: 6000 * 3_500_000, unanswered: [] });
    // Past the organisation's 20 GB, so the next part is refused.
    expect(r.bytes).toBeGreaterThan(20_000_000_000);
  }, 60_000);

  it("gives the same total page by page while the sum's index is missing or building, and names a region that fails otherwise", async () => {
    for (let i = 0; i < 700; i++) {
      us.seed(WORK_SESSIONS, `ws_${String(i).padStart(20, "a")}`, { organisationId: ORG, transcript: { month: "2026-11", monthBytes: 1000 } });
    }
    eu.seed(WORK_SESSIONS, `ws_${"europe".padEnd(20, "a")}`, { organisationId: ORG, transcript: { month: "2026-11", monthBytes: 5 } });
    const summed = await sumWorkTranscriptBytes(ORG, "2026-11", stores);
    expect(summed).toEqual({ bytes: 700_005, unanswered: [] });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const building = { ...stores, regionDb: (r: Region) => refusingAggregates(by(eu, us, asia)(r)) };
      expect(await sumWorkTranscriptBytes(ORG, "2026-11", building)).toEqual(summed);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("[work] month of transcripts read page by page in us"));
      // Any other failure is not an index building: that region is named, not read some other way.
      const down = { ...stores, regionDb: (r: Region) => (r === "us" ? refusingAggregates(us, () => new Error("14 UNAVAILABLE")) : by(eu, us, asia)(r)) };
      expect(await sumWorkTranscriptBytes(ORG, "2026-11", down)).toEqual({ bytes: 5, unanswered: ["us"] });
    } finally {
      warn.mockRestore();
    }
  });
});

describe("with its task", () => {
  it("a deleted task removes a session linked only to it, unlinks one linked to others, and ends their workstreams", async () => {
    const { task: one } = await createWorkTask(aTask(), aWrite(), stores);
    const { task: two } = await createWorkTask(aTask({ ref: 2, title: "Gift cards" }), aWrite(), stores);
    const only = await save(linkedTo(await started(), one));
    await addWorkSessionNote(ORG, only.id, "us", { kind: "progress", trigger: null, text: "Kept for now.", removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: "save_session_note", at: T_SESSION }, (x) => x, stores);
    const both = await save(linkedTo(await started({ keyId: SAM_KEY, brandId: LUMEN_EU, region: "eu", userId: "uid_sam", agentSessionId: agentId(2) }), one, two));
    const r = await deleteWorkTask(ORG, one.id, "us", aWrite(), stores);
    expect(r).toMatchObject({ ok: true, sessions: { removed: 1, unlinked: 1 } });
    expect(us.raw(WORK_SESSIONS, only.id)).toBeUndefined();
    expect(us.dump(WORK_SESSION_NOTES)).toEqual([]);
    expect(eu.raw(WORK_SESSIONS, both.id)).toMatchObject({ taskIds: [two.id], linkedAny: true });
    const done = us.dump(WORK_LOG).filter((x) => x.kind === "entry");
    expect(done.map((x) => [x.state, x.note, x.sessionId]).sort()).toEqual([
      ["done", "The task was deleted", both.id],
      ["done", "The task was deleted", only.id],
    ].sort());
  });

  it("a session linked, unlinked or removed writes one change row on the task, with its id and no words", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const s = await started();
    for (const what of ["linked", "unlinked", "removed"] as const) expect((await noteWorkTaskSessions(ORG, task.id, "us", { sessionId: s.id, what }, aWrite(), stores)).ok).toBe(true);
    const rows = us.dump(WORK_LOG).filter((x) => x.kind === "change" && x.field === "sessions");
    expect(rows.map((x) => [x.before, x.after])).toEqual([
      [null, { session: s.id }],
      [{ session: s.id }, null],
      [{ session: s.id }, { session: s.id, removed: true }],
    ]);
    expect(us.raw(WORK_TASKS, task.id)!.recent).toHaveLength(4);
    // A coding agent writes it only through its key.
    await expect(noteWorkTaskSessions(ORG, task.id, "us", { sessionId: s.id, what: "linked" }, aWrite({ source: { who: { kind: "coding_agent", id: NINA_KEY }, tool: "link_session", session: s.id } }), stores)).rejects.toThrow(TenantValidationError);
    expect((await noteWorkTaskSessions(ORG, task.id, "us", { sessionId: s.id, what: "linked" }, aWrite({ source: { who: { kind: "coding_agent", id: NINA_KEY }, tool: "link_session", session: s.id }, viaKey: NINA_KEY }), stores)).ok).toBe(true);
  });

  it("a session linked to a second task while the delete runs is kept, and loses only the deleted task", async () => {
    const { task: t1 } = await createWorkTask(aTask(), aWrite(), stores);
    const { task: t2 } = await createWorkTask(aTask({ ref: 2, title: "Gift cards" }), aWrite(), stores);
    const s = await save(linkedTo(await started(), t1));
    // A link to t2 lands after the sessions were listed, before the delete's own transaction.
    let raced = false;
    const racingUs = new Proxy(us, {
      get(target, prop) {
        if (prop === "runTransaction") {
          return async (fn: Parameters<FakeFirestore["runTransaction"]>[0]) => {
            if (!raced) {
              raced = true;
              await save(linkedTo(s, t1, t2));
            }
            return target.runTransaction(fn);
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const r = await unlinkTaskSessions(ORG, t1.id, { regionDb: by(eu, racingUs, asia) });
    expect(r.removed).toEqual([]);
    expect(r.unlinked.map((u) => u.session.id)).toEqual([s.id]);
    expect(await getWorkSession(ORG, s.id, "us", stores)).toMatchObject({ taskIds: [t2.id], linkedAny: true });
  });

  it("a session linked to a second task while its parts are deleted is kept, and its record says its transcript starts again", async () => {
    const parts = new FakeTranscriptStore();
    const withParts: WorkStores = { ...stores, transcripts: parts };
    const { task: t1 } = await createWorkTask(aTask(), aWrite(), withParts);
    const { task: t2 } = await createWorkTask(aTask({ ref: 2, title: "Gift cards" }), aWrite(), withParts);
    const s = await save({ ...linkedTo(await started(), t1), transcript: { ...emptyTranscript(), on: true, parts: 2, storedBytes: 20, offset: 20, month: "2026-11", monthBytes: 20 } });
    for (const n of [1, 2]) await parts.writePart("us", s.id, n, Readable.from([gzipSync("{}\n")]), { offset: n * 10, scan: 1 });
    // A person links it to t2 while the bucket's delete runs: after the list, before the session's own transaction.
    const realDelete = parts.deleteSession.bind(parts);
    parts.deleteSession = async (region, id) => {
      await save(linkedTo((await getWorkSession(ORG, s.id, "us", withParts))!, t1, t2), withParts);
      return realDelete(region, id);
    };
    expect(await deleteWorkTask(ORG, t1.id, "us", aWrite(), withParts)).toMatchObject({ ok: true, sessions: { removed: 0, unlinked: 1 } });
    expect(parts.count(s.id)).toBe(0);
    // Kept on t2, with no part it doesn't have: the hook's next part is part 1, from where it reached.
    expect(await getWorkSession(ORG, s.id, "us", withParts)).toMatchObject({
      taskIds: [t2.id],
      transcript: { on: false, why: "task_deleted", parts: 0, storedBytes: 0, monthBytes: 0, offset: 20 },
    });
  });

  it("a session whose transcript parts can't be deleted is kept, unlinked, rather than removed without them", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const s = await save(linkedTo(await started(), task));
    const parts = vi.fn(async () => false);
    const r = await unlinkTaskSessions(ORG, task.id, stores, { parts });
    expect(parts).toHaveBeenCalledTimes(1);
    expect(r.removed).toEqual([]);
    expect(r.unlinked.map((u) => u.session.id)).toEqual([s.id]);
    expect(await getWorkSession(ORG, s.id, "us", stores)).toMatchObject({ taskIds: [], linkedAny: false });
    // Deleted, they go first, then the record.
    const again = await save(linkedTo((await getWorkSession(ORG, s.id, "us", stores))!, task));
    const order: string[] = [];
    const gone = await unlinkTaskSessions(ORG, task.id, stores, {
      parts: async (x) => {
        order.push(us.raw(WORK_SESSIONS, x.id) ? "parts, record there" : "parts, record gone");
        return true;
      },
    });
    expect(order).toEqual(["parts, record there"]);
    expect(gone.removed.map((x) => x.id)).toEqual([again.id]);
    expect(us.raw(WORK_SESSIONS, s.id)).toBeUndefined();
  });

  it("a task's delete keeps going when a region's sessions can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const down = { regionDb: by(failingFirestore(eu, { collections: [WORK_SESSIONS] }), us, asia), controlDb: control };
    expect(await deleteWorkTask(ORG, task.id, "us", aWrite(), down)).toMatchObject({ ok: true, sessions: { removed: 0, unlinked: 0 } });
    expect(await unlinkTaskSessions(ORG, task.id, down)).toMatchObject({ failed: ["eu"] });
    vi.restoreAllMocks();
  });
});

describe("with its organisation", () => {
  it("an erase removes its sessions and notes in every region, and leaves other organisations' alone", async () => {
    const a = await started();
    await addWorkSessionNote(ORG, a.id, "us", { kind: "progress", trigger: null, text: "Gone.", removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: "save_session_note", at: T_SESSION }, (x) => x, stores);
    await started({ keyId: SAM_KEY, brandId: LUMEN_EU, region: "eu", userId: "uid_sam", agentSessionId: agentId(2) });
    const keep = aSession({ keyId: SAM_KEY, organisationId: OTHER_ORG, brandId: "ten_fernhill", region: "eu", agentSessionId: agentId(3) });
    await changeWorkSession(OTHER_ORG, keep.id, "eu", () => keep, stores);
    expect(await eraseOrganisationWork(ORG, NINA, stores)).toMatchObject({ sessions: 2, sessionNotes: 1 });
    expect(us.dump(WORK_SESSIONS)).toEqual([]);
    expect(us.dump(WORK_SESSION_NOTES)).toEqual([]);
    expect(eu.dump(WORK_SESSIONS).map((x) => x.organisationId)).toEqual([OTHER_ORG]);
  });

  it("an erase throws when a region's sessions can't be erased", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await started({ keyId: SAM_KEY, brandId: LUMEN_EU, region: "eu", userId: "uid_sam" });
    const down = { regionDb: by(failingFirestore(eu, { collections: [WORK_SESSIONS] }), us, asia), controlDb: control };
    await expect(eraseOrganisationWork(ORG, NINA, down)).rejects.toThrow(/work_erase_failed:eu/);
    vi.restoreAllMocks();
  });

  it("a brand move takes the sessions made with its keys and their notes, keeping links only to the tasks that moved", async () => {
    const { task: mine } = await createWorkTask(aTask(), aWrite(), stores);
    const { task: whole } = await createWorkTask(aTask({ ref: 2, brandId: null, title: "Whole business" }), aWrite(), stores);
    const s = await save(linkedTo(await started(), mine, whole));
    await addWorkSessionNote(ORG, s.id, "us", { kind: "progress", trigger: null, text: "Moves along.", removed: {}, by: { kind: "coding_agent", id: NINA_KEY }, tool: "save_session_note", at: T_SESSION }, (x) => x, stores);
    const stays = await started({ keyId: SAM_KEY, brandId: LUMEN_EU, region: "eu", userId: "uid_sam", agentSessionId: agentId(2) });
    const r = await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, NINA, stores);
    expect(r).toMatchObject({ tasks: 1, sessions: 1 });
    const moved = await getWorkSession(OTHER_ORG, s.id, "us", stores);
    expect(moved).toMatchObject({ organisationId: OTHER_ORG, taskIds: [mine.id], linkedAny: true });
    expect(moved!.streams.map((x) => x.taskId)).toEqual([mine.id]);
    expect((await listWorkSessionNotes(OTHER_ORG, s.id, "us", stores)).rows).toHaveLength(1);
    expect(await getWorkSession(ORG, stays.id, "eu", stores)).not.toBeNull();
    // Run again: nothing left to move.
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, NINA, stores)).toMatchObject({ sessions: 0 });
  });

  it("a brand move ends a moving session's workstream on a task that stays, so the organisation it leaves has nothing in flight it can't reach", async () => {
    const { task: mine } = await createWorkTask(aTask(), aWrite(), stores);
    const { task: whole } = await createWorkTask(aTask({ ref: 2, brandId: null, title: "Whole business" }), aWrite(), stores);
    const s = await save(linkedTo(await started(), mine, whole));
    await doing(s);
    expect(await inFlight(ORG)).toHaveLength(2);
    await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, NINA, stores, MOVED_AT);
    expect((await findWorkSession(ORG, s.id, stores)).session).toBeNull();
    expect(await inFlight(ORG)).toEqual([]);
    const ended = us.dump(WORK_LOG).filter((x) => x.kind === "entry" && x.sessionId === s.id && x.taskId === whole.id);
    expect(ended.map((x) => [x.organisationId, x.state, x.note])).toEqual([
      [ORG, "doing", "Started in Claude Code"],
      [ORG, "done", "Unlinked from this task"],
    ]);
    // The moved task's workstream went with it and is still the session's, in the organisation it joined.
    expect(await inFlight(OTHER_ORG)).toEqual([{ taskId: mine.id, state: "doing", sessionId: s.id }]);
  });

  it("a brand move keeps a link the old organisation made while the Done rows were written, and ends one to a task that stays", async () => {
    const { task: mine } = await createWorkTask(aTask(), aWrite(), stores);
    const { task: second } = await createWorkTask(aTask({ ref: 2, title: "Second" }), aWrite(), stores);
    const { task: whole } = await createWorkTask(aTask({ ref: 3, brandId: null, title: "Whole business" }), aWrite(), stores);
    const { task: later } = await createWorkTask(aTask({ ref: 4, brandId: null, title: "Later" }), aWrite(), stores);
    const s = await save(linkedTo(await started(), mine, whole));
    await doing(s);
    const arrived = new Set([mine.id, second.id]);
    const ended: string[] = [];
    let calls = 0;
    await repointBrandSessions(us, LUMEN_US, ORG, OTHER_ORG, arrived, async (dropped) => {
      ended.push(...dropped.map((d) => d.stream.taskId));
      if (calls++ > 0) return;
      // Meanwhile an owner of the organisation it leaves links it to a task that moved and to one that stays.
      const r = await changeWorkSession(ORG, s.id, "us", (cur) => cur && linkedTo(cur, mine, whole, second, later), stores);
      expect(r.ok).toBe(true);
    });
    const after = await getWorkSession(OTHER_ORG, s.id, "us", stores);
    expect(after).toMatchObject({ organisationId: OTHER_ORG, taskIds: [mine.id, second.id], linkedAny: true });
    expect(after!.streams.map((x) => x.taskId)).toEqual([mine.id, second.id]);
    // The workstream on the task that stays ends too, though it was linked after the page was read.
    expect(ended).toEqual([whole.id, later.id]);
  });

  it("a brand move takes an Unlink made meanwhile as it is", async () => {
    const { task: mine } = await createWorkTask(aTask(), aWrite(), stores);
    const { task: second } = await createWorkTask(aTask({ ref: 2, title: "Second" }), aWrite(), stores);
    const s = await save(linkedTo(await started(), mine, second));
    await repointBrandSessions(us, LUMEN_US, ORG, OTHER_ORG, new Set([mine.id, second.id]), async () => {
      await changeWorkSession(ORG, s.id, "us", (cur) => cur && linkedTo(cur, mine), stores);
    });
    expect(await getWorkSession(OTHER_ORG, s.id, "us", stores)).toMatchObject({ taskIds: [mine.id] });
  });

  it.each([
    ["in another organisation", { organisationId: "org_ten_third" }],
    ["another brand's", { brandId: "ten_other" }],
  ])("a brand move leaves a session that is %s by the time it gets to it", async (_what, now) => {
    const s = await started();
    us.onBeforeCommit = () => us.collection(WORK_SESSIONS).doc(s.id).update(now) as Promise<void>;
    expect(await repointBrandSessions(us, LUMEN_US, ORG, OTHER_ORG, new Set())).toEqual({ sessions: 0, notes: 0 });
    expect(us.raw(WORK_SESSIONS, s.id)).toMatchObject({ organisationId: ORG, ...now });
  });

  it("a brand move leaves what the brand has in an organisation it isn't leaving", async () => {
    const elsewhere = aSession({ keyId: NINA_KEY, organisationId: "org_ten_third", brandId: LUMEN_US });
    us.seed(WORK_SESSIONS, elsewhere.id, { ...elsewhere });
    us.seed(WORK_SESSION_NOTES, "n1", { ...aNote(elsewhere, { n: 1 }) });
    expect(await repointBrandSessions(us, LUMEN_US, ORG, OTHER_ORG, new Set())).toEqual({ sessions: 0, notes: 0 });
    expect([us.raw(WORK_SESSIONS, elsewhere.id), us.raw(WORK_SESSION_NOTES, "n1")].map((x) => x?.organisationId)).toEqual(["org_ten_third", "org_ten_third"]);
  });

  it("a brand move unlinks a closed session that stays too, and ends nothing of it a second time", async () => {
    const { task: mine } = await createWorkTask(aTask(), aWrite(), stores);
    const sam = linkedTo(await started({ keyId: SAM_KEY, brandId: LUMEN_EU, region: "eu", userId: "uid_sam", agentSessionId: agentId(2) }), mine);
    await save({ ...sam, state: "closed", closed: { by: { kind: "person", id: "uid_sam" }, at: T_SESSION, why: "person" } });
    await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, NINA, stores, MOVED_AT);
    expect(eu.raw(WORK_SESSIONS, sam.id)).toMatchObject({ state: "closed", taskIds: [], streams: [] });
    expect(us.dump(WORK_LOG).filter((x) => x.kind === "entry")).toEqual([]);
  });

  it("a brand move unlinks a session that stays from a task that moved, and its workstream ends before the task's rows move", async () => {
    const { task: mine } = await createWorkTask(aTask(), aWrite(), stores);
    const sam = await save(linkedTo(await started({ keyId: SAM_KEY, brandId: LUMEN_EU, region: "eu", userId: "uid_sam", agentSessionId: agentId(2) }), mine));
    await doing(sam);
    await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, NINA, stores, MOVED_AT);
    expect(await getWorkSession(ORG, sam.id, "eu", stores)).toMatchObject({ organisationId: ORG, taskIds: [], streams: [], linkedAny: false });
    expect(await inFlight(OTHER_ORG)).toEqual([]);
    expect(await inFlight(ORG)).toEqual([]);
    const rows = us.dump(WORK_LOG).filter((x) => x.kind === "entry" && x.sessionId === sam.id);
    expect(rows.map((x) => [x.organisationId, x.state, x.note])).toEqual([
      [OTHER_ORG, "doing", "Started in Claude Code"],
      [OTHER_ORG, "done", "Unlinked from this task"],
    ]);
    // Run again: the session is no longer linked, so no second row.
    await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, NINA, stores, MOVED_AT);
    expect(us.dump(WORK_LOG).filter((x) => x.kind === "entry" && x.sessionId === sam.id)).toHaveLength(2);
  });

  it("a brand move isn't stopped by a session that stays and doesn't read, or by a region that doesn't answer: those keep their links, and it says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { task: mine } = await createWorkTask(aTask(), aWrite(), stores);
    const sams = (region: Region, n: number) => started({ keyId: SAM_KEY, brandId: LUMEN_EU, region, userId: "uid_sam", agentSessionId: agentId(n) }).then((s) => save(linkedTo(s, mine)));
    const [odd, fine, away] = [await sams("eu", 2), await sams("eu", 3), await sams("asia", 4)];
    eu.raw(WORK_SESSIONS, odd.id)!.state = "a state from a newer version";
    const partly = { ...stores, regionDb: by(eu, us, failingFirestore(asia, { collections: [WORK_SESSIONS] })) };
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, NINA, partly, MOVED_AT)).toMatchObject({ tasks: 1 });
    expect([eu.raw(WORK_SESSIONS, odd.id), eu.raw(WORK_SESSIONS, fine.id), asia.raw(WORK_SESSIONS, away.id)].map((s) => s?.taskIds)).toEqual([[mine.id], [], [mine.id]]);
    expect(warn.mock.calls.map(([line]) => line)).toEqual([`[work] ${odd.id} in eu keeps its links to tasks that left ${ORG}:`, `[work] every session in asia keeps its links to tasks that left ${ORG}:`]);
    warn.mockRestore();
  });
});
