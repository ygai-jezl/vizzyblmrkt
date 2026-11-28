import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { TenantValidationError } from "./errors";
import {
  appendWorkLog,
  changeWorkTask,
  countWorkLog,
  createWorkTask,
  deleteWorkTask,
  eraseOrganisationWork,
  getWorkPlan,
  listWorkPlans,
  removeWorkPlanText,
  repointBrandWork,
  saveWorkPlanVersion,
  WORK_LOG,
  WORK_PLANS,
  WORK_TASKS,
  workPlanId,
  type WorkStores,
  type WorkWrite,
} from "./work";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG, SAM, T0, T1 } from "@/lib/work/testing/fixtures";
import { WORK_LIMITS, WORK_PLAN_ID, type PlanLink, type TypedLink } from "@/lib/work/types";

// Plan versions kept in Work (K's Work slice, decision 10): one work_plans document a version,
// saved with the task's link and its change row in one transaction, removed with its task and its
// organisation, moved with its brand. Made up organisations and people only.

let us: FakeFirestore;
let eu: FakeFirestore;
let asia: FakeFirestore;
let stores: WorkStores;

beforeEach(() => {
  us = new FakeFirestore();
  eu = new FakeFirestore();
  asia = new FakeFirestore();
  stores = {
    regionDb: (r: Region) => (r === "eu" ? eu : r === "us" ? us : asia),
    controlDb: new FakeFirestore(),
  };
});

const KEY = "wk_ninalaptopaaaaaaaaaa";
const agentWrite = (over: Partial<WorkWrite> = {}): WorkWrite => ({
  source: {
    who: { kind: "coding_agent", id: KEY },
    tool: "save_plan",
    session: "ms_0123456789abcdef01234567",
  },
  at: T0,
  day: "2026-11-20",
  viaKey: KEY,
  ...over,
});
const PLAN_TEXT = "# Export notes as Markdown\n\n- One file a note\n- Keep each export under 5 MB";
const save = (taskId: string, over: Partial<{ step: "plan" | "build"; text: string; title: string }> = {}, write: WorkWrite = agentWrite(), region: Region = "us") =>
  saveWorkPlanVersion(
    ORG,
    taskId,
    region,
    {
      step: over.step ?? "plan",
      title: over.title ?? "Export notes plan",
      text: over.text ?? PLAN_TEXT,
      app: write.source.who.kind === "coding_agent" ? "claude_code" : null,
    },
    write,
    stores,
  );
const planLinks = (links: readonly TypedLink[]) => links.filter((l): l is PlanLink => l.kind === "plan");

describe("a plan version's id", () => {
  it("is wp_ and 20 base32 characters from the task, step and number, the same each time", () => {
    const id = workPlanId("wt_aaaaaaaaaaaaaaaaaaab", "plan", 1);
    expect(id).toMatch(WORK_PLAN_ID);
    expect(workPlanId("wt_aaaaaaaaaaaaaaaaaaab", "plan", 1)).toBe(id);
    expect(new Set([id, workPlanId("wt_aaaaaaaaaaaaaaaaaaab", "plan", 2), workPlanId("wt_aaaaaaaaaaaaaaaaaaab", "build", 1), workPlanId("wt_aaaaaaaaaaaaaaaaaaac", "plan", 1)]).size).toBe(4);
  });
});

describe("saving a plan version", () => {
  it("keeps the version, names it on the step's link, and writes the typedLinks change row, all at once", async () => {
    const page: TypedLink = {
      kind: "plan",
      url: "https://docs.lumen.example/export",
      title: "Export notes notes",
    };
    const { task } = await createWorkTask(aTask({ typedLinks: [page] }), aWrite(), stores);
    const r = await save(task.id);
    if (!r.ok) throw new Error(r.why);
    expect(r.plan).toMatchObject({
      id: workPlanId(task.id, "plan", 1),
      organisationId: ORG,
      brandId: LUMEN_US,
      region: "us",
      taskId: task.id,
      step: "plan",
      n: 1,
      text: PLAN_TEXT,
      lines: 4,
      replaces: null,
      removed: null,
      app: "claude_code",
    });
    expect(r.plan.by).toEqual({ kind: "coding_agent", id: KEY });
    expect(r.plan.session).toBe("ms_0123456789abcdef01234567");
    expect(r.plan.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(us.raw(WORK_PLANS, r.plan.id)).toMatchObject({
      text: PLAN_TEXT,
      n: 1,
    });
    // A person's page for reference stays; the step's link names the version kept in Work.
    expect(planLinks(r.task.typedLinks)).toEqual([
      page,
      {
        kind: "plan",
        planId: r.plan.id,
        title: "Export notes plan",
        version: "1",
        step: "plan",
        by: { kind: "coding_agent", id: KEY },
        at: T0,
      },
    ]);
    expect(us.raw(WORK_TASKS, task.id)?.typedLinks).toEqual(r.task.typedLinks);
    const change = us.dump(WORK_LOG).find((x) => x.kind === "change" && x.field === "typedLinks");
    expect(change).toMatchObject({
      taskId: task.id,
      source: { who: { kind: "coding_agent", id: KEY }, tool: "save_plan" },
    });
    // The change row names the version, never its words.
    expect(JSON.stringify(change)).not.toContain("5 MB");
  });

  it("replaces the step's link with each new version, and never changes a version once kept", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const v1 = await save(task.id);
    const v2 = await save(task.id, { text: "# Export notes, v2\n\nImages left out for now" }, agentWrite({ at: T1, day: "2026-11-21" }));
    const b1 = await save(
      task.id,
      {
        step: "build",
        title: "Export notes build plan",
        text: "1. Add the route\n2. Add the test",
      },
      agentWrite({ at: T1, day: "2026-11-21" }),
    );
    if (!v1.ok || !v2.ok || !b1.ok) throw new Error("refused");
    expect(v2.plan).toMatchObject({ n: 2, replaces: v1.plan.id });
    expect(us.raw(WORK_PLANS, v1.plan.id)).toMatchObject({
      text: PLAN_TEXT,
      n: 1,
    });
    expect(planLinks(b1.task.typedLinks).map((l) => [l.step, l.version, l.planId])).toEqual([
      ["plan", "2", v2.plan.id],
      ["build", "1", b1.plan.id],
    ]);
    expect((await listWorkPlans(ORG, "us", task.id, {}, stores)).rows.map((p) => `${p.step}${p.n}`)).toEqual(["plan1", "plan2", "build1"]);
    expect((await listWorkPlans(ORG, "us", task.id, { step: "build" }, stores)).rows.map((p) => p.id)).toEqual([b1.plan.id]);
    expect(await getWorkPlan(ORG, v1.plan.id, "us", stores)).toMatchObject({
      n: 1,
      text: PLAN_TEXT,
    });
    expect(await getWorkPlan(OTHER_ORG, v1.plan.id, "us", stores)).toBeNull();
  });

  it("takes the next free number when another save took one first", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const first = await save(task.id);
    if (!first.ok) throw new Error(first.why);
    // A save from elsewhere kept version 2 without this instance seeing the task's link change.
    const { id: _id, ...doc } = first.plan;
    us.seed(WORK_PLANS, workPlanId(task.id, "plan", 2), {
      ...doc,
      n: 2,
      replaces: first.plan.id,
    });
    const r = await save(task.id);
    expect(r).toMatchObject({
      ok: true,
      plan: { n: 3, replaces: workPlanId(task.id, "plan", 2) },
    });
  });

  it("refuses a Done task, a 21st version of a step, a full Connected to, and another organisation's task", async () => {
    const done = await createWorkTask(aTask({ status: "done", closedAt: T0 }), aWrite(), stores);
    expect(await save(done.task.id)).toEqual({ ok: false, why: "closed" });
    const { task } = await createWorkTask(aTask({ ref: 2 }), aWrite(), stores);
    for (let n = 1; n <= WORK_LIMITS.planVersions; n++) expect((await save(task.id)).ok).toBe(true);
    expect(await save(task.id)).toEqual({ ok: false, why: "full" });
    const links: TypedLink[] = Array.from({ length: WORK_LIMITS.typedLinks }, (_, i) => ({
      kind: "plan",
      url: `https://docs.lumen.example/p${i}`,
      title: `Page ${i}`,
    }));
    const crowded = await createWorkTask(aTask({ ref: 3, typedLinks: links }), aWrite(), stores);
    expect(await save(crowded.task.id)).toEqual({
      ok: false,
      why: "links_full",
    });
    expect(us.dump(WORK_PLANS).filter((p) => p.taskId === crowded.task.id)).toEqual([]);
    expect(await saveWorkPlanVersion(OTHER_ORG, task.id, "us", { step: "plan", title: "x", text: "y", app: null }, aWrite(), stores)).toEqual({ ok: false, why: "not_found" });
  });

  it("refuses text past the cap or empty, before anything is written", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    await expect(save(task.id, { text: "x".repeat(WORK_LIMITS.planText + 1) })).rejects.toThrow(TenantValidationError);
    await expect(save(task.id, { text: "" })).rejects.toThrow(TenantValidationError);
    expect(us.dump(WORK_PLANS)).toEqual([]);
  });
});

describe("a coding agent's writes", () => {
  const entry = (who: { kind: "person" | "coding_agent"; id: string }) => ({
    organisationId: ORG,
    brandId: LUMEN_US,
    region: "us" as const,
    day: "2026-11-20",
    at: T0,
    source: {
      who,
      tool: who.kind === "coding_agent" ? "add_log_entry" : "work_log",
      session: null,
    },
    kind: "entry" as const,
    taskId: null,
    workstream: "Export notes",
    state: "doing" as const,
    note: "",
    links: [],
  });

  it("go through only where the key path marks them with that key", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    await expect(save(task.id, {}, agentWrite({ viaKey: undefined }))).rejects.toThrow(/through its Work key/);
    await expect(save(task.id, {}, agentWrite({ viaKey: "wk_otherkeyaaaaaaaaaaaa" }))).rejects.toThrow(/through its Work key/);
    await expect(appendWorkLog([entry({ kind: "coding_agent", id: KEY })], stores)).rejects.toThrow(/through its Work key/);
    const [row] = await appendWorkLog([entry({ kind: "coding_agent", id: KEY })], stores, { viaKey: KEY });
    expect(row?.source.who).toEqual({ kind: "coding_agent", id: KEY });
    await expect(changeWorkTask(ORG, task.id, "us", () => ({ patch: { notes: "x" } }), agentWrite({ viaKey: undefined }), stores)).rejects.toThrow(/through its Work key/);
  });

  it("never add, delete or decide, even marked with a key", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    await expect(createWorkTask(aTask({ ref: 2 }), agentWrite(), stores)).rejects.toThrow(TenantValidationError);
    await expect(deleteWorkTask(ORG, task.id, "us", agentWrite(), stores)).rejects.toThrow(TenantValidationError);
    const decision = {
      ...entry({ kind: "coding_agent", id: KEY }),
      kind: "decision" as const,
      taskId: task.id,
      decision: {
        question: "Which format?",
        options: [
          { id: "a" as const, label: "Tables" },
          { id: "b" as const, label: "Text" },
        ],
        recommended: null,
        chosen: { option: "a" as const, by: NINA },
        agreed: null,
        why: null,
        replaces: null,
        plan: null,
      },
    };
    const { workstream: _w, state: _s, note: _n, links: _l, ...row } = decision;
    await expect(appendWorkLog([row], stores, { viaKey: KEY })).rejects.toThrow(/through its Work key/);
  });

  it("are counted apart from people's: each kind of writer has its own day's count", async () => {
    await appendWorkLog([entry({ kind: "person", id: NINA }), entry({ kind: "person", id: SAM })], stores);
    await appendWorkLog([entry({ kind: "coding_agent", id: KEY })], stores, {
      viaKey: KEY,
    });
    expect(await countWorkLog(ORG, { day: "2026-11-20", kind: "entry" }, stores)).toMatchObject({ count: 3 });
    expect(await countWorkLog(ORG, { day: "2026-11-20", kind: "entry", who: "person" }, stores)).toMatchObject({ count: 2 });
    expect(await countWorkLog(ORG, { day: "2026-11-20", kind: "entry", who: "coding_agent" }, stores)).toMatchObject({ count: 1 });
  });
});

describe("removing a version's text", () => {
  it("blanks the text and keeps the id, hash, step, number and who wrote it, with a change row that holds no words", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    // A made up secret, built from parts so no scanner ever sees a whole token in this file.
    const secret = ["tok", "made", "up", "0000"].join("_");
    const saved = await save(task.id, {
      text: `Deploy with the token ${secret} and call 555 0100`,
    });
    if (!saved.ok) throw new Error(saved.why);
    const r = await removeWorkPlanText(
      ORG,
      saved.plan.id,
      "us",
      aWrite({
        at: T1,
        day: "2026-11-21",
        source: {
          who: { kind: "person", id: NINA },
          tool: "plan_page",
          session: null,
        },
      }),
      stores,
    );
    if (!r.ok) throw new Error(r.why);
    const { text: _t, removed: _r, ...rest } = saved.plan;
    expect(r.plan).toEqual({
      ...rest,
      text: "",
      removed: { by: NINA, at: T1 },
    });
    expect(us.raw(WORK_PLANS, saved.plan.id)).toMatchObject({
      text: "",
      hash: saved.plan.hash,
      step: "plan",
      n: 1,
      by: { kind: "coding_agent", id: KEY },
      removed: { by: NINA, at: T1 },
    });
    const row = us.dump(WORK_LOG).find((x) => x.field === "planText");
    expect(row).toMatchObject({
      kind: "change",
      taskId: task.id,
      before: { planId: saved.plan.id, step: "plan", version: "1" },
      after: {
        planId: saved.plan.id,
        step: "plan",
        version: "1",
        removed: true,
      },
    });
    expect(JSON.stringify(us.dump(WORK_LOG))).not.toContain(secret);
    expect(JSON.stringify(us.dump(WORK_LOG))).not.toContain("555 0100");
    expect(r.task.recent[0]).toMatchObject({
      field: "planText",
      who: { kind: "person", id: NINA },
    });
    // The task's link still names the version.
    expect(planLinks(r.task.typedLinks)[0]?.planId).toBe(saved.plan.id);
    expect(await removeWorkPlanText(ORG, saved.plan.id, "us", aWrite(), stores)).toMatchObject({ ok: false, why: "removed" });
  });

  it("is a person's: a coding agent can't, and another organisation's version is not found", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const saved = await save(task.id);
    if (!saved.ok) throw new Error(saved.why);
    await expect(removeWorkPlanText(ORG, saved.plan.id, "us", agentWrite(), stores)).rejects.toThrow(TenantValidationError);
    expect(await removeWorkPlanText(OTHER_ORG, saved.plan.id, "us", aWrite(), stores)).toEqual({ ok: false, why: "not_found" });
    expect(us.raw(WORK_PLANS, saved.plan.id)?.text).toBe(PLAN_TEXT);
  });
});

describe("plan versions with their task and organisation", () => {
  it("go when their task is deleted, in the same transaction, and another task's stay", async () => {
    const a = await createWorkTask(aTask(), aWrite(), stores);
    const b = await createWorkTask(aTask({ ref: 2 }), aWrite(), stores);
    await save(a.task.id);
    await save(a.task.id);
    await save(b.task.id);
    const r = await deleteWorkTask(ORG, a.task.id, "us", aWrite(), stores);
    expect(r).toMatchObject({ ok: true, plans: 2 });
    expect(us.dump(WORK_PLANS).map((p) => p.taskId)).toEqual([b.task.id]);
  });

  it("go when the organisation's Work is erased, in every region", async () => {
    const usTask = await createWorkTask(aTask(), aWrite(), stores);
    const euTask = await createWorkTask(aTask({ ref: 2, region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU }), aWrite(), stores);
    const other = await createWorkTask(aTask({ organisationId: OTHER_ORG }), aWrite(), stores);
    await save(usTask.task.id);
    await save(euTask.task.id, {}, agentWrite(), "eu");
    await saveWorkPlanVersion(OTHER_ORG, other.task.id, "us", { step: "plan", title: "Their plan", text: "Theirs", app: null }, aWrite(), stores);
    expect(await eraseOrganisationWork(ORG, NINA, stores)).toMatchObject({
      tasks: 2,
      plans: 2,
    });
    expect(eu.dump(WORK_PLANS)).toEqual([]);
    expect(us.dump(WORK_PLANS).map((p) => p.organisationId)).toEqual([OTHER_ORG]);
  });

  it("move with their brand's tasks, and a whole business task's stay with the organisation", async () => {
    const mine = await createWorkTask(aTask({ ref: 7 }), aWrite(), stores);
    const whole = await createWorkTask(aTask({ ref: 8, brandId: null }), aWrite(), stores);
    const kept = await save(mine.task.id);
    const stays = await save(whole.task.id);
    if (!kept.ok || !stays.ok) throw new Error("refused");
    const r = await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    expect(r).toMatchObject({ tasks: 1, plans: 1 });
    expect(us.raw(WORK_PLANS, kept.plan.id)?.organisationId).toBe(OTHER_ORG);
    expect(us.raw(WORK_PLANS, stays.plan.id)?.organisationId).toBe(ORG);
    expect(await getWorkPlan(OTHER_ORG, kept.plan.id, "us", stores)).toMatchObject({ taskId: mine.task.id });
    // Run again: nothing left to move.
    expect(await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1))).toMatchObject({ plans: 0 });
  });
});
