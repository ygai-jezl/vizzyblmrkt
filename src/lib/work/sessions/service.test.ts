import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkKey, getWorkSession, listWorkSessionNotes, WORK_LOG, WORK_SESSIONS, type WorkSessionStores } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { setStopped } from "@/lib/tenant/testing/brand";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { addTask, removeTask } from "../service";
import { LUMEN_EU, LUMEN_US, ORG, SAM } from "../testing/fixtures";
import { keyCall } from "../testing/keyCall";
import { agentId, aSession } from "../testing/sessions";
import { makeWorld, PEOPLE, T0, type World } from "../testing/world";
import type { WorkLogRow, WorkTask } from "../types";
import type { KeyToolCall } from "../keyTools";
import { workRuleId } from "../rules/ids";
import { keepRule, offerRule } from "../rules/service";
import { ruleLines, RULES_UNREAD_AGENT } from "../rules/words";
import { workSessionId } from "./ids";
import {
  callSession,
  closeSessionByPerson,
  linkByTool,
  linkSessionByPerson,
  linkSessionByRef,
  markNoTask,
  opensSession,
  readSession,
  removeSession,
  saveSessionNote,
  sessionEvent,
  sessionsOfTask,
  unlinkedSessions,
  unlinkSessionByPerson,
  withSession,
} from "./service";
import type { HookEvent, WorkSession } from "./types";

// Coding sessions through the hook and the people who see them (K's Work slice, decisions S1 to
// S17), on a made up world (src/lib/work/testing/world.ts): Lumen, owned by Nina, with Lumen Notes
// in the United States (a repo selected) and Lumen Europe; Sam a member of Lumen Notes; Leo an
// admin of Lumen Europe. Keys are made by the code, never written out whole.

let w: World;
let notes: WorkTask;
let europe: WorkTask;
let nina: KeyToolCall;

function value<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}

const start = (over: Partial<Extract<HookEvent, { event: "start" }>> = {}): HookEvent => ({ v: 1, event: "start", agentSessionId: agentId(1), source: "startup", where: "local", ...over });
const end = (n = 1): HookEvent => ({ v: 1, event: "end", agentSessionId: agentId(n), reason: "prompt_input_exit" });
const db = (w_: World) => w_.deps as WorkSessionStores;
const rows = (): WorkLogRow[] => [...w.us.dump(WORK_LOG), ...w.eu.dump(WORK_LOG)] as unknown as WorkLogRow[];
const streamRows = () => rows().filter((r) => r.kind === "entry" && r.sessionId);

async function startedSession(call: KeyToolCall, over: Partial<Extract<HookEvent, { event: "start" }>> = {}): Promise<WorkSession> {
  const r = await sessionEvent(call, start(over));
  if (!r.ok) throw new Error(r.error);
  const s = await getWorkSession(ORG, r.value.session, call.brand.region, db(w));
  if (!s) throw new Error("no session");
  return s;
}

beforeEach(async () => {
  __resetRateLimitState();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  const owner = await w.scope(PEOPLE.nina);
  notes = value(await addTask(owner, { title: "Export notes as Markdown", brandId: LUMEN_US, stage: "build" }, w.deps)).task.task;
  europe = value(await addTask(owner, { title: "Berlin pricing page", brandId: LUMEN_EU, stage: "market" }, w.deps)).task.task;
  nina = await keyCall(w, PEOPLE.nina);
});
afterEach(() => vi.unstubAllEnvs());

describe("the hook's start", () => {
  it("makes a session once, and a resume finds the same record", async () => {
    const first = await sessionEvent(nina, start({ repo: { provider: "github", name: "Lumen-Example/notes-app" }, folder: "notes-app" }));
    expect(first).toMatchObject({ ok: true, status: 201 });
    if (!first.ok) throw new Error("refused");
    expect(first.value.session).toBe(workSessionId(nina.key.id, agentId(1)));
    expect(first.value.context).toContain("not linked to a task yet");
    expect(first.value.transcript).toMatchObject({ on: false });
    const again = await sessionEvent(nina, start({ source: "resume" }));
    expect(again).toMatchObject({ ok: true, status: 200, value: { session: first.value.session } });
    expect(w.us.dump(WORK_SESSIONS)).toHaveLength(1);
    // A clear or a fork has a new id, so it starts another.
    expect(await sessionEvent(nina, start({ agentSessionId: agentId(2), source: "clear" }))).toMatchObject({ ok: true, status: 201 });
  });

  it("links by a branch that names a task the person sees, and by nothing else", async () => {
    const s = await startedSession(nina, { branch: `feat/work-${notes.ref}-export-notes` });
    expect(s).toMatchObject({ taskIds: [notes.id], linked: { how: "branch" }, linkedAny: true });
    const r = await sessionEvent(nina, start({ source: "resume", branch: `feat/work-${notes.ref}-export-notes` }));
    if (!r.ok) throw new Error("refused");
    expect(r.value.task).toEqual({ ref: notes.ref, title: notes.title });
    expect(r.value.context).toContain(`for Work task ${notes.ref}, Export notes as Markdown (from the branch feat/work-${notes.ref}-export-notes).`);
    expect(r.value.facts).toContain(`on Work task ${notes.ref} Export notes as Markdown, branch feat/work-${notes.ref}-export-notes`);
    // fix/issue-12 names nothing.
    expect(await startedSession(nina, { agentSessionId: agentId(2), branch: `fix/issue-${notes.ref}` })).toMatchObject({ taskIds: [], linkedAny: false });
    // Sam, a member of Lumen Notes, doesn't see Lumen Europe's tasks, so his branch can't link one.
    const sam = await keyCall(w, PEOPLE.sam);
    expect(await startedSession(sam, { agentSessionId: agentId(3), branch: `feat/work-${europe.ref}-pricing` })).toMatchObject({ taskIds: [] });
  });

  it("gives the rules the brand keeps as a chat starts, resumes or compacts, and none with the switch off (WORK_RULES_ENABLED)", async () => {
    const owner = await w.scope(PEOPLE.nina);
    const words = "Write plans on a page.";
    const id = workRuleId(LUMEN_US, words);
    await offerRule(nina.scope, { words, acts: false }, w.deps);
    const rev = () => (w.us.raw("work_rules", id) as { updatedAt: string }).updatedAt;
    const context = async (source: "startup" | "resume" | "compact") => {
      const r = await sessionEvent(nina, start({ source }));
      if (!r.ok) throw new Error(r.error);
      return r.value.context;
    };
    vi.stubEnv("WORK_RULES_ENABLED", "true");
    const none = await context("startup");
    expect(none).not.toMatch(/rule/i);
    value(await keepRule(owner, id, { rev: rev(), confirm: false }, w.deps));
    for (const source of ["resume", "compact"] as const) expect(await context(source)).toBe(`${none}\n${ruleLines([words])}`);
    // Another brand's key never gets them.
    const eu = await sessionEvent(await keyCall(w, PEOPLE.ninaEu), start({ agentSessionId: agentId(9) }));
    expect(eu.ok && eu.value.context).not.toMatch(/rule/i);
    // Unread is said, never taken for none.
    const broken = { ...nina, deps: { ...nina.deps, regionDb: () => failingFirestore(w.us, { collections: ["work_rules"] }) } };
    const unread = await sessionEvent(broken, start({ source: "resume" }));
    expect(unread.ok && unread.value.context).toBe(`${none}\n${RULES_UNREAD_AGENT}`);
    vi.stubEnv("WORK_RULES_ENABLED", "");
    expect(await context("resume")).toBe(none);
  });

  it("links on a later Stop when the branch is made after the chat started", async () => {
    const s = await startedSession(nina);
    expect((await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(1), turns: 3, branch: `feat/work-${notes.ref}-x`, commits: [{ sha: "abc1234", subject: "Add the export" }] })).ok).toBe(true);
    expect(await getWorkSession(ORG, s.id, "us", db(w))).toMatchObject({ taskIds: [notes.id], turns: 3, commits: { n: 1 } });
  });

  it("records nothing past 12 sessions active at once a key, 30 a day a key, or 300 a day an organisation", async () => {
    for (let i = 1; i <= 12; i++) expect((await sessionEvent(nina, start({ agentSessionId: agentId(i) }))).ok).toBe(true);
    expect(await sessionEvent(nina, start({ agentSessionId: agentId(13) }))).toMatchObject({ ok: false, status: 429, error: "sessions_at_once" });
    // A resume of one already kept isn't a new session.
    expect((await sessionEvent(nina, start({ agentSessionId: agentId(3), source: "resume" }))).ok).toBe(true);

    const busy = await keyCall(w, PEOPLE.nina, { key: { today: { day: "2026-11-26", logs: 0, suggestions: 0, drafts: 0, plans: 0, sessions: 30, notes: 0 } } });
    expect(await sessionEvent(busy, start({ agentSessionId: agentId(40) }))).toMatchObject({ ok: false, error: "sessions_full_key" });

    for (let i = 0; i < 300; i++) w.eu.seed(WORK_SESSIONS, workSessionId(`wk_${"someoneelse".padEnd(20, "a")}`, agentId(100 + i)), { organisationId: ORG, startDay: "2026-11-26" });
    const fresh = await keyCall(w, PEOPLE.nina);
    expect(await sessionEvent(fresh, start({ agentSessionId: agentId(50) }))).toMatchObject({ ok: false, error: "sessions_full_organisation" });
  });

  it("counts a compaction on a session full of notes, without keeping its summary", async () => {
    const s = await startedSession(nina);
    w.us.seed(WORK_SESSIONS, s.id, { ...w.us.raw(WORK_SESSIONS, s.id), notes: { n: 200, lastAt: null, closingId: null, summaryId: null } });
    expect(await sessionEvent(nina, { v: 1, event: "compact", agentSessionId: agentId(1), trigger: "manual", summary: "One more summary." })).toMatchObject({ ok: true, status: 200 });
    expect(await getWorkSession(ORG, s.id, "us", db(w))).toMatchObject({ compactions: 1, notes: { n: 200 } });
  });

  it("answers an event for a chat with no record yet that it has none", async () => {
    expect(await sessionEvent(nina, end(9))).toMatchObject({ ok: false, status: 404, error: "session_not_started" });
  });

  it("finds the chat active now however many old chats were left active, and counts only those for the 12 at once", async () => {
    // 50 chats from earlier weeks whose end never reached Work, with ids that sort before the new one's.
    for (let i = 0; i < 50; i++) {
      const id = `ws_${"2".repeat(17)}${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}a`;
      const { id: _id, ...doc } = aSession({ keyId: nina.key.id, id, agentSessionId: agentId(500 + i), lastAt: "2026-11-01T09:00:00.000Z", lastDay: "2026-11-01", updatedAt: "2026-11-01T09:00:00.000Z" });
      w.us.seed(WORK_SESSIONS, id, doc as unknown as Record<string, unknown>);
    }
    const s = await startedSession(nina);
    expect(await callSession(nina, null)).toEqual({ ok: true, session: expect.objectContaining({ id: s.id }), ambiguous: false });
  });

  it("finds an Antigravity conversation its hook paused at the last stop, for 2 hours, and never a Claude Code chat that ended", async () => {
    // Antigravity runs no hook when its person writes again, so its hook ends the session at each stop (website builder slice 4).
    const ag = await keyCall(w, PEOPLE.nina, { key: { app: "antigravity", permissions: ["work", "sites"] } });
    const s = await startedSession(ag);
    expect((await sessionEvent(ag, end(1))).ok).toBe(true);
    expect(await callSession(ag, null)).toEqual({ ok: true, session: expect.objectContaining({ id: s.id, state: "paused" }), ambiguous: false });
    // A Claude Code chat that ended is no call's session.
    await startedSession(nina, { agentSessionId: agentId(2) });
    expect((await sessionEvent(nina, end(2))).ok).toBe(true);
    expect(await callSession(nina, null)).toEqual({ ok: true, session: null, ambiguous: false });
    // Two Antigravity conversations at once: the call names its own.
    await startedSession(ag, { agentSessionId: agentId(3) });
    expect(await callSession(ag, null)).toEqual({ ok: true, session: null, ambiguous: true });
    // Past 2 hours, the paused one is no call's session.
    w.at("2026-11-26T11:30:00.000Z");
    expect((await sessionEvent(ag, { v: 1, event: "stop", agentSessionId: agentId(3), turns: 1 })).ok).toBe(true);
    expect(await callSession(ag, null)).toEqual({ ok: true, session: expect.objectContaining({ agentSessionId: agentId(3) }), ambiguous: false });
  });

  it("removes from a start's title and a stop's commit subjects what the hook missed, and tells the key's person", async () => {
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    const mail = ["sam", "lumen.local"].join("@");
    const token = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
    const s = await startedSession(nina, { title: `Reply to ${mail} about the export` });
    expect(s.title).not.toContain(mail);
    expect(s.title).toContain("[removed:");
    expect((await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(1), turns: 1, commits: [{ sha: "abc1234", subject: `Use ${token} for the deploy` }] })).ok).toBe(true);
    const after = await getWorkSession(ORG, s.id, "us", db(w));
    expect(after!.commits.list[0]!.subject).not.toContain(token);
    expect((await getWorkKey(nina.key.id, w.control))!.hook).toMatchObject({ alert: "caught" });
  });

  it("never keeps an email address in a start's folder or branch, or a stop's branch", async () => {
    const mail = ["tom.baker", "hearth.local"].join("@");
    // A synced drive's folder, as the hook sees it, and a branch named for a person.
    const s = await startedSession(nina, { title: "Order cut-off", folder: `GoogleDrive-${mail}`, branch: `${mail}/work-${notes.ref}-cutoff` });
    expect(JSON.stringify(s)).not.toContain(mail);
    expect(s.folder).toBe("[removed: email address]");
    // A branch the scan changed no longer fits a branch's shape, so the session keeps none.
    expect(s.branch).toBeNull();
    expect((await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(1), turns: 1, branch: `fix/${mail}` })).ok).toBe(true);
    const after = await getWorkSession(ORG, s.id, "us", db(w));
    expect(JSON.stringify(after)).not.toContain(mail);
    // Plain names are kept as sent.
    const plain = await startedSession(nina, { agentSessionId: agentId(2), folder: "orders-site", branch: `feat/work-${notes.ref}-export` });
    expect(plain).toMatchObject({ folder: "orders-site", branch: `feat/work-${notes.ref}-export` });
  });
});

describe("the chat's name (WORK_SESSION_TITLES_ENABLED)", () => {
  const stop = (over: Partial<Extract<HookEvent, { event: "stop" }>> = {}): HookEvent => ({ v: 1, event: "stop", agentSessionId: agentId(1), turns: 1, ...over });
  const titleOf = async (id: string) => (await getWorkSession(ORG, id, "us", db(w)))!.title;

  it("keeps the name a stop sends, in place of the one before, and keeps it through a stop with none", async () => {
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    const s = await startedSession(nina, { source: "resume", title: "Export notes" });
    expect(s.title).toBe("Export notes");
    expect((await sessionEvent(nina, stop({ title: "Export notes as Markdown" }))).ok).toBe(true);
    expect(await titleOf(s.id)).toBe("Export notes as Markdown");
    expect((await sessionEvent(nina, stop({ turns: 2 }))).ok).toBe(true);
    expect(await titleOf(s.id)).toBe("Export notes as Markdown");
    // A resume's start without a name leaves the one kept.
    expect((await sessionEvent(nina, start({ source: "resume" }))).ok).toBe(true);
    expect(await titleOf(s.id)).toBe("Export notes as Markdown");
  });

  it("removes from a stop's name what the hook missed, and tells the key's person", async () => {
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    const mail = ["sam", "lumen.local"].join("@");
    const s = await startedSession(nina);
    expect(s.title).toBeNull();
    expect((await getWorkKey(nina.key.id, w.control))!.hook?.alert ?? null).toBeNull();
    expect((await sessionEvent(nina, stop({ title: `Reply to ${mail} about the export` }))).ok).toBe(true);
    const title = await titleOf(s.id);
    expect(title).not.toContain(mail);
    expect(title).toBe("Reply to [removed: email address] about the export");
    expect((await getWorkKey(nina.key.id, w.control))!.hook).toMatchObject({ alert: "caught" });
  });

  it("keeps no name, from a start or a stop, while the switch is off, and scans none", async () => {
    const mail = ["sam", "lumen.local"].join("@");
    const s = await startedSession(nina, { source: "resume", title: `Reply to ${mail}` });
    expect(s.title).toBeNull();
    expect((await sessionEvent(nina, stop({ title: `Export notes for ${mail}` }))).ok).toBe(true);
    expect(await titleOf(s.id)).toBeNull();
    expect((await getWorkKey(nina.key.id, w.control))!.hook?.alert ?? null).toBeNull();
    // Switched on later, the next name is kept.
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    expect((await sessionEvent(nina, stop({ title: "Export notes" }))).ok).toBe(true);
    expect(await titleOf(s.id)).toBe("Export notes");
  });
});

describe("what the chat is doing now (WORK_SESSION_STATUS_ENABLED)", () => {
  const status = (st: "working" | "waiting" | "needs_you" | "failed", why?: "idle" | "permission" | "question"): HookEvent => ({ v: 1, event: "status", agentSessionId: agentId(1), status: st, ...(why ? { why } : {}) });
  const stored = async (id: string) => getWorkSession(ORG, id, "us", db(w));

  it("keeps a status event's kind, why and time, with last active, and a stop's waiting", async () => {
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "true");
    const s = await startedSession(nina);
    expect(s.activity).toBeUndefined();
    w.at("2026-11-26T09:05:00.000Z");
    expect(await sessionEvent(nina, status("needs_you", "permission"))).toMatchObject({ ok: true, status: 200, value: { session: s.id } });
    expect(await stored(s.id)).toMatchObject({ lastAt: "2026-11-26T09:05:00.000Z", activity: { status: "needs_you", why: "permission", at: "2026-11-26T09:05:00.000Z" } });
    w.at("2026-11-26T09:06:00.000Z");
    expect((await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(1), turns: 1, status: "waiting" })).ok).toBe(true);
    expect((await stored(s.id))!.activity).toEqual({ status: "waiting", why: null, at: "2026-11-26T09:06:00.000Z" });
    // A stop without one leaves it.
    expect((await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(1), turns: 2 })).ok).toBe(true);
    expect((await stored(s.id))!.activity).toMatchObject({ status: "waiting" });
  });

  it("clears it on a start or a resume, and keeps it through a compaction's start", async () => {
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "true");
    const s = await startedSession(nina);
    await sessionEvent(nina, status("working"));
    expect((await sessionEvent(nina, start({ source: "compact" }))).ok).toBe(true);
    expect((await stored(s.id))!.activity).toMatchObject({ status: "working" });
    expect((await sessionEvent(nina, start({ source: "resume" }))).ok).toBe(true);
    expect((await stored(s.id))!.activity).toBeNull();
  });

  it("takes a status and drops it while the switch is off, and answers a chat it never started that it has none", async () => {
    const s = await startedSession(nina);
    const before = await stored(s.id);
    w.at("2026-11-26T09:05:00.000Z");
    expect(await sessionEvent(nina, status("working"))).toMatchObject({ ok: true, status: 200, value: { session: s.id } });
    expect((await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(1), turns: 1, status: "waiting" })).ok).toBe(true);
    const after = await stored(s.id);
    expect(after!.activity).toBeUndefined();
    expect(after!.lastAt).not.toBe(before!.lastAt);
    expect(await sessionEvent(nina, { v: 1, event: "status", agentSessionId: agentId(9), status: "working" })).toMatchObject({ ok: false, status: 404, error: "session_not_started" });
  });

  it("reads a session kept before statuses, with no activity at all", async () => {
    const s = await startedSession(nina);
    const raw = w.us.raw(WORK_SESSIONS, s.id) as Record<string, unknown>;
    expect(raw).not.toHaveProperty("activity");
    expect(await stored(s.id)).toMatchObject({ id: s.id, state: "active" });
  });
});

describe("Today", () => {
  it("a linked session is Doing, Waiting when it ends, Doing again on resume, and Done on its closing note", async () => {
    const s = await startedSession(nina, { branch: `feat/work-${notes.ref}-export-notes` });
    await sessionEvent(nina, end());
    await sessionEvent(nina, start({ source: "resume" }));
    value(await saveSessionNote(nina, (await getWorkSession(ORG, s.id, "us", db(w)))!, { kind: "closing", text: "Done: the export. Left: images. Next: the zip." }));
    const mine = streamRows().filter((r) => r.kind === "entry" && r.sessionId === s.id);
    expect(mine.map((r) => (r.kind === "entry" ? [r.state, r.note] : []))).toEqual([
      ["doing", "Started in Claude Code"],
      ["waiting", "Paused"],
      ["doing", "Started in Claude Code"],
      ["done", "Closed"],
    ]);
    for (const r of mine) expect(r).toMatchObject({ workstream: `#${notes.ref} Export notes as Markdown`, taskId: notes.id, source: { who: { kind: "coding_agent", id: nina.key.id }, session: s.id } });
    expect(await getWorkSession(ORG, s.id, "us", db(w))).toMatchObject({ state: "closed", closed: { why: "closing_note" } });
  });

  it("names a second session open on the same task , session 2, so closing one never ends the other", async () => {
    await startedSession(nina, { branch: `feat/work-${notes.ref}-a` });
    const two = await startedSession(nina, { agentSessionId: agentId(2), branch: `feat/work-${notes.ref}-b` });
    expect(two.streams[0]!.workstream).toBe(`#${notes.ref} Export notes as Markdown, session 2`);
  });

  it("a United States session linked to a Europe task keeps none of its words: the workstream is its ref and region", async () => {
    const s = await startedSession(nina);
    expect(s.region).toBe("us");
    value(await linkSessionByRef(nina.scope, s, europe.ref, "link_session", w.deps, "link_session"));
    const stored = w.us.dump(WORK_SESSIONS) as unknown as WorkSession[];
    expect(stored[0]!.streams).toEqual([{ taskId: europe.id, brandId: LUMEN_EU, region: "eu", workstream: `#${europe.ref}, in Europe` }]);
    expect(JSON.stringify(w.us.dump(WORK_SESSIONS))).not.toContain("Berlin");
    // Its Doing row is kept beside the task, in Europe, under the same name.
    const ofSession = (list: WorkLogRow[]) => list.filter((r) => r.kind === "entry" && r.sessionId === s.id);
    expect(ofSession(streamRows())).toEqual([expect.objectContaining({ region: "eu", workstream: `#${europe.ref}, in Europe`, state: "doing" })]);
    expect(ofSession(w.us.dump(WORK_LOG) as unknown as WorkLogRow[])).toEqual([]);
  });

  it("an unlinked session writes no row, shows under Not linked to a task yet, and no row holds a summary's words", async () => {
    const s = await startedSession(nina);
    await sessionEvent(nina, { v: 1, event: "compact", agentSessionId: agentId(1), trigger: "auto", summary: "SECRET-LOOKING SUMMARY WORDS about the export." });
    await sessionEvent(nina, end());
    expect(streamRows()).toEqual([]);
    expect((await unlinkedSessions(nina.scope, w.deps)).map((f) => f.session.id)).toEqual([s.id]);
    expect(JSON.stringify(rows())).not.toContain("SUMMARY WORDS");
    const kept = await getWorkSession(ORG, s.id, "us", db(w));
    expect(kept).toMatchObject({ compactions: 1, state: "paused", notes: { n: 1 } });
    expect((await listWorkSessionNotes(ORG, s.id, "us", db(w))).rows[0]).toMatchObject({ kind: "compaction", trigger: "auto", tool: "work_hook" });
    // Once linked it leaves the list.
    value(await linkSessionByPerson(await w.scope(PEOPLE.nina), s.id, notes.ref, w.deps));
    expect(await unlinkedSessions(nina.scope, w.deps)).toEqual([]);
  });

  it("link_session none marks a session as not task work, so it stops asking, and a linked one can't be marked", async () => {
    const s = await startedSession(nina);
    expect(value(await markNoTask(nina.scope, s, w.deps)).session).toMatchObject({ noTask: { by: { kind: "coding_agent" } }, linkedAny: true });
    expect(await unlinkedSessions(nina.scope, w.deps)).toEqual([]);
    const r = await sessionEvent(nina, start({ source: "resume" }));
    if (!r.ok) throw new Error("refused");
    expect(r.value.context).toContain("marked as not task work");
    const linked = await startedSession(nina, { agentSessionId: agentId(2), branch: `feat/work-${notes.ref}-x` });
    expect(await markNoTask(nina.scope, linked, w.deps)).toMatchObject({ ok: false, error: "session_linked" });
  });

  it("refuses an 11th task, and a task the person can't see", async () => {
    const owner = await w.scope(PEOPLE.nina);
    const s = await startedSession(nina);
    for (let i = 0; i < 10; i++) {
      const t = value(await addTask(owner, { title: `Task ${i}`, brandId: LUMEN_US, stage: "build" }, w.deps)).task.task;
      value(await linkSessionByRef(nina.scope, (await getWorkSession(ORG, s.id, "us", db(w)))!, t.ref, "link_session", w.deps, "link_session"));
    }
    expect(await linkSessionByRef(nina.scope, (await getWorkSession(ORG, s.id, "us", db(w)))!, notes.ref, "link_session", w.deps, "link_session")).toMatchObject({ ok: false, error: "session_tasks_full" });
    const sam = await keyCall(w, PEOPLE.sam);
    const his = await startedSession(sam, { agentSessionId: agentId(5) });
    expect(await linkSessionByRef(sam.scope, his, europe.ref, "link_session", w.deps, "link_session")).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("who sees a session", () => {
  it("the task's viewers see a linked one; an unlinked one only its person, its key brand's admins and the owners", async () => {
    const linked = await startedSession(nina, { branch: `feat/work-${notes.ref}-x` });
    const loose = await startedSession(nina, { agentSessionId: agentId(2) });
    const sam = await w.scope(PEOPLE.sam);
    const leo = await w.scope(PEOPLE.leo);
    expect(await readSession(sam, linked.id, w.deps)).toMatchObject({ facts: { session: { id: linked.id } }, can: { openTranscript: false, remove: false } });
    expect(await readSession(sam, loose.id, w.deps)).toBeNull();
    // Leo is an admin of Lumen Europe, not of the brand the key was made in.
    expect(opensSession(leo, loose)).toBe(false);
    expect(opensSession(await w.scope(PEOPLE.nina), loose)).toBe(true);
    expect((await sessionsOfTask(sam, notes, w.deps)).sessions.map((f) => f.session.id)).toEqual([linked.id]);
  });

  it("a member's key opens only its own person's sessions, and a brand's admin opens the brand's keys' sessions", async () => {
    const samKey = await keyCall(w, PEOPLE.sam);
    const his = await startedSession(samKey, { agentSessionId: agentId(7) });
    const ninas = await startedSession(nina, { agentSessionId: agentId(8) });
    expect(opensSession(samKey.scope, his)).toBe(true);
    expect(opensSession(samKey.scope, ninas)).toBe(false);
    // Nina's in Lumen Notes as an admin (and she owns Lumen).
    expect(opensSession(await w.scope(PEOPLE.nina), his)).toBe(true);
  });
});

describe("what people do", () => {
  it("Remove deletes the record and its notes, writes a change row with no words, and ends its workstream", async () => {
    const s = await startedSession(nina, { branch: `feat/work-${notes.ref}-x` });
    value(await saveSessionNote(nina, s, { kind: "progress", text: "A note with words in it." }));
    // Sam sees it on the task, but only its person, its brand's admins and the owners remove it.
    expect(await removeSession(await w.scope(PEOPLE.sam), s.id, w.deps)).toMatchObject({ ok: false, error: "session_remove_forbidden" });
    expect(await removeSession(nina.scope, s.id, w.deps)).toMatchObject({ ok: false, error: "agent_not_allowed" });
    value(await removeSession(await w.scope(PEOPLE.nina), s.id, w.deps));
    expect(await getWorkSession(ORG, s.id, "us", db(w))).toBeNull();
    expect((await listWorkSessionNotes(ORG, s.id, "us", db(w))).rows).toEqual([]);
    const change = rows().filter((r) => r.kind === "change" && r.field === "sessions");
    expect(change.map((r) => (r.kind === "change" ? [r.before, r.after] : []))).toEqual([
      [null, { session: s.id }],
      [{ session: s.id }, { session: s.id, removed: true }],
    ]);
    expect(JSON.stringify(change)).not.toContain("words in it");
    expect(streamRows().at(-1)).toMatchObject({ state: "done", note: "Removed" });
  });

  it("a person's Unlink stays: neither the branch on the next Stop or start nor a write tool links the session again", async () => {
    const s = await startedSession(nina, { branch: `feat/work-${notes.ref}-export` });
    expect(s).toMatchObject({ taskIds: [notes.id], linked: { how: "branch" } });
    value(await unlinkSessionByPerson(await w.scope(PEOPLE.nina), s.id, notes.ref, w.deps));
    expect((await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(1), turns: 2, branch: `feat/work-${notes.ref}-export` })).ok).toBe(true);
    expect((await sessionEvent(nina, start({ source: "resume", branch: `feat/work-${notes.ref}-export` }))).ok).toBe(true);
    const fresh = (await getWorkSession(ORG, s.id, "us", db(w)))!;
    expect(fresh.taskIds).toEqual([]);
    await linkByTool(withSession(nina.scope, s.id), fresh, notes.ref, "add_log_entry", w.deps);
    expect((await getWorkSession(ORG, s.id, "us", db(w)))!.taskIds).toEqual([]);
    // A person links it again when they choose.
    expect(value(await linkSessionByPerson(await w.scope(PEOPLE.nina), s.id, notes.ref, w.deps))).toEqual({ outcome: "linked", ref: notes.ref });
  });

  it("a person links on Today, unlinks on the task and closes, each a change row or a Done row", async () => {
    const s = await startedSession(nina);
    const owner = await w.scope(PEOPLE.nina);
    expect(value(await linkSessionByPerson(owner, s.id, notes.ref, w.deps))).toEqual({ outcome: "linked", ref: notes.ref });
    expect(value(await linkSessionByPerson(owner, s.id, notes.ref, w.deps))).toEqual({ outcome: "linked_already", ref: notes.ref });
    expect(await getWorkSession(ORG, s.id, "us", db(w))).toMatchObject({ linked: { how: "person", by: { kind: "person", id: PEOPLE.nina.userId } } });
    value(await unlinkSessionByPerson(owner, s.id, notes.ref, w.deps));
    expect(await unlinkSessionByPerson(owner, s.id, notes.ref, w.deps)).toMatchObject({ ok: false, error: "session_not_linked" });
    value(await closeSessionByPerson(owner, s.id, w.deps));
    expect(await closeSessionByPerson(owner, s.id, w.deps)).toMatchObject({ ok: false, error: "session_closed" });
    expect(streamRows().map((r) => (r.kind === "entry" ? [r.state, r.note, r.source.who.kind] : []))).toEqual([
      ["doing", "Started in Claude Code", "person"],
      ["done", "Unlinked from this task", "person"],
    ]);
  });

  it("deleting a task removes a session linked only to it", async () => {
    const s = await startedSession(nina, { branch: `feat/work-${notes.ref}-x` });
    value(await removeTask(await w.scope(PEOPLE.nina), notes.ref, w.deps));
    expect(await getWorkSession(ORG, s.id, "us", db(w))).toBeNull();
    expect(streamRows().at(-1)).toMatchObject({ state: "done", note: "The task was deleted", sessionId: s.id });
  });

  it("a brand move keeps who sees each session right", async () => {
    const s = await startedSession(nina, { agentSessionId: agentId(9) });
    expect(opensSession(await w.scope(PEOPLE.nina), s)).toBe(true);
    // Moved under another organisation, the old owners' scope no longer opens it.
    expect(opensSession(await w.scope(PEOPLE.nina), { ...s, organisationId: "org_elsewhere" })).toBe(false);
  });

  it("an owner opens none of a stopped brand's sessions, their own included, until it is started again", async () => {
    const s = aSession({ keyId: `wk_${"leosdesk".padEnd(20, "a")}`, brandId: LUMEN_EU, region: "eu", userId: PEOPLE.leo.userId! });
    const ninas = { ...s, userId: PEOPLE.nina.userId! };
    const opens = async () => [opensSession(await w.scope(PEOPLE.nina), s), opensSession(await w.scope(PEOPLE.nina), ninas)];
    expect(await opens()).toEqual([true, true]);
    setStopped(w.control, LUMEN_EU, true);
    expect(await opens()).toEqual([false, false]);
    // The brand she is in keeps its own.
    expect(opensSession(await w.scope(PEOPLE.nina), { ...ninas, brandId: LUMEN_US })).toBe(true);
    setStopped(w.control, LUMEN_EU, false);
    expect(await opens()).toEqual([true, true]);
  });
});
