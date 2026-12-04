import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordWorkDelivery, WORK_TASKS, type WorkWrite } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { actOnCheck, addTask, editTask, listTasks, taskPage, type ChangeDone } from "./service";
import { filtersOf, type MeasureInput } from "./inputs";
import type { WorkResult } from "./result";
import { makeWorld, PEOPLE, REPO, type World } from "./testing/world";
import { LUMEN_US, ORG } from "./testing/fixtures";
import type { TypedLink, WorkDelivery, WorkTask } from "./types";

/**
 * The Work service with the delivery line (ADR-0038): no answer carries the stored line, a view
 * carries its summary while the switch is on, the lane's writes never refuse a person's edit, and
 * a measure looks from the later of Done and On for users. Lumen Notes is in New York time (08:00
 * is 13:00 UTC in winter). Made-up people and repos only.
 */

let w: World;
beforeEach(() => {
  w = makeWorld("2026-11-20T15:00:00.000Z");
  vi.stubEnv("WORK_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const deliveryOn = () => vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
const add = async (body: Parameters<typeof addTask>[1], who: TenantContext = PEOPLE.nina) => value<ChangeDone>(await addTask(await w.scope(who), body, w.deps)).task.task;
const edit = async (ref: number, body: Parameters<typeof editTask>[2], who: TenantContext = PEOPLE.nina) => editTask(await w.scope(who), ref, body, w.deps);
const stored = (t: WorkTask) => w.us.raw(WORK_TASKS, t.id)!;
const PR: TypedLink = { kind: "pull_request", provider: "github", repo: REPO, number: 118 };
const SHA = "e".repeat(40);
const lane = (at: string): WorkWrite => ({ source: { who: { kind: "system", id: null }, tool: "delivery_lane", session: null }, at, day: at.slice(0, 10) });

function aLine(over: Partial<WorkDelivery> = {}): WorkDelivery {
  return {
    prs: [
      {
        key: `pr:github:${REPO.toLowerCase()}#118`,
        read: { ok: false, why: "permission", since: "2026-11-20T15:00:00.000Z", account: "lumen-example" },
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
        etag: { pr: 'W/"1"' },
        readAt: "2026-11-20T15:00:00.000Z",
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

async function writeLine(t: WorkTask, line: WorkDelivery, at = "2026-11-20T15:30:00.000Z") {
  const r = await recordWorkDelivery(ORG, t.id, t.region, () => ({ delivery: line, nextAt: "2026-11-20T16:00:00.000Z" }), lane(at), w.deps);
  if (!r.ok) throw new Error(`lane write: ${r.why}`);
}

/** Every key anywhere in a value. */
function keysIn(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) keysIn(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      keysIn(x, out);
    }
  }
  return out;
}

describe("marking a task for the lane", () => {
  it("marks a new task with a pull request while the line is on, and never while it is off", async () => {
    const off = await add({ title: "Shared notebooks", brandId: LUMEN_US, typedLinks: [PR] });
    expect(stored(off)).not.toHaveProperty("deliveryNextAt");
    deliveryOn();
    const on = await add({ title: "Shared notebooks again", brandId: LUMEN_US, typedLinks: [PR] });
    expect(stored(on)).toMatchObject({ deliveryNextAt: "2026-11-20T15:00:00.000Z" });
    expect(on).not.toHaveProperty("deliveryNextAt");
  });

  it("marks a task when an edit links a pull request while the line is on", async () => {
    deliveryOn();
    const t = await add({ title: "Shared notebooks", brandId: LUMEN_US });
    w.at("2026-11-20T16:00:00.000Z");
    value(await edit(t.ref, { typedLinks: [PR] }));
    expect(stored(t)).toMatchObject({ deliveryNextAt: "2026-11-20T16:00:00.000Z" });
  });
});

describe("what Work answers", () => {
  for (const on of [false, true]) {
    it(`never carries the stored line or its next read, with the switch ${on ? "on" : "off"}, for an operator either`, async () => {
      vi.stubEnv("LOOPS_OPERATOR_EMAILS", "nina@lumen.example");
      if (on) deliveryOn();
      const t = await add({ title: "Shared notebooks", brandId: LUMEN_US, typedLinks: [PR] });
      await writeLine(t, aLine());
      const nina = await w.scope(PEOPLE.nina);
      expect(nina.operator).toBe(true);
      const answers = [
        value(await listTasks(nina, filtersOf(new URLSearchParams("")), w.deps)).tasks.map((v) => v.task),
        value(await taskPage(nina, t.ref, w.deps)).task,
        value(await edit(t.ref, { notes: "Waiting on review" })).task.task,
      ];
      for (const a of answers) {
        const keys = keysIn(a);
        for (const k of ["delivery", "deliveryNextAt", "etag", "account", "headSha"]) expect(keys.has(k), k).toBe(false);
      }
    });
  }

  it("has no delivery key anywhere in a Work answer with the switch off", async () => {
    const t = await add({ title: "Shared notebooks", brandId: LUMEN_US, typedLinks: [PR] });
    await writeLine(t, aLine());
    const nina = await w.scope(PEOPLE.nina);
    const whole = [
      value(await listTasks(nina, filtersOf(new URLSearchParams("")), w.deps)),
      value(await taskPage(nina, t.ref, w.deps)),
      value(await edit(t.ref, { notes: "Waiting on review" })),
    ];
    for (const a of whole) {
      const keys = keysIn(a);
      for (const k of ["delivery", "deliveryNextAt"]) expect(keys.has(k), k).toBe(false);
    }
  });

  it("gives each view the line's summary only while the switch is on, with the GitHub account for owners and admins only", async () => {
    const t = await add({ title: "Shared notebooks", brandId: LUMEN_US, typedLinks: [PR] });
    await writeLine(t, aLine());
    const page = async (who: TenantContext) => value(await taskPage(await w.scope(who), t.ref, w.deps));
    expect(await page(PEOPLE.nina)).not.toHaveProperty("delivery");
    deliveryOn();
    const owner = (await page(PEOPLE.nina)).delivery!;
    expect(owner.prs[0]).toMatchObject({ number: 118, repo: REPO, waiting: { why: "permission" }, account: "lumen-example", step: null, title: "Shared notebooks" });
    const member = (await page(PEOPLE.sam)).delivery!;
    expect(member.prs[0]).toMatchObject({ number: 118, waiting: { why: "permission" } });
    expect(member.prs[0]).not.toHaveProperty("account");
    const listed = value(await listTasks(await w.scope(PEOPLE.sam), filtersOf(new URLSearchParams("")), w.deps)).tasks;
    expect(listed.map((v) => v.delivery?.prs[0]?.number)).toEqual([118]);
    expect(keysIn(listed).has("account")).toBe(false);
  });

  it("gives a task with no pull request no summary", async () => {
    deliveryOn();
    const t = await add({ title: "Pricing page", brandId: LUMEN_US });
    expect(value(await taskPage(await w.scope(PEOPLE.nina), t.ref, w.deps)).delivery).toBeNull();
  });
});

describe("a person's edit and the lane", () => {
  it("saves an edit made from a page read before the lane wrote, since the lane moves neither updatedAt nor what they see", async () => {
    deliveryOn();
    const t = await add({ title: "Shared notebooks", brandId: LUMEN_US, typedLinks: [PR] });
    await writeLine(t, aLine());
    expect(stored(t).updatedAt).toBe(t.updatedAt);
    expect(value(await edit(t.ref, { notes: "First", baseUpdatedAt: t.updatedAt })).task.task.notes).toBe("First");
  });

  it("saves an edit when the lane writes between its read and its save", async () => {
    deliveryOn();
    const t = await add({ title: "Shared notebooks", brandId: LUMEN_US, typedLinks: [PR] });
    w.us.onBeforeCommit = async () => {
      await writeLine(t, aLine({ step: "merged" }));
    };
    w.at("2026-11-20T16:00:00.000Z");
    expect(value(await edit(t.ref, { title: "Shared notebooks for teams", baseUpdatedAt: t.updatedAt })).task.task.title).toBe("Shared notebooks for teams");
    expect(stored(t)).toMatchObject({ title: "Shared notebooks for teams", delivery: expect.objectContaining({ step: "merged" }) });
  });
});

describe("where a measure looks from", () => {
  const ON_AT = "2026-11-23T15:00:00.000Z";
  const runsThen: MeasureInput = { kind: "runs_better", what: "crashes", look: { days: 7 }, then: { kind: "moves", meaning: "conversions", word: "Sign ups", look: { days: 30 } } };

  async function doneWithLine(observed: boolean) {
    const t = await add({ title: "Fix the sync crash", brandId: LUMEN_US, typedLinks: [PR], measure: runsThen });
    value(await edit(t.ref, { status: "done" }));
    await writeLine(t, aLine({ onForUsersAt: ON_AT, onForUsersObserved: observed, step: "on_for_users" }), ON_AT);
    return t;
  }

  it("moves a check from On for users when its days change, with the line on", async () => {
    deliveryOn();
    const t = await doneWithLine(true);
    expect(stored(t).check).toMatchObject({ at: "2026-11-27T13:00:00.000Z" });
    w.at("2026-11-24T15:00:00.000Z");
    const r = value(await edit(t.ref, { measure: { ...runsThen, look: { days: 14 } } }));
    expect(r.task.task.check).toMatchObject({ at: "2026-12-07T13:00:00.000Z", setBy: "measure" });
  });

  it("looks from Done with the line off, or when On for users was the baseline", async () => {
    for (const [on, observed] of [
      [false, true],
      [true, false],
    ] as const) {
      w = makeWorld("2026-11-20T15:00:00.000Z");
      vi.unstubAllEnvs();
      vi.stubEnv("WORK_ENABLED", "true");
      if (on) deliveryOn();
      const t = await doneWithLine(observed);
      w.at("2026-11-24T15:00:00.000Z");
      const r = value(await edit(t.ref, { measure: { ...runsThen, look: { days: 14 } } }));
      expect(r.task.task.check, `on ${on}, observed ${observed}`).toMatchObject({ at: "2026-12-04T13:00:00.000Z" });
    }
  });

  it("sets the then's check from On for users after a read, with the line on, and from Done with it off", async () => {
    for (const on of [true, false]) {
      w = makeWorld("2026-11-20T15:00:00.000Z");
      vi.unstubAllEnvs();
      vi.stubEnv("WORK_ENABLED", "true");
      if (on) deliveryOn();
      const t = await doneWithLine(true);
      w.at("2026-11-27T14:00:00.000Z");
      const r = value(await actOnCheck(await w.scope(PEOPLE.nina), { ref: t.ref, action: "read", read: "better" }, w.deps));
      expect(r.task.task.check, `on ${on}`).toMatchObject({ which: "then", at: on ? "2026-12-23T13:00:00.000Z" : "2026-12-20T13:00:00.000Z" });
    }
  });
});
