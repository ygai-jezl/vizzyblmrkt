import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeWorkSession, deleteWorkSession, eraseOrganisationWork, getWorkKey, getWorkSession, listWorkSessionNotes, setOrganisationOwners, setOrganisationWorkTranscripts, sumWorkTranscriptBytes, type WorkSessionStores } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { FakeTranscriptStore } from "@/lib/tenant/testing/fakeTranscriptStore";
import { LINE_VECTORS, MADE_UP } from "../../../../sdk/node/test/scan-vectors";
import { runKeyTool, type KeyToolCall } from "../keyTools";
import { workReviewItems } from "../review";
import { addTask, removeTask } from "../service";
import { LUMEN_EU, LUMEN_US, NINA, ORG, SAM } from "../testing/fixtures";
import { keyCall } from "../testing/keyCall";
import { agentId } from "../testing/sessions";
import { makeWorld, PEOPLE, T0, type World } from "../testing/world";
import type { WorkTask } from "../types";
import { removeSession, saveSessionNote, sessionCan, sessionEvent } from "./service";
import { __resetTranscriptCaches, emptyTranscript, keepTranscriptPart, readTranscript, uploadsNow, type PartInput } from "./transcript";
import { setTranscriptsByOwner, transcriptsRowFor } from "./page";
import type { HookEvent, WorkSession } from "./types";
import { TRANSCRIPT_MESSAGES } from "./transcriptWords";

// Coding session transcripts (K's Work slice, decisions S10 to S18), on a made up world: Lumen,
// owned by Nina, with Lumen Notes in the United States and Lumen Europe; Sam a member of Lumen
// Notes; Leo an admin of Lumen Europe. Parts go to the fake store; keys are made by the code.

let w: World;
let store: FakeTranscriptStore;
let task: WorkTask;

const ORIGIN = "https://app.lumen.example";
const db = () => w.deps as WorkSessionStores;
const sid = (n = 1) => agentId(n);

/** Transcript lines as Claude Code writes them, for session n. */
const userLine = (text: string, n = 1, extra: Record<string, unknown> = {}) => ({ type: "user", sessionId: sid(n), uuid: `u-${text.length}`, timestamp: "2026-11-28T10:02:00.000Z", message: { role: "user", content: text }, ...extra });
const claudeLine = (text: string, n = 1) => ({ type: "assistant", sessionId: sid(n), timestamp: "2026-11-28T10:02:30.000Z", message: { role: "assistant", content: [{ type: "text", text }] } });
const callLine = (name: string, input: Record<string, unknown>, id: string, n = 1) => ({ type: "assistant", sessionId: sid(n), timestamp: "2026-11-28T10:03:00.000Z", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } });
const resultLine = (id: string, content: string, n = 1) => ({ type: "user", sessionId: sid(n), timestamp: "2026-11-28T10:03:01.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });

/** A part's body, gzipped, as the request streams it: in small chunks. */
function body(lines: ReadonlyArray<unknown>, raw?: string): AsyncIterable<Uint8Array> {
  const zipped = gzipSync(raw ?? lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");
  return (async function* () {
    for (let i = 0; i < zipped.length; i += 8 * 1024) yield zipped.subarray(i, i + 8 * 1024);
  })();
}

const part = (n: number, lines: ReadonlyArray<unknown>, over: Partial<PartInput> = {}): PartInput => ({ n, offset: n * 1000, scan: 1, body: body(lines), declared: null, origin: ORIGIN, ...over });

async function started(call: KeyToolCall, n = 1, over: Partial<Extract<HookEvent, { event: "start" }>> = {}): Promise<{ session: WorkSession; answer: Record<string, unknown> }> {
  const r = await sessionEvent(call, { v: 1, event: "start", agentSessionId: sid(n), source: "startup", where: "local", ...over });
  if (!r.ok) throw new Error(r.error);
  const s = await getWorkSession(ORG, r.value.session, call.brand.region, db());
  if (!s) throw new Error("no session");
  return { session: s, answer: r.value as unknown as Record<string, unknown> };
}

const fresh = async (s: WorkSession) => (await getWorkSession(ORG, s.id, s.region, db()))!;

beforeEach(async () => {
  __resetRateLimitState();
  __resetTranscriptCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "true");
  w = makeWorld(T0);
  store = new FakeTranscriptStore();
  store.now = () => w.deps.now!();
  Object.assign(w.deps, { transcripts: store });
  await setOrganisationWorkTranscripts(ORG, true, NINA, w.control);
  const r = await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps);
  if (!r.ok) throw new Error(r.error);
  task = r.value.task.task;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("whether a session keeps its transcript", () => {
  it("says the next part and where it starts, once this copy, the region, the organisation and the key all keep them", async () => {
    const call = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    expect((await started(call)).answer.transcript).toEqual({ on: true, nextPart: 1, offset: 0, minScan: 1 });
  });

  it("says why not: the copy, the region, the organisation or the key", async () => {
    const off = async (o: { key?: boolean; person?: typeof PEOPLE.nina } = {}) => (await started(await keyCall(w, o.person ?? PEOPLE.nina, { key: { transcripts: o.key ?? true } }), Math.floor(Math.random() * 1e6))).answer.transcript;
    expect(await off({ key: false })).toEqual({ on: false, why: "key", message: "Keep full transcripts is off for the Work key on this computer." });
    store.readyIn = new Set(["us"]);
    expect(await off({ person: PEOPLE.leo })).toEqual({ on: false, why: "region", message: "Transcripts aren't kept in Europe on this copy." });
    await setOrganisationWorkTranscripts(ORG, false, NINA, w.control);
    expect(await off()).toEqual({ on: false, why: "organisation", message: "Lumen doesn't keep full transcripts of coding sessions. Its owners can turn them on, on Work keys." });
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "");
    expect(await off()).toEqual({ on: false, why: "copy", message: "Transcripts aren't kept on this copy." });
  });
});

describe("taking a part", () => {
  let call: KeyToolCall;
  let s: WorkSession;
  beforeEach(async () => {
    call = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    s = (await started(call)).session;
  });

  it("keeps a part after both scans, counts what the hook removed and what the server caught, and says the next part", async () => {
    const lines = [
      userLine(`Set STRIPE_SECRET=${MADE_UP.envSecret} in the shop`),
      claudeLine("I'll read the checkout route first."),
      resultLine("toolu_1", "token [removed: API key] here"),
      { type: "file-history-snapshot", messageId: "m1", snapshot: { files: {} } },
    ];
    const r = await keepTranscriptPart(call, s.id, part(1, lines));
    expect(r).toMatchObject({ ok: true, status: 201, value: { part: 1, kept: true, nextPart: 2, offset: 1000, lines: 3, removed: { api_key: 1 }, serverCaught: 1 } });
    const kept = store.linesOf("us", s.id, 1);
    expect(kept).toHaveLength(3);
    expect(JSON.stringify(kept)).not.toContain(MADE_UP.envSecret);
    expect(JSON.stringify(kept)).toContain("STRIPE_SECRET=[removed: secret]");
    const t = (await fresh(s)).transcript!;
    expect(t).toMatchObject({ on: true, why: null, parts: 1, lines: 3, removed: { api_key: 1 }, serverCaught: 1, scanVersion: 1, offset: 1000, month: T0.slice(0, 7), firstAt: T0 });
    expect(t.deleteAfter).toBe("2027-05-19T09:00:00.000Z");
    expect(t.storedBytes).toBe(store.parts.get(`us/s/${s.id}/00001.jsonl.gz`)!.bytes.length);
    // What the server caught shows on the key's person's Review, for the hook to be updated.
    expect((await getWorkKey(call.key.id, w.control))?.hook).toMatchObject({ alert: "caught", scan: 1 });
    const mine = await workReviewItems(PEOPLE.nina, w.deps);
    expect(mine.find((i) => i.work?.kind === "hook_old")).toMatchObject({ title: "Your hook on Laptop missed something Work removed on 20 Nov.", work: { kind: "hook_old", line: "npx -y @yougrowai/node@0.6.2 work-hook install" } });
    expect((await workReviewItems(PEOPLE.sam, w.deps)).some((i) => i.work?.kind === "hook_old")).toBe(false);
    // The next start says where to go on.
    expect((await started(call)).answer.transcript).toEqual({ on: true, nextPart: 2, offset: 1000, minScan: 1 });
    // A part kept clean clears the card.
    const again = await keyCall(w, PEOPLE.nina, { key: { transcripts: true, hook: { alert: "caught", at: T0, scan: 1 } } });
    const s2 = (await started(again, 7)).session;
    expect(await keepTranscriptPart(again, s2.id, part(1, [userLine("Nothing secret here.", 7)]))).toMatchObject({ ok: true, status: 201 });
    expect((await getWorkKey(again.key.id, w.control))?.hook ?? null).toBeNull();
  });

  it("removes a Read of .env.local whole, even when its result comes in the next part", async () => {
    expect(await keepTranscriptPart(call, s.id, part(1, [LINE_VECTORS.readEnvCall]))).toMatchObject({ ok: true, status: 201 });
    expect((await fresh(s)).transcript!.secretCalls).toEqual([{ id: "toolu_env", file: ".env.local" }]);
    expect(await keepTranscriptPart(call, s.id, part(2, [LINE_VECTORS.readEnvResult]))).toMatchObject({ ok: true, value: { serverCaught: 1 } });
    expect(JSON.stringify(store.linesOf("us", s.id, 2))).toContain("[removed: contents of .env.local]");
    expect(JSON.stringify(store.linesOf("us", s.id, 2))).not.toContain(MADE_UP.envSecret);
  });

  it("changes nothing for a retried part", async () => {
    await keepTranscriptPart(call, s.id, part(1, [userLine("First.")]));
    const before = await fresh(s);
    expect(await keepTranscriptPart(call, s.id, part(1, [userLine("Something else.")]))).toMatchObject({ ok: true, status: 200, value: { kept: false, nextPart: 2 } });
    expect(store.count(s.id)).toBe(1);
    expect(store.linesOf("us", s.id, 1)).toHaveLength(1);
    expect((await fresh(s)).transcript).toEqual(before.transcript);
  });

  it("refuses a part out of order, or from before where the kept parts reach", async () => {
    expect(await keepTranscriptPart(call, s.id, part(2, [userLine("x")]))).toMatchObject({ ok: false, status: 409, error: "part_order", nextPart: 1, offset: 0 });
    await keepTranscriptPart(call, s.id, part(1, [userLine("x")]));
    expect(await keepTranscriptPart(call, s.id, part(2, [userLine("y")], { offset: 1000 }))).toMatchObject({ ok: false, error: "part_offset" });
  });

  it("refuses a part from another session, keeps none of it, and the session says why", async () => {
    const r = await keepTranscriptPart(call, s.id, part(1, [userLine("Mine."), userLine("Not mine.", 9)]));
    expect(r).toMatchObject({ ok: false, status: 400, error: "other_session", message: "That part holds lines from another chat, so Work kept none of it." });
    expect(store.count(s.id)).toBe(0);
    expect((await fresh(s)).transcript).toMatchObject({ on: false, parts: 0, why: "other_session", refused: { n: 1, why: "other_session" } });
    expect(await keepTranscriptPart(call, s.id, part(1, ["not json at all"]))).toMatchObject({ ok: false, error: "not_transcript" });
    expect(await keepTranscriptPart(call, s.id, { ...part(1, []), body: (async function* () { yield new TextEncoder().encode("plain text, not gzip"); })() })).toMatchObject({ ok: false, error: "not_transcript" });
  });

  it("refuses an old scan version with the line that updates the hook, and shows its person the card", async () => {
    const r = await keepTranscriptPart(call, s.id, part(1, [userLine("x")], { scan: 0 }));
    expect(r).toMatchObject({ ok: false, status: 409, error: "hook_old", message: `Update the hook: run npx -y @yougrowai/node@0.6.2 work-hook install ${ORIGIN}` });
    expect(store.count(s.id)).toBe(0);
    const card = (await workReviewItems(PEOPLE.nina, w.deps)).find((i) => i.work?.kind === "hook_old");
    expect(card?.title).toBe("Your hook on Laptop is out of date, so its transcripts stopped on 20 Nov.");
  });

  it("stops reading past 16 MiB unzipped, and keeps nothing", async () => {
    const line = JSON.stringify(userLine("x".repeat(100_000)));
    const raw = Array.from({ length: 180 }, () => line).join("\n");
    const r = await keepTranscriptPart(call, s.id, { ...part(1, []), body: body([], raw) });
    expect(r).toMatchObject({ ok: false, status: 413, error: "part_too_big" });
    expect(store.count(s.id)).toBe(0);
    expect(await keepTranscriptPart(call, s.id, part(1, [userLine("x")], { declared: 5 * 1024 * 1024 }))).toMatchObject({ ok: false, error: "part_too_big" });
  });

  it("cuts a 2 MiB line to its label and keeps the rest", async () => {
    const r = await keepTranscriptPart(call, s.id, part(1, [userLine("Before."), userLine("y".repeat(2 * 1024 * 1024)), userLine("After.")]));
    expect(r).toMatchObject({ ok: true, value: { lines: 3 } });
    const kept = store.linesOf("us", s.id, 1);
    expect(kept[1]).toMatchObject({ type: "cut", cutType: "user" });
    expect(String(kept[1]!.text)).toMatch(/^\[cut: this line was 2\.1 MB, more than the 1\.0 MB a line Work keeps\]$/);
    expect((kept[2]!.message as { content: string }).content).toBe("After.");
  });

  it("takes 2 parts at once on an instance, and answers a third to wait 30 seconds", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = (lines: unknown[]): AsyncIterable<Uint8Array> =>
      (async function* () {
        yield* body(lines);
        await gate;
      })();
    const other = (await started(call, 2)).session;
    const third = (await started(call, 3)).session;
    const a = keepTranscriptPart(call, s.id, { ...part(1, []), body: slow([userLine("a")]) });
    const b = keepTranscriptPart(call, other.id, { ...part(1, []), body: slow([userLine("b", 2)]) });
    await vi.waitFor(() => expect(uploadsNow()).toBe(2));
    expect(await keepTranscriptPart(call, third.id, part(1, [userLine("c", 3)]))).toMatchObject({ ok: false, status: 429, error: "uploads_busy", retryAfter: 30 });
    release();
    expect(await a).toMatchObject({ ok: true, status: 201 });
    expect(await b).toMatchObject({ ok: true, status: 201 });
    expect(uploadsNow()).toBe(0);
  });

  it("refuses a part when transcripts are off, keeps nothing, and the session says why", async () => {
    await setOrganisationWorkTranscripts(ORG, false, NINA, w.control);
    expect(await keepTranscriptPart(call, s.id, part(1, [userLine("x")]))).toMatchObject({ ok: false, status: 403, error: "transcripts_off" });
    expect((await fresh(s)).transcript).toMatchObject({ why: "off_organisation", refused: { n: 1 } });
    expect(store.count(s.id)).toBe(0);
  });

  it("counts what an organisation keeps in a month, and refuses past 20 GB, a session past 200 MB and a key past 1 GB a day", async () => {
    await keepTranscriptPart(call, s.id, part(1, [userLine("x")]));
    const stored = (await fresh(s)).transcript!.storedBytes;
    expect(await sumWorkTranscriptBytes(ORG, T0.slice(0, 7), db())).toEqual({ bytes: stored, unanswered: [] });
    // A session at its cap.
    await changeWorkSession(ORG, s.id, "us", (cur) => cur && { ...cur, transcript: { ...cur.transcript!, storedBytes: 200_000_000 } }, db());
    expect(await keepTranscriptPart(call, s.id, part(2, [userLine("y")]))).toMatchObject({ ok: false, status: 409, error: "session_full" });
    // The organisation's month at its cap.
    const other = (await started(call, 5)).session;
    await changeWorkSession(ORG, other.id, "us", (cur) => cur && { ...cur, transcript: { ...emptyTranscript(), month: T0.slice(0, 7), storedBytes: 20_000_000_000, monthBytes: 20_000_000_000 } }, db());
    __resetTranscriptCaches();
    const third = (await started(call, 6)).session;
    expect(await keepTranscriptPart(call, third.id, part(1, [userLine("z", 6)]))).toMatchObject({ ok: false, status: 409, error: "organisation_month_full" });
    // A key's day at its cap.
    const full = await keyCall(w, PEOPLE.sam, { key: { transcripts: true, today: { day: "2026-11-20", logs: 0, suggestions: 0, drafts: 0, plans: 0, sessions: 0, notes: 0, transcriptBytes: 1_000_000_000 } } });
    const sams = (await started(full, 8)).session;
    expect(await keepTranscriptPart(full, sams.id, part(1, [userLine("z", 8)]))).toMatchObject({ ok: false, error: "key_day_full" });
  });

  it("counts a part in the month it is kept, so a chat resumed in a new month starts that month's count", async () => {
    const nov = (await keepTranscriptPart(call, s.id, part(1, [userLine("November")]))) as Extract<Awaited<ReturnType<typeof keepTranscriptPart>>, { ok: true }>;
    expect(nov.ok).toBe(true);
    const novBytes = (await fresh(s)).transcript!.storedBytes;
    // November was heavy: another session kept the organisation's 20 GB.
    const other = (await started(call, 5)).session;
    await changeWorkSession(ORG, other.id, "us", (cur) => cur && { ...cur, transcript: { ...emptyTranscript(), month: "2026-11", storedBytes: 20_000_000_000, monthBytes: 20_000_000_000 } }, db());
    // December has kept nothing yet: the first chat, resumed, keeps its next part and counts it there.
    w.at("2026-12-03T09:00:00.000Z");
    __resetTranscriptCaches();
    await sessionEvent(call, { v: 1, event: "start", agentSessionId: sid(1), source: "resume", where: "local" });
    expect(await keepTranscriptPart(call, s.id, part(2, [userLine("December")]))).toMatchObject({ ok: true, status: 201 });
    const t = (await fresh(s)).transcript!;
    expect(t).toMatchObject({ month: "2026-12", monthBytes: t.storedBytes - novBytes });
    expect(await sumWorkTranscriptBytes(ORG, "2026-12", db())).toEqual({ bytes: t.storedBytes - novBytes, unanswered: [] });
  });

  it("stops the hook sending once the key's day or the organisation's month is full, and starts it again the next day", async () => {
    // The key's day: a part refused, then the next Stop's answer turns the transcript off.
    const day = { day: "2026-11-20", logs: 0, suggestions: 0, drafts: 0, plans: 0, sessions: 0, notes: 0, transcriptBytes: 1_000_000_000 };
    w.control.seed("work_keys", call.key.id, { ...w.control.raw("work_keys", call.key.id), today: day });
    const busy: KeyToolCall = { ...call, key: { ...call.key, today: day } };
    expect(await keepTranscriptPart(busy, s.id, part(1, [userLine("x")]))).toMatchObject({ ok: false, error: "key_day_full" });
    const stop = await sessionEvent(busy, { v: 1, event: "stop", agentSessionId: sid(1), turns: 2 });
    if (!stop.ok) throw new Error(stop.error);
    expect(stop.value.transcript).toEqual({ on: false, why: "full", message: TRANSCRIPT_MESSAGES.key_day_full });
    // The key the call holds may be a minute old: the session's own refusal today says so too.
    const stale = await sessionEvent(call, { v: 1, event: "stop", agentSessionId: sid(1), turns: 3 });
    expect(stale.ok && stale.value.transcript).toEqual({ on: false, why: "full", message: TRANSCRIPT_MESSAGES.key_day_full });
    // The next day it is on again.
    w.at("2026-11-21T09:00:00.000Z");
    const next = await sessionEvent(call, { v: 1, event: "stop", agentSessionId: sid(1), turns: 4 });
    expect(next.ok && next.value.transcript).toMatchObject({ on: true, nextPart: 1 });
    // The organisation's month.
    const other = (await started(call, 5)).session;
    await changeWorkSession(ORG, other.id, "us", (cur) => cur && { ...cur, transcript: { ...emptyTranscript(), month: "2026-11", storedBytes: 20_000_000_000, monthBytes: 20_000_000_000 } }, db());
    __resetTranscriptCaches();
    const month = await sessionEvent(call, { v: 1, event: "stop", agentSessionId: sid(1), turns: 5 });
    expect(month.ok && month.value.transcript).toEqual({ on: false, why: "full", message: TRANSCRIPT_MESSAGES.organisation_month_full });
  });

  it("refuses a session another key recorded", async () => {
    const sams = await keyCall(w, PEOPLE.sam, { key: { transcripts: true } });
    expect(await keepTranscriptPart(sams, s.id, part(1, [userLine("x")]))).toMatchObject({ ok: false, status: 404, error: "session_unknown" });
  });
});

describe("reading a transcript", () => {
  let call: KeyToolCall;
  let s: WorkSession;
  beforeEach(async () => {
    call = await keyCall(w, PEOPLE.sam, { key: { transcripts: true } });
    s = (await started(call, 1, { branch: `feat/work-${task.ref}-export` })).session;
    const lines = [
      userLine("Add the cut-off to the checkout."),
      claudeLine("I'll read the checkout route first."),
      callLine("Read", { file_path: "src/app/checkout/route.ts" }, "toolu_r"),
      resultLine("toolu_r", "212 lines of checkout."),
      { type: "system", subtype: "compact_boundary", sessionId: sid(1), compactMetadata: { trigger: "auto" } },
      claudeLine("The shop's time zone is Europe/London."),
    ];
    const r = await keepTranscriptPart(call, s.id, part(1, lines));
    if (!r.ok) throw new Error(r.error);
    s = await fresh(s);
  });

  it("gives messages by default, tool calls and results when asked, and finds a phrase in a part", async () => {
    const scope = await w.scope(PEOPLE.sam);
    const plain = await readTranscript(scope, s, {}, w.deps);
    expect(plain.ok && plain.value.items.map((i) => i.kind)).toEqual(["person", "claude", "compaction", "claude"]);
    const all = await readTranscript(scope, s, { include: ["tool_calls", "tool_results"] }, w.deps);
    expect(all.ok && all.value.items.map((i) => i.kind)).toEqual(["person", "claude", "tool_call", "tool_result", "compaction", "claude"]);
    const found = await readTranscript(scope, s, { find: "TIME ZONE" }, w.deps);
    expect(found.ok && found.value.items.map((i) => i.text)).toEqual(["The shop's time zone is Europe/London."]);
    expect(await readTranscript(scope, s, { part: 2 }, w.deps)).toEqual({ ok: false, status: 404, error: "part_missing" });
  });

  it("opens for the session's person and the organisation's owners only, and a member's key reads only its own", async () => {
    expect((await readTranscript(await w.scope(PEOPLE.nina), s, {}, w.deps)).ok).toBe(true);
    // Leo is an admin of Lumen Europe, not of the brand the key was made in.
    expect(await readTranscript(await w.scope(PEOPLE.leo), s, {}, w.deps)).toEqual({ ok: false, status: 403, error: "transcript_forbidden" });
    // Nina's own session, read through Sam's key: Sam sees the task, so he reads who may open it.
    const ninas = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    const hers = (await started(ninas, 4, { branch: `feat/work-${task.ref}-tests` })).session;
    await keepTranscriptPart(ninas, hers.id, part(1, [userLine("Nina's own.", 4)]));
    const r = await runKeyTool(call, "read_transcript", { id: hers.id });
    expect(r).toMatchObject({ ok: false, status: 403, error: "transcript_forbidden", message: "Only nina, Lumen Notes' admins and Lumen's owners can open this transcript." });
    const own = await runKeyTool(call, "read_transcript", { id: s.id, include: ["tool_calls"] });
    expect(own).toMatchObject({ ok: true, value: { session: s.id, part: "Part 1 of 1 · page 1 of 1", shown: 5 } });
    const lines = (own as unknown as { value: { lines: Array<Record<string, unknown>> } }).value.lines;
    expect(lines[0]).toMatchObject({ from: "Your person", quoted: "Add the cut-off to the checkout." });
    expect(lines[2]).toMatchObject({ from: "Tool call: Read", quoted: "src/app/checkout/route.ts" });
  });

  it("reads nothing while transcripts are off on this copy, for its person or anyone, and Open transcript goes", async () => {
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "false");
    for (const who of [PEOPLE.sam, PEOPLE.nina]) expect(await readTranscript(await w.scope(who), s, {}, w.deps)).toEqual({ ok: false, status: 404, error: "transcript_none" });
    expect(sessionCan(await w.scope(PEOPLE.sam), s, { seesTask: true }).openTranscript).toBe(false);
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "true");
    expect(sessionCan(await w.scope(PEOPLE.sam), s, { seesTask: true }).openTranscript).toBe(true);
  });

  it("reads a part past its 180 days as gone", async () => {
    w.at("2027-06-01T09:00:00.000Z");
    const r = await readTranscript(await w.scope(PEOPLE.sam), s, {}, w.deps);
    expect(r).toMatchObject({ ok: true, value: { gone: true, items: [] } });
  });

  it("says in get_session how big it is, how long it is kept, what was removed and how to read it", async () => {
    const r = await runKeyTool(call, "get_session", { id: s.id });
    expect(r).toMatchObject({ ok: true, value: { transcript: { size: expect.stringMatching(/^1 part, 6 lines, \d+ KB stored$/), kept: "Kept in the United States until 19 May, then deleted.", read: "Read it with read_transcript, part 1 of 1." } } });
  });
});

describe("removing and erasing", () => {
  it("Remove deletes the session's parts with its record", async () => {
    const call = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    const s = (await started(call)).session;
    await keepTranscriptPart(call, s.id, part(1, [userLine("x")]));
    expect(store.count(s.id)).toBe(1);
    expect(await removeSession(await w.scope(PEOPLE.nina), s.id, w.deps)).toMatchObject({ ok: true });
    expect(store.count(s.id)).toBe(0);
  });

  it("deleting a task removes the parts of a session linked only to it", async () => {
    const call = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    const s = (await started(call, 1, { branch: `feat/work-${task.ref}-export` })).session;
    await keepTranscriptPart(call, s.id, part(1, [userLine("x")]));
    expect(await removeTask(await w.scope(PEOPLE.nina), task.ref, w.deps)).toMatchObject({ ok: true });
    expect(store.count(s.id)).toBe(0);
  });

  it("deleting a task keeps a session whose parts can't be deleted now, unlinked, so no record goes while its parts stay", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const call = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    const s = (await started(call, 1, { branch: `feat/work-${task.ref}-export` })).session;
    await keepTranscriptPart(call, s.id, part(1, [userLine("Kept words.")]));
    const deleteSession = store.deleteSession.bind(store);
    store.deleteSession = async () => {
      throw new Error("bucket unreachable");
    };
    expect(await removeTask(await w.scope(PEOPLE.nina), task.ref, w.deps)).toMatchObject({ ok: true });
    store.deleteSession = deleteSession;
    expect(await fresh(s)).toMatchObject({ taskIds: [], linkedAny: false, transcript: { parts: 1 } });
    expect(store.count(s.id)).toBe(1);
  });

  it("never gives a resumed chat the parts a removed session of the same id left: the old part goes and the new one is kept", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const call = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    const s = (await started(call)).session;
    await keepTranscriptPart(call, s.id, part(1, [userLine("OLD words the person later removed")]));
    // The record goes, and a part stays behind (its delete failed, or it landed after Remove).
    expect(await deleteWorkSession(ORG, s.id, "us", db())).toMatchObject({ ok: true });
    expect(store.count(s.id)).toBe(1);
    // The person resumes the same Claude Code chat later: the same id, a new record.
    w.at("2026-11-26T12:00:00.000Z");
    const again = (await started(call, 1, { source: "resume" })).session;
    expect(again.id).toBe(s.id);
    expect(again.createdAt > s.createdAt).toBe(true);
    const first = await keepTranscriptPart(call, s.id, part(1, [userLine("NEW words after the resume")], { offset: 500 }));
    expect(first).toMatchObject({ ok: false, status: 409, error: "part_order", nextPart: 1, offset: 0 });
    expect(store.count(s.id)).toBe(0);
    // The hook sends it again, as it does after any part_order.
    expect(await keepTranscriptPart(call, s.id, part(1, [userLine("NEW words after the resume")], { offset: 500 }))).toMatchObject({ ok: true, status: 201, value: { kept: true, offset: 500 } });
    const read = await readTranscript(await w.scope(PEOPLE.nina), await fresh(again), {}, w.deps);
    expect(JSON.stringify(read)).toContain("NEW words after the resume");
    expect(JSON.stringify(read)).not.toContain("OLD words");
    // A retry of its own part still counts as kept, as before.
    expect(await keepTranscriptPart(call, s.id, part(1, [userLine("NEW words after the resume")], { offset: 500 }))).toMatchObject({ ok: true, status: 200 });
  });

  it("an organisation's erase removes every part in every region, and throws when a region fails", async () => {
    const us = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    const eu = await keyCall(w, PEOPLE.leo, { key: { transcripts: true } });
    const a = (await started(us)).session;
    const b = (await started(eu, 2)).session;
    await keepTranscriptPart(us, a.id, part(1, [userLine("x")]));
    await keepTranscriptPart(eu, b.id, part(1, [userLine("y", 2)]));
    store.failIn = new Set(["eu"]);
    await expect(eraseOrganisationWork(ORG, "script:test", w.deps)).rejects.toThrow("work_erase_failed:eu");
    expect(store.count(a.id)).toBe(0);
    expect(await getWorkSession(ORG, b.id, "eu", db())).not.toBeNull();
    store.failIn = new Set();
    await eraseOrganisationWork(ORG, "script:test", w.deps);
    expect(store.count(b.id)).toBe(0);
  });
});

describe("summaries and notes go through the server's scan", () => {
  it("removes what a compaction summary or a note held, and counts it", async () => {
    const call = await keyCall(w, PEOPLE.nina, { key: { transcripts: true } });
    const s = (await started(call)).session;
    const r = await sessionEvent(call, { v: 1, event: "compact", agentSessionId: sid(1), trigger: "auto", summary: `Set STRIPE_SECRET=${MADE_UP.envSecret}; the hook removed [removed: API key].` });
    expect(r.ok).toBe(true);
    const saved = await saveSessionNote(call, await fresh(s), { kind: "progress", text: "Write to jo@hearth.local about the cut-off." });
    expect(saved.ok).toBe(true);
    const notes = (await listWorkSessionNotes(ORG, s.id, "us", db())).rows;
    expect(notes[0]).toMatchObject({ text: "Set STRIPE_SECRET=[removed: secret]; the hook removed [removed: API key].", removed: { api_key: 1, secret: 1 } });
    expect(notes[1]).toMatchObject({ text: "Write to [removed: email address] about the cut-off.", removed: { email: 1 } });
    expect((await getWorkKey(call.key.id, w.control))?.hook).toMatchObject({ alert: "caught" });
  });
});

describe("the organisation's setting", () => {
  it("is the owners' to change, with who changed it and its change row; a member reads where it stands", async () => {
    await setOrganisationWorkTranscripts(ORG, false, NINA, w.control);
    expect(await setTranscriptsByOwner(await w.scope(PEOPLE.sam), true, w.deps)).toMatchObject({ ok: false, status: 403, error: "transcripts_owners" });
    const r = await setTranscriptsByOwner(await w.scope(PEOPLE.nina), true, w.deps);
    expect(r).toMatchObject({ ok: true, value: { on: true, row: { on: true, canChange: true, keysMayKeep: true, line: expect.stringMatching(/^For all of Lumen\. Owners only\. Turned on by you on \d{1,2} \w{3}\.$/) } } });
    expect(w.control.dump("organisation_changes").some((c) => c.kind === "work_transcripts.changed" && c.to === "on" && c.actor === NINA)).toBe(true);
    const sams = await transcriptsRowFor(await w.scope(PEOPLE.sam), w.deps);
    expect(sams).toMatchObject({ on: true, canChange: false, line: expect.stringMatching(/^For all of Lumen Notes\. Owners only\. Turned on by nina on /) });
    expect(sams!.keyHint).toBe("The whole conversation, with secrets and contact details removed on this computer and again on the server. Kept 180 days, in the United States. You, Lumen Notes' admins and Lumen's owners can open them.");
  });

  it("tells the make dialog why a key made now won't keep them, and lets only an owner turn them on there", async () => {
    await setOrganisationWorkTranscripts(ORG, false, NINA, w.control);
    const ninas = await transcriptsRowFor(await w.scope(PEOPLE.nina), w.deps);
    expect(ninas).toMatchObject({ keysMayKeep: false, noOwners: false, turnOnHere: true, keyOff: "Full transcripts are off for Lumen, so this key won't keep them." });
    const sams = await transcriptsRowFor(await w.scope(PEOPLE.sam), w.deps);
    expect(sams).toMatchObject({ turnOnHere: false, keyOff: expect.stringMatching(/Its owners can turn them on, on Work keys\.$/) });
    await setTranscriptsByOwner(await w.scope(PEOPLE.nina), true, w.deps);
    expect(await transcriptsRowFor(await w.scope(PEOPLE.nina), w.deps)).toMatchObject({ keysMayKeep: true, keyOff: null, turnOnHere: false });
  });

  it("says so when the organisation has no owners, since nobody can turn them on", async () => {
    await setOrganisationWorkTranscripts(ORG, false, NINA, w.control);
    await setOrganisationOwners(ORG, { remove: [NINA] }, "script:test", w.control);
    const row = await transcriptsRowFor(await w.scope(PEOPLE.nina), w.deps);
    expect(row).toMatchObject({ on: false, canChange: false, noOwners: true, turnOnHere: false, keysMayKeep: false });
    expect(row!.line).toMatch(/has no owners yet, so nobody can turn this on\. Whoever runs this copy of YouGrow adds one\.$/);
    expect(row!.keyOff).toMatch(/has no owners yet, so nobody can turn this on\./);
  });

  it("is off for a brand with no organisation, and gone while the switch is off", async () => {
    expect(await setTranscriptsByOwner(await w.scope(PEOPLE.hal), true, w.deps)).toMatchObject({ ok: false, error: "transcripts_no_organisation" });
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "");
    expect(await transcriptsRowFor(await w.scope(PEOPLE.nina), w.deps)).toBeNull();
  });
});

describe("the other region", () => {
  it("keeps a European key's parts in Europe's store", async () => {
    const eu = await keyCall(w, PEOPLE.leo, { key: { transcripts: true } });
    expect(eu.brand.id).toBe(LUMEN_EU);
    const s = (await started(eu)).session;
    expect(s.region).toBe("eu");
    await keepTranscriptPart(eu, s.id, part(1, [userLine("x")]));
    expect(store.linesOf("eu", s.id, 1)).toHaveLength(1);
    expect(store.linesOf("us", s.id, 1)).toHaveLength(0);
    expect(SAM).toBeTruthy();
  });
});
