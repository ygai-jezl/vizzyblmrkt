import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  brandMap: vi.fn(async (): Promise<unknown> => ({
    state: "ok",
    map: { rev: 2, identity: { name: "Acme", category: "clinic scheduling", avoid: [] }, names: [{ name: "Acme Studio", aliases: [] }], subjects: [] },
  })),
}));
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: reads.brandMap }));
const team = vi.hoisted(() => ({ now: vi.fn(async (): Promise<unknown> => ({ names: { uid_1: "Sam Rivera", uid_2: "A team member" }, onTeam: new Set(["uid_1", "uid_2"]) })) }));
vi.mock("@/lib/team/names", async (real) => ({ ...(await real<typeof import("@/lib/team/names")>()), teamMembersNow: team.now }));

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { AgentActionSchema, type AgentAction } from "@/lib/types/agentAction";
import { WORK_LOG_DRAFT_ACTION } from "@/lib/work/draft";
import { WORK_SUGGEST_ACTION } from "@/lib/work/suggestion";
import { editLoopOfKind, editLoopOfScope, editLoopsOn } from "./registry";
import { WORK_EDIT_LOOP, workPairOf } from "./work";

/**
 * Vizzy's Work drafts as an edit loop (Work task 55): the tasks Vizzy suggested and the Log notes it
 * drafted that Acme's team changed before adding or saving them, cleaned before any model sees them.
 * The team, the customer and the tasks are made up.
 */

const TENANT = "ten_A";
const ctx: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
const other: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "uid_9" };
const T = "2027-01-10T10:00:00.000Z";
const at = (day: number) => new Date(Date.parse(T) + day * 86_400_000).toISOString();

const SUGGESTED = {
  title: "Publish a getting started guide",
  description: "Write a guide for Acme Studio so a new clinic books its first visit. Ask Priya Okafor to review it at https://example.test/guide.",
  stage: "customers",
  brandId: TENANT,
  typedLinks: [],
  measure: null,
  proposed: null,
  from: "from today's log",
  why: "Three clinics asked how to start.",
};
const ADDED = {
  id: "wt_aaaaaaaaaaaaaaaaaaaa",
  ref: 12,
  title: "Getting started guide for new clinics",
  description: "A short guide for Acme Studio so a new clinic books its first visit in 10 minutes. Priya Okafor reviews it.",
  status: "todo",
  stage: "customers",
  brandId: TENANT,
  mustHave: false,
  typedLinks: [],
  measure: null,
};
const DRAFTED = { workstream: "Pricing page", state: "doing", note: "Copy done, waiting on Sam for the screenshots.", links: [], taskId: null, ref: null, brandId: TENANT };
const SAVED = { workstream: "Pricing page", note: "The copy is done. sam sends the screenshots on Friday, then it goes live." };

let db: FakeFirestore;
let n = 0;

type Scope = "work_task" | "work_log";

/** One of Acme's agent actions in its stored shape, checked against the schema. */
function seedAction(scope: Scope, over: Partial<AgentAction> = {}): AgentAction["id"] {
  n += 1;
  const id = `aa_${n.toString(16).padStart(40, "0")}` as AgentAction["id"];
  const task = scope === "work_task";
  const target = task ? { type: "work_task" as const, id: `wt_${"b".repeat(19)}${"abcdefghij"[n % 10]}` } : { type: "work_log" as const, id: `wl_${n.toString(16).padStart(24, "0")}` };
  const row: AgentAction = {
    id,
    tenantId: TENANT,
    dedupeKey: `${task ? WORK_SUGGEST_ACTION : WORK_LOG_DRAFT_ACTION}|r${n}`,
    agent: "vizzy",
    action: task ? WORK_SUGGEST_ACTION : WORK_LOG_DRAFT_ACTION,
    mode: "suggest",
    target,
    targetKey: `${target.type}:${target.id}`,
    personId: null,
    productUserId: null,
    state: "acted",
    rev: 2,
    proposal: task ? { task: SUGGESTED } : { entry: DRAFTED },
    basis: null,
    fieldIds: [],
    signals: [],
    draft: null,
    review: null,
    requestedBy: { type: "agent", id: "vizzy" },
    decidedBy: null,
    decidedAt: null,
    actedBy: { type: "member", id: "uid_1" },
    actedAt: at(1),
    result: task ? { task: ADDED, edited: ["title", "description"] } : { logId: target.id, edited: ["note"], entry: SAVED },
    undo: null,
    undoneBy: null,
    undoneAt: null,
    declined: null,
    expiresAt: at(60),
    clearDetailsOnClose: false,
    detailsClearedAt: null,
    blankedFieldIds: [],
    createdAt: T,
    updatedAt: at(1),
    ...over,
  };
  AgentActionSchema.parse(row);
  db.seed("agent_actions", id, row as unknown as Record<string, unknown>);
  return id;
}

beforeEach(() => {
  db = new FakeFirestore();
  db.seed("tenant_users", "tu_1", { id: "tu_1", userId: "uid_2", tenantId: TENANT, role: "member", joinedAt: T });
  db.seed("tenant_users", "tu_9", { id: "tu_9", userId: "uid_9", tenantId: "ten_B", role: "admin", joinedAt: T });
  for (const sw of ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DRAFT_LEARNING_ENABLED", "BRAND_MAP_ENABLED"]) vi.stubEnv(sw, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  reads.brandMap.mockClear();
  team.now.mockClear();
});

describe("the Work edit loop", () => {
  it("is found by each of its scopes and by Vizzy chat's kind", () => {
    expect(WORK_EDIT_LOOP.scopes).toEqual(["work_task", "work_log"]);
    for (const s of WORK_EDIT_LOOP.scopes) expect(editLoopOfScope(s)).toBe(WORK_EDIT_LOOP);
    expect(editLoopOfKind("vizzy_chat")).toBe(WORK_EDIT_LOOP);
    // A decision Vizzy drafts is a pick, not words: no loop learns from it.
    expect(editLoopOfScope("work_decision")).toBeNull();
  });

  it("is on only with Work, Vizzy's Work tools, the loops and its own switch all on", () => {
    expect(WORK_EDIT_LOOP.isOn()).toBe(true);
    expect(editLoopsOn()).toContain(WORK_EDIT_LOOP);
    for (const sw of ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DRAFT_LEARNING_ENABLED"]) {
      vi.stubEnv(sw, "1");
      expect(WORK_EDIT_LOOP.isOn(), sw).toBe(false);
      expect(editLoopsOn(), sw).not.toContain(WORK_EDIT_LOOP);
      vi.stubEnv(sw, "true");
    }
  });

  it("reads only the tasks Vizzy suggested that this brand's team changed in words before adding, newest first", async () => {
    const older = seedAction("work_task", { createdAt: T });
    const newer = seedAction("work_task", { createdAt: at(2), actedAt: at(3), updatedAt: at(3), expiresAt: at(40) });
    // A coding agent's suggestion never teaches Vizzy, whatever the person changed.
    seedAction("work_task", { agent: "coding_agent", proposal: { task: SUGGESTED, key: { id: "wk_aaaaaaaaaaaaaaaaaaaa", userId: "uid_1", app: "claude_code" } } });
    // Added as Vizzy wrote it, or with only a stage or a kind of win changed: no words to learn from.
    seedAction("work_task", { result: { task: { ...ADDED, title: SUGGESTED.title, description: SUGGESTED.description }, edited: [] } });
    seedAction("work_task", { result: { task: { ...ADDED, title: SUGGESTED.title, description: SUGGESTED.description, stage: "market" }, edited: ["stage"] } });
    // Dismissed or still waiting: nothing was kept to compare.
    seedAction("work_task", { state: "declined", actedAt: null, actedBy: null, result: null, declined: { reason: "dismissed", why: "wrong" } });
    seedAction("work_task", { state: "proposed", actedAt: null, actedBy: null, result: null });
    // Another brand's.
    seedAction("work_task", { tenantId: "ten_B" });

    const pairs = await WORK_EDIT_LOOP.readPairs(ctx, "work_task", db);
    expect(pairs.map((p) => p.id)).toEqual([newer, older]);
    expect(pairs[0]).toMatchObject({
      scope: "work_task",
      at: at(3),
      original: `${SUGGESTED.title}\n\n${SUGGESTED.description}`,
      final: `${ADDED.title}\n\n${ADDED.description}`,
    });
    expect(pairs[0]!.wordsChanged).toBeGreaterThan(3);
    // The other scope and a scope that isn't Work's read none of them.
    expect(await WORK_EDIT_LOOP.readPairs(ctx, "work_log", db)).toEqual([]);
    expect(await WORK_EDIT_LOOP.readPairs(ctx, "work_decision", db)).toEqual([]);
    expect((await WORK_EDIT_LOOP.readPairs(other, "work_task", db)).map((p) => p.id)).toHaveLength(1);
  });

  it("reads the Log notes Vizzy drafted that the team changed before saving, and leaves out a note saved before saves kept its words", async () => {
    const saved = seedAction("work_log");
    seedAction("work_log", { result: { logId: "wl_000000000000000000000abc", edited: ["note"] } });
    seedAction("work_log", { result: { logId: "wl_000000000000000000000abd", edited: [], entry: { workstream: DRAFTED.workstream, note: DRAFTED.note } } });
    const pairs = await WORK_EDIT_LOOP.readPairs(ctx, "work_log", db);
    expect(pairs.map((p) => p.id)).toEqual([saved]);
    expect(pairs[0]).toMatchObject({ scope: "work_log", original: `Pricing page\n\n${DRAFTED.note}`, final: `Pricing page\n\n${SAVED.note}` });
    expect(await WORK_EDIT_LOOP.readPairs(ctx, "work_task", db)).toEqual([]);
  });

  it("shows only the passages that changed, with the team, the customer, links and figures taken out and the brand's own name kept", async () => {
    seedAction("work_task");
    seedAction("work_log");
    for (const scope of WORK_EDIT_LOOP.scopes) {
      const pairs = await WORK_EDIT_LOOP.readPairs(ctx, scope, db);
      const prepared = await WORK_EDIT_LOOP.prepare(ctx, pairs, db);
      expect(prepared.kept).toHaveLength(1);
      const shown = `${prepared.shown[0]!.draft}\n${prepared.shown[0]!.sent}`;
      for (const gone of ["Priya", "Okafor", "Sam", "example.test", "10"]) expect(shown, `${scope} ${gone}`).not.toContain(gone);
      if (scope === "work_task") {
        expect(shown).toContain("Acme Studio");
        expect(shown).toContain("[link]");
        expect(shown).toContain("[figure]");
      }
      expect(shown).toContain(scope === "work_task" ? "[name]" : "[person]");
      // A teammate's name goes however it is written, lower case too.
      expect(shown).not.toMatch(/\bsam\b/i);
      expect(prepared.namesSomeone(scope === "work_task" ? "Ask Priya before you suggest a review." : "Say when sam sends anything.")).toBe(true);
      expect(prepared.namesSomeone("Say who reviews a task in its description.")).toBe(false);
    }
    // The team is read for this brand: its member rows and whoever saved the drafts.
    const asked = team.now.mock.calls.at(-1) as unknown as [TenantContext, string[]];
    expect(asked[0].tenantId).toBe(TENANT);
    expect(new Set(asked[1])).toEqual(new Set(["uid_2", "uid_1"]));
  });

  it("goes without learning while the team's names can't be read", async () => {
    seedAction("work_log");
    const pairs = await WORK_EDIT_LOOP.readPairs(ctx, "work_log", db);
    team.now.mockResolvedValueOnce(null);
    await expect(WORK_EDIT_LOOP.prepare(ctx, pairs, db)).rejects.toThrow("team_names_unread");
  });

  it("teaches only from a change of 3 words or more", () => {
    const base = { id: "aa_1", at: T, scope: "work_log" as const, by: null };
    expect(WORK_EDIT_LOOP.changedEnough({ ...base, original: "Pricing page\n\nCopy done.", final: "Pricing page\n\nCopy done today.", wordsChanged: 1 })).toBe(false);
    expect(WORK_EDIT_LOOP.changedEnough({ ...base, original: "Pricing page\n\nCopy done.", final: "Pricing page\n\nThe copy is done and checked.", wordsChanged: 5 })).toBe(true);
  });

  it("takes as evidence only this brand's changed drafts by Vizzy in the scope, and throws when a read fails", async () => {
    const a = seedAction("work_task");
    const b = seedAction("work_task", { createdAt: at(2), actedAt: at(4), updatedAt: at(4), expiresAt: at(40) });
    const note = seedAction("work_log");
    const agent = seedAction("work_task", { agent: "coding_agent", proposal: { task: SUGGESTED, key: { id: "wk_aaaaaaaaaaaaaaaaaaaa", userId: "uid_1", app: "claude_code" } } });
    const same = seedAction("work_task", { result: { task: { ...ADDED, title: SUGGESTED.title, description: SUGGESTED.description }, edited: [] } });

    const ok = await WORK_EDIT_LOOP.readEvidence(ctx, "work_task", [a, b], db);
    if ("code" in ok) throw new Error("expected evidence");
    expect(ok).toMatchObject({ changed: 2, newestAt: at(4) });
    expect(ok.namesSomeone("Name Priya Okafor as the reviewer.")).toBe(true);
    expect(ok.namesSomeone("Keep the title to what the task delivers.")).toBe(false);

    for (const ids of [[a, agent], [a, same], [a, note], [a, "wt_aaaaaaaaaaaaaaaaaaaa"]]) expect(await WORK_EDIT_LOOP.readEvidence(ctx, "work_task", ids, db), ids.join()).toEqual({ code: "evidence" });
    expect(await WORK_EDIT_LOOP.readEvidence(ctx, "work_decision", [a, b], db)).toEqual({ code: "evidence" });
    // Another brand reads none of Acme's.
    expect(await WORK_EDIT_LOOP.readEvidence(other, "work_task", [a, b], db)).toEqual({ code: "evidence" });
    // A read that fails throws, so the learner tries again instead of remembering a refusal.
    reads.brandMap.mockRejectedValueOnce(new Error("map down"));
    await expect(WORK_EDIT_LOOP.readEvidence(ctx, "work_task", [a, b], db)).rejects.toThrow("map down");
    team.now.mockResolvedValueOnce(null);
    await expect(WORK_EDIT_LOOP.readEvidence(ctx, "work_task", [a, b], db)).rejects.toThrow("team_names_unread");
    const notes = await WORK_EDIT_LOOP.readEvidence(ctx, "work_log", [note, seedAction("work_log")], db);
    if ("code" in notes) throw new Error("expected evidence");
    expect(notes.namesSomeone("Credit sam when the screenshots land.")).toBe(true);
  });

  it("says when each draft was added or saved, for this brand's only", async () => {
    const a = seedAction("work_task", { actedAt: at(5), updatedAt: at(5) });
    const theirs = seedAction("work_task", { tenantId: "ten_B" });
    expect(await WORK_EDIT_LOOP.readAt(ctx, [a, theirs, "not_an_id"], db)).toEqual([{ id: a, at: at(5) }]);
  });

  it("names its drafts for the learning prompt by scope", () => {
    expect(WORK_EDIT_LOOP.words("work_task")).toContain("tasks Vizzy suggested");
    expect(WORK_EDIT_LOOP.words("work_log")).toContain("notes Vizzy drafted");
  });

  it("pairs a task with no description, and nothing that isn't Vizzy's draft of that kind", () => {
    const row = (over: Partial<AgentAction>) => ({ id: "aa_1", agent: "vizzy", action: WORK_SUGGEST_ACTION, state: "acted", actedAt: T, ...over }) as AgentAction;
    const p = workPairOf(row({ proposal: { task: { ...SUGGESTED, description: "" } }, result: { task: { ...ADDED, description: null } } }), "work_task");
    expect(p).toMatchObject({ original: SUGGESTED.title, final: ADDED.title });
    expect(workPairOf(row({ proposal: { task: SUGGESTED }, result: { task: ADDED } }), "work_log")).toBeNull();
    expect(workPairOf(row({ agent: "retro", proposal: { task: SUGGESTED }, result: { task: ADDED } }), "work_task")).toBeNull();
    expect(workPairOf(null, "work_task")).toBeNull();
  });
});
