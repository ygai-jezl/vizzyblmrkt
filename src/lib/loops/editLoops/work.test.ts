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

import { organisationIdFor, repointBrandWork } from "@/lib/tenant";
import { moveBrandToNewOrganisation } from "@/lib/tenant/organisations";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { AgentActionSchema, type AgentAction } from "@/lib/types/agentAction";
import { agentDraftWorkLog, agentSuggestWorkTask } from "@/lib/work/agentApi";
import { WORK_LOG_DRAFT_ACTION } from "@/lib/work/draft";
import { saveLogDraft } from "@/lib/work/drafts";
import { addTask, editTask, removeTask } from "@/lib/work/service";
import { WORK_SUGGEST_ACTION } from "@/lib/work/suggestion";
import { addSuggestion } from "@/lib/work/suggestions";
import { aStoredTask, LUMEN_EU, LUMEN_US, NINA, ORG, PERSON, taskId } from "@/lib/work/testing/fixtures";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import type { WorkLogRowOf } from "@/lib/work/types";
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

/** What a draft became, as Work keeps it: its task, or its line of the Log, for this brand. */
function seedKept(row: AgentAction, brandId: string | null) {
  const at = { organisationId: organisationIdFor(row.tenantId), brandId, region: "us" as const };
  const { task, logId } = row.result as { task?: { id: string; title: string }; logId?: string };
  if (task) db.seed("work_tasks", task.id, aStoredTask({ ...at, id: task.id, title: task.title, addedFrom: row.tenantId }) as unknown as Record<string, unknown>);
  if (logId) db.seed("work_log", logId, { ...at, id: logId, kind: "entry", day: "2027-01-11", at: T, source: PERSON, taskId: null, workstream: SAVED.workstream, state: "doing", note: SAVED.note, links: [] } satisfies WorkLogRowOf<"entry">);
}

/** One of Acme's agent actions in its stored shape, checked against the schema, with what it became in Work. */
function seedAction(scope: Scope, over: Partial<AgentAction> = {}, keptFor?: string | null): AgentAction["id"] {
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
  if (row.result) {
    // Each became a task, or a line of the Log, of its own.
    const was = row.result as { task?: Record<string, unknown> };
    row.result = was.task ? { ...was, task: { ...was.task, id: taskId() } } : { ...was, logId: `wl_${n.toString(16).padStart(24, "0")}` };
    seedKept(row, keptFor === undefined ? row.tenantId : keptFor);
  }
  AgentActionSchema.parse(row);
  db.seed("agent_actions", id, row as unknown as Record<string, unknown>);
  return id;
}

/** A brand, in an organisation when it has one. */
const seedBrand = (id: string, organisationId?: string) =>
  db.seed("tenants", id, { tenantName: "Acme", rootDomain: "acme.example", ownerId: "uid_1", status: "active", region: "us", allowedOrigins: [], createdAt: T, updatedAt: T, ...(organisationId ? { organisationId } : {}) });
/** Acme's organisation, under the id its Work was kept by before it had one. */
const ACME = organisationIdFor(TENANT);
/** It, with these brands and one owner. */
const seedOrg = (brandIds: string[]) => db.seed("organisations", ACME, { name: "Acme Group", plan: "free", planSince: T, brandIds, ownerIds: ["uid_1"], createdBy: "uid_1", createdAt: T, updatedAt: T });

beforeEach(() => {
  db = new FakeFirestore();
  seedBrand(TENANT);
  seedBrand("ten_B");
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
    // A decision Vizzy drafts is a pick, not words: a loop of its own learns from it (workDecision.test.ts).
    expect(WORK_EDIT_LOOP.scopes).not.toContain("work_decision");
    expect(editLoopOfScope("work_decision")).not.toBe(WORK_EDIT_LOOP);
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
    seedAction("work_task", { tenantId: "ten_B", proposal: { task: { ...SUGGESTED, brandId: "ten_B" } }, result: { task: { ...ADDED, brandId: "ten_B" }, edited: ["title"] } });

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

  it("learns only from what everyone in the brand sees: never a task only owners see, or another brand's", async () => {
    // Drafted for one brand (null: the whole business) and kept for another: both sides are read, so both count.
    const pair = (scope: Scope, from: string | null, to: string | null) => seedAction(scope, { proposal: scope === "work_task" ? { task: { ...SUGGESTED, brandId: from } } : { entry: { ...DRAFTED, brandId: from } } }, to);
    const read = async (scope: Scope) => new Set((await WORK_EDIT_LOOP.readPairs(ctx, scope, db)).map((p) => p.id));
    const made = WORK_EDIT_LOOP.scopes.map((s) => {
      const scope = s as Scope;
      const mine = pair(scope, TENANT, TENANT);
      const whole = [pair(scope, null, null), pair(scope, null, TENANT), pair(scope, TENANT, null)];
      const theirs = [pair(scope, "ten_B", "ten_B"), pair(scope, "ten_B", TENANT), pair(scope, TENANT, "ten_B")];
      return { scope, mine, whole, theirs };
    });

    // With no organisation yet, or as its organisation's one brand, everyone sees the whole business's.
    for (const { scope, mine, whole } of made) expect(await read(scope)).toEqual(new Set([mine, ...whole]));
    seedBrand(TENANT, ACME);
    seedOrg([TENANT]);
    for (const { scope, mine, whole } of made) expect(await read(scope)).toEqual(new Set([mine, ...whole]));

    // As one of two brands, whole business tasks are for the owners.
    seedOrg([TENANT, "ten_B"]);
    for (const { scope, mine, whole, theirs } of made) {
      expect(await read(scope)).toEqual(new Set([mine]));
      for (const id of [...whole, ...theirs]) expect(await WORK_EDIT_LOOP.readEvidence(ctx, scope, [mine, id], db), id).toEqual({ code: "evidence" });
      expect(await WORK_EDIT_LOOP.readEvidence(ctx, scope, [mine], db)).toMatchObject({ changed: 1 });
    }
  });

  it("reads on past newer drafts that teach it nothing, so they never hide its own", async () => {
    seedBrand(TENANT, ACME);
    seedOrg([TENANT, "ten_B"]);
    const mine = seedAction("work_task");
    const newer = { createdAt: at(2), actedAt: at(3), updatedAt: at(3), expiresAt: at(40) };
    for (let i = 0; i < 45; i++) seedAction("work_task", { ...newer, proposal: { task: { ...SUGGESTED, brandId: null } } }, null);
    expect((await WORK_EDIT_LOOP.readPairs(ctx, "work_task", db)).map((p) => p.id)).toEqual([mine]);
  });

  it("tries again when it can't tell who sees a draft", async () => {
    seedBrand(TENANT, ACME);
    seedOrg([TENANT]);
    const id = seedAction("work_task");
    const real = db.collection.bind(db);
    for (const [down, says] of [
      ["organisations", "organisations down"],
      ["work_tasks", "work_unread"],
    ] as const) {
      const spy = vi.spyOn(db, "collection").mockImplementation((name: string) => {
        if (name === down) throw new Error(`${name} down`);
        return real(name);
      });
      await expect(WORK_EDIT_LOOP.readPairs(ctx, "work_task", db)).rejects.toThrow(says);
      await expect(WORK_EDIT_LOOP.readEvidence(ctx, "work_task", [id], db)).rejects.toThrow(says);
      spy.mockRestore();
    }
    expect(await WORK_EDIT_LOOP.readPairs(ctx, "work_task", db)).toHaveLength(1);
  });

  it("learns from the rest when one task is in a shape this build can't read", async () => {
    const [good, odd] = [seedAction("work_task"), seedAction("work_task")];
    const kept = (db.raw("agent_actions", odd) as unknown as { result: { task: { id: string } } }).result.task.id;
    db.seed("work_tasks", kept, { ...db.raw("work_tasks", kept), status: "a_status_from_a_newer_build" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await WORK_EDIT_LOOP.readPairs(ctx, "work_task", db)).map((p) => p.id)).toEqual([good]);
    expect(await WORK_EDIT_LOOP.readEvidence(ctx, "work_task", [good, odd], db)).toEqual({ code: "evidence" });
    warn.mockRestore();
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
    const base = { id: "aa_1", at: T, scope: "work_log" as const, by: null, draftedFor: TENANT, keptAs: "wl_000000000000000000000abc" };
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

/** The same through Work's own steps, for Lumen's two brands: Nina owns the organisation, Sam is a member of one brand. */
describe("the Work edit loop, as Work changes after", () => {
  const lumen: TenantContext = { ...PEOPLE.nina, source: "agent" };
  const SECRET = "We are selling the company, so no one new starts until the buyer signs.";
  let w: World;
  let one: FakeFirestore;
  beforeEach(() => {
    w = makeWorld(T, { oneDb: true });
    one = w.control;
  });

  const nina = () => w.scope(PEOPLE.nina);
  const done = <V,>(r: { ok: true; value: V } | { ok: false; error: string }): V => {
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const cardId = (r: { status: number; body: unknown }) => {
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return (r.body as { card: { id: AgentAction["id"] } }).card.id;
  };
  const newTask = async (brandId: string | null) => done(await addTask(await nina(), { title: "Quarter plan", brandId }, w.deps)).task.task.ref;
  const moveTask = async (ref: number, brandId: string | null) => done(await editTask(await nina(), ref, { brandId }, w.deps));
  /** Vizzy drafts a note, on a task or for a brand by name. */
  const draftNote = async (on: { task: number } | { brand: string }) => cardId(await agentDraftWorkLog(lumen, { tool: "draft_work_log", workstream: "Quarter plan", note: "Draft ready.", ...on }, w.deps));
  /** Nina saves it in her own words, on this task or none. */
  const saveNote = async (id: AgentAction["id"], to: { ref?: number; brandId?: string | null }) => done(await saveLogDraft(await nina(), { workstream: "Quarter plan", state: "doing", note: SECRET, links: [], draft: { id, rev: 1 }, ...to }, w.deps)).row;
  const teaches = async (scope: Scope) => (await WORK_EDIT_LOOP.readPairs(lumen, scope, one as unknown as FirestoreLike)).map((p) => p.final);

  it("a note teaches only when the line it became on the Log is one everyone in the brand sees", async () => {
    const ref = await newTask(LUMEN_US);
    const saved = await saveNote(await draftNote({ task: ref }), { ref });
    expect(saved.brandId).toBe(LUMEN_US);
    expect(await teaches("work_log")).toEqual([`Quarter plan\n\n${SECRET}`]);

    // Drafted on the brand's task, which goes to the whole business before the note is saved.
    const later = await newTask(LUMEN_US);
    const draft = await draftNote({ task: later });
    await moveTask(later, null);
    expect((await saveNote(draft, { ref: later })).brandId).toBeNull();
    // Drafted for the brand and moved to a whole business task, or another brand, as it is saved.
    expect((await saveNote(await draftNote({ task: ref }), { ref: later })).brandId).toBeNull();
    expect((await saveNote(await draftNote({ task: ref }), { brandId: LUMEN_EU })).brandId).toBe(LUMEN_EU);
    expect(await teaches("work_log")).toHaveLength(1);
    // Moved to another of the brand's own tasks, it still does.
    expect((await saveNote(await draftNote({ task: ref }), { ref: await newTask(LUMEN_US) })).brandId).toBe(LUMEN_US);
    expect(await teaches("work_log")).toHaveLength(2);
  });

  it("a suggested task teaches while it is one everyone in the brand sees, and nothing once it is moved or deleted", async () => {
    const suggest = async () => cardId(await agentSuggestWorkTask(lumen, { tool: "suggest_work_task", title: "Plan the quarter", description: "List the goals.", brand: "Lumen Notes" }, w.deps));
    const add = async (id: AgentAction["id"]) => done(await addSuggestion(await nina(), { actionId: id, rev: 1, task: { title: "Plan the sale", description: SECRET, brandId: LUMEN_US } }, w.deps)).task.task.ref;
    const id = await suggest();
    const ref = await add(id);
    const evidence = () => WORK_EDIT_LOOP.readEvidence(lumen, "work_task", [id], one as unknown as FirestoreLike);
    expect(await teaches("work_task")).toEqual([`Plan the sale\n\n${SECRET}`]);
    expect(await evidence()).toMatchObject({ changed: 1 });

    await moveTask(ref, null);
    expect(await teaches("work_task")).toEqual([]);
    expect(await evidence()).toEqual({ code: "evidence" });
    await moveTask(ref, LUMEN_US);
    expect(await teaches("work_task")).toHaveLength(1);
    done(await removeTask(await nina(), ref, w.deps));
    expect(await teaches("work_task")).toEqual([]);
  });

  it("a brand moved to an organisation of its own learns nothing from the whole business tasks it left", async () => {
    await saveNote(await draftNote({ brand: "Lumen Notes" }), { brandId: LUMEN_US });
    await saveNote(await draftNote({ brand: "whole business" }), { brandId: null });
    expect(await teaches("work_log")).toHaveLength(1);
    const out = await moveBrandToNewOrganisation(LUMEN_US, { plan: "self_hosted", actor: "test", ownerIds: [NINA] }, one as unknown as FirestoreLike);
    await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, out!.organisationId, "test", w.deps);
    // Its one brand now, where everyone sees the whole business's: this one stayed with the other's.
    expect((await w.scope(PEOPLE.sam)).view).toBe("organisation");
    expect(await teaches("work_log")).toHaveLength(1);
    await saveNote(await draftNote({ brand: "whole business" }), { brandId: null });
    expect(await teaches("work_log")).toHaveLength(2);
  });
});
