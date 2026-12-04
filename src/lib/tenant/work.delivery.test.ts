import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { shapeRecordingFirestore } from "./testing/queryShape";
import { TenantValidationError } from "./errors";
import {
  changeWorkTask,
  createSuggestedWorkTask,
  createWorkTask,
  deferWorkDeliveries,
  eraseOrganisationWork,
  getWorkTask,
  listDueWorkDeliveries,
  newWorkTaskId,
  pageWorkTasksForDeliverySeed,
  recordWorkDelivery,
  repointBrandWork,
  wakesDelivery,
  WORK_LOG,
  WORK_TASKS,
  type DeliveryPlan,
  type WorkStores,
  type WorkWrite,
} from "./work";
import { proposeAgentAction } from "./agentActions";
import type { TenantContext } from "./types";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG, SAM, T0, T1 } from "@/lib/work/testing/fixtures";
import { SET_BY_MEASURE, type TypedLink, type WorkCheck, type WorkDelivery, type WorkTask } from "@/lib/work/types";

/**
 * The delivery line's store (ADR-0038): the lane's writes and reads on work_tasks, and what the
 * task writers do when their caller watches delivery. Made-up repos and switches only.
 */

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

const PR: TypedLink = { kind: "pull_request", provider: "github", repo: "Acme/YouGrow", number: 118 };
const PR_KEY = "pr:github:acme/yougrow#118";
const OTHER_PR: TypedLink = { kind: "pull_request", provider: "github", repo: "acme/yougrow", number: 119 };
const SWITCH: TypedLink = { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" };
const SHA = "b".repeat(40);
const LATER = "2026-11-21T10:00:00.000Z";

const lane = (over: Partial<WorkWrite> = {}): WorkWrite => aWrite({ source: { who: { kind: "system", id: null }, tool: "delivery_lane", session: null }, at: T1, day: "2026-11-21", ...over });

function aLine(over: Partial<WorkDelivery> = {}, pr: Partial<WorkDelivery["prs"][number]> = {}): WorkDelivery {
  return {
    prs: [
      {
        key: PR_KEY,
        read: { ok: true },
        title: "Shared notebooks",
        state: "open",
        base: "main",
        headSha: SHA,
        mergeCommit: null,
        mergedAt: null,
        checks: null,
        pushes: { checked: 0, failing: 0 },
        stamped: true,
        here: null,
        etag: { pr: 'W/"abc"' },
        readAt: T1,
        ...pr,
      },
    ],
    switches: [],
    onForUsersAt: null,
    onForUsersObserved: false,
    offForUsersAt: null,
    forSomeBrands: false,
    step: "in_review",
    ...over,
  };
}

const merged = { moment: "merged" as const, before: "open", after: "merged", detail: { pr: { provider: "github" as const, repo: "Acme/YouGrow", number: 118 }, sha: SHA } };

async function aTaskWithPr(over: Partial<WorkTask> = {}): Promise<WorkTask> {
  return (await createWorkTask(aTask({ typedLinks: [PR], ...over }), aWrite(), stores)).task;
}

describe("recordWorkDelivery", () => {
  it("writes the line, its next read and its rows in one transaction, leaving updatedAt and recent alone", async () => {
    const t = await aTaskWithPr();
    let commits = 0;
    us.onBeforeCommit = async () => {
      commits += 1;
    };
    const r = await recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: aLine({ step: "merged" }, { state: "merged", mergeCommit: SHA, mergedAt: T1 }), nextAt: LATER, rows: [merged] }), lane(), stores);
    expect(r.ok).toBe(true);
    expect(commits).toBe(1);
    const stored = us.raw(WORK_TASKS, t.id)!;
    expect(stored).toMatchObject({ deliveryNextAt: LATER, updatedAt: T0, delivery: { step: "merged", prs: [expect.objectContaining({ key: PR_KEY, state: "merged" })] } });
    expect(stored.recent).toEqual(t.recent);
    const rows = us.dump(WORK_LOG).filter((x) => x.kind === "delivery");
    expect(rows).toEqual([
      expect.objectContaining({ organisationId: ORG, brandId: LUMEN_US, region: "us", taskId: t.id, moment: "merged", before: "open", after: "merged", day: "2026-11-21", at: T1, source: { who: { kind: "system", id: null }, tool: "delivery_lane", session: null } }),
    ]);
    expect((await getWorkTask(ORG, t.id, "us", stores))?.delivery?.step).toBe("merged");
  });

  it("writes nothing for the same reading again, and adds no row", async () => {
    const t = await aTaskWithPr();
    const plan = (): DeliveryPlan => ({ delivery: aLine(), nextAt: LATER });
    expect((await recordWorkDelivery(ORG, t.id, "us", plan, lane(), stores)).ok).toBe(true);
    const rowsBefore = us.dump(WORK_LOG).length;
    expect(await recordWorkDelivery(ORG, t.id, "us", plan, lane(), stores)).toMatchObject({ ok: false, why: "unchanged" });
    expect(us.dump(WORK_LOG)).toHaveLength(rowsBefore);
  });

  it("drops entries for links no longer on the task", async () => {
    const t = await aTaskWithPr({ typedLinks: [PR, SWITCH] });
    const line = aLine({
      prs: [aLine().prs[0]!, { ...aLine().prs[0]!, key: "pr:github:acme/yougrow#119" }],
      switches: [
        { name: "SHARED_NOTEBOOKS_ENABLED", state: "on", heldBack: false, since: null },
        { name: "OLD_SWITCH_ENABLED", state: "off", heldBack: false, since: null },
      ],
    });
    await recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: line, nextAt: LATER }), lane(), stores);
    const kept = (await getWorkTask(ORG, t.id, "us", stores))!.delivery!;
    expect(kept.prs.map((p) => p.key)).toEqual([PR_KEY]);
    expect(kept.switches.map((s) => s.name)).toEqual(["SHARED_NOTEBOOKS_ENABLED"]);
  });

  it("is written only by the system, as the lane or Check now, and only with a line it can read", async () => {
    const t = await aTaskWithPr();
    const plan = () => ({ delivery: aLine(), nextAt: LATER });
    await expect(recordWorkDelivery(ORG, t.id, "us", plan, aWrite(), stores)).rejects.toThrow(TenantValidationError);
    await expect(recordWorkDelivery(ORG, t.id, "us", plan, lane({ source: { who: { kind: "system", id: null }, tool: "work_count", session: null } }), stores)).rejects.toThrow(/source/);
    expect((await recordWorkDelivery(ORG, t.id, "us", plan, lane({ source: { who: { kind: "system", id: null }, tool: "check_now", session: null } }), stores)).ok).toBe(true);
    await expect(recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: aLine({}, { title: "two\nlines" }), nextAt: LATER }), lane(), stores)).rejects.toThrow(/delivery/);
    await expect(recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: aLine(), nextAt: "tomorrow" }), lane(), stores)).rejects.toThrow(/deliveryNextAt/);
  });

  it("reads another organisation's task, or one that is gone, as not found", async () => {
    const t = await aTaskWithPr();
    expect(await recordWorkDelivery(OTHER_ORG, t.id, "us", () => ({ delivery: aLine(), nextAt: LATER }), lane(), stores)).toEqual({ ok: false, why: "not_found" });
    expect(await recordWorkDelivery(ORG, "wt_aaaaaaaaaaaaaaaaaaaz", "us", () => ({ delivery: aLine(), nextAt: LATER }), lane(), stores)).toEqual({ ok: false, why: "not_found" });
    expect(us.raw(WORK_TASKS, t.id)).not.toHaveProperty("delivery");
  });

  describe("moving a measure's check to look from On for users", () => {
    const measure = { kind: "used" as const, counts: { purpose: "content_angle" as const }, look: { days: 14 }, setBy: NINA, setAt: T0 };
    const check = (at: string): WorkCheck => ({ kind: "date", at, taskId: null, note: "", setBy: SET_BY_MEASURE, setAt: T0, which: "first", counted: null });
    const onForUsers = { moment: "on_for_users" as const, before: "off", after: "on", detail: { pr: null, switches: ["SHARED_NOTEBOOKS_ENABLED"] } };

    async function doneTask(at: string): Promise<WorkTask> {
      return (await createWorkTask(aTask({ typedLinks: [PR, SWITCH], status: "done", closedAt: T0, measure: measure as never, check: check(at) }), aWrite(), stores)).task;
    }

    it("moves a check that isn't due, beside On for users, with a change row by the lane: the one time updatedAt moves", async () => {
      const t = await doneTask("2026-12-04T13:00:00.000Z");
      const moved = check("2026-12-05T13:00:00.000Z");
      const r = await recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: aLine({ onForUsersAt: T1, onForUsersObserved: true, step: "on_for_users" }), nextAt: LATER, rows: [onForUsers], check: moved }), lane(), stores);
      expect(r.ok).toBe(true);
      const stored = us.raw(WORK_TASKS, t.id)!;
      expect(stored).toMatchObject({ check: { at: "2026-12-05T13:00:00.000Z", setBy: SET_BY_MEASURE }, updatedAt: T1, open: true, hasCheck: true });
      expect((stored.recent as unknown[])[0]).toMatchObject({ field: "check", who: { kind: "system", id: null }, at: T1 });
      const rows = us.dump(WORK_LOG).filter((x) => x.at === T1);
      expect(rows.map((x) => (x.kind === "change" ? `change:${x.field as string}:${(x.source as { tool: string }).tool}` : `${x.kind as string}:${x.moment as string}`)).sort()).toEqual(["change:check:delivery_lane", "delivery:on_for_users"]);
    });

    it("never moves a check that is due, a person's own check, or one without On for users", async () => {
      const due = await doneTask("2026-11-20T13:00:00.000Z");
      const plan = (c: WorkCheck, rows = [onForUsers]) => () => ({ delivery: aLine(), nextAt: LATER, rows, check: c });
      await expect(recordWorkDelivery(ORG, due.id, "us", plan(check("2026-12-05T13:00:00.000Z")), lane(), stores)).rejects.toThrow(/due/);
      const waiting = await doneTask("2026-12-04T13:00:00.000Z");
      await expect(recordWorkDelivery(ORG, waiting.id, "us", plan(check("2026-12-05T13:00:00.000Z"), []), lane(), stores)).rejects.toThrow(/On for users/);
      await expect(recordWorkDelivery(ORG, waiting.id, "us", plan({ ...check("2026-12-05T13:00:00.000Z"), setBy: NINA, which: null }), lane(), stores)).rejects.toThrow(/measure/);
      expect(us.raw(WORK_TASKS, waiting.id)).toMatchObject({ updatedAt: T0, check: { at: "2026-12-04T13:00:00.000Z" } });
    });
  });
});

describe("watching delivery in the task writers", () => {
  it("knows which link changes wake the line", () => {
    expect(wakesDelivery([], [PR])).toBe(true);
    expect(wakesDelivery([PR], [PR, OTHER_PR])).toBe(true);
    expect(wakesDelivery([PR], [PR])).toBe(false);
    expect(wakesDelivery([PR, OTHER_PR], [PR])).toBe(false);
    expect(wakesDelivery([PR], [PR, SWITCH])).toBe(true);
    expect(wakesDelivery([PR, SWITCH], [PR])).toBe(true);
    expect(wakesDelivery([PR, { kind: "switch", none: "It ships to everyone" }], [PR, { kind: "switch", none: "Everyone gets it" }])).toBe(true);
    expect(wakesDelivery([], [SWITCH])).toBe(false);
    expect(wakesDelivery([], [{ kind: "idea", brandId: LUMEN_US, ideaId: "launch_1" }])).toBe(false);
  });

  it("marks a new task with a pull request when the caller watches, and only then", async () => {
    const watched = await createWorkTask(aTask({ typedLinks: [PR] }), aWrite(), stores, { watchDelivery: true });
    expect(us.raw(WORK_TASKS, watched.task.id)).toMatchObject({ deliveryNextAt: T0 });
    expect(watched.task.deliveryNextAt).toBe(T0);
    const off = await createWorkTask(aTask({ ref: 2, typedLinks: [PR] }), aWrite(), stores);
    expect(us.raw(WORK_TASKS, off.task.id)).not.toHaveProperty("deliveryNextAt");
    const none = await createWorkTask(aTask({ ref: 3 }), aWrite(), stores, { watchDelivery: true });
    expect(us.raw(WORK_TASKS, none.task.id)).not.toHaveProperty("deliveryNextAt");
  });

  it("never keeps delivery fields a new task's input carries", async () => {
    const sneaky = { ...aTask({ typedLinks: [PR] }), delivery: aLine(), deliveryNextAt: T1 } as never;
    const { task } = await createWorkTask(sneaky, aWrite(), stores);
    expect(us.raw(WORK_TASKS, task.id)).not.toHaveProperty("delivery");
    expect(us.raw(WORK_TASKS, task.id)).not.toHaveProperty("deliveryNextAt");
  });

  it("marks a suggested task with a pull request when the caller watches", async () => {
    const ctx: TenantContext = { tenantId: LUMEN_US, region: "us", source: "idtoken", userId: NINA, role: "admin" };
    const id = newWorkTaskId();
    const { action } = await proposeAgentAction(
      ctx,
      {
        dedupeKey: "work_task.suggest|ten_lumen|t2|r0",
        agent: "vizzy",
        action: "work_task.suggest",
        target: { type: "work_task", id },
        personId: null,
        proposal: { task: { title: "Shared notebooks" } },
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
    const r = await createSuggestedWorkTask(
      ctx,
      aTask({ id, typedLinks: [PR], origin: { kind: "suggestion", agent: "vizzy", agentActionId: action.id, evidence: [], by: NINA } }),
      aWrite(),
      { id: action.id, by: { type: "member", id: NINA }, expectRev: 1, result: (t) => ({ task: { ref: t.ref }, edited: [] }) },
      stores,
      { watchDelivery: true },
    );
    expect(r.ok).toBe(true);
    expect(us.raw(WORK_TASKS, id)).toMatchObject({ deliveryNextAt: T0 });
  });

  it("marks a changed task when it gains a pull request, or a task with one changes its switches, with the caller watching", async () => {
    const { task } = await createWorkTask(aTask(), aWrite(), stores);
    const change = (links: TypedLink[], at: string, watch = true) => changeWorkTask(ORG, task.id, "us", () => ({ patch: { typedLinks: links } }), aWrite({ at }), stores, { watchDelivery: watch });
    await change([PR], "2026-11-20T10:00:00.000Z", false);
    expect(us.raw(WORK_TASKS, task.id)).not.toHaveProperty("deliveryNextAt");
    await change([PR, SWITCH], "2026-11-20T11:00:00.000Z");
    expect(us.raw(WORK_TASKS, task.id)).toMatchObject({ deliveryNextAt: "2026-11-20T11:00:00.000Z" });
    await change([PR, SWITCH, OTHER_PR], "2026-11-20T12:00:00.000Z");
    expect(us.raw(WORK_TASKS, task.id)).toMatchObject({ deliveryNextAt: "2026-11-20T12:00:00.000Z" });
    // A pull request taken off, or a link the line doesn't follow, wakes nothing.
    await change([PR, SWITCH], "2026-11-20T13:00:00.000Z");
    const r = await change([PR, SWITCH, { kind: "idea", brandId: LUMEN_US, ideaId: "launch_1" }], "2026-11-20T14:00:00.000Z");
    expect(r.ok).toBe(true);
    expect(us.raw(WORK_TASKS, task.id)).toMatchObject({ deliveryNextAt: "2026-11-20T12:00:00.000Z" });
  });

  it("never lets a person's patch set the line or its next read", async () => {
    const t = await aTaskWithPr();
    await recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: aLine(), nextAt: LATER }), lane(), stores);
    const r = await changeWorkTask(ORG, t.id, "us", () => ({ patch: { title: "Shared notebooks", delivery: null, deliveryNextAt: null } as never }), aWrite({ at: T1 }), stores);
    expect(r.ok).toBe(true);
    expect(us.raw(WORK_TASKS, t.id)).toMatchObject({ title: "Shared notebooks", deliveryNextAt: LATER, delivery: expect.objectContaining({ step: "in_review" }) });
    expect(us.dump(WORK_LOG).some((x) => x.field === "delivery" || x.field === "deliveryNextAt")).toBe(false);
  });

  it("keeps the line through a person's change, which writes only what they patched", async () => {
    const t = await aTaskWithPr();
    await recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: aLine(), nextAt: LATER }), lane(), stores);
    const r = await changeWorkTask(ORG, t.id, "us", () => ({ patch: { status: "in_progress" } }), aWrite({ at: T1 }), stores, { watchDelivery: true });
    expect(r.ok && r.task.delivery?.step).toBe("in_review");
    expect(us.raw(WORK_TASKS, t.id)).toMatchObject({ status: "in_progress", deliveryNextAt: LATER });
  });

  it("reads a line this code can't read as none, never a task it can't read", async () => {
    const t = await aTaskWithPr();
    us.seed(WORK_TASKS, t.id, { ...us.raw(WORK_TASKS, t.id)!, delivery: { prs: "a newer shape" }, deliveryNextAt: 42 });
    const read = await getWorkTask(ORG, t.id, "us", stores);
    expect(read).toMatchObject({ id: t.id, title: t.title });
    expect(read?.delivery).toBeUndefined();
    expect(read?.deliveryNextAt).toBeUndefined();
  });
});

describe("the lane's reads", () => {
  it("lists due tasks across organisations in one region, oldest first, by deliveryNextAt alone", async () => {
    const a = await aTaskWithPr();
    const b = await aTaskWithPr({ ref: 2, organisationId: OTHER_ORG });
    const c = await aTaskWithPr({ ref: 3 });
    const later = await aTaskWithPr({ ref: 4 });
    await deferWorkDeliveries("us", [a.id], "2026-11-20T08:00:00.000Z", stores);
    await deferWorkDeliveries("us", [b.id], "2026-11-20T07:00:00.000Z", stores);
    await deferWorkDeliveries("us", [c.id], "2026-11-20T08:30:00.000Z", stores);
    await deferWorkDeliveries("us", [later.id], "2026-11-21T08:00:00.000Z", stores);
    await createWorkTask(aTask({ ref: 5, region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU, typedLinks: [PR] }), aWrite(), stores, { watchDelivery: true });
    const ops: string[] = [];
    const r = await listDueWorkDeliveries("us", new Date(T0), {}, { regionDb: by(eu, shapeRecordingFirestore(us, ops), asia) });
    expect(r.tasks.map((t) => t.id)).toEqual([b.id, a.id, c.id]);
    expect(r.tasks.map((t) => t.organisationId)).toEqual([OTHER_ORG, ORG, ORG]);
    expect(r.unreadable).toEqual([]);
    expect(ops).toEqual(["where deliveryNextAt <=", "orderBy deliveryNextAt", "orderBy __name__"]);
  });

  it("returns a due task that doesn't parse by id, and pages on from where it stopped", async () => {
    const a = await aTaskWithPr();
    const b = await aTaskWithPr({ ref: 2 });
    await deferWorkDeliveries("us", [a.id, b.id], "2026-11-20T08:00:00.000Z", stores);
    us.seed(WORK_TASKS, "wt_aaaaaaaaaaaaaaaaaaa2", { organisationId: ORG, title: 42, deliveryNextAt: "2026-11-20T07:00:00.000Z" });
    const first = await listDueWorkDeliveries("us", new Date(T0), { limit: 2 }, stores);
    expect(first.unreadable).toEqual(["wt_aaaaaaaaaaaaaaaaaaa2"]);
    expect(first.tasks).toHaveLength(1);
    expect(first.full).toBe(true);
    const next = await listDueWorkDeliveries("us", new Date(T0), { limit: 2, after: first.next }, stores);
    expect(next.tasks).toHaveLength(1);
    expect(new Set([...first.tasks, ...next.tasks].map((t) => t.id))).toEqual(new Set([a.id, b.id]));
    expect(next.full).toBe(false);
  });

  it("defers by moving deliveryNextAt alone, passing over a task that is gone", async () => {
    const a = await aTaskWithPr();
    const before = us.raw(WORK_TASKS, a.id)!;
    expect(await deferWorkDeliveries("us", [a.id, "wt_aaaaaaaaaaaaaaaaaaa7", "not an id"], LATER, stores)).toBe(1);
    expect(us.raw(WORK_TASKS, a.id)).toEqual({ ...before, deliveryNextAt: LATER });
    expect(us.raw(WORK_TASKS, "wt_aaaaaaaaaaaaaaaaaaa7")).toBeUndefined();
    expect(await deferWorkDeliveries("us", [a.id], null, stores)).toBe(1);
    expect(us.raw(WORK_TASKS, a.id)).toMatchObject({ deliveryNextAt: null });
    await expect(deferWorkDeliveries("us", [a.id], "soon", stores)).rejects.toThrow(/deliveryNextAt/);
  });

  it("pages every task in a region for the seed pass, in document id order", async () => {
    const ids = [];
    for (let i = 1; i <= 5; i++) ids.push((await createWorkTask(aTask({ ref: i, organisationId: i % 2 ? ORG : OTHER_ORG }), aWrite(), stores)).task.id);
    us.seed(WORK_TASKS, "wt_zzzzzzzzzzzzzzzzzzzz", { organisationId: ORG, title: 42 });
    const ops: string[] = [];
    const recorded = { regionDb: by(eu, shapeRecordingFirestore(us, ops), asia) };
    const first = await pageWorkTasksForDeliverySeed("us", null, 3, recorded);
    expect(first.tasks.map((t) => t.id)).toEqual([...ids].sort().slice(0, 3));
    expect(first.full).toBe(true);
    const second = await pageWorkTasksForDeliverySeed("us", first.last, 3, recorded);
    expect(second.tasks.map((t) => t.id)).toEqual([...ids].sort().slice(3));
    expect(second.unreadable).toEqual(["wt_zzzzzzzzzzzzzzzzzzzz"]);
    expect(ops.filter((o) => o.startsWith("where") || o.startsWith("orderBy"))).toEqual(["orderBy __name__", "orderBy __name__"]);
  });
});

describe("erasing and moving Work", () => {
  it("erases the line and its rows with the organisation's Work", async () => {
    const t = await aTaskWithPr();
    await recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: aLine(), nextAt: LATER, rows: [merged] }), lane(), stores);
    const out = await eraseOrganisationWork(ORG, NINA, stores);
    expect(out).toMatchObject({ tasks: 1, rows: 2 });
    expect(us.dump(WORK_TASKS)).toEqual([]);
    expect(us.dump(WORK_LOG)).toEqual([]);
  });

  it("moves the line and its rows with a brand's task", async () => {
    const t = await aTaskWithPr();
    await recordWorkDelivery(ORG, t.id, "us", () => ({ delivery: aLine(), nextAt: LATER, rows: [merged] }), lane(), stores);
    await repointBrandWork({ tenantId: LUMEN_US, region: "us" }, ORG, OTHER_ORG, SAM, stores, new Date(T1));
    expect(us.raw(WORK_TASKS, t.id)).toMatchObject({ organisationId: OTHER_ORG, deliveryNextAt: LATER, delivery: expect.objectContaining({ step: "in_review" }) });
    const rows = us.dump(WORK_LOG).filter((x) => x.kind === "delivery");
    expect(rows).toEqual([expect.objectContaining({ organisationId: OTHER_ORG, taskId: t.id, moment: "merged" })]);
  });
});
