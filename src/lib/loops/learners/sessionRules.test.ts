import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const brandMap = vi.hoisted(() => ({
  read: vi.fn(async (): Promise<unknown> => ({
    state: "ok",
    map: { rev: 2, identity: { name: "Fernhill Plants", category: "house plants", avoid: [] }, names: [{ name: "Potting Pal", aliases: [] }], subjects: [] },
  })),
}));
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: brandMap.read }));
const notes = vi.hoisted(() => ({ down: false }));
vi.mock("@/lib/tenant", async (original) => {
  const real = await original<typeof import("@/lib/tenant")>();
  return { ...real, getWorkSessionNote: (...a: Parameters<typeof real.getWorkSessionNote>) => (notes.down ? Promise.reject(new Error("down")) : real.getWorkSessionNote(...a)) };
});

import { listWorkRules } from "@/lib/tenant";
import { mergeLaneState, readBrandPointers, readLaneState, runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import type { TenantContext } from "@/lib/tenant/types";
import type { WorkSession } from "@/lib/work/sessions/types";
import { aStoredTask, OTHER_ORG } from "@/lib/work/testing/fixtures";
import { agentId, aNote, aSession } from "@/lib/work/testing/sessions";
import { FERNHILL, makeWorld, PRIYA, ROSA, type World } from "@/lib/work/testing/world";
import { loopWeekOf } from "../count";
import type { LearnLogEntry } from "../learnLog";
import { LOOP_RULES } from "../registry";
import { sumWeek } from "../testing/sumWeek";
import { runSessionRulesLearner, sessionRulesDue, type SessionRulesDeps } from "./sessionRules";
import { newLearnRun } from "./votes";

/**
 * The rules learner (Work task 68): Fernhill Plants' Priya and Rosa each repeat themselves to their
 * coding agents. Made-up brand, people and chats, with a block of copied rules in each summary as
 * real ones have.
 */

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 3_600_000;
const ctx: TenantContext = { tenantId: FERNHILL, region: "eu", source: "system" };
const KEYS: Record<string, string> = { [PRIYA]: `wk_${"priyalaptop".padEnd(20, "a")}`, [ROSA]: `wk_${"rosalaptop".padEnd(20, "a")}` };
const STAGING = "After a merge, check the change on staging without being asked.";

let w: World;
let logged: LearnLogEntry[];
let asked: string[];
let answer: string | null;

const summary = (messages: string[]) =>
  [
    "1. Primary Request and Intent:",
    "   Build the plant finder.",
    "6. All user messages:",
    ...messages.map((m) => `   - "${m}"`),
    "",
    "   Standing rules (CLAUDE.md, still in effect):",
    '   - "Never push to main without a review."',
    "7. Pending Tasks:",
    "   - None",
  ].join("\n");

/** A recorded chat with a summary, `daysAgo` before NOW. */
function chat(n: number, daysAgo: number, messages: string[] | string, over: Partial<WorkSession> = {}): string {
  const at = new Date(NOW.getTime() - daysAgo * 24 * HOUR).toISOString();
  const by = over.userId ?? PRIYA;
  const s = aSession({ keyId: KEYS[by]!, organisationId: OTHER_ORG, brandId: FERNHILL, region: "eu", userId: by, agentSessionId: agentId(n), startedAt: at, lastAt: at, startDay: at.slice(0, 10), lastDay: at.slice(0, 10), createdAt: at, updatedAt: at, ...over });
  const note = aNote(s, { n: 1, kind: "compaction", trigger: "auto", tool: "work_hook", text: typeof messages === "string" ? messages : summary(messages), at });
  const { id, ...row } = { ...s, notes: { n: 1, lastAt: at, closingId: null, summaryId: note.id } };
  const { id: noteId, ...noteRow } = note;
  w.control.seed("work_sessions", id, row);
  w.control.seed("work_session_notes", noteId, noteRow);
  return id;
}
/** One with no summary, as a short chat has none. */
function bare(n: number, daysAgo: number): void {
  const id = chat(n, daysAgo, "");
  const row = w.control.raw("work_sessions", id) as Record<string, unknown>;
  w.control.seed("work_sessions", id, { ...row, notes: { n: 0, lastAt: null, closingId: null, summaryId: null } });
}
const twoChats = () => [chat(1, 3, ["build the plant finder", "merged, check it on staging"]), chat(2, 1, ["thanks Marcus Webb liked it", "that's merged, now look at staging and tell Rosa"], { userId: ROSA })];
const learn = (over: Partial<SessionRulesDeps> = {}, run = newLearnRun({ deadlineMs: Date.now() + 60_000 })) =>
  runSessionRulesLearner(ctx, run, {
    db: w.control,
    controlDb: w.control,
    now: NOW,
    lookup: async (uids) => uids.map((uid) => ({ uid, displayName: uid === ROSA ? "Rosa Vale" : uid === PRIYA ? "Priya Shah" : "Nina Okoro" })),
    synthesize: async (prompt) => {
      asked.push(prompt);
      return answer;
    },
    log: (e) => void logged.push(e),
    ...over,
  });
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);
const waiting = async () => (await listWorkRules(ctx, "suggested", w.control)).map((r) => r.words);
const state = async () => (await readLaneState(ctx, w.control)).sessionRules;

beforeEach(() => {
  w = makeWorld(NOW.toISOString(), { oneDb: true });
  logged = [];
  asked = [];
  notes.down = false;
  answer = JSON.stringify({ rules: [{ text: STAGING, same: 0, acts: false, said: [{ chat: 1, message: 2 }, { chat: 2, message: 2 }] }] });
  for (const s of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_RULES_ENABLED", "LOOPS_ENABLED", "WORK_SESSION_LEARNING_ENABLED", "BRAND_MAP_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a run", () => {
  it("suggests what 2 chats repeat, and keeps where it was seen", async () => {
    const ids = twoChats();
    expect(await learn()).toEqual({ outcome: "learned", suggested: 1, rows: 2 });
    const [rule] = await listWorkRules(ctx, "suggested", w.control);
    expect(rule).toMatchObject({ words: STAGING, from: "learner", seen: { chats: 2, of: 2, people: 2 }, sessions: [ids[1], ids[0]] });
    expect(await state()).toMatchObject({ at: NOW.toISOString(), chats: 2, unread: 0 });
    expect(logged).toMatchObject([{ outcome: "learned", via: "chats", scope: "work_rules", entries: 2 }]);
    expect(sumWeek(w.control, FERNHILL, loopWeekOf(NOW))).toMatchObject({ r: { work_rules: { learned: 1 } } });
  });

  it("shows the model what people typed and nothing else: no name, and no rule copied from a file", async () => {
    twoChats();
    await learn();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Chat 1\n1. build the plant finder\n2. merged, check it on staging\n\nChat 2\n");
    expect(asked[0]).toContain("now look at staging and tell [person]");
    for (const never of ["Marcus", "Webb", "Rosa", "Priya", "Never push to main", "Primary Request", "Build the plant finder."]) expect(asked[0], never).not.toContain(never);
  });

  it("keeps no word anyone typed, in the list, the lane's state or a log line", async () => {
    twoChats();
    await learn();
    const kept = JSON.stringify([await listWorkRules(ctx, "suggested", w.control), await readLaneState(ctx, w.control), logged]);
    for (const typed of ["plant finder", "look at staging", "Marcus"]) expect(kept).not.toContain(typed);
  });

  it("refuses a rule that names someone, and one that rests on a message no one sent", async () => {
    twoChats();
    answer = JSON.stringify({ rules: [{ text: "Tell Rosa when a change is live.", same: 0, acts: false, said: [{ chat: 1, message: 1 }, { chat: 2, message: 1 }] }, { text: "Write tests first.", same: 0, acts: false, said: [{ chat: 1, message: 1 }, { chat: 2, message: 9 }] }] });
    expect(await learn()).toMatchObject({ outcome: "refused", reason: "trust", code: "name" });
    expect(await waiting()).toEqual([]);
  });

  it("takes nothing repeating for a good answer, and waits its week", async () => {
    twoChats();
    answer = '{"rules":[]}';
    expect(await learn()).toMatchObject({ outcome: "refused", reason: "floor", code: "nothing_repeats" });
    expect((await state())?.at).toBe(NOW.toISOString());
  });

  it("says how many chats it couldn't read, and never counts them as chats that said nothing", async () => {
    twoChats();
    chat(3, 2, "A summary in a shape nobody has seen.");
    chat(4, 2, "");
    bare(5, 2);
    // A list of messages with none in quotes is one it couldn't read either.
    chat(6, 2, "6. All user messages:\n   - Asked for the plant finder.\n7. Pending Tasks:");
    await learn();
    expect(await state()).toMatchObject({ chats: 2, unread: 1 + 1 + 1 + 1, countedAt: NOW.toISOString() });
    expect((await listWorkRules(ctx, "suggested", w.control))[0]?.seen?.of).toBe(2);
  });
});

describe("which chats", () => {
  it("counts a fork and the chat it came from as one, so one ask is not two", async () => {
    chat(1, 3, ["build the plant finder", "merged, check it on staging"]);
    chat(2, 1, ["build the plant finder", "merged, check it on staging", "and on phones"]);
    expect(await learn()).toEqual({ outcome: "waiting", why: "chats", rows: 2 });
    expect(asked).toEqual([]);
  });

  it("never reads another brand's, nor one past 28 days", async () => {
    chat(1, 3, ["merged, check it on staging"]);
    chat(2, 1, ["check it on staging"], { brandId: "ten_other" });
    chat(3, 30, ["check it on staging"]);
    expect(await learn()).toEqual({ outcome: "waiting", why: "chats", rows: 1 });
  });

  /** A chat on a task only another brand sees. */
  const privately = (n: number, daysAgo: number, messages: string[]) => {
    const task = aStoredTask({ organisationId: OTHER_ORG, brandId: "ten_other" });
    const { id, ...row } = task;
    w.control.seed("work_tasks", id, row);
    const stream = { taskId: id, brandId: "ten_other", region: "eu" as const, workstream: "Funding" };
    return chat(n, daysAgo, messages, { taskIds: [id], streams: [stream], linkedAny: true, linked: { how: "branch", at: NOW.toISOString(), by: { kind: "coding_agent", id: KEYS[PRIYA]! } } });
  };

  it("leaves out one on a task not everyone in the brand sees", async () => {
    twoChats();
    privately(3, 1, ["the bank said yes, check it on staging"]);
    await learn();
    expect(asked[0]).not.toContain("the bank said yes");
    expect(asked[0]).toContain("in 2 recorded chats");
  });

  it("leaves out a chat forked from a private one too: it holds the same words and is on no task", async () => {
    twoChats();
    const said = ["the bank said yes to the bridge loan", "check it on staging"];
    privately(3, 2, said);
    chat(4, 1, [...said, "now the other way"]);
    await learn();
    expect(asked[0]).not.toContain("the bank said yes");
    expect(asked[0]).toContain("in 2 recorded chats");
  });
});

describe("when", () => {
  it("is due once a day until it has an answer, then a week on by the day", () => {
    const at = "2026-12-14T18:00:00.000Z";
    expect(sessionRulesDue(undefined, NOW)).toBe(true);
    expect(sessionRulesDue({ triedAt: "2026-12-21T01:00:00.000Z" }, NOW)).toBe(false);
    expect(sessionRulesDue({ triedAt: "2026-12-20T09:00:00.000Z" }, NOW)).toBe(true);
    expect(sessionRulesDue({ triedAt: at, at }, NOW)).toBe(true);
    expect(sessionRulesDue({ triedAt: at, at: "2026-12-15T00:00:00.000Z" }, NOW)).toBe(false);
  });

  it("asks once a week, and only once 2 chats are new or have a newer summary", async () => {
    twoChats();
    await learn();
    expect(await learn({ now: later(24) })).toMatchObject({ why: "day" });
    expect(await learn({ now: later(7 * 24) })).toMatchObject({ why: "chats" });
    chat(3, -6, ["use the blue pots"]);
    expect(await learn({ now: later(8 * 24) })).toMatchObject({ why: "chats" });
    chat(4, -7, ["check staging again please"]);
    answer = JSON.stringify({ rules: [{ text: "Look at staging once it is merged.", same: 1, acts: false, said: [{ chat: 1, message: 2 }, { chat: 2, message: 2 }, { chat: 4, message: 1 }] }] });
    expect(await learn({ now: later(9 * 24) })).toMatchObject({ outcome: "refused", reason: "floor", code: "nothing_new" });
    expect(asked).toHaveLength(2);
    expect(await waiting()).toEqual([STAGING]);
    expect((await listWorkRules(ctx, "suggested", w.control))[0]?.seen).toEqual({ chats: 3, of: 4, people: 2 });
  });

  it("asks once when two instances visit at once", async () => {
    twoChats();
    const both = await Promise.all([learn(), learn()]);
    expect(both.map((b) => b.outcome).sort()).toEqual(["learned", "waiting"]);
    expect(asked).toHaveLength(1);
  });

  it("leaves the list as it was when a run fails, and tries again the next day, not the same one", async () => {
    twoChats();
    for (const [bad, code] of [[null, "model"], ["not json", "answer"]] as const) {
      answer = bad;
      const at = later(bad === null ? 0 : 24);
      expect(await learn({ now: at })).toMatchObject({ outcome: "refused", reason: "error", code });
      // The card can say this look failed: it is the last one.
      expect(await state()).toMatchObject({ failedAt: at.toISOString(), triedAt: at.toISOString() });
      expect(await learn({ now: new Date(at.getTime() + HOUR) })).toMatchObject({ why: "day" });
    }
    expect(await learn({ now: later(48), lookup: async () => Promise.reject(new Error("down")) })).toMatchObject({ reason: "error", code: "read" });
    expect(await waiting()).toEqual([]);
    expect((await state())?.at).toBeUndefined();
    answer = '{"rules":[]}';
    expect(await learn({ now: later(72) })).toMatchObject({ reason: "floor" });
    expect(await state()).toMatchObject({ failedAt: later(48).toISOString(), triedAt: later(72).toISOString(), countedAt: later(72).toISOString() });
  });

  it("fails when a chat can't be read just now, rather than learn from the rest and call it read", async () => {
    twoChats();
    notes.down = true;
    expect(await learn()).toMatchObject({ outcome: "refused", reason: "error", code: "read" });
    expect(asked).toEqual([]);
    expect(await state()).toEqual({ triedAt: NOW.toISOString(), failedAt: NOW.toISOString() });
    notes.down = false;
    expect(await learn({ now: later(24) })).toMatchObject({ outcome: "learned" });
  });

  it("keeps the day's turn when the run has no time or no calls left", async () => {
    twoChats();
    expect(await learn({ clock: () => 0 }, newLearnRun({ deadlineMs: LOOP_RULES.learnStartMs - 1 }))).toMatchObject({ reason: "budget", code: "time" });
    expect(await learn({}, newLearnRun({ deadlineMs: Date.now() + 60_000, callsToday: LOOP_RULES.learnCallsPerDay }))).toMatchObject({ reason: "budget", code: "day" });
    expect(asked).toEqual([]);
    // It never began, so it isn't a look that failed.
    expect(await state()).toBeUndefined();
    expect(await learn()).toMatchObject({ outcome: "learned" });
  });

  it("reads nothing while paused, or with the switch off", async () => {
    twoChats();
    vi.stubEnv("WORK_SESSION_LEARNING_ENABLED", "");
    expect(await learn()).toEqual({ outcome: "waiting", why: "switch", rows: 0 });
    vi.stubEnv("WORK_SESSION_LEARNING_ENABLED", "true");
    await runLoopsTransaction(ctx, async (txn) => writeBrandPointersTx(txn, ctx, { ...(await readBrandPointers(ctx, w.control)), pause: { session_rules: { at: NOW.toISOString() } } }, w.control), w.control);
    expect(await learn()).toEqual({ outcome: "waiting", why: "paused", rows: 0 });
    expect(await state()).toBeUndefined();
    expect(logged).toEqual([]);
  });

  it("leaves the rest of the lane's state alone", async () => {
    twoChats();
    await mergeLaneState(ctx, { introAt: NOW.toISOString(), runs: 4 }, w.control);
    await learn();
    expect(await readLaneState(ctx, w.control)).toMatchObject({ introAt: NOW.toISOString(), runs: 4, sessionRules: { chats: 2 } });
  });
});
