import { beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_LOG } from "@/lib/tenant";
import { addLogEntry, logDay } from "./log";
import { addTask, editTask, recordDecision } from "./service";
import { savePlan } from "./plans";
import { agentScope } from "./testing/keys";
import type { LogEntryBody } from "./inputs";
import { planApprovalWords, planKeyOf } from "./screenWords";
import type { WorkResult } from "./result";
import { makeWorld, PEOPLE, type World } from "./testing/world";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "./testing/fixtures";
import type { TenantContext } from "@/lib/tenant/types";

// Lumen Notes is in New York time: 15:00 UTC is 10:00 there.
let w: World;
beforeEach(() => {
  w = makeWorld("2026-11-20T15:00:00.000Z");
});

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const log = async (body: LogEntryBody, who: TenantContext = PEOPLE.nina) => addLogEntry(await w.scope(who), body, w.deps);
const day = async (d: string | null = null, who: TenantContext = PEOPLE.nina) => value(await logDay(await w.scope(who), d, w.deps));

describe("the Log", () => {
  it("keeps each entry as a row for the brand it is for, in its region, on the brand's own day", async () => {
    const r = value(await log({ workstream: "Pricing page", state: "doing", note: "Plans and credits" }));
    expect(r.row).toMatchObject({ kind: "entry", brandId: LUMEN_US, region: "us", day: "2026-11-20", workstream: "Pricing page", source: { who: { kind: "person", id: PEOPLE.nina.userId }, tool: "work_log" } });
    const eu = value(await log({ workstream: "Cookie notice", state: "waiting", brandId: LUMEN_EU }));
    expect(w.eu.raw(WORK_LOG, eu.row.id)).toBeDefined();
    const whole = value(await log({ workstream: "SOC 2", state: "doing", brandId: null }));
    expect(whole.row).toMatchObject({ brandId: null, region: "us" });
  });

  it("keeps an entry's step only while WORK_SHIP_PATH_ENABLED is on, and shows it only then", async () => {
    const scope = await w.scope(PEOPLE.nina);
    const body: LogEntryBody = { workstream: "Pricing page", state: "doing" };
    const ship = { step: "published" as const, where: "npm" };
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "");
    expect(await addLogEntry(scope, body, w.deps, { ship })).toMatchObject({ ok: false, status: 400, error: "invalid_input" });
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "true");
    const r = value(await addLogEntry(scope, body, w.deps, { ship }));
    expect(r.row.ship).toEqual(ship);
    expect((await day()).entries[0]!.ship).toEqual(ship);
    expect((await day()).inFlight[0]!.ship).toEqual(ship);
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "");
    expect((await day()).entries[0]).not.toHaveProperty("ship");
    expect((await day()).inFlight[0]).not.toHaveProperty("ship");
    expect(w.us.raw(WORK_LOG, r.row.id)).toMatchObject({ ship });
    vi.unstubAllEnvs();
  });

  it("logs a member's entries for their own brand only", async () => {
    expect(value(await log({ workstream: "Interviews", state: "doing" }, PEOPLE.sam)).row.brandId).toBe(LUMEN_US);
    expect(await log({ workstream: "Interviews", state: "doing", brandId: null }, PEOPLE.sam)).toMatchObject({ ok: false, error: "whole_business_owners" });
    expect(await log({ workstream: "Interviews", state: "doing", brandId: LUMEN_EU }, PEOPLE.sam)).toMatchObject({ ok: false, error: "brand_not_yours" });
  });

  it("files an entry about a task under the task's brand", async () => {
    const t = value(await addTask(await w.scope(PEOPLE.nina), { title: "Cookie notice in German", brandId: LUMEN_EU }, w.deps)).task.task;
    expect(value(await log({ workstream: "Cookie notice", state: "doing", ref: t.ref })).row).toMatchObject({ taskId: t.id, brandId: LUMEN_EU, region: "eu" });
    expect(await log({ workstream: "Cookie notice", state: "doing", ref: t.ref }, PEOPLE.sam)).toMatchObject({ ok: false, status: 404 });
  });

  it("keeps a workstream left Waiting for weeks in flight until someone logs it done", async () => {
    w.at("2026-10-01T15:00:00.000Z");
    value(await log({ workstream: "Van insurance", state: "waiting", note: "Two quotes so far" }));
    w.at("2026-11-02T15:00:00.000Z");
    const later = await day();
    expect(later.inFlight.map((x) => [x.workstream, x.state, x.dayN, x.longer])).toEqual([["Van insurance", "waiting", 33, false]]);
    expect(later.capped).toBe(false);
    w.at("2026-12-20T15:00:00.000Z");
    expect((await day()).inFlight.map((x) => [x.workstream, x.dayN])).toEqual([["Van insurance", 81]]);
    value(await log({ workstream: "Van insurance", state: "done" }));
    expect((await day()).inFlight).toEqual([]);
  });

  it("says rows may be missing only when one region's read reached its limit, never for rows that add up across regions", async () => {
    const seed = (db: typeof w.us, n: number, brandId: string, region: "us" | "eu") => {
      for (let i = 0; i < n; i++) {
        const at = new Date(Date.parse("2026-06-01T12:00:00.000Z") + i * 60_000).toISOString();
        db.seed(WORK_LOG, `wl_${region === "us" ? "a" : "b"}${String(i).padStart(23, "0")}`, {
          organisationId: "org_ten_lumen",
          brandId,
          region,
          day: at.slice(0, 10),
          at,
          source: { who: { kind: "person", id: PEOPLE.nina.userId }, tool: "work_log", session: null },
          kind: "entry",
          taskId: null,
          workstream: `Stream ${region} ${i}`,
          state: "done",
          note: "",
          links: [],
        });
      }
    };
    // 1,200 rows in the United States and 900 in Europe: 2,100 read, none cut.
    seed(w.us, 1200, LUMEN_US, "us");
    seed(w.eu, 900, LUMEN_EU, "eu");
    const both = await day();
    expect(both.inFlight).toEqual([]);
    expect(both.capped).toBe(false);
    // Past 2,000 in one region: its read stops there, so the oldest may be missing.
    seed(w.us, 2000, LUMEN_US, "us");
    expect((await day()).capped).toBe(true);
  });

  it("carries two workstreams over to the next day, never retyped, until one is done", async () => {
    value(await log({ workstream: "Pricing page", state: "doing" }));
    value(await log({ workstream: "Interviews", state: "blocked", note: "Waiting on two admins" }, PEOPLE.sam));
    w.at("2026-11-21T15:00:00.000Z");
    const next = await day();
    expect(next.entries).toEqual([]);
    expect(next.inFlight.map((x) => [x.workstream, x.state, x.dayN])).toEqual([
      ["Interviews", "blocked", 2],
      ["Pricing page", "doing", 2],
    ]);
    value(await log({ workstream: "pricing page", state: "done" }));
    expect((await day()).inFlight.map((x) => x.workstream)).toEqual(["Interviews"]);
    // A past day reads as it was.
    expect((await day("2026-11-20")).entries.map((e) => e.workstream).sort()).toEqual(["Interviews", "Pricing page"]);
  });

  it("shows the tasks that moved, the decisions made and, today, the checks due", async () => {
    const scope = await w.scope(PEOPLE.nina);
    const t = value(await addTask(scope, { title: "Call the auditor", brandId: LUMEN_US, check: { kind: "date", day: "2026-11-20", time: "09:00" } }, w.deps)).task.task;
    // In the same moment as its added row: the added row still comes first.
    value(await editTask(scope, t.ref, { status: "in_progress" }, w.deps));
    w.at("2026-11-20T15:05:00.000Z");
    value(await recordDecision(scope, { ref: t.ref, question: "Type 1 or Type 2?", options: ["Type 1", "Type 2"], chosen: "a" }, w.deps));
    const today = await day();
    expect(today.moved.map((m) => [m.taskId, m.rows.map((r) => (r.kind === "change" ? r.field : r.kind))])).toEqual([[t.id, ["added", "status"]]]);
    expect(today.decisions.map((d) => d.decision.question)).toEqual(["Type 1 or Type 2?"]);
    expect(today.checks.map((c) => c.task.id)).toEqual([t.id]);
    expect(today.tasks[t.id]).toEqual({ ref: t.ref, title: "Call the auditor", status: "in_progress", brandId: LUMEN_US });
    expect(today.rail[0]).toEqual({ day: "2026-11-20", entries: 0, moved: 1, decisions: 1 });
    w.at("2026-11-21T15:00:00.000Z");
    expect((await day("2026-11-20")).checks).toEqual([]);
  });

  it("names the plan a decision approves by its title on the task, or its page's host", async () => {
    const url = "https://plans.lumen.example/shared-notebooks";
    const scope = await w.scope(PEOPLE.nina);
    const t = value(await addTask(scope, { title: "Shared notebooks", brandId: LUMEN_US, typedLinks: [{ kind: "plan", url, title: "Shared notebooks plan", version: "v2" }] }, w.deps)).task.task;
    value(await recordDecision(scope, { ref: t.ref, plan: { url, version: "v2" }, chosen: "a" }, w.deps));
    const today = await day();
    const plan = today.decisions[0]!.decision.plan!;
    expect(today.planTitles).toEqual({ [planKeyOf(url, "v2")]: "Shared notebooks plan" });
    expect(planApprovalWords(plan, today.planTitles[planKeyOf(plan.url, plan.version)])).toBe("Shared notebooks plan, version v2");
    expect(planApprovalWords({ url }, undefined)).toBe("plans.lumen.example");
  });

  it("names each step's own title when one outside page is both the Plan and the Build plan", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    const url = "https://plans.lumen.example/export";
    const scope = await w.scope(PEOPLE.nina);
    const t = value(await addTask(scope, { title: "Export notes", brandId: LUMEN_US }, w.deps)).task.task;
    const agent = await agentScope(w, PEOPLE.nina);
    value(await savePlan(agent, { ref: t.ref, step: "plan", title: "Export plan", url, version: "1" }, w.deps));
    value(await recordDecision(scope, { ref: t.ref, plan: { url, version: "1", step: "plan" }, chosen: "a" }, w.deps));
    w.at("2026-11-20T16:00:00.000Z");
    value(await savePlan(agent, { ref: t.ref, step: "build", title: "Export build plan", url, version: "1" }, w.deps));
    value(await recordDecision(scope, { ref: t.ref, plan: { url, version: "1", step: "build" }, chosen: "a" }, w.deps));
    const today = await day();
    const titles = today.decisions.map((d) => today.planTitles[planKeyOf(d.decision.plan!.url, d.decision.plan!.version, d.decision.plan!.planId, d.decision.plan!.step)]);
    expect(titles.sort()).toEqual(["Export build plan", "Export plan"]);
    vi.unstubAllEnvs();
  });

  it("keeps the day rail ending on today while a past day is shown", async () => {
    value(await log({ workstream: "Pricing page", state: "doing" }));
    w.at("2026-11-24T15:00:00.000Z");
    value(await log({ workstream: "Pricing page", state: "done" }));
    const past = await day("2026-11-20");
    expect(past.day).toBe("2026-11-20");
    expect(past.rail).toHaveLength(14);
    expect(past.rail.slice(0, 5).map((r) => [r.day, r.entries])).toEqual([
      ["2026-11-24", 1],
      ["2026-11-23", 0],
      ["2026-11-22", 0],
      ["2026-11-21", 0],
      ["2026-11-20", 1],
    ]);
    // The day itself still reads as it was, with what was in flight then.
    expect(past.inFlight.map((x) => x.workstream)).toEqual(["Pricing page"]);
  });

  it("shows a member only their brand's rows", async () => {
    value(await log({ workstream: "Cookie notice", state: "doing", brandId: LUMEN_EU }));
    value(await log({ workstream: "SOC 2", state: "doing", brandId: null }));
    value(await log({ workstream: "Interviews", state: "doing" }, PEOPLE.sam));
    expect((await day(null, PEOPLE.sam)).entries.map((e) => e.workstream)).toEqual(["Interviews"]);
    expect((await day(null, PEOPLE.nina)).entries).toHaveLength(3);
    expect(SAM).toBeTruthy();
  });

  it("refuses a day after today or one it can't read, and past 500 entries a day in the organisation", async () => {
    expect(await logDay(await w.scope(PEOPLE.nina), "2026-11-21", w.deps)).toMatchObject({ ok: false, error: "day_bad" });
    expect(await logDay(await w.scope(PEOPLE.nina), "yesterday", w.deps)).toMatchObject({ ok: false, error: "day_bad" });
    for (let i = 0; i < 500; i++) w.eu.seed(WORK_LOG, `wl_${i.toString(16).padStart(24, "0")}`, { organisationId: "org_ten_lumen", day: "2026-11-20", kind: "entry", source: { who: { kind: "person", id: NINA }, tool: "work_log", session: null } });
    expect(await log({ workstream: "One more", state: "doing" })).toMatchObject({ ok: false, status: 409, error: "entries_full" });
  });
});
