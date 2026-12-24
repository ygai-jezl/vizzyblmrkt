import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkSession, listTaskLog, type WorkSessionStores } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { checkedEvidence } from "./agentApi";
import { inputSchemaOf, KEY_TOOLS, runKeyTool, withSessionArg, type KeyToolAnswer, type KeyToolCall } from "./keyTools";
import { KEY_CALL_MESSAGES } from "./keys/words";
import type { WorkResult } from "./result";
import { addTask } from "./service";
import { workSessionNoteId } from "./sessions/ids";
import { removeSessionNoteText, sessionEvent } from "./sessions/service";
import { WORK_SESSION_LIMITS } from "./sessions/types";
import { SESSION_AGENT_LINES } from "./sessions/view";
import { LUMEN_US, ORG, SAM } from "./testing/fixtures";
import { keyCall } from "./testing/keyCall";
import { agentId } from "./testing/sessions";
import { makeWorld, PEOPLE, REPO, T0, type World } from "./testing/world";
import type { WorkTask } from "./types";
import { WORK_MESSAGES } from "./words";

// Coding sessions in a key's tools (K's Work slice, decisions S4, S5 and S16): the session every
// tool takes, link_session, save_session_note and get_session, and get_task's sessions. Made up
// Lumen (src/lib/work/testing/world.ts); keys are made by the code, never written out whole.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let t: WorkTask;
let call: KeyToolCall;

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}
function ok(r: KeyToolAnswer | null): Body {
  if (!r) throw new Error("no such tool");
  if (!r.ok) throw new Error(`refused: ${r.error}: ${r.message} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const run = (c: KeyToolCall, name: string, args: Record<string, unknown> = {}) => runKeyTool(c, name, args);
const stores = () => w.deps as WorkSessionStores;

async function begin(c: KeyToolCall, n: number, branch?: string): Promise<string> {
  const r = await sessionEvent(c, { v: 1, event: "start", agentSessionId: agentId(n), source: "startup", where: "local", ...(branch ? { branch } : {}) });
  if (!r.ok) throw new Error(r.error);
  return r.value.session;
}

beforeEach(async () => {
  __resetRateLimitState();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  t = value(await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US, stage: "build" }, w.deps)).task.task;
  call = await keyCall(w, PEOPLE.nina);
});
afterEach(() => vi.unstubAllEnvs());

describe("the session every tool takes", () => {
  it("is in every tool's schema for MCP, but not in the tool's own arguments REST reads", () => {
    for (const x of KEY_TOOLS) {
      expect(Object.keys((inputSchemaOf(x).properties ?? {}) as object), x.name).not.toContain("session");
      expect((withSessionArg(inputSchemaOf(x)).properties as Body).session, x.name).toMatchObject({ type: "string", pattern: "^ws_[a-z2-7]{20}$" });
    }
  });

  it("lands a write on the session it names, and that first write about a task links it", async () => {
    const a = await begin(call, 1);
    await begin(call, 2);
    const b = ok(await run(call, "add_log_entry", { workstream: "Export", ref: t.ref, session: a }));
    expect(b.sessionNotice).toBeUndefined();
    const { rows } = await listTaskLog(ORG, "us", t.id, { kind: "entry" }, w.deps);
    expect(rows.find((r) => r.kind === "entry" && r.workstream === "Export")).toMatchObject({ source: { who: { kind: "coding_agent", id: call.key.id }, tool: "add_log_entry", session: a } });
    expect(await getWorkSession(ORG, a, "us", stores())).toMatchObject({ taskIds: [t.id], linked: { how: "tool" } });
  });

  it("without one, lands on the key's only active session; with two active, on none, and says to pass it", async () => {
    const only = await begin(call, 1);
    ok(await run(call, "add_log_entry", { workstream: "One" }));
    const logged = (name: string) => (w.us.dump("work_log") as Body[]).find((r) => r.workstream === name)!;
    expect(logged("One").source.session).toBe(only);
    await begin(call, 2);
    const b = ok(await run(call, "add_log_entry", { workstream: "Two" }));
    expect(b.sessionNotice).toBe(SESSION_AGENT_LINES.passSession);
    expect(logged("Two").source.session).toBeNull();
    // A read never asks.
    expect(ok(await run(call, "list_tasks")).sessionNotice).toBeUndefined();
  });

  it("refuses a session that isn't this key's, and one that isn't a session's id", async () => {
    const other = await keyCall(w, PEOPLE.nina);
    const theirs = await begin(other, 3);
    expect(await run(call, "whoami", { session: theirs })).toMatchObject({ ok: false, status: 404, error: "session_unknown", message: KEY_CALL_MESSAGES.session_unknown });
    expect(await run(call, "whoami", { session: "ms_0123" })).toMatchObject({ ok: false, status: 400, error: "invalid_input" });
    // An empty one reads as none.
    expect(ok(await run(call, "whoami", { session: "" })).sessions.session).toBe(SESSION_AGENT_LINES.quietCall);
  });
});

// Work task 63: which chat a call is when it names none, and a session the hook added for another key.
describe("with Work's signals on, several chats open", () => {
  const status = async (c: KeyToolCall, n: number, st: "working" | "waiting" | "needs_you" | "failed") => {
    const r = await sessionEvent(c, { v: 1, event: "status", agentSessionId: agentId(n), status: st });
    if (!r.ok) throw new Error(r.error);
  };
  const sessionOf = (name: string) => (w.us.dump("work_log") as Body[]).find((r) => r.workstream === name)!.source.session;
  const log = async (name: string, over: Record<string, unknown> = {}) => ok(await run(call, "add_log_entry", { workstream: name, ...over }));

  beforeEach(() => {
    vi.stubEnv("WORK_SIGNALS_ENABLED", "true");
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "true");
  });

  it("takes the one chat working as the call's and says so, and links nothing on a guess", async () => {
    const a = await begin(call, 1);
    const b = await begin(call, 2);
    await status(call, 1, "working");
    await status(call, 2, "waiting");
    expect((await log("Export", { ref: t.ref })).sessionNotice).toBe(SESSION_AGENT_LINES.guessed(a));
    expect(sessionOf("Export")).toBe(a);
    // A chat at rest may have an agent in the background, so the task isn't linked: that would stick.
    expect(await getWorkSession(ORG, a, "us", stores())).toMatchObject({ taskIds: [], linkedAny: false });
    expect(await getWorkSession(ORG, b, "us", stores())).toMatchObject({ taskIds: [] });
    ok(await run(call, "link_pull_request", { ref: t.ref, repo: REPO, number: 12 }));
    expect(await getWorkSession(ORG, a, "us", stores())).toMatchObject({ prs: [] });
    // Nor is the agent told to link a chat that may not be its own.
    expect(ok(await run(call, "get_task", { ref: t.ref })).thisSession).toBeUndefined();
    // Named, it links as ever.
    await log("Named", { ref: t.ref, session: a });
    expect(await getWorkSession(ORG, a, "us", stores())).toMatchObject({ taskIds: [t.id], linked: { how: "tool" } });
    expect(ok(await run(call, "whoami")).sessions.session).toBe(SESSION_AGENT_LINES.guessed(a));
    expect(ok(await run(call, "list_tasks")).sessionNotice).toBeUndefined();
  });

  it("takes none when another chat may be mid turn: working, asked for a permission, or with no status", async () => {
    await begin(call, 1);
    await begin(call, 2);
    await status(call, 1, "working");
    expect((await log("No status")).sessionNotice).toBe(SESSION_AGENT_LINES.passSession);
    for (const st of ["working", "needs_you"] as const) {
      await status(call, 2, st);
      expect((await log(st)).sessionNotice, st).toBe(SESSION_AGENT_LINES.passSession);
      expect(sessionOf(st), st).toBeNull();
    }
    await status(call, 2, "failed");
    expect((await log("Stopped")).sessionNotice).toContain("Work took this as session");
  });

  it("never takes a chat that just started working for one deep in a long turn", async () => {
    await begin(call, 1);
    await begin(call, 2);
    await status(call, 1, "working");
    w.at("2026-11-26T09:15:00.000Z");
    await status(call, 2, "working");
    expect((await log("Long turn")).sessionNotice).toBe(SESSION_AGENT_LINES.passSession);
    // The long turn alone, not heard from for over 10 minutes, isn't taken either.
    await status(call, 2, "waiting");
    expect((await log("Quiet")).sessionNotice).toBe(SESSION_AGENT_LINES.passSession);
  });

  it("never closes, links or reads a chat it picked: those tools need the session's id", async () => {
    const a = await begin(call, 1);
    await begin(call, 2);
    await status(call, 1, "working");
    await status(call, 2, "waiting");
    expect(await run(call, "save_session_note", { kind: "closing", text: "Done." })).toMatchObject({ ok: false, error: "no_session" });
    expect(await run(call, "link_session", { ref: t.ref })).toMatchObject({ ok: false, error: "no_session" });
    expect(await run(call, "get_session")).toMatchObject({ ok: false, error: "no_session" });
    expect(await getWorkSession(ORG, a, "us", stores())).toMatchObject({ state: "active", taskIds: [] });
  });

  it("picks nothing with either switch off", async () => {
    await begin(call, 1);
    await begin(call, 2);
    await status(call, 1, "working");
    await status(call, 2, "waiting");
    vi.stubEnv("WORK_SIGNALS_ENABLED", "false");
    expect((await log("Signals off")).sessionNotice).toBe(SESSION_AGENT_LINES.passSession);
    vi.stubEnv("WORK_SIGNALS_ENABLED", "true");
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "false");
    expect((await log("Status off")).sessionNotice).toBe(SESSION_AGENT_LINES.passSession);
  });

  it("keeps a call whose session another key recorded, with none, and never touches that session", async () => {
    const other = await keyCall(w, PEOPLE.nina);
    const theirs = await begin(other, 3);
    await begin(call, 1);
    expect((await log("Other key", { ref: t.ref, session: theirs })).sessionNotice).toBe(SESSION_AGENT_LINES.unknown);
    expect(sessionOf("Other key")).toBeNull();
    expect(await getWorkSession(ORG, theirs, "us", stores())).toMatchObject({ taskIds: [] });
    expect(ok(await run(call, "whoami", { session: theirs })).sessions.session).toBe(SESSION_AGENT_LINES.unknown);
    expect(await run(call, "save_session_note", { kind: "closing", text: "Done.", session: theirs })).toMatchObject({ ok: false, status: 404, error: "session_unknown" });
    // Nor is it stamped when the call's own scope named it.
    if (call.scope.actor.kind !== "coding_agent") throw new Error("not an agent");
    ok(await run({ ...call, scope: { ...call.scope, actor: { ...call.scope.actor, session: theirs } } }, "add_log_entry", { workstream: "In the scope" }));
    expect(sessionOf("In the scope")).toBeNull();
    // A connection that records no sessions, as one made by signing in, still works.
    const cursor = await keyCall(w, PEOPLE.nina, { key: { app: "cursor", sessions: false } });
    ok(await run(cursor, "list_tasks", { session: theirs }));
  });

  it("tells the hook it may add the session only while the switch is on", async () => {
    const ev = { v: 1, event: "start", agentSessionId: agentId(1), source: "startup", where: "local" } as const;
    expect(await sessionEvent(call, ev)).toMatchObject({ ok: true, value: { addSession: true } });
    vi.stubEnv("WORK_SIGNALS_ENABLED", "false");
    const off = await sessionEvent(call, ev);
    expect(off.ok && "addSession" in off.value).toBe(false);
  });
});

describe("get_task and whoami", () => {
  it("get_task never links, says how when this chat's session has no task, and lists the task's sessions quoted", async () => {
    const s = await begin(call, 1);
    const b = ok(await run(call, "get_task", { ref: t.ref, session: s }));
    expect(b.thisSession).toBe(`This session isn't linked to a task yet. If it works on #${t.ref}, call link_session.`);
    expect(await getWorkSession(ORG, s, "us", stores())).toMatchObject({ taskIds: [], linkedAny: false });
    expect(b.sessions).toEqual([]);

    ok(await run(call, "link_session", { ref: t.ref, session: s }));
    ok(await run(call, "save_session_note", { kind: "closing", text: "Done: the export. Left: images.", session: s }));
    const after = ok(await run(call, "get_task", { ref: t.ref }));
    expect(after.thisSession).toBeUndefined();
    expect(after.sessions).toHaveLength(1);
    expect(after.sessions[0]).toMatchObject({ id: s, app: "Claude Code", person: "nina", state: "Closed", tasks: [`#${t.ref}`], closingNote: { quoted: "Done: the export. Left: images.", by: { kind: "coding_agent", keyId: call.key.id, name: "This key" } } });
  });

  it("whoami says whether the key records sessions, and which session this call is", async () => {
    expect(ok(await run(call, "whoami")).sessions).toEqual({ records: expect.stringContaining("records each Claude Code chat"), session: SESSION_AGENT_LINES.quietCall });
    const s = await begin(call, 1);
    expect(ok(await run(call, "whoami")).sessions.session).toBe(`This call is session ${s}.`);
    const cursor = await keyCall(w, PEOPLE.nina, { key: { app: "cursor", sessions: false } });
    expect(ok(await run(cursor, "whoami")).sessions).toEqual({ records: "This key records no coding sessions. Work records coding sessions from Claude Code and Antigravity only.", session: null });
  });
});

describe("link_session", () => {
  it("links this chat's session by a task's number, or marks it as not task work, and needs a session", async () => {
    expect(await run(call, "link_session", { ref: t.ref })).toMatchObject({ ok: false, status: 409, error: "no_session", message: KEY_CALL_MESSAGES.no_session });
    const s = await begin(call, 1);
    expect(ok(await run(call, "link_session", { ref: t.ref }))).toMatchObject({ outcome: "linked" });
    expect(ok(await run(call, "link_session", { ref: t.ref }))).toMatchObject({ outcome: "linked_already" });
    expect(await getWorkSession(ORG, s, "us", stores())).toMatchObject({ linked: { how: "link_session" } });
    const loose = await begin(call, 2);
    expect(ok(await run(call, "link_session", { ref: "none", session: loose }))).toMatchObject({ outcome: "not_task_work" });
    expect(await run(call, "link_session", { ref: 999_998, session: loose })).toMatchObject({ ok: false, error: "not_found" });
    expect(await run(call, "link_session", { ref: "seventy", session: loose })).toMatchObject({ ok: false, error: "ref_bad" });
  });

  it("is a write: a Read only key never links", async () => {
    const reader = await keyCall(w, PEOPLE.nina, { access: "read_only" });
    expect(await run(reader, "link_session", { ref: t.ref })).toMatchObject({ ok: false, status: 403, error: "read_only" });
  });
});

describe("save_session_note", () => {
  it("keeps a note, and a closing note closes the session", async () => {
    const s = await begin(call, 1, `feat/work-${t.ref}-x`);
    expect(ok(await run(call, "save_session_note", { text: "Half way: the export writes files." }))).toMatchObject({ outcome: "kept" });
    expect(ok(await run(call, "save_session_note", { kind: "closing", text: "Done." }))).toMatchObject({ outcome: "closed" });
    expect(await getWorkSession(ORG, s, "us", stores())).toMatchObject({ state: "closed", notes: { n: 2 } });
    expect(await run(call, "save_session_note", { text: "x".repeat(4001) })).toMatchObject({ ok: false, error: "invalid_input" });
  });

  it("takes 50 notes a day a key", async () => {
    const busy = await keyCall(w, PEOPLE.nina, { key: { today: { day: "2026-11-26", logs: 0, suggestions: 0, drafts: 0, plans: 0, sessions: 0, notes: 50 } } });
    await begin(busy, 1);
    expect(await run(busy, "save_session_note", { text: "One more." })).toMatchObject({ ok: false, status: 429, error: "notes_full_key", message: KEY_CALL_MESSAGES.notes_full_key });
  });
});

describe("get_session", () => {
  it("reads one session with its notes oldest first, quoted, in parts of 20,000 characters", async () => {
    const s = await begin(call, 1, `feat/work-${t.ref}-x`);
    await sessionEvent(call, { v: 1, event: "compact", agentSessionId: agentId(1), trigger: "auto", summary: "a".repeat(25_000) });
    // This chat's own session while it is active; once its closing note closes it, by its id.
    expect(ok(await run(call, "get_session", {})).id).toBe(s);
    ok(await run(call, "save_session_note", { kind: "closing", text: "Done: the export." }));
    const one = ok(await run(call, "get_session", { id: s }));
    expect(one).toMatchObject({ id: s, branch: `feat/work-${t.ref}-x`, tasks: [`#${t.ref} Export notes as Markdown`], part: "Part 1 of 2", more: "1 more part: call get_session with part 2.", compactions: 1 });
    expect(one.notes[0]).toMatchObject({ n: 1, kind: "Compaction summary", continues: true, by: { kind: "coding_agent", name: "This key" } });
    const two = ok(await run(call, "get_session", { id: s, part: 2 }));
    expect(two.notes.map((x: Body) => x.n)).toEqual([1, 2]);
    expect(two.notes[1]).toMatchObject({ kind: "Closing note", quoted: "Done: the export." });
    expect(await run(call, "get_session", { id: s, part: 3 })).toMatchObject({ ok: false, error: "part_missing" });
  });

  it("takes any part its notes can run to: 200 summaries of 40,000 characters are 400 parts", async () => {
    const parts = Math.ceil((WORK_SESSION_LIMITS.notes * WORK_SESSION_LIMITS.compactionChars) / WORK_SESSION_LIMITS.notePartChars);
    expect(parts).toBe(400);
    const input = KEY_TOOLS.find((x) => x.name === "get_session")!.input;
    for (const part of [201, parts, parts + 1]) expect(input.safeParse({ part }).success, String(part)).toBe(true);
    expect(input.safeParse({ part: 0 }).success).toBe(false);
    // Past the end is part_missing, as it was before.
    const s = await begin(call, 1, `feat/work-${t.ref}-x`);
    expect(await run(call, "get_session", { id: s, part: 201 })).toMatchObject({ ok: false, error: "part_missing" });
  });

  it("answers not found for a session the person doesn't see, and asks for an id with no session", async () => {
    expect(await run(call, "get_session", {})).toMatchObject({ ok: false, error: "no_session" });
    const nina = await begin(call, 1);
    const sam = await keyCall(w, PEOPLE.sam);
    expect(await run(sam, "get_session", { id: nina })).toMatchObject({ ok: false, status: 404, error: "session_missing", message: WORK_MESSAGES.session_missing });
  });

  it("keeps a pull request linked from this session on it", async () => {
    const s = await begin(call, 1, `feat/work-${t.ref}-x`);
    ok(await run(call, "link_pull_request", { ref: t.ref, repo: REPO, number: 251 }));
    expect(await getWorkSession(ORG, s, "us", stores())).toMatchObject({ prs: [{ provider: "github", repo: REPO, number: 251 }] });
    expect(ok(await run(call, "get_session", {})).pullRequests).toEqual([`${REPO} pull request 251`]);
  });
});

describe("found, not done (WORK_SIGNALS_ENABLED)", () => {
  const noteTool = () => KEY_TOOLS.find((x) => x.name === "save_session_note")!;
  const kept = () => (w.us.dump("work_session_notes") as Body[]).map((n) => n.found);
  const signals = () => vi.stubEnv("WORK_SIGNALS_ENABLED", "true");

  it("keeps the lines on the closing note, scanned as its text is, and the next chat reads them quoted", async () => {
    signals();
    // Not an example domain, which the scan keeps; joined here so the file holds no address.
    const address = ["leo", "lumen-notes.shop"].join("@");
    const s = await begin(call, 1);
    ok(await run(call, "save_session_note", { kind: "closing", text: "Done.", found: ["The export has no tests for images", `Ask ${address} about fonts`] }));
    expect(kept()).toEqual([["The export has no tests for images", "Ask [removed: email address] about fonts"]]);
    const note = ok(await run(call, "get_session", { id: s })).notes[0];
    expect(note.foundNotDone.quoted).toHaveLength(2);
    expect(note).not.toHaveProperty("found");
  });

  it("can be skipped: the session closes all the same, and the answer says what that costs", async () => {
    signals();
    const s = await begin(call, 1);
    ok(await run(call, "save_session_note", { text: "Half way." }));
    const r = ok(await run(call, "save_session_note", { kind: "closing", text: "Done." }));
    expect(r).toMatchObject({ outcome: "closed", skipped: "You didn't say what you found but didn't do, so Work can't learn from it." });
    expect(kept()).toEqual([undefined, null]);
    expect(await getWorkSession(ORG, s, "us", stores())).toMatchObject({ state: "closed" });
  });

  it("takes an empty list as nothing found, and at most 5 lines of 200 characters", async () => {
    signals();
    await begin(call, 1);
    for (const found of [["x".repeat(201)], ["1", "2", "3", "4", "5", "6"], ["two\nlines"], [""]]) expect(await run(call, "save_session_note", { kind: "closing", text: "Done.", found })).toMatchObject({ ok: false, error: "invalid_input" });
    expect(ok(await run(call, "save_session_note", { kind: "closing", text: "Done.", found: [] })).skipped).toBeUndefined();
    expect(kept()).toEqual([[]]);
  });

  it("goes with the note's text when an admin removes it", async () => {
    signals();
    const s = await begin(call, 1);
    ok(await run(call, "save_session_note", { kind: "closing", text: "Done.", found: ["A line to take out"] }));
    value(await removeSessionNoteText(await w.scope(PEOPLE.nina), s, workSessionNoteId(s, 1), w.deps));
    expect(kept()).toEqual([null]);
    expect(JSON.stringify(ok(await run(call, "get_session", { id: s })).notes)).not.toContain("A line to take out");
  });

  it("is refused, unsaid and unkept with the switch off", async () => {
    await begin(call, 1);
    expect(JSON.stringify(inputSchemaOf(noteTool()))).not.toContain("found");
    expect(noteTool().description).toBe("Keep a note on this chat's coding session: progress on the way, or closing when your person says the work is done or before you stop for the day (what got done, what's left, the next step). A closing note closes the session. Never put keys, passwords or anyone's personal details in a note.");
    expect(await run(call, "save_session_note", { kind: "closing", text: "Done.", found: ["A line"] })).toMatchObject({ ok: false, error: "invalid_input" });
    expect(ok(await run(call, "save_session_note", { kind: "closing", text: "Done." }))).not.toHaveProperty("skipped");
    expect(kept()).toEqual([undefined]);
    signals();
    expect(JSON.stringify(inputSchemaOf(noteTool()))).toContain("found");
    expect(noteTool().description).toContain("list in found what you found but didn't do");
  });

  it("lets a suggestion name the session as evidence, for the key that recorded it only", async () => {
    signals();
    const s = await begin(call, 1);
    const evidence = [{ kind: "work_session", ref: s }];
    const refs = async (c: KeyToolCall) => (await checkedEvidence(c.scope, evidence, w.deps)).refs;
    expect(await refs(call)).toEqual(evidence);
    ok(await run(call, "suggest_task", { title: "Test the export's images", evidence }));
    const made = (w.us.dump("agent_actions") as Body[])[0]!;
    expect(made.signals).toEqual(evidence);
    expect(made.proposal.task.from).toBe("from a coding session");
    // Sam's key, and Nina herself, recorded no such session; and off, it is no evidence at all.
    expect(await refs(await keyCall(w, PEOPLE.sam))).toEqual([]);
    expect((await checkedEvidence(await w.scope(PEOPLE.nina), evidence, w.deps)).refs).toEqual([]);
    vi.stubEnv("WORK_SIGNALS_ENABLED", "");
    expect(await refs(call)).toEqual([]);
  });
});
