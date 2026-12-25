import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPicks } from "@/lib/loops/picks/keep";
import { keptPickDocs } from "@/lib/tenant/testing/keptPicks";
import type { TenantContext } from "@/lib/tenant/types";
import { KIND_RULES } from "./types";
import type { WorkResult } from "./result";
import { workReviewItems } from "./review";
import { logDay, rowForViewer } from "./log";
import { addTask, addTaskWith, editTask } from "./service";
import { addSuggestion, proposeWorkSuggestion } from "./suggestions";
import type { SuggestedTask } from "./suggestion";
import { LUMEN_EU, LUMEN_US } from "./testing/fixtures";
import { makeWorld, PEOPLE, type World } from "./testing/world";

// What people pick in Work beside what its rules suggest (PICKS_KEPT_ENABLED, Work task 54).
// Made-up Lumen.
let w: World;
beforeEach(() => {
  vi.stubEnv("PICKS_KEPT_ENABLED", "true");
  w = makeWorld("2026-11-20T15:00:00.000Z");
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const add = async (body: Parameters<typeof addTask>[1], who: TenantContext = PEOPLE.nina) => value(await addTask(await w.scope(who), body, w.deps)).task.task;
const edit = async (ref: number, body: Parameters<typeof editTask>[2]) => value(await editTask(await w.scope(PEOPLE.nina), ref, body, w.deps));
const kept = async (who: TenantContext = PEOPLE.nina) => {
  const all = await readPicks(who, "work_measure_kind", KIND_RULES, w.dbOf(who.region));
  return KIND_RULES.flatMap((r, i) => all[i]!.map((p) => [r, p.offered, p.picked]));
};
const crashes = { kind: "runs_better", what: "crashes", look: { days: 7 } } as const;
const orders = { kind: "moves", meaning: "conversions", word: "Orders", look: { days: 14 } } as const;

describe("the kind of win a person sets", () => {
  it("is kept beside the one Work's rule suggested, by which rule matched, one choice for each task", async () => {
    const t = await add({ title: "Fix the crash on very long notes", brandId: LUMEN_US, measure: crashes });
    expect(t.measure?.proposed).toMatchObject({ by: "rule", rule: "runs", kind: "runs_better" });
    await edit(t.ref, { measure: orders });
    await add({ title: "Weekly tips email", brandId: LUMEN_US, measure: { kind: "done" } });
    expect(await kept()).toEqual([["runs", "runs_better", "moves"], ["brand", "moves", "done"]]);
    // No words, no task number, no person.
    const stored = await keptPickDocs(w.us);
    expect(stored).toHaveLength(2);
    expect(JSON.stringify(stored)).not.toMatch(/crash|tips|uid_|wt_|Orders|conversions/i);
  });

  it("is kept for the task's own brand, in that brand's region, and a whole business task's for the brand they work from", async () => {
    await add({ title: "Fix the crash on very long notes", brandId: LUMEN_EU, measure: crashes });
    expect(await kept()).toEqual([]);
    expect(await keptPickDocs(w.us)).toEqual([]);
    expect(await kept(PEOPLE.ninaEu)).toEqual([["runs", "runs_better", "runs_better"]]);
    await add({ title: "Fix the crash at sign in", brandId: null, measure: { kind: "done" } });
    expect(await kept()).toEqual([["runs", "runs_better", "done"]]);
    expect(await kept(PEOPLE.ninaEu)).toHaveLength(1);
  });

  it("is not kept again when only the look changes, whichever rule a new title matches", async () => {
    const t = await add({ title: "Fix the crash on very long notes", brandId: LUMEN_US, measure: crashes });
    const { task } = await edit(t.ref, { title: "Weekly tips email", measure: { ...crashes, look: { days: 14 } } });
    expect(task.task.measure?.proposed).toMatchObject({ by: "rule", rule: "brand" });
    expect(await kept()).toEqual([["runs", "runs_better", "runs_better"]]);
  });

  it("keeps nothing where the rule suggested nothing, no measure was set, or the switch is off", async () => {
    await add({ title: "Saturday stall", brandId: null, measure: orders });
    await add({ title: "Weekly tips email", brandId: LUMEN_US });
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    const off = await add({ title: "Fix the crash on very long notes", brandId: LUMEN_US, measure: crashes });
    expect(off.measure?.proposed).toEqual({ by: "rule", kind: "runs_better", reason: expect.any(String) });
    expect(await kept()).toEqual([]);
  });

  it("keeps nothing for a task a file brought in", async () => {
    const nina = await w.scope(PEOPLE.nina);
    const from = { kind: "import", by: nina.userId, importId: "wi_00000000000000aa", row: 3 } as const;
    const made = value(await addTaskWith(nina, { title: "Fix the crash on very long notes", brandId: LUMEN_US, measure: crashes }, from, w.deps)).task.task;
    expect(made.measure?.proposed).toMatchObject({ by: "rule", rule: "runs" });
    expect(await kept()).toEqual([]);
  });

  it("a kind Vizzy or a coding agent suggested is never counted as the rule's, nor is a later change to its other parts", async () => {
    const task: SuggestedTask = {
      title: "Answer “Does Lumen work offline?” on your site",
      description: "",
      stage: "market",
      brandId: LUMEN_US,
      typedLinks: [],
      measure: { kind: "moves", meaning: "searchClicks", look: { days: 28 } },
      proposed: { kind: "moves", reason: "It answers a question people search for." },
      from: "from your numbers",
      why: "41 searches asked it last month.",
    };
    const nina = await w.scope(PEOPLE.nina);
    const { action } = value(await proposeWorkSuggestion({ ...nina, actor: { kind: "vizzy" } } as never, { task }, w.deps)) as { action: { id: string; rev: number } };
    const { task: made } = value(await addSuggestion(nina, { actionId: action.id as never, rev: action.rev }, w.deps)) as unknown as { task: { task: { ref: number; measure: { proposed: { by: string } } } } };
    expect(made.task.measure.proposed.by).toBe("vizzy");
    // Twice: the first save already has the rule's own suggestion beside Vizzy's kind.
    for (const days of [14, 7]) await edit(made.task.ref, { measure: { kind: "moves", meaning: "searchClicks", look: { days } } });
    expect(await kept()).toEqual([]);
    // Choosing another kind is the person's own.
    await edit(made.task.ref, { measure: { kind: "done" } });
    expect(await kept()).toEqual([["brand", "moves", "done"]]);
  });
});

describe("the tasks listed beside the one started", () => {
  const ready = async () => (await workReviewItems(PEOPLE.nina, w.deps)).flatMap((i) => (i.work?.kind === "ready" ? [i.work] : []));
  const statusRows = () => w.us.dump("work_log").filter((r) => r.field === "status");

  it("are kept on Start's own row, by number only, in the order shown", async () => {
    await add({ title: "Van insurance", brandId: LUMEN_US });
    await add({ title: "Register for VAT", brandId: LUMEN_US, stage: "billing_tax", mustHave: true });
    const [first, second] = await ready();
    expect(first).toEqual({ kind: "ready", ref: 2, title: "Register for VAT", shown: [2, 1] });
    await edit(second!.ref, { status: "in_progress", mustHave: true, via: "review_ready", shown: second!.shown });
    expect(w.us.dump("work_log").filter((r) => "shown" in r).map((r) => r.field)).toEqual(["status"]);
    expect(statusRows()).toEqual([expect.objectContaining({ after: "in_progress", shown: [2, 1] })]);
    // No screen gets them: the Log reads the row without them, for an operator too.
    const [row] = statusRows();
    for (const operator of [true, false]) expect(rowForViewer({ operator }, row as never)).not.toHaveProperty("shown");
    expect(JSON.stringify(value(await logDay(await w.scope(PEOPLE.nina), null, w.deps)))).not.toContain('"shown":[');
  });

  it("are kept for Start only, and not with the switch off", async () => {
    const t = await add({ title: "Van insurance", brandId: LUMEN_US });
    await edit(t.ref, { status: "in_progress", via: "work_page", shown: [1] });
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    const u = await add({ title: "Delivery zones", brandId: LUMEN_US });
    expect((await ready())[0]).not.toHaveProperty("shown");
    await edit(u.ref, { status: "in_progress", via: "review_ready", shown: [2, 1] });
    expect(statusRows().some((r) => "shown" in r)).toBe(false);
  });
});
