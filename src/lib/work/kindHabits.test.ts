import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseIdForRegion } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { kindHabits } from "./kindHabits";
import { suggestMeasureKind } from "./measureKind";
import type { WorkResult } from "./result";
import { addScreen, listFiltersOf, openRow, taskScreen } from "./screens";
import { addTask, editTask } from "./service";
import { LUMEN_EU, LUMEN_US } from "./testing/fixtures";
import { FERNHILL, makeWorld, PEOPLE, type World } from "./testing/world";

// The kind of win a team keeps setting where Work's rule suggests one (WORK_KIND_LEARNING_ENABLED,
// Work task 54): counted from its own choices, the same on every screen and on save. Made-up Lumen.
const live = vi.hoisted(() => ({ db: (_id?: string): unknown => null }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: (id?: string) => live.db(id) }));

let w: World;
beforeEach(() => {
  for (const sw of ["WORK_ENABLED", "PICKS_KEPT_ENABLED", "WORK_KIND_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
  w = makeWorld("2026-11-20T15:00:00.000Z");
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const MEASURES = {
  done: { kind: "done" },
  runs_better: { kind: "runs_better", what: "crashes", look: { days: 7 } },
  moves: { kind: "moves", meaning: "conversions", word: "Orders", look: { days: 14 } },
} as const;
let n = 0;
/** A crash task, which Work's rule suggests Runs better for, with the kind a person set. */
const crash = async (kind: keyof typeof MEASURES, o: { who?: TenantContext; brandId?: string | null } = {}) => {
  const who = o.who ?? PEOPLE.nina;
  return value(await addTask(await w.scope(who), { title: `Fix crash ${++n}`, brandId: o.brandId === undefined ? LUMEN_US : o.brandId, measure: MEASURES[kind] }, w.deps)).task.task;
};
/** Those kinds, a task a day from this day on. */
async function choose(from: number, kinds: Array<keyof typeof MEASURES>, o: { who?: TenantContext; brandId?: string | null } = {}) {
  for (const [i, kind] of kinds.entries()) {
    w.at(`2026-11-${from + i}T15:00:00.000Z`);
    await crash(kind, o);
  }
}
const TITLE = { title: "Fix the crash at sign in", brandId: LUMEN_US };
const LEARNED = { kind: "done", reason: "Your team picked it for 4 of the last 5 tasks like this." };

describe("the kind of win a team keeps setting", () => {
  it("is suggested in place of the rule's, the same on the add page, the task page, the open row and on save", async () => {
    await choose(21, ["done", "done", "runs_better", "done"]);
    // Four choices are too few to say anything.
    expect((await addScreen(await w.scope(PEOPLE.nina), w.deps)).kindHabits).toEqual({ [LUMEN_US]: {}, [LUMEN_EU]: {} });
    await choose(25, ["done"]);
    const nina = await w.scope(PEOPLE.nina);
    const form = await addScreen(nina, w.deps);
    expect(form.kindHabits).toEqual({ [LUMEN_US]: { runs: { picked: "done", times: 4, of: 5 } }, [LUMEN_EU]: {} });
    expect(suggestMeasureKind({ ...TITLE, habits: form.kindHabits![LUMEN_US] })).toEqual({ rule: "runs", ...LEARNED });
    // What another rule matched is that rule's own to count.
    expect(suggestMeasureKind({ title: "Weekly tips email", brandId: LUMEN_US, habits: form.kindHabits![LUMEN_US] })).toMatchObject({ rule: "brand", kind: "moves" });

    const saved = value(await addTask(nina, { ...TITLE, measure: MEASURES.done }, w.deps)).task.task;
    expect(saved.measure?.proposed).toEqual({ by: "rule", rule: "runs", ...LEARNED });
    const page = (await taskScreen(nina, saved.ref, w.deps))!;
    expect(page.kindHabits).toEqual({ runs: { picked: "done", times: 4, of: 5 } });
    const row = await openRow(nina, saved.ref, listFiltersOf(nina, new URLSearchParams()), w.deps);
    expect(row.kind === "task" ? row.screen.kindHabits : null).toEqual(page.kindHabits);
  });

  it("goes back to the rule's own once the team picks that again", async () => {
    await choose(21, ["done", "done", "done", "done", "done"]);
    const nina = await w.scope(PEOPLE.nina);
    const suggested = async () => (await addScreen(nina, w.deps)).kindHabits![LUMEN_US];
    expect(await suggested()).toEqual({ runs: { picked: "done", times: 5, of: 5 } });
    // Two the other way in the last five settle nothing.
    await choose(26, ["runs_better", "runs_better"]);
    expect(await suggested()).toEqual({});
    await choose(28, ["runs_better", "runs_better"]);
    const back = (await suggested())!;
    expect(back).toEqual({ runs: { picked: "runs_better", times: 4, of: 5 } });
    // The rule's own reason says more about the task than a count does.
    expect(suggestMeasureKind({ ...TITLE, habits: back })).toEqual(suggestMeasureKind(TITLE));
  });

  it("is each brand's own, read in its region, and a whole business task's is that of the brand the person works in", async () => {
    await choose(21, ["done", "done", "done", "done", "done"], { brandId: null });
    const nina = await w.scope(PEOPLE.nina);
    const whole = value(await addTask(nina, { ...TITLE, brandId: null, measure: MEASURES.moves }, w.deps)).task.task;
    expect(whole.measure?.proposed).toEqual({ by: "rule", rule: "runs", ...LEARNED, reason: "Your team picked it for 5 of the last 5 tasks like this." });
    expect((await taskScreen(nina, whole.ref, w.deps))!.kindHabits).toEqual({ runs: { picked: "done", times: 4, of: 5 } });
    // Lumen Europe's team set none of them, and neither did Fernhill's.
    const eu = await w.scope(PEOPLE.ninaEu);
    expect((await addScreen(eu, w.deps)).kindHabits![LUMEN_EU]).toEqual({});
    expect(value(await addTask(eu, { ...TITLE, brandId: LUMEN_EU, measure: MEASURES.moves }, w.deps)).task.task.measure?.proposed).toMatchObject({ rule: "runs", kind: "runs_better" });
    expect((await addScreen(await w.scope(PEOPLE.priya), w.deps)).kindHabits).toEqual({ [FERNHILL]: {} });
  });

  it("is that of the brand a task is for, whichever brand the person works in", async () => {
    await choose(21, ["done", "done", "done", "done", "done"]);
    // For Lumen Europe, from Lumen Notes' own pages.
    await choose(26, ["moves", "moves", "moves", "moves"], { brandId: LUMEN_EU });
    w.at("2026-11-30T15:00:00.000Z");
    const nina = await w.scope(PEOPLE.nina);
    const theirs = value(await addTask(nina, { ...TITLE, brandId: LUMEN_EU, measure: MEASURES.moves }, w.deps)).task.task;
    const [ours, europes] = [{ runs: { picked: "done", times: 5, of: 5 } }, { runs: { picked: "moves", times: 5, of: 5 } }];
    expect((await addScreen(nina, w.deps)).kindHabits).toEqual({ [LUMEN_US]: ours, [LUMEN_EU]: europes });
    expect((await taskScreen(nina, theirs.ref, w.deps))!.kindHabits).toEqual(europes);
    // Set again there, it is suggested as that brand's team sets it.
    const next = value(await addTask(nina, { ...TITLE, brandId: LUMEN_EU, measure: MEASURES.done }, w.deps)).task.task;
    expect(next.measure?.proposed).toMatchObject({ rule: "runs", kind: "moves", reason: "Your team picked it for 5 of the last 5 tasks like this." });
    // With no database handed to it, as when the app runs, it reads the brand's own region.
    live.db = (id) => (id === databaseIdForRegion("eu") ? w.eu : w.us);
    const europe = nina.brands.find((b) => b.id === LUMEN_EU);
    expect(await kindHabits(europe, { ...w.deps, regionDb: undefined })).toEqual({ runs: { picked: "moves", times: 4, of: 5 } });
  });

  it("counts a task once however often its kind is changed, and only what a person set", async () => {
    w.at("2026-11-21T15:00:00.000Z");
    const t = await crash("done");
    const nina = await w.scope(PEOPLE.nina);
    for (const [i, kind] of (["runs_better", "done", "runs_better", "done", "runs_better", "done"] as const).entries()) {
      w.at(`2026-11-${22 + i}T15:00:00.000Z`);
      value(await editTask(nina, t.ref, { measure: MEASURES[kind] }, w.deps));
    }
    expect((await addScreen(nina, w.deps)).kindHabits![LUMEN_US]).toEqual({});
  });
});

describe("with nothing to read", () => {
  it.each(["WORK_KIND_LEARNING_ENABLED", "PICKS_KEPT_ENABLED"])("suggests what the rule says, and the screens carry nothing, with %s off", async (sw) => {
    await choose(21, ["done", "done", "done", "done", "done"]);
    vi.stubEnv(sw, "");
    const nina = await w.scope(PEOPLE.nina);
    expect(await addScreen(nina, w.deps)).not.toHaveProperty("kindHabits");
    const saved = value(await addTask(nina, { ...TITLE, measure: MEASURES.done }, w.deps)).task.task;
    expect(saved.measure?.proposed).toMatchObject({ by: "rule", kind: "runs_better", reason: suggestMeasureKind(TITLE)!.reason });
    expect(await taskScreen(nina, saved.ref, w.deps)).not.toHaveProperty("kindHabits");
  });

  it("falls back to the rule when the choices can't be read, and the task still saves", async () => {
    await choose(21, ["done", "done", "done", "done", "done"]);
    const nina = await w.scope(PEOPLE.nina);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const down = { ...w.deps, regionDb: () => { throw new Error("region down"); } };
    expect(await kindHabits(nina.session, down)).toEqual({});
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("reading the kinds of win"), "Error");
    expect(suggestMeasureKind({ ...TITLE, habits: await kindHabits(nina.session, down) })).toEqual(suggestMeasureKind(TITLE));
    warn.mockRestore();
  });
});
