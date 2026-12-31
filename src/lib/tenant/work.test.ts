import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { failingFirestore, missingFirestore } from "./testing/failingFirestore";
import { shapeRecordingFirestore } from "./testing/queryShape";
import { TenantIsolationError, TenantValidationError } from "./errors";
import {
  appendWorkLog,
  appendWorkLogOnce,
  changeWorkTask,
  countBrandWork,
  countWorkLog,
  countWorkTasks,
  createSuggestedWorkTask,
  createWorkTask,
  deleteWorkTask,
  eraseOrganisationWork,
  findWorkLogRow,
  findWorkTask,
  findWorkTaskByRef,
  getWorkTask,
  listTaskDecisions,
  listTaskLog,
  listWorkChecks,
  listWorkLog,
  listWorkTasks,
  newWorkImportId,
  newWorkLogId,
  newWorkTaskId,
  pageWorkLogSteps,
  repointBrandWork,
  reposOfWork,
  sendAfterTasks,
  whoseWorkIn,
  WorkMoveCutShortError,
  brandWorkHome,
  WORK_LOG,
  WORK_LOG_LEAN_FIELDS,
  WORK_LOG_STEP_FIELDS,
  WORK_TASKS,
  type NewWorkLogRow,
  type WorkStores,
} from "./work";
import { allocateWorkRefs, claimImportRefs, deleteWorkRefs, IMPORT_HOLD_MS, peekImportRefs, peekWorkRefs, raiseWorkRefs, releaseImportRefs, WORK_REFS } from "./workRefs";
import { proposeAgentAction } from "./agentActions";
import { readsFirst } from "./testing/readsFirst";
import { flakyFirestore } from "./testing/flakyFirestore";
import { countDocReads } from "./testing/countReads";
import type { TenantContext } from "./types";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite, taskId, LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG, PERSON, SAM, T0, T1 } from "@/lib/work/testing/fixtures";
import { agentId, aSession } from "@/lib/work/testing/sessions";
import type { WorkSession } from "@/lib/work/sessions/types";
import { PLAN_APPROVAL_OPTIONS, PLAN_APPROVAL_QUESTION, WORK_LIMITS, WorkLogRowSchema, type WorkCheckRow } from "@/lib/work/types";
import { retroEntry } from "@/lib/loops/retro/testing/entry";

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

const rowsOf = (db: FakeFirestore) => db.dump(WORK_LOG);

describe("ids", () => {
  it("are random and shaped wt_, wl_ and wi_", () => {
    expect(newWorkTaskId()).toMatch(/^wt_[a-z2-7]{20}$/);
    expect(newWorkTaskId()).not.toBe(newWorkTaskId());
    expect(newWorkLogId()).toMatch(/^wl_[0-9a-f]{24}$/);
    expect(newWorkImportId()).toMatch(/^wi_[0-9a-f]{16}$/);
  });
});

describe("making a task", () => {
  it("keeps it in its region with its added row, in one transaction, and works out open and hasCheck itself", async () => {
    const input = aTask({ region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU });
    const { task, rows } = await createWorkTask({ ...input, open: false, hasCheck: true } as never, aWrite(), stores);
    expect(task).toMatchObject({ open: true, hasCheck: false, createdAt: T0, updatedAt: T0, closedAt: null });
    expect(eu.raw(WORK_TASKS, task.id)).toMatchObject({ organisationId: ORG, brandId: LUMEN_EU, region: "eu", ref: 1, open: true, closedAt: null });
    expect(us.dump(WORK_TASKS)).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rowsOf(eu)).toEqual([
      expect.objectContaining({ kind: "change", field: "added", taskId: task.id, before: null, after: expect.objectContaining({ ref: 1, title: "Add a G2 listing", origin: "person", stage: "market" }), day: "2026-11-20" }),
    ]);
    expect(task.recent).toEqual([{ at: T0, field: "added", who: PERSON.who }]);
  });

  it("refuses an id that exists, a coding agent's origin or source, and a bad shape, writing nothing", async () => {
    const t = aTask();
    await createWorkTask(t, aWrite(), stores);
    await expect(createWorkTask({ ...t, title: "Again" }, aWrite(), stores)).rejects.toThrow(TenantIsolationError);
    expect(us.dump(WORK_TASKS)).toHaveLength(1);
    await expect(createWorkTask(aTask({ origin: { kind: "coding_agent", tool: "claude_code", session: "s1", keyId: "k1" } }), aWrite(), stores)).rejects.toThrow(TenantValidationError);
    await expect(createWorkTask(aTask(), aWrite({ source: { who: { kind: "coding_agent", id: "k1" }, tool: "mcp", session: null } }), stores)).rejects.toThrow(TenantValidationError);
    await expect(createWorkTask(aTask({ id: "wt_short" }), aWrite(), stores)).rejects.toThrow(TenantValidationError);
    await expect(createWorkTask(aTask({ title: "" }), aWrite(), stores)).rejects.toThrow(TenantValidationError);
    expect(us.dump(WORK_TASKS)).toHaveLength(1);
    expect(rowsOf(us)).toHaveLength(1);
  });
});

describe("changing a task", () => {
  it("writes one change row per field that changed, with the value before and after, and keeps the short ones on the task", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const long = "Step one. ".repeat(300);
    const r = await changeWorkTask(ORG, task.id, "us", () => ({ patch: { status: "in_progress", stage: "build", description: long, title: task.title } }), aWrite({ at: T1, day: "2026-11-21" }), stores);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((x) => x.kind === "change" && x.field)).toEqual(["status", "stage", "description"]);
    const desc = rowsOf(us).find((x) => x.field === "description")!;
    expect(desc).toMatchObject({ before: "", after: long, day: "2026-11-21" });
    expect(r.task.recent.slice(0, 3)).toEqual([
      expect.objectContaining({ field: "description", before: "", after: expect.stringMatching(/…$/) }),
      expect.objectContaining({ field: "stage", before: "market", after: "build" }),
      expect.objectContaining({ field: "status", before: "todo", after: "in_progress" }),
    ]);
    expect(us.raw(WORK_TASKS, task.id)).toMatchObject({ status: "in_progress", stage: "build", updatedAt: T1 });
  });

  it("writes nothing when nothing changed, and never changes the identity fields", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const before = us.writeCountFor(WORK_TASKS, task.id);
    expect(await changeWorkTask(ORG, task.id, "us", () => ({ patch: { title: task.title } }), aWrite(), stores)).toMatchObject({ ok: false, why: "unchanged" });
    expect(await changeWorkTask(ORG, task.id, "us", () => null, aWrite(), stores)).toMatchObject({ ok: false, why: "unchanged" });
    const sneaky = { organisationId: OTHER_ORG, ref: 99, region: "eu", origin: { kind: "import" }, open: false } as never;
    expect(await changeWorkTask(ORG, task.id, "us", () => ({ patch: sneaky }), aWrite(), stores)).toMatchObject({ ok: false, why: "unchanged" });
    expect(us.writeCountFor(WORK_TASKS, task.id)).toBe(before);
    expect(us.raw(WORK_TASKS, task.id)).toMatchObject({ organisationId: ORG, ref: 1, region: "us" });
    expect(rowsOf(us)).toHaveLength(1);
  });

  it("closes a Done task, but keeps it open while its measure's check waits for a read", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const done = await changeWorkTask(ORG, task.id, "us", () => ({ patch: { status: "done", closedAt: T1 } }), aWrite({ at: T1 }), stores);
    expect(done).toMatchObject({ ok: true, task: { open: false, closedAt: T1 } });
    // closedAt goes with the status: one row.
    expect(rowsOf(us).filter((x) => x.kind === "change" && x.field !== "added").map((x) => x.field)).toEqual(["status"]);

    const measured = await createWorkTask(aTask({ ref: 2, measure: { kind: "used", counts: { none: "" }, look: { days: 14 }, setBy: NINA, setAt: T0 } }), aWrite(), stores);
    const check = { kind: "date" as const, at: "2026-12-05T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T1, which: "first" as const };
    const r = await changeWorkTask(ORG, measured.task.id, "us", () => ({ patch: { status: "done", closedAt: T1, check } }), aWrite({ at: T1 }), stores);
    expect(r).toMatchObject({ ok: true, task: { open: true, hasCheck: true, status: "done" } });
    expect(us.raw(WORK_TASKS, measured.task.id)).toMatchObject({ open: true, hasCheck: true });
  });

  it("records a check marked or read as a check row, not a change of the check field", async () => {
    const check = { kind: "date" as const, at: T1, taskId: null, note: "Look again", setBy: NINA, setAt: T0, which: null };
    const { task } = await createWorkTask(aTask({ check }), aWrite(), stores);
    const row: WorkCheckRow = { action: "checked", kind: "date", at: T1, next: null, measureKind: null, which: null, counted: null, read: null };
    const r = await changeWorkTask(ORG, task.id, "us", () => ({ patch: { check: null }, checkRow: row }), aWrite({ at: T1 }), stores);
    expect(r).toMatchObject({ ok: true, task: { check: null, hasCheck: false } });
    const rows = rowsOf(us).filter((x) => x.field !== "added");
    expect(rows).toEqual([expect.objectContaining({ kind: "check", taskId: task.id, check: row })]);
    expect(r.ok && r.task.recent[0]).toMatchObject({ field: "check", after: "checked" });
  });

  it("refuses a change the task can't hold, and reads another organisation's task as not found", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    await expect(changeWorkTask(ORG, task.id, "us", () => ({ patch: { status: "done" } }), aWrite(), stores)).rejects.toThrow(TenantValidationError);
    await expect(changeWorkTask(ORG, task.id, "us", () => ({ patch: { colour: "red" } as never }), aWrite(), stores)).rejects.toThrow(TenantValidationError);
    expect(await changeWorkTask(OTHER_ORG, task.id, "us", () => ({ patch: { title: "Mine now" } }), aWrite(), stores)).toEqual({ ok: false, why: "not_found" });
    expect(await changeWorkTask(ORG, task.id, "eu", () => ({ patch: { title: "Wrong region" } }), aWrite(), stores)).toEqual({ ok: false, why: "not_found" });
    expect(us.raw(WORK_TASKS, task.id)).toMatchObject({ title: "Add a G2 listing" });
  });

  it("keeps the last 20 changes on the task and every change in the log", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    for (let i = 0; i < 25; i++) await changeWorkTask(ORG, task.id, "us", () => ({ patch: { notes: `note ${i}` } }), aWrite(), stores);
    const stored = (await getWorkTask(ORG, task.id, "us", stores))!;
    expect(stored.recent).toHaveLength(WORK_LIMITS.recent);
    expect(stored.recent[0]).toMatchObject({ field: "notes", after: "note 24" });
    expect(rowsOf(us)).toHaveLength(26);
  });

  it("stores what the schema read, never a key it doesn't know", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const measure = { kind: "done", setBy: NINA, setAt: T0, look: { days: 7 }, secret: "x" } as never;
    await changeWorkTask(ORG, task.id, "us", () => ({ patch: { measure } }), aWrite(), stores);
    expect(us.raw(WORK_TASKS, task.id)!.measure).toEqual({ kind: "done", setBy: NINA, setAt: T0 });
  });

  it("files a change of brand under the brand the task names now", async () => {
    const { task } = await createWorkTask(aTask({ brandId: null }), aWrite(), stores);
    await changeWorkTask(ORG, task.id, "us", () => ({ patch: { brandId: LUMEN_US } }), aWrite(), stores);
    expect(rowsOf(us).find((x) => x.field === "brandId")).toMatchObject({ brandId: LUMEN_US, before: null, after: LUMEN_US });
  });
});

describe("deleting a task", () => {
  it("removes the task and keeps its log, with a deleted row", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    expect(await deleteWorkTask(OTHER_ORG, task.id, "us", aWrite(), stores)).toEqual({ ok: false, why: "not_found" });
    const r = await deleteWorkTask(ORG, task.id, "us", aWrite({ at: T1 }), stores);
    expect(r.ok).toBe(true);
    expect(us.raw(WORK_TASKS, task.id)).toBeUndefined();
    expect(rowsOf(us).map((x) => x.field)).toEqual(["added", "deleted"]);
    expect(rowsOf(us)[1]).toMatchObject({ before: expect.objectContaining({ ref: 1, title: "Add a G2 listing" }), after: null });
  });
});

describe("the log", () => {
  const entry = (over: Partial<NewWorkLogRow> = {}): NewWorkLogRow =>
    ({ organisationId: ORG, brandId: LUMEN_US, region: "us", day: "2026-11-20", at: T0, source: PERSON, kind: "entry", taskId: null, workstream: "Onboarding emails", state: "doing", note: "", links: [], ...over }) as NewWorkLogRow;

  it("appends entries and decisions, create only, each in its region", async () => {
    const { task } = await createWorkTask(aTask({ region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU }), aWrite(), stores);
    const decision = {
      organisationId: ORG,
      brandId: LUMEN_EU,
      region: "eu" as const,
      day: "2026-11-20",
      at: T1,
      source: PERSON,
      kind: "decision" as const,
      taskId: task.id,
      decision: { question: PLAN_APPROVAL_QUESTION, options: [...PLAN_APPROVAL_OPTIONS], recommended: null, chosen: { option: "b" as const, by: NINA }, agreed: null, why: "Needs the import first.", replaces: null, plan: { url: "https://docs.example.com/plan", version: "v1" } },
    };
    const rows = await appendWorkLog([entry(), decision], stores);
    expect(rows.map((r) => r.id)).toEqual([expect.stringMatching(/^wl_/), expect.stringMatching(/^wl_/)]);
    expect(rowsOf(us)).toEqual([expect.objectContaining({ kind: "entry", workstream: "Onboarding emails" })]);
    expect(rowsOf(eu).map((r) => r.kind)).toEqual(["change", "decision"]);
    expect(await listTaskDecisions(ORG, "eu", task.id, stores)).toEqual([expect.objectContaining({ kind: "decision", decision: expect.objectContaining({ plan: { url: "https://docs.example.com/plan", version: "v1" } }) })]);

    // A decision's task must be in its region and organisation.
    await expect(appendWorkLog([{ ...decision, region: "us" }], stores)).rejects.toThrow(TenantValidationError);
    await expect(appendWorkLog([{ ...decision, organisationId: OTHER_ORG }], stores)).rejects.toThrow(TenantValidationError);
    // Changes and checks go only with their task.
    await expect(appendWorkLog([{ ...entry(), kind: "change", taskId: task.id, field: "title", before: "a", after: "b" } as never], stores)).rejects.toThrow(TenantValidationError);
    // Append only: an id given that exists is refused, never overwritten.
    const id = rows[0]!.id;
    await expect(appendWorkLog([{ ...entry({ workstream: "Rewritten" }), id }], stores)).rejects.toThrow(TenantIsolationError);
    expect(us.raw(WORK_LOG, id)).toMatchObject({ workstream: "Onboarding emails" });
  });

  it("appends entries under worked out ids once: kept ids are left as they are, twice or at once", async () => {
    const a = { ...(entry() as Omit<NewWorkLogRow, "kind">), kind: "entry" as const, id: `wl_${"a".repeat(24)}`, taskId: null, workstream: "Window display", state: "doing" as const, note: "", links: [] };
    const b = { ...a, id: `wl_${"b".repeat(24)}`, region: "eu" as const, brandId: LUMEN_EU, workstream: "Cookie notice" };
    expect((await appendWorkLogOnce([a, b], stores)).map((r) => r.id)).toEqual([a.id, b.id]);
    // Again, with a changed note: nothing is written and the kept row stays as it was.
    expect(await appendWorkLogOnce([{ ...a, note: "Rewritten" }, b], stores)).toEqual([]);
    expect(us.raw(WORK_LOG, a.id)).toMatchObject({ note: "", workstream: "Window display" });
    // Two at once: the second sees the first's row when its transaction runs again.
    const c = { ...a, id: `wl_${"c".repeat(24)}`, workstream: "Stock count" };
    us.onBeforeCommit = async () => {
      await appendWorkLogOnce([c], { ...stores, regionDb: by(eu, us, asia) });
    };
    expect(await appendWorkLogOnce([c], stores)).toEqual([]);
    expect(us.writeCountFor(WORK_LOG, c.id)).toBe(1);
    expect(rowsOf(us)).toHaveLength(2);
    expect(rowsOf(eu)).toHaveLength(1);
    // Another organisation's id is never taken as kept, and only entries go this way.
    us.seed(WORK_LOG, `wl_${"d".repeat(24)}`, { organisationId: OTHER_ORG, kind: "entry" });
    await expect(appendWorkLogOnce([{ ...a, id: `wl_${"d".repeat(24)}` }], stores)).rejects.toThrow(TenantIsolationError);
    await expect(appendWorkLogOnce([{ ...a, id: "wl_short" }], stores)).rejects.toThrow(TenantValidationError);
    await expect(appendWorkLogOnce([a, a], stores)).rejects.toThrow(TenantValidationError);
    await expect(appendWorkLogOnce([{ ...a, kind: "decision" } as never], stores)).rejects.toThrow(TenantValidationError);
  });

  it("reads a day across regions, newest first, through (organisationId, at)", async () => {
    await appendWorkLog([entry({ at: "2026-11-20T08:00:00.000Z" }), entry({ region: "eu", brandId: LUMEN_EU, at: "2026-11-20T10:00:00.000Z" }), entry({ at: "2026-11-21T08:00:00.000Z", day: "2026-11-21" })], stores);
    await appendWorkLog([entry({ organisationId: OTHER_ORG })], stores);
    const ops: string[] = [];
    const recorded = { regionDb: by(eu, shapeRecordingFirestore(us, ops), asia), controlDb: control };
    const day = await listWorkLog(ORG, { from: "2026-11-20T00:00:00.000Z", to: "2026-11-21T00:00:00.000Z" }, recorded);
    expect(day.rows.map((r) => r.at)).toEqual(["2026-11-20T10:00:00.000Z", "2026-11-20T08:00:00.000Z"]);
    expect(day.unanswered).toEqual([]);
    expect(ops).toEqual(["where organisationId ==", "where at >=", "where at <", "orderBy at", `select ${WORK_LOG_LEAN_FIELDS.join(",")}`]);
    expect(await countWorkLog(ORG, { day: "2026-11-20", kind: "entry" }, stores)).toEqual({ count: 2, unanswered: [] });
  });

  it("reads a day's steps across organisations with equality alone, a page at a time, and never a note, a link or who wrote it", async () => {
    const task = (await createWorkTask(aTask(), aWrite(), stores)).task;
    const theirs = (await createWorkTask(aTask({ organisationId: OTHER_ORG }), aWrite(), stores)).task;
    const step = (over: Partial<NewWorkLogRow>) => entry({ note: "Secret note", taskId: task.id, ship: { step: "deployed", where: "production", by: "agent" }, ...over } as Partial<NewWorkLogRow>);
    await appendWorkLog([step({}), step({ organisationId: OTHER_ORG, taskId: theirs.id }), step({ ship: undefined }), step({ taskId: null }), step({ day: "2026-11-21" })], stores);
    us.seed(WORK_LOG, `wl_${"f".repeat(24)}`, { organisationId: ORG, taskId: task.id, day: "2026-11-20", at: "2026-11-20T09:00:00.000Z", kind: "entry", ship: { step: "teleported" } });
    const ops: string[] = [];
    const recorded = { regionDb: by(eu, shapeRecordingFirestore(us, ops), asia) };
    const all = await pageWorkLogSteps("us", { day: "2026-11-20", kind: "entry" }, recorded);
    // The three kept back: one with no step, one about no task, and one whose step can't be read.
    expect(all).toMatchObject({ read: 5, unreadable: 1, full: false });
    expect(all.rows.map((r) => r.organisationId).sort()).toEqual([OTHER_ORG, ORG].sort());
    expect(Object.keys(all.rows[0]!).sort()).toEqual(["at", "id", "kind", "organisationId", "ship", "taskId"]);
    expect(ops).toEqual(["where day ==", "where kind ==", "orderBy __name__", `select ${WORK_LOG_STEP_FIELDS.join(",")}`]);
    expect(JSON.stringify(all)).not.toContain("Secret");

    const seen: string[] = [];
    let after: string | null = null;
    for (let page = 0; page < 9; page++) {
      const p = await pageWorkLogSteps("us", { day: "2026-11-20", kind: "entry", after, limit: 2 }, stores);
      seen.push(...p.rows.map((r) => r.id));
      after = p.last;
      if (!p.full) break;
    }
    expect(seen).toEqual(all.rows.map((r) => r.id));
  });

  it("reads lean: every row field but the weekly retro's body, which only a read by id loads", async () => {
    // Every field any log row kind has, but its id (the document's) and the retro's body.
    const fields = new Set(WorkLogRowSchema.options.flatMap((o) => Object.keys(o.shape)));
    fields.delete("id");
    fields.delete("retro");
    const lean = new Set<string>(WORK_LOG_LEAN_FIELDS);
    expect([...fields].filter((f) => !lean.has(f)), "a log row field listWorkLog leaves out: add it to WORK_LOG_LEAN_FIELDS").toEqual([]);
    expect([...lean].filter((f) => !fields.has(f)), "a field no log row has").toEqual([]);
    expect(lean.has("retro")).toBe(false);

    // The entry is an hour before the retro, so the order never falls to the entry's random id.
    await appendWorkLog([entry({ note: "Shelves restocked", at: "2026-11-20T08:00:00.000Z" })], stores);
    const id = `wl_${"e".repeat(24)}`;
    us.seed(WORK_LOG, id, { organisationId: ORG, brandId: null, region: "us", day: "2026-11-20", at: "2026-11-20T09:00:00.000Z", source: { who: { kind: "system", id: null }, tool: "loops_retro", session: null }, kind: "retro", retro: retroEntry() });
    const day = await listWorkLog(ORG, { from: "2026-11-20T00:00:00.000Z", to: "2026-11-21T00:00:00.000Z" }, stores);
    expect(day.unreadable).toBe(0);
    expect(day.rows.map((r) => r.kind)).toEqual(["retro", "entry"]);
    expect(day.rows[0]).not.toHaveProperty("retro");
    expect(day.rows[1]).toMatchObject({ kind: "entry", note: "Shelves restocked", workstream: "Onboarding emails" });
    // The body is still kept, for a read by id.
    expect(us.raw(WORK_LOG, id)).toHaveProperty("retro.week", "2027-W18");
  });

  it("names a region that didn't answer, and still reads the others", async () => {
    await appendWorkLog([entry(), entry({ region: "eu", brandId: LUMEN_EU })], stores);
    const down = { regionDb: by(failingFirestore(eu, { collections: [WORK_LOG] }), us, asia), controlDb: control };
    const day = await listWorkLog(ORG, { from: "2026-11-20T00:00:00.000Z", to: "2026-11-21T00:00:00.000Z" }, down);
    expect(day.rows).toHaveLength(1);
    expect(day.unanswered).toEqual(["eu"]);
  });

  it("has no time to live on any row", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    await changeWorkTask(ORG, task.id, "us", () => ({ patch: { status: "in_progress" } }), aWrite(), stores);
    await appendWorkLog([entry()], stores);
    await deleteWorkTask(ORG, task.id, "us", aWrite(), stores);
    expect(rowsOf(us).length).toBe(4);
    for (const r of rowsOf(us)) {
      expect(r).not.toHaveProperty("ttlAt");
      expect(r).not.toHaveProperty("ttl");
    }
    const t2 = await createWorkTask(aTask({ ref: 2 }), aWrite(), stores);
    expect(us.raw(WORK_TASKS, t2.task.id)).not.toHaveProperty("ttlAt");
  });

  it("reads one task's rows by equality alone, oldest first", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    await changeWorkTask(ORG, task.id, "us", () => ({ patch: { status: "in_progress" } }), aWrite({ at: T1 }), stores);
    const ops: string[] = [];
    const recorded = { regionDb: by(eu, shapeRecordingFirestore(us, ops), asia) };
    const { rows } = await listTaskLog(ORG, "us", task.id, {}, recorded);
    expect(rows.map((r) => r.kind === "change" && r.field)).toEqual(["added", "status"]);
    expect(ops.filter((o) => o.startsWith("where") || o.startsWith("orderBy"))).toEqual(["where organisationId ==", "where taskId ==", "orderBy __name__"]);
  });
});

describe("the list across regions", () => {
  async function seed() {
    const a = await createWorkTask(aTask({ ref: 1, title: "US task" }), aWrite(), stores);
    const b = await createWorkTask(aTask({ ref: 2, title: "EU task", region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU }), aWrite(), stores);
    const c = await createWorkTask(aTask({ ref: 3, title: "Whole business", brandId: null }), aWrite(), stores);
    const d = await createWorkTask(aTask({ ref: 4, title: "Shipped", status: "done", closedAt: T1 }), aWrite(), stores);
    await createWorkTask(aTask({ ref: 1, organisationId: OTHER_ORG, title: "Fernhill's" }), aWrite(), stores);
    return { a: a.task, b: b.task, c: c.task, d: d.task };
  }

  it("merges every region's open tasks through (organisationId, open, closedAt), and never another organisation's", async () => {
    await seed();
    const ops: string[] = [];
    const recorded = { regionDb: by(shapeRecordingFirestore(eu, ops), us, asia) };
    const open = await listWorkTasks(ORG, { open: true }, recorded);
    expect(open.rows.map((t) => t.title).sort()).toEqual(["EU task", "US task", "Whole business"]);
    expect(ops).toEqual(["where organisationId ==", "where open ==", "orderBy closedAt"]);
    expect((await listWorkTasks(ORG, { open: false }, stores)).rows.map((t) => t.title)).toEqual(["Shipped"]);
  });

  it("filters by brand, or whole business, by equality alone", async () => {
    await seed();
    const ops: string[] = [];
    const recorded = { regionDb: by(eu, shapeRecordingFirestore(us, ops), asia) };
    expect((await listWorkTasks(ORG, { open: true, brandId: LUMEN_US }, recorded)).rows.map((t) => t.title)).toEqual(["US task"]);
    expect(ops.filter((o) => o.startsWith("orderBy"))).toEqual(["orderBy __name__"]);
    expect(ops.filter((o) => o.startsWith("where"))).toEqual(["where organisationId ==", "where brandId ==", "where open =="]);
    expect((await listWorkTasks(ORG, { open: true, brandId: null }, stores)).rows.map((t) => t.title)).toEqual(["Whole business"]);
    expect((await listWorkTasks(ORG, { open: true, brandId: LUMEN_EU }, stores)).rows.map((t) => t.title)).toEqual(["EU task"]);
  });

  it("names a region that didn't answer and lists the rest, and counts a row it can't read", async () => {
    await seed();
    us.seed(WORK_TASKS, "wt_zzzzzzzzzzzzzzzzzzzz", { organisationId: ORG, open: true, closedAt: null, title: 42 });
    const down = { regionDb: by(failingFirestore(eu, { collections: [WORK_TASKS] }), us, asia) };
    const r = await listWorkTasks(ORG, { open: true }, down);
    expect(r.rows.map((t) => t.title).sort()).toEqual(["US task", "Whole business"]);
    expect(r.unanswered).toEqual(["eu"]);
    expect(r.unreadable).toBe(1);
    const noIndex = { regionDb: by(failingFirestore(eu, { ordered: [WORK_TASKS] }), us, asia) };
    expect((await listWorkTasks(ORG, { open: true }, noIndex)).unanswered).toEqual(["eu"]);
  });

  it("finds a task by id or by ref in whichever region keeps it", async () => {
    const { b } = await seed();
    expect((await findWorkTask(ORG, b.id, stores)).task?.title).toBe("EU task");
    expect((await findWorkTask(OTHER_ORG, b.id, stores)).task).toBeNull();
    expect((await findWorkTaskByRef(ORG, 2, stores)).task?.id).toBe(b.id);
    expect((await findWorkTaskByRef(ORG, 9, stores)).task).toBeNull();
    expect((await findWorkTaskByRef(OTHER_ORG, 1, stores)).task?.title).toBe("Fernhill's");
    const down = { regionDb: by(failingFirestore(eu, { collections: [WORK_TASKS] }), us, asia) };
    expect(await findWorkTaskByRef(ORG, 2, down)).toEqual({ task: null, unanswered: ["eu"] });
  });

  it("reads the region a row is likely in first, and the others only when it isn't there", async () => {
    const { b } = await seed();
    const { rows } = await listTaskLog(ORG, "eu", b.id, {}, stores);
    const read: Region[] = [];
    const counted: WorkStores = { regionDb: (r) => (read.push(r), by(eu, us, asia)(r)) };
    const finds: Array<[string, (near: Region) => Promise<string | undefined>]> = [
      [b.id, async (near) => (await findWorkTask(ORG, b.id, counted, near)).task?.id],
      [rows[0]!.id, async (near) => (await findWorkLogRow(ORG, rows[0]!.id, counted, near)).row?.id],
    ];
    for (const [id, find] of finds) {
      read.length = 0;
      expect(await find("eu")).toBe(id);
      expect(read).toEqual(["eu"]);
      expect(await find("us")).toBe(id);
      expect(read.slice(1)).toEqual(["us", "eu", "asia"]);
      // One this copy doesn't have is no place to look first.
      expect(await find("moon" as Region)).toBe(id);
      expect(read.slice(4)).toEqual(["us", "eu", "asia"]);
    }
    // The likely region is down: the others are still read, and it is named when the row isn't there.
    const down: WorkStores = { regionDb: by(failingFirestore(eu, { collections: [WORK_TASKS] }), us, asia) };
    expect(await findWorkTask(ORG, b.id, down, "eu")).toEqual({ task: null, unanswered: ["eu"], unreadable: false });
  });

  it("never takes a task it can't read for one that is gone, and says that is why", async () => {
    us.seed(WORK_TASKS, "wt_zzzzzzzzzzzzzzzzzzzz", { organisationId: ORG, open: true, closedAt: null, title: 42 });
    for (const near of [undefined, "us", "eu"] as const) expect(await findWorkTask(ORG, "wt_zzzzzzzzzzzzzzzzzzzz", stores, near), near).toEqual({ task: null, unanswered: ["us"], unreadable: true });
    // Another organisation's is only not theirs.
    expect(await findWorkTask(OTHER_ORG, "wt_zzzzzzzzzzzzzzzzzzzz", stores)).toEqual({ task: null, unanswered: [], unreadable: false });
  });

  it("counts the organisation's tasks in every region, for the 5,000 cap", async () => {
    await seed();
    expect(await countWorkTasks(ORG, stores)).toEqual({ count: 4, unanswered: [] });
    expect(await countWorkTasks(OTHER_ORG, stores)).toEqual({ count: 1, unanswered: [] });
  });

  it("lists the tasks with a check by equality alone, for the caller to decide which are due", async () => {
    await seed();
    const check = { kind: "date" as const, at: T1, taskId: null, note: "", setBy: NINA, setAt: T0, which: null };
    const t = await createWorkTask(aTask({ ref: 5, region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU, check }), aWrite(), stores);
    const ops: string[] = [];
    const r = await listWorkChecks(ORG, {}, { regionDb: by(shapeRecordingFirestore(eu, ops), us, asia) });
    expect(r.rows.map((x) => x.id)).toEqual([t.task.id]);
    expect(ops).toEqual(["where organisationId ==", "where hasCheck ==", "orderBy __name__"]);
    expect((await listWorkChecks(ORG, { brandId: LUMEN_US }, stores)).rows).toEqual([]);
  });
});

describe("refs", () => {
  it("are taken in order per organisation, never twice, and raised past an import's highest", async () => {
    expect(await allocateWorkRefs(ORG, 1, control)).toBe(1);
    expect(await allocateWorkRefs(ORG, 3, control)).toBe(2);
    expect(await allocateWorkRefs(ORG, 1, control)).toBe(5);
    expect(await allocateWorkRefs(OTHER_ORG, 1, control)).toBe(1);
    expect(await raiseWorkRefs(ORG, 73, control)).toBe(74);
    expect(await raiseWorkRefs(ORG, 10, control)).toBe(74);
    expect(await peekWorkRefs(ORG, control)).toBe(74);
    expect(await allocateWorkRefs(ORG, 1, control)).toBe(74);
    expect(control.raw(WORK_REFS, ORG)).toMatchObject({ organisationId: ORG, next: 75 });
    await expect(allocateWorkRefs("ten_lumen", 1, control)).rejects.toThrow(TenantValidationError);
    await expect(allocateWorkRefs(ORG, 0, control)).rejects.toThrow(TenantValidationError);
  });

  it("let one import claim the counter at a time, refusing a claim on a counter that moved since it was read", async () => {
    const at = new Date(T1);
    const peek = await peekImportRefs(ORG, control, at);
    expect(peek).toEqual({ next: 1, rev: 0, held: false });
    expect(await claimImportRefs(ORG, { peek, atLeast: 40, importId: "wi_aaaaaaaaaaaaaaaa" }, control, at)).toBe("claimed");
    // Another import read the counter at the same time: refused while the first holds it.
    expect(await claimImportRefs(ORG, { peek, atLeast: 40, importId: "wi_bbbbbbbbbbbbbbbb" }, control, at)).toBe("busy");
    expect(await peekImportRefs(ORG, control, at)).toEqual({ next: 41, rev: 1, held: true });
    // A quick add takes the next number meanwhile, and keeps the hold.
    expect(await allocateWorkRefs(ORG, 1, control, at)).toBe(41);
    expect(control.raw(WORK_REFS, ORG)).toMatchObject({ next: 42, rev: 1, importHold: { id: "wi_aaaaaaaaaaaaaaaa" } });
    // Letting go: only the import holding it can.
    await releaseImportRefs(ORG, "wi_bbbbbbbbbbbbbbbb", control, at);
    expect((await peekImportRefs(ORG, control, at)).held).toBe(true);
    await releaseImportRefs(ORG, "wi_aaaaaaaaaaaaaaaa", control, at);
    expect(control.raw(WORK_REFS, ORG)).toEqual({ organisationId: ORG, next: 42, rev: 1, updatedAt: T1 });
    // The second import's read is out of date now: refused, never claimed on old numbers.
    expect(await claimImportRefs(ORG, { peek, atLeast: 40, importId: "wi_bbbbbbbbbbbbbbbb" }, control, at)).toBe("moved");
    const fresh = await peekImportRefs(ORG, control, at);
    expect(await claimImportRefs(ORG, { peek: fresh, atLeast: 10, importId: "wi_bbbbbbbbbbbbbbbb" }, control, at)).toBe("claimed");
    expect(await peekWorkRefs(ORG, control)).toBe(42);
    // A hold past its time holds nothing.
    expect((await peekImportRefs(ORG, control, new Date(at.getTime() + IMPORT_HOLD_MS + 1))).held).toBe(false);
  });

  it("gives two writers racing for one ref a ref each", async () => {
    let raced: number | undefined;
    control.onBeforeCommit = async () => {
      raced = await allocateWorkRefs(ORG, 1, control);
    };
    const mine = await allocateWorkRefs(ORG, 1, control);
    expect(new Set([mine, raced]).size).toBe(2);
    expect(await peekWorkRefs(ORG, control)).toBe(3);
  });

  it("are forgotten with the organisation's Work", async () => {
    await allocateWorkRefs(ORG, 2, control);
    expect(await deleteWorkRefs(ORG, control)).toBe(true);
    expect(await deleteWorkRefs(ORG, control)).toBe(false);
    expect(await peekWorkRefs(ORG, control)).toBe(1);
  });
});

describe("erasing an organisation's Work (an empty id taken up again)", () => {
  it("removes its tasks, log rows and counter in every region, and leaves other organisations alone", async () => {
    await createWorkTask(aTask(), aWrite(), stores);
    await createWorkTask(aTask({ ref: 2, region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU }), aWrite(), stores);
    const other = await createWorkTask(aTask({ organisationId: OTHER_ORG }), aWrite(), stores);
    await allocateWorkRefs(ORG, 2, control);
    await allocateWorkRefs(OTHER_ORG, 1, control);
    expect(await eraseOrganisationWork(ORG, NINA, stores)).toEqual({ tasks: 2, rows: 2, plans: 0, sessions: 0, sessionNotes: 0, shipPaths: 0, refs: true });
    expect(us.dump(WORK_TASKS).map((d) => d.organisationId)).toEqual([OTHER_ORG]);
    expect(eu.dump(WORK_TASKS)).toEqual([]);
    expect(eu.dump(WORK_LOG)).toEqual([]);
    expect(rowsOf(us).map((r) => r.taskId)).toEqual([other.task.id]);
    expect(control.raw(WORK_REFS, ORG)).toBeUndefined();
    expect(control.raw(WORK_REFS, OTHER_ORG)).toBeDefined();
    expect(await eraseOrganisationWork(ORG, NINA, stores)).toEqual({ tasks: 0, rows: 0, plans: 0, sessions: 0, sessionNotes: 0, shipPaths: 0, refs: false });
  });

  it("tries every region and then throws for one that failed, so the id is not taken up", async () => {
    await createWorkTask(aTask(), aWrite(), stores);
    await createWorkTask(aTask({ ref: 2, region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU }), aWrite(), stores);
    await allocateWorkRefs(ORG, 2, control);
    const down = { regionDb: by(failingFirestore(eu, { collections: [WORK_TASKS] }), us, asia), controlDb: control };
    await expect(eraseOrganisationWork(ORG, NINA, down)).rejects.toThrow(/work_erase_failed:eu/);
    expect(us.dump(WORK_TASKS)).toEqual([]);
    expect(eu.dump(WORK_TASKS)).toHaveLength(1);
    // The counter stays until every region is clear.
    expect(control.raw(WORK_REFS, ORG)).toBeDefined();
  });

  it("goes no further once the id isn't the caller's any more, and leaves the counter", async () => {
    await createWorkTask(aTask(), aWrite(), stores);
    await createWorkTask(aTask({ ref: 2, region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU }), aWrite(), stores);
    await allocateWorkRefs(ORG, 2, control);
    for (const region of ["eu", "us", "asia"] as const) (region === "eu" ? eu : region === "us" ? us : asia).seed("work_ship_paths", `ws_${region}`, { organisationId: ORG });
    const lost = async () => Promise.reject(new Error("somebody else has it"));
    // Lost before anything went, then just before the last thing in the last region.
    await expect(eraseOrganisationWork(ORG, NINA, stores, lost)).rejects.toThrow("work_erase_failed:us,eu,asia");
    expect([us, eu].map((db) => db.dump(WORK_TASKS).length + db.dump(WORK_LOG).length)).toEqual([2, 2]);
    await expect(eraseOrganisationWork(ORG, NINA, stores, () => (asia.dump("work_ship_paths").length ? Promise.resolve() : lost()))).rejects.toThrow("work_erase_failed:asia");
    expect([us, eu].flatMap((db) => [...db.dump(WORK_TASKS), ...db.dump(WORK_LOG)])).toEqual([]);
    expect(control.raw(WORK_REFS, ORG)).toBeDefined();
    // With nothing left it asks as often as for an organisation that has nothing, and the last time is for the counter.
    let asked = 0;
    await eraseOrganisationWork(OTHER_ORG, NINA, stores, async () => void (asked += 1));
    const last = asked;
    asked = 0;
    await expect(eraseOrganisationWork(ORG, NINA, stores, () => ((asked += 1) === last ? lost() : Promise.resolve()))).rejects.toThrow("somebody else has it");
    expect(control.raw(WORK_REFS, ORG)).toBeDefined();
  });

  const KINDS = [WORK_TASKS, WORK_LOG, "work_plans", "work_session_notes", "work_sessions", "work_ship_paths"];
  it.each(KINDS.map((kind, i) => [kind, i] as const))("leaves %s, and what comes after it, once the id is somebody else's by then", async (_kind, i) => {
    const id = `ws_${"x".repeat(20)}`;
    for (const kind of KINDS) us.seed(kind, id, { organisationId: ORG });
    // It asks twice for each kind before: for the page that has something, and for the next, which has nothing.
    let asked = 0;
    const lost = () => ((asked += 1) > 2 * i ? Promise.reject(new Error("somebody else has it")) : Promise.resolve());
    await expect(eraseOrganisationWork(ORG, NINA, stores, lost)).rejects.toThrow("work_erase_failed:us,eu,asia");
    expect(KINDS.filter((kind) => us.raw(kind, id))).toEqual(KINDS.slice(i));
  });

  it("has nothing to erase in a region this copy never made a database in", async () => {
    await createWorkTask(aTask(), aWrite(), stores);
    await allocateWorkRefs(ORG, 1, control);
    const here = { regionDb: by(missingFirestore(), us, missingFirestore()), controlDb: control };
    expect(await eraseOrganisationWork(ORG, NINA, here)).toMatchObject({ tasks: 1, refs: true });
    expect(us.dump(WORK_TASKS)).toEqual([]);
  });
});

describe("a brand moving to another organisation", () => {
  it("takes its tasks and their log along, each with a new ref there, and leaves whole business tasks behind", async () => {
    // Fernhill already has tasks 1 and 2.
    await allocateWorkRefs(OTHER_ORG, 2, control);
    const mine = await createWorkTask(aTask({ ref: 7, title: "Lumen US task" }), aWrite(), stores);
    const whole = await createWorkTask(aTask({ ref: 8, brandId: null, title: "Whole business" }), aWrite(), stores);
    const eu1 = await createWorkTask(aTask({ ref: 9, region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU, title: "EU task" }), aWrite(), stores);
    // A task added whole business, then tagged with the brand: its first rows name no brand.
    const tagged = await createWorkTask(aTask({ ref: 10, brandId: null, title: "Tagged later" }), aWrite(), stores);
    await changeWorkTask(ORG, tagged.task.id, "us", () => ({ patch: { brandId: LUMEN_US } }), aWrite(), stores);
    await appendWorkLog([{ organisationId: ORG, brandId: LUMEN_US, region: "us", day: "2026-11-20", at: T0, source: PERSON, kind: "entry", taskId: null, workstream: "Launch prep", state: "doing", note: "", links: [] }], stores);

    expect(await countBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, stores)).toBe(2);
    const r = await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    expect(r).toEqual({ tasks: 2, rows: 4, plans: 0, sessions: 0 });

    expect(us.raw(WORK_TASKS, mine.task.id)).toMatchObject({ organisationId: OTHER_ORG, ref: 3 });
    expect(us.raw(WORK_TASKS, tagged.task.id)).toMatchObject({ organisationId: OTHER_ORG, ref: 4 });
    expect(us.raw(WORK_TASKS, whole.task.id)).toMatchObject({ organisationId: ORG, ref: 8 });
    expect(eu.raw(WORK_TASKS, eu1.task.id)).toMatchObject({ organisationId: ORG, ref: 9 });
    expect(await peekWorkRefs(OTHER_ORG, control)).toBe(5);

    // Every row of a moved task, and the brand's own entries, went too, with the move's own rows.
    const moved = rowsOf(us).filter((x) => x.taskId === mine.task.id || x.taskId === tagged.task.id || x.kind === "entry");
    expect(moved.every((x) => x.organisationId === OTHER_ORG)).toBe(true);
    expect(rowsOf(us).filter((x) => x.taskId === whole.task.id).every((x) => x.organisationId === ORG)).toBe(true);
    expect(rowsOf(us).filter((x) => x.taskId === mine.task.id && x.kind === "change").map((x) => [x.field, x.before, x.after])).toEqual([
      ["added", null, expect.anything()],
      ["organisationId", ORG, OTHER_ORG],
      ["ref", 7, 3],
    ]);
    expect(rowsOf(us).find((x) => x.field === "ref" && x.taskId === mine.task.id)).toMatchObject({ source: { who: { kind: "person", id: SAM }, tool: "brand_move" } });
    expect((await findWorkTaskByRef(OTHER_ORG, 3, stores)).task?.id).toBe(mine.task.id);
  });

  it("drops the task numbers a Start's row listed, which were the old organisation's, and leaves them on a task that stays", async () => {
    const mine = await createWorkTask(aTask({ ref: 7, title: "Lumen US task" }), aWrite(), stores);
    const whole = await createWorkTask(aTask({ ref: 8, brandId: null, title: "Whole business" }), aWrite(), stores);
    for (const t of [mine, whole]) await changeWorkTask(ORG, t.task.id, "us", () => ({ patch: { status: "in_progress" }, shown: [7, 8] }), aWrite(), stores);
    await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    const start = (id: string) => rowsOf(us).find((x) => x.taskId === id && x.field === "status");
    expect(start(mine.task.id)).toMatchObject({ organisationId: OTHER_ORG, after: "in_progress" });
    expect(start(mine.task.id)).not.toHaveProperty("shown");
    expect(start(whole.task.id)).toMatchObject({ organisationId: ORG, shown: [7, 8] });
  });

  it("leaves behind every row of a task that stays, even those filed under the brand before it was retagged", async () => {
    const secret = await createWorkTask(aTask({ ref: 4, title: "Plan the price change" }), aWrite(), stores);
    await appendWorkLog(
      [
        {
          organisationId: ORG,
          brandId: LUMEN_US,
          region: "us",
          day: "2026-11-20",
          at: T0,
          source: PERSON,
          kind: "decision",
          taskId: secret.task.id,
          decision: { question: "Raise prices?", options: [{ id: "a", label: "Yes" }, { id: "b", label: "No" }], recommended: null, chosen: { option: "a", by: NINA }, agreed: null, why: "Margin is thin", replaces: null, plan: null },
        },
      ],
      stores,
    );
    // Retagged to the whole business: it stays with the organisation, with its earlier rows.
    await changeWorkTask(ORG, secret.task.id, "us", () => ({ patch: { brandId: null } }), aWrite({ at: T1, day: "2026-11-21" }), stores);
    const mine = await createWorkTask(aTask({ ref: 5, title: "Lumen US task" }), aWrite(), stores);

    const r = await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    expect(r.tasks).toBe(1);
    expect(us.raw(WORK_TASKS, secret.task.id)).toMatchObject({ organisationId: ORG, brandId: null });
    const rows = rowsOf(us).filter((x) => x.taskId === secret.task.id);
    expect(rows.length).toBe(3);
    expect(rows.every((x) => x.organisationId === ORG)).toBe(true);
    expect(await listTaskDecisions(ORG, "us", secret.task.id, stores)).toEqual([expect.objectContaining({ decision: expect.objectContaining({ question: "Raise prices?" }) })]);
    expect(rowsOf(us).filter((x) => x.taskId === mine.task.id).every((x) => x.organisationId === OTHER_ORG)).toBe(true);
    const theirs = await listWorkLog(OTHER_ORG, { from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" }, stores);
    expect(theirs.rows.some((x) => "taskId" in x && x.taskId === secret.task.id)).toBe(false);
  });

  const flaky = (db: FakeFirestore, failOn: number) => flakyFirestore(db, { failOn });

  async function twoTasksWithRows() {
    const a = await createWorkTask(aTask({ ref: 7, title: "Lumen US task" }), aWrite(), stores);
    const b = await createWorkTask(aTask({ ref: 8, title: "Another Lumen US task" }), aWrite(), stores);
    // A row about each task filed under no brand, as before it was tagged: found only by its task.
    for (const t of [a, b]) {
      await appendWorkLog(
        [
          {
            organisationId: ORG,
            brandId: null,
            region: "us",
            day: "2026-11-20",
            at: T0,
            source: PERSON,
            kind: "decision",
            taskId: t.task.id,
            decision: { question: "Which first?", options: [{ id: "a", label: "This" }, { id: "b", label: "That" }], recommended: null, chosen: { option: "a", by: NINA }, agreed: null, why: "", replaces: null, plan: null },
          },
        ],
        stores,
      );
    }
    return [a.task.id, b.task.id];
  }
  const everyRowWith = (ids: string[], org: string) => rowsOf(us).filter((x) => ids.includes(x.taskId as string)).every((x) => x.organisationId === org);

  it("leaves a task that somebody gives to another brand in that moment", async () => {
    const ids = await twoTasksWithRows();
    us.onBeforeCommit = () => us.collection(WORK_TASKS).doc(ids[0]!).update({ brandId: "ten_other" }) as Promise<void>;
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1))).toMatchObject({ tasks: 1 });
    expect(ids.map((id) => us.raw(WORK_TASKS, id)?.organisationId)).toEqual([ORG, OTHER_ORG]);
    // It is what another brand keeps there now, with the rows about it, whichever brand they name.
    const about = rowsOf(us).filter((x) => x.taskId === ids[0]);
    expect(about.map((x) => x.brandId)).toEqual(expect.arrayContaining([LUMEN_US, null]));
    expect(await whoseWorkIn(ORG, stores)).toEqual({ brands: new Map([["ten_other", 1 + about.length]]), organisations: new Map() });
  });

  it("run again after it stopped between two tasks, moves the rest and every row of both", async () => {
    const ids = await twoTasksWithRows();
    // The second task's transaction is refused: the first task has moved, its rows not yet.
    await expect(repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, { ...stores, regionDb: by(eu, flaky(us, 2), asia) }, new Date(T1))).rejects.toThrow(/contention/);
    expect(us.raw(WORK_TASKS, ids[0]!)).toMatchObject({ organisationId: OTHER_ORG });
    expect(us.raw(WORK_TASKS, ids[1]!)).toMatchObject({ organisationId: ORG });
    expect(await listTaskDecisions(OTHER_ORG, "us", ids[0]!, stores)).toEqual([]);

    const again = await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    expect(again.tasks).toBe(1);
    expect(ids.map((id) => us.raw(WORK_TASKS, id)?.organisationId)).toEqual([OTHER_ORG, OTHER_ORG]);
    expect(everyRowWith(ids, OTHER_ORG)).toBe(true);
    for (const id of ids) expect(await listTaskDecisions(OTHER_ORG, "us", id, stores)).toHaveLength(1);
    // Each task kept one ref there.
    expect(new Set(ids.map((id) => us.raw(WORK_TASKS, id)?.ref)).size).toBe(2);
  });

  it("run again after every task moved but their rows didn't, finds the tasks where they went and moves their rows", async () => {
    const ids = await twoTasksWithRows();
    // Both task transactions pass; the rows' page is refused.
    await expect(repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, { ...stores, regionDb: by(eu, flaky(us, 3), asia) }, new Date(T1))).rejects.toThrow(/contention/);
    expect(ids.map((id) => us.raw(WORK_TASKS, id)?.organisationId)).toEqual([OTHER_ORG, OTHER_ORG]);
    expect(everyRowWith(ids, OTHER_ORG)).toBe(false);

    // Nothing is left under the old organisation by brand, yet the rerun finds the rows by task.
    const again = await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    expect(again.tasks).toBe(0);
    expect(again.rows).toBeGreaterThan(0);
    expect(everyRowWith(ids, OTHER_ORG)).toBe(true);
    // And a third run has nothing left to move.
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1))).toEqual({ tasks: 0, rows: 0, plans: 0, sessions: 0 });
  });

  it("finds the rows and plans of its tasks wherever an earlier move left them, and only those", async () => {
    // It was in a third organisation before this one, and that move stopped before its rows and plans had moved.
    const EARLIER = "org_ten_fernhill_x7k2p9";
    const ids = await twoTasksWithRows();
    for (const row of us.cols.get(WORK_LOG)!.values()) if (row.taskId === ids[0]) row.organisationId = EARLIER;
    us.seed("work_plans", "wp_early", { organisationId: EARLIER, taskId: ids[0], text: "The plan" });
    us.seed("work_plans", "wp_theirs", { organisationId: EARLIER, taskId: "wt_somebody_elses", text: "Theirs" });
    us.seed(WORK_LOG, "wl_theirs", { organisationId: EARLIER, taskId: "wt_somebody_elses", brandId: "ten_other" });
    const r = await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    expect(r).toMatchObject({ tasks: 2, plans: 1 });
    expect(everyRowWith(ids, OTHER_ORG)).toBe(true);
    expect(us.raw("work_plans", "wp_early")).toEqual({ organisationId: OTHER_ORG, taskId: ids[0], text: "The plan" });
    expect([us.raw("work_plans", "wp_theirs"), us.raw(WORK_LOG, "wl_theirs")].map((x) => x?.organisationId)).toEqual([EARLIER, EARLIER]);
  });

  it("sends what it wrote about a task that is somewhere else by now to where that is, with all else about it, and takes along what is about no task", async () => {
    const THIRD = "org_ten_third";
    const row = (id: string, about: string | null, brandId = LUMEN_US) => us.seed(WORK_LOG, id, { organisationId: ORG, brandId, taskId: about });
    us.seed(WORK_TASKS, "wt_theirs", { organisationId: OTHER_ORG, brandId: "ten_other", title: "Given to another brand, which has moved out since" });
    us.seed(WORK_TASKS, "wt_whole", { organisationId: THIRD, brandId: null, title: "The whole business's, elsewhere" });
    for (const [id, about] of [["wl_1", "wt_theirs"], ["wl_2", "wt_whole"], ["wl_3", "wt_deleted"], ["wl_4", null]] as const) row(id, about);
    row("wl_5", "wt_whole", "ten_other");
    us.seed("work_plans", "wp_1", { organisationId: ORG, taskId: "wt_whole" });
    // Another brand's about no task is nothing to do with this one.
    row("wl_6", null, "ten_other");
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1))).toEqual({ tasks: 0, rows: 5, plans: 1, sessions: 0 });
    expect(["wl_1", "wl_2", "wl_3", "wl_4", "wl_5", "wl_6"].map((id) => us.raw(WORK_LOG, id)?.organisationId)).toEqual([OTHER_ORG, THIRD, OTHER_ORG, OTHER_ORG, THIRD, ORG]);
    expect(us.raw("work_plans", "wp_1")).toMatchObject({ organisationId: THIRD });
  });

  it("moves what it finds a few hundred tasks at a time, so a run that is stopped leaves less for the next one", async () => {
    // An earlier run took these along, and stopped before anything about them had moved.
    for (let i = 0; i < 500; i++) {
      const id = taskId();
      us.seed(WORK_TASKS, id, { organisationId: OTHER_ORG, brandId: LUMEN_US });
      us.seed(WORK_LOG, `wl_${id}`, { organisationId: ORG, brandId: LUMEN_US, taskId: id });
      us.seed("work_plans", `wp_${id}`, { organisationId: ORG, taskId: id });
    }
    const left = (collection: string) => us.dump(collection).filter((r) => r.organisationId === ORG).length;
    const run = (enough?: () => boolean) => repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1), enough);
    await expect(run(() => left(WORK_LOG) < 500)).rejects.toBeInstanceOf(WorkMoveCutShortError);
    expect([left(WORK_LOG), left("work_plans")]).toEqual([260, 260]);
    // Stopped among a lot's plans: its rows still say that some of it is left.
    await expect(run(() => left("work_plans") < 200)).rejects.toBeInstanceOf(WorkMoveCutShortError);
    expect(left(WORK_LOG)).toBe(260);
    expect(left("work_plans")).toBeLessThan(200);
    expect(await run()).toMatchObject({ tasks: 0, rows: 260, sessions: 0 });
    expect([left(WORK_LOG), left("work_plans")]).toEqual([0, 0]);
  });

  describe("when its time is up", () => {
    // An earlier run took its one task along, and stopped before anything else had moved.
    const MINE = taskId();
    const THEIRS = taskId();
    const its = (collection: string, n: number, over: (i: number) => Record<string, unknown> = () => ({})) => {
      for (let i = 0; i < n; i++) us.seed(collection, `x${i}`, { organisationId: ORG, brandId: LUMEN_US, ...over(i) });
    };
    /** A session in the organisation it leaves, on one task. */
    const linkedTo = (id: string, key: string, over: Partial<WorkSession>): WorkSession => {
      const s = aSession({ keyId: `wk_${key.padEnd(20, "a")}`, organisationId: ORG, taskIds: [id], streams: [{ taskId: id, brandId: null, region: "us", workstream: "#1 A task" }], linkedAny: true, ...over });
      return { ...s, linked: { how: "branch", at: T0, by: { kind: "coding_agent", id: s.keyId } } };
    };
    const left = (collection: string) => us.dump(collection).filter((r) => r.organisationId === ORG).length;
    const run = (enough?: () => boolean) => repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1), enough);
    beforeEach(() => us.seed(WORK_TASKS, MINE, { organisationId: OTHER_ORG, brandId: LUMEN_US }));

    it.each<[string, () => void, () => number]>([
      [
        "the sessions that stay and are linked to its tasks",
        () => {
          for (let i = 1; i <= 9; i++) {
            const s = linkedTo(MINE, "samdesk", { agentSessionId: agentId(i), brandId: LUMEN_EU, region: "eu" });
            eu.seed("work_sessions", s.id, { ...s });
          }
        },
        () => eu.dump("work_sessions").filter((s) => (s.taskIds as string[]).length).length,
      ],
      ["the Log's rows about its tasks", () => its(WORK_LOG, 301, () => ({ taskId: MINE })), () => left(WORK_LOG)],
      ["the Log's rows about no task", () => its(WORK_LOG, 301, () => ({ taskId: null })), () => left(WORK_LOG)],
      ["its own sessions", () => its("work_sessions", 11), () => left("work_sessions")],
      ["their notes", () => its("work_session_notes", 301), () => left("work_session_notes")],
    ])("it stops among %s, and the next run does the rest", async (_what, make, still) => {
      make();
      await expect(run(() => still() <= 1)).rejects.toBeInstanceOf(WorkMoveCutShortError);
      expect(still()).toBe(1);
      await run();
      expect(still()).toBe(0);
    });

    it("it looks for nothing more: not for what is about its tasks, nor for the tasks the next rows are about", async () => {
      await expect(run(() => true)).rejects.toBeInstanceOf(WorkMoveCutShortError);
      expect(us.collectionCalls("work_plans")).toBe(0);
      its(WORK_LOG, 301, (i) => ({ taskId: `gone${i}` }));
      const read = countDocReads(us);
      await expect(run(() => left(WORK_LOG) <= 1)).rejects.toBeInstanceOf(WorkMoveCutShortError);
      expect(read.reads.filter((collection) => collection === WORK_TASKS)).toHaveLength(300);
    });

    it("a session of its own ends nothing on a task that stays before it goes itself", async () => {
      us.seed(WORK_TASKS, THEIRS, { organisationId: ORG, brandId: null });
      const s = linkedTo(THEIRS, "ninalaptop", { brandId: LUMEN_US });
      us.seed("work_sessions", s.id, { ...s });
      its(WORK_LOG, 1, () => ({ taskId: null }));
      const ended = () => rowsOf(us).filter((r) => r.kind === "entry" && r.state === "done");
      // The Log has gone, and its sessions are next.
      await expect(run(() => left(WORK_LOG) === 0)).rejects.toBeInstanceOf(WorkMoveCutShortError);
      expect([ended().length, us.raw("work_sessions", s.id)?.organisationId]).toEqual([0, ORG]);
      await run();
      expect(ended()).toEqual([expect.objectContaining({ organisationId: ORG, taskId: THEIRS, sessionId: s.id })]);
      expect(us.raw("work_sessions", s.id)).toMatchObject({ organisationId: OTHER_ORG, taskIds: [], streams: [] });
    });
  });

  it("waits for the tasks that are on their way when one of them is refused, and starts no more", async () => {
    const ids: string[] = [];
    for (let ref = 1; ref <= 10; ref++) ids.push((await createWorkTask(aTask({ ref }), aWrite(), stores)).task.id);
    await expect(repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, { ...stores, regionDb: by(eu, flaky(us, 1), asia) }, new Date(T1))).rejects.toThrow(/contention/);
    // 8 at once: the first was refused, and the 7 beside it are there by the time that is said.
    expect(ids.map((id) => us.raw(WORK_TASKS, id)?.organisationId)).toEqual([ORG, ...Array(7).fill(OTHER_ORG), ORG, ORG]);
  });

  it("knows a task that stays however many there are, so a row about the last of them stays too", async () => {
    // More than Work reads at once. The brand's row is about the one that is read last.
    for (let i = 0; i <= WORK_LIMITS.tasks; i++) us.seed(WORK_TASKS, `wt_${String(i).padStart(20, "0")}`, { organisationId: ORG, brandId: null });
    const last = `wt_${String(WORK_LIMITS.tasks).padStart(20, "0")}`;
    us.seed(WORK_LOG, "wl_last", { organisationId: ORG, brandId: LUMEN_US, taskId: last });
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1))).toMatchObject({ rows: 0 });
    expect(us.raw(WORK_LOG, "wl_last")).toMatchObject({ organisationId: ORG });
  });

  it("takes every task and row there is, more than Work reads at once", async () => {
    const mine = await createWorkTask(aTask({ ref: 7, title: "Lumen US task" }), aWrite(), stores);
    const task = us.raw(WORK_TASKS, mine.task.id)!;
    const n = WORK_LIMITS.tasks + 1;
    const letters = (i: number) => [...String(i).padStart(20, "0")].map((c) => "abcdefghij"[Number(c)]).join("");
    for (let i = 0; i < n; i++) us.seed(WORK_TASKS, `wt_${letters(i)}`, { ...structuredClone(task), ref: 100 + i });
    const r = await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    expect(r.tasks).toBe(n + 1);
    expect(us.dump(WORK_TASKS).every((x) => x.organisationId === OTHER_ORG)).toBe(true);
  }, 60_000);

  describe("whose the Work kept under an organisation is", () => {
    const THIRD = "org_ten_third";
    const at = (db: FakeFirestore, collection: string, id: string, organisationId: string, over: Record<string, unknown>) => db.seed(collection, id, { organisationId, ...over });

    beforeEach(() => {
      at(us, WORK_TASKS, "t_own", ORG, { brandId: LUMEN_US });
      at(us, WORK_TASKS, "t_whole", ORG, { brandId: null });
      at(us, WORK_TASKS, "t_moved", THIRD, { brandId: "ten_other" });
      at(us, WORK_TASKS, "t_whole_there", THIRD, { brandId: null });
    });

    it("is counted for all five kinds, in every region, by whose the task is", async () => {
      // About its own task, whichever brand they name.
      for (const [id, brandId] of [["r1", LUMEN_US], ["r2", null], ["r3", "ten_other"]] as const) at(us, WORK_LOG, id, ORG, { brandId, taskId: "t_own" });
      at(us, "work_plans", "p1", ORG, { taskId: "t_own" });
      // About the organisation's own whole business task: nobody's, whatever they say.
      for (const [id, brandId] of [["r4", "ten_other"], ["r5", null]] as const) at(us, WORK_LOG, id, ORG, { brandId, taskId: "t_whole" });
      at(us, "work_plans", "p2", ORG, { taskId: "t_whole" });
      // About a task that has moved with its brand, and about one of another organisation's own.
      at(us, WORK_LOG, "r6", ORG, { brandId: null, taskId: "t_moved" });
      at(us, "work_plans", "p3", ORG, { taskId: "t_moved" });
      at(us, WORK_LOG, "r7", ORG, { brandId: null, taskId: "t_whole_there" });
      at(us, "work_plans", "p4", ORG, { taskId: "t_whole_there" });
      // About no task, or one that was deleted.
      at(us, WORK_LOG, "r8", ORG, { brandId: LUMEN_US, taskId: null });
      at(us, WORK_LOG, "r9", ORG, { brandId: "ten_other", taskId: "t_deleted" });
      at(us, WORK_LOG, "r10", ORG, { brandId: null, taskId: null });
      // Coding sessions and their notes, in two regions.
      at(eu, "work_sessions", "s1", ORG, { brandId: LUMEN_EU });
      for (const id of ["n1", "n2"]) at(eu, "work_session_notes", id, ORG, { brandId: LUMEN_EU });
      at(asia, "work_session_notes", "n3", ORG, { brandId: "ten_other" });
      // Another organisation's.
      at(us, WORK_LOG, "r11", THIRD, { brandId: LUMEN_US, taskId: null });
      expect(await whoseWorkIn(ORG, stores)).toEqual({
        brands: new Map([[LUMEN_US, 1 + 3 + 1 + 1], ["ten_other", 1 + 1 + 1 + 1], [LUMEN_EU, 3]]),
        organisations: new Map([[THIRD, 2]]),
      });
      // A copy that never made a database in a region has nothing there. One that doesn't answer isn't passed over.
      expect((await whoseWorkIn(ORG, { regionDb: by(missingFirestore(), us, asia) })).brands.get(LUMEN_EU)).toBeUndefined();
      await expect(whoseWorkIn(ORG, { regionDb: by(failingFirestore(eu, { collections: ["work_session_notes"] }), us, asia) })).rejects.toThrow(/work_session_notes failed/);
    });

    it("is sent after its task, and nothing else is", async () => {
      at(us, WORK_LOG, "r1", ORG, { brandId: null, taskId: "t_moved", shown: [1] });
      at(us, WORK_LOG, "r2", ORG, { brandId: "ten_other", taskId: "t_whole_there" });
      for (const id of ["p1", "p2"]) at(us, "work_plans", id, ORG, { taskId: "t_whole_there" });
      for (const [id, taskId] of [["r3", "t_own"], ["r4", "t_whole"], ["r5", null], ["r6", "t_deleted"]] as const) at(us, WORK_LOG, id, ORG, { brandId: "ten_other", taskId });
      at(us, WORK_LOG, "r7", OTHER_ORG, { brandId: null, taskId: "t_moved" });
      expect(await sendAfterTasks(ORG, { regionDb: by(missingFirestore(), us, asia) })).toBe(4);
      const where = (collection: string, ...ids: string[]) => ids.map((id) => us.raw(collection, id)?.organisationId);
      expect([where(WORK_LOG, "r1", "r2", "r3", "r4", "r5", "r6", "r7"), where("work_plans", "p1", "p2")]).toEqual([[THIRD, THIRD, ORG, ORG, ORG, ORG, OTHER_ORG], [THIRD, THIRD]]);
      expect(us.raw(WORK_LOG, "r1")).not.toHaveProperty("shown");
      expect(await sendAfterTasks(ORG, stores)).toBe(0);
    });

    it("stops when its time is up, among the plans as among the rows, and the next go sends the rest", async () => {
      const plans = Array.from({ length: 20 }, (_, i) => `p${i}`);
      for (const id of plans) at(us, "work_plans", id, ORG, { taskId: "t_moved" });
      at(us, WORK_LOG, "r1", ORG, { brandId: null, taskId: "t_moved" });
      const sent = () => plans.filter((id) => us.raw("work_plans", id)?.organisationId === THIRD).length;
      await expect(sendAfterTasks(ORG, stores, () => sent() > 0)).rejects.toBeInstanceOf(WorkMoveCutShortError);
      expect(sent()).toBeGreaterThan(0);
      expect(sent()).toBeLessThan(plans.length);
      await expect(sendAfterTasks(ORG, stores, () => sent() === plans.length)).rejects.toBeInstanceOf(WorkMoveCutShortError);
      expect([sent(), us.raw(WORK_LOG, "r1")?.organisationId]).toEqual([plans.length, ORG]);
      expect(await sendAfterTasks(ORG, stores)).toBe(1);
      expect(us.raw(WORK_LOG, "r1")?.organisationId).toBe(THIRD);
    });

    it("isn't taken for sent when a row of it goes meanwhile: that says so, and the next go sends the rest", async () => {
      for (const id of ["r1", "r2"]) at(us, WORK_LOG, id, ORG, { brandId: null, taskId: "t_moved" });
      at(us, "work_plans", "p1", ORG, { taskId: "t_moved" });
      us.onBeforeCommit = () => void us.cols.get(WORK_LOG)!.delete("r1");
      await expect(sendAfterTasks(ORG, stores)).rejects.toMatchObject({ code: 5 });
      // Its plan had gone before its rows.
      expect([us.raw(WORK_LOG, "r2"), us.raw("work_plans", "p1")].map((row) => row?.organisationId)).toEqual([ORG, THIRD]);
      expect(await sendAfterTasks(ORG, stores)).toBe(1);
      expect([us.raw(WORK_LOG, "r2"), us.raw("work_plans", "p1")].map((row) => row?.organisationId)).toEqual([THIRD, THIRD]);
    });
  });

  it("knows the repos its tasks have pull requests in, in one region", async () => {
    const pull = (repo: string) => ({ kind: "pull_request", provider: "github", repo, number: 7 });
    us.seed(WORK_TASKS, "t1", { organisationId: ORG, typedLinks: [pull("lumen/site"), { kind: "switch", name: "SITE_ENABLED" }, pull("lumen/app")] });
    us.seed(WORK_TASKS, "t2", { organisationId: ORG, typedLinks: null });
    us.seed(WORK_TASKS, "t3", { organisationId: OTHER_ORG, typedLinks: [pull("fernhill/site")] });
    eu.seed(WORK_TASKS, "t4", { organisationId: ORG, typedLinks: [pull("lumen/eu")] });
    expect(await reposOfWork(ORG, "us", stores)).toEqual([{ provider: "github", repo: "lumen/site" }, { provider: "github", repo: "lumen/app" }]);
  });

  it("knows where a brand on its own keeps its Work: org_<tenantId> while no organisation has that id", async () => {
    expect(await brandWorkHome({ id: "ten_hearth", organisationId: null }, control)).toBe("org_ten_hearth");
    expect(await brandWorkHome({ id: LUMEN_US, organisationId: ORG }, control)).toBe(ORG);
    control.seed("organisations", "org_ten_hearth", { name: "Someone else", plan: "self_hosted", planSince: T0, brandIds: ["ten_other"], ownerIds: [], createdBy: NINA, createdAt: T0, updatedAt: T0 });
    expect(await brandWorkHome({ id: "ten_hearth", organisationId: null }, control)).toBeNull();
    // A record that doesn't parse holds the id all the same: taking it up would erase the Work kept there.
    control.seed("organisations", "org_ten_hearth", { brandIds: ["ten_other"] });
    expect(await brandWorkHome({ id: "ten_hearth", organisationId: null }, control)).toBeNull();
  });

  it("does nothing, and takes no refs, for a brand with no tasks or a move to the same organisation", async () => {
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, "script:ops", stores)).toEqual({ tasks: 0, rows: 0, plans: 0, sessions: 0 });
    expect(control.dump(WORK_REFS)).toEqual([]);
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, ORG, NINA, stores)).toEqual({ tasks: 0, rows: 0, plans: 0, sessions: 0 });
  });
});

describe("a task from a Vizzy suggestion", () => {
  const ctx: TenantContext = { tenantId: LUMEN_US, region: "us", source: "idtoken", userId: NINA, role: "admin" };
  async function suggested(id: string) {
    const { action } = await proposeAgentAction(
      ctx,
      {
        dedupeKey: "work_task.suggest|ten_lumen|t1|r0",
        agent: "vizzy",
        action: "work_task.suggest",
        target: { type: "work_task", id },
        personId: null,
        proposal: { task: { title: "Add a G2 listing" } },
        basis: null,
        signals: [],
        review: { kind: "work_suggestion", href: "/admin/work/new" },
        requestedBy: { type: "member", id: NINA },
        expiresAt: "2026-12-20T09:00:00.000Z",
        clearDetailsOnClose: false,
        at: T0,
      },
      { db: us },
    );
    return action;
  }
  const accept = (id: string, expectRev = 1) => ({ id: id as `aa_${string}`, by: { type: "member" as const, id: NINA }, expectRev, result: (t: { ref: number }) => ({ task: { ref: t.ref }, edited: [] }) });
  const input = (id: string, actionId: string, over = {}) => aTask({ id, origin: { kind: "suggestion", agent: "vizzy", agentActionId: actionId as `aa_${string}`, evidence: [], by: NINA }, ...over });

  it("writes the task, its added row and the suggestion's move together, reading first", async () => {
    const id = newWorkTaskId();
    const a = await suggested(id);
    const r = await createSuggestedWorkTask(ctx, input(id, a.id), aWrite({ at: T1 }), accept(a.id), { regionDb: () => readsFirst(us) });
    expect(r).toMatchObject({ ok: true, task: { id }, action: { state: "acted", result: { task: { ref: 1 }, edited: [] }, proposal: { task: { title: "Add a G2 listing" } } } });
    expect(us.raw(WORK_TASKS, id)).toMatchObject({ origin: { kind: "suggestion", agentActionId: a.id } });
    expect(us.dump(WORK_LOG)).toEqual([expect.objectContaining({ field: "added", taskId: id })]);
    expect(us.raw("agent_actions", a.id)).toMatchObject({ state: "acted", rev: 3 });
  });

  it("refuses a task kept in another region than the suggestion, a changed suggestion, and a second accept", async () => {
    const id = newWorkTaskId();
    const a = await suggested(id);
    expect(await createSuggestedWorkTask(ctx, input(id, a.id, { brandId: LUMEN_EU, region: "eu" }), aWrite(), accept(a.id), stores)).toEqual({ ok: false, error: "other_region" });
    expect(await createSuggestedWorkTask(ctx, input(id, a.id), aWrite(), accept(a.id, 2), stores)).toEqual({ ok: false, error: "changed" });
    expect(us.dump(WORK_TASKS)).toEqual([]);
    expect((await createSuggestedWorkTask(ctx, input(id, a.id), aWrite(), accept(a.id), stores)).ok).toBe(true);
    expect(await createSuggestedWorkTask(ctx, input(id, a.id), aWrite(), accept(a.id, 3), stores)).toEqual({ ok: false, error: "exists" });
    // Another task id than the suggestion's target is not the suggestion's task.
    expect(await createSuggestedWorkTask(ctx, input(newWorkTaskId(), a.id), aWrite(), accept(a.id, 3), stores)).toEqual({ ok: false, error: "not_found" });
  });

  it("needs an origin that names the suggestion", async () => {
    const id = newWorkTaskId();
    const a = await suggested(id);
    await expect(createSuggestedWorkTask(ctx, aTask({ id }), aWrite(), accept(a.id), stores)).rejects.toThrow(TenantValidationError);
  });
});
