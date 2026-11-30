import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_LOG, WORK_PLANS } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { EditTaskBodySchema } from "./inputs";
import { askPlanApproval, readPlan, removePlanText, savePlan } from "./plans";
import type { WorkResult } from "./result";
import { addTask, editTask, recordDecision, removeTask, taskPage } from "./service";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "./testing/fixtures";
import { agentScope, NINA_LAPTOP } from "./testing/keys";
import { makeWorld, PEOPLE, REPO, type World } from "./testing/world";
import { WORK_LIMITS, type PlanLink, type WorkTask } from "./types";

// Plans kept in Work and the build gate (K's Work slice, decisions 10 to 12), through the service:
// a coding agent saves and asks through Nina's key, and people approve, tick and remove. Made up
// Lumen (Lumen Notes in the United States with a repo, Lumen Europe with none).

let w: World;
let t: WorkTask;

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const PLAN = "# Export notes as Markdown\n\n## What and why\nPeople want their notes out.\n\n## How we'll know\nnote_exported events, 14 days after Done.";
const agent = (who: TenantContext = PEOPLE.nina) => agentScope(w, who, { session: "ms_0123456789abcdef01234567" });
const save = async (over: Record<string, unknown> = {}, who: TenantContext = PEOPLE.nina) =>
  savePlan(
    await agent(who),
    {
      ref: t.ref,
      step: "plan",
      title: "Export notes plan",
      text: PLAN,
      ...over,
    },
    w.deps,
  );
const ask = async (step: "plan" | "build" = "plan", who: TenantContext = PEOPLE.nina) => askPlanApproval(await agent(who), { ref: t.ref, step }, w.deps);
const approve = async (link: PlanLink, chosen: "a" | "b" | "c" = "a", who: TenantContext = PEOPLE.nina, why?: string) =>
  recordDecision(
    await w.scope(who),
    {
      ref: t.ref,
      plan: { planId: link.planId! },
      chosen,
      ...(why ? { why } : {}),
    },
    w.deps,
  );
const page = async (who: TenantContext = PEOPLE.nina) => value(await taskPage(await w.scope(who), t.ref, w.deps));

beforeEach(async () => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
  t = value(await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps)).task.task;
});
afterEach(() => vi.unstubAllEnvs());

describe("saving a plan", () => {
  it("keeps each version in Work as it was written, and replaces the step's link with the newest", async () => {
    const v1 = value(await save());
    w.at("2026-11-26T10:20:00.000Z");
    const v2 = value(await save({ text: "# Export notes, v2\n\nImages left out for now." }));
    expect(v1.plan).toMatchObject({
      n: 1,
      text: PLAN,
      by: { kind: "coding_agent", id: NINA_LAPTOP },
      app: "claude_code",
      session: "ms_0123456789abcdef01234567",
    });
    expect(v2.link).toMatchObject({
      kind: "plan",
      planId: v2.plan!.id,
      version: "2",
      step: "plan",
      by: { kind: "coding_agent", id: NINA_LAPTOP },
    });
    expect(v2.task.typedLinks.filter((l) => l.kind === "plan")).toHaveLength(1);
    expect(w.us.raw(WORK_PLANS, v1.plan!.id)?.text).toBe(PLAN);
    const newest = value(await readPlan(await w.scope(PEOPLE.nina), { ref: t.ref, step: "plan" }, w.deps));
    expect(newest).toMatchObject({
      newest: true,
      plan: { n: 2 },
      state: { state: "not_approved_yet" },
    });
    expect(newest.versions.map((v) => [v.n, "text" in v])).toEqual([
      [1, false],
      [2, false],
    ]);
    const older = value(await readPlan(await w.scope(PEOPLE.sam), { ref: t.ref, step: "plan", version: 1 }, w.deps));
    expect(older).toMatchObject({ newest: false, plan: { n: 1, text: PLAN } });
    // The History names the agent's save.
    expect(
      w.us
        .dump(WORK_LOG)
        .filter((r) => r.field === "typedLinks")
        .map((r) => (r.source as { tool: string }).tool),
    ).toEqual(["save_plan", "save_plan"]);
  });

  it("links an outside page with its version, and a person's link to the same page becomes the step's", async () => {
    const url = "https://docs.lumen.example/export";
    t = value(
      await editTask(
        await w.scope(PEOPLE.nina),
        t.ref,
        {
          typedLinks: [{ kind: "plan", url, title: "Export spec", version: "v3" }],
        },
        w.deps,
      ),
    ).task.task;
    const r = value(await save({ text: undefined, url, version: "v3", title: "Export spec" }));
    expect(r.plan).toBeNull();
    expect(r.task.typedLinks).toEqual([
      {
        kind: "plan",
        url,
        title: "Export spec",
        version: "v3",
        step: "plan",
        by: { kind: "coding_agent", id: NINA_LAPTOP },
        at: "2026-11-26T09:00:00.000Z",
      },
    ]);
    expect(await save({ text: undefined, url })).toMatchObject({
      ok: false,
      error: "invalid_input",
    });
    // Approved by its url and version, as Work v1 approves a page.
    value(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { url, version: "v3" }, chosen: "a" }, w.deps));
    expect((await page()).gate?.state).toBe("build_plan");
  });

  it("refuses a Build plan before the Plan is approved, text past the cap or empty, and a task the person can't see", async () => {
    expect(await save({ step: "build" })).toMatchObject({
      ok: false,
      error: "plan_build_first",
    });
    value(await save());
    expect(await save({ step: "build" })).toMatchObject({
      ok: false,
      error: "plan_build_first",
    });
    expect(await save({ text: "x".repeat(WORK_LIMITS.planText + 1) })).toMatchObject({ ok: false, error: "plan_too_long" });
    expect(await save({ text: "é".repeat(WORK_LIMITS.planBytes / 2 + 1) })).toMatchObject({ ok: false, error: "plan_too_long" });
    expect(await save({ text: "  \n " })).toMatchObject({
      ok: false,
      error: "plan_empty",
    });
    const eu = value(await addTask(await w.scope(PEOPLE.nina), { title: "Europe only", brandId: LUMEN_EU }, w.deps)).task.task;
    // Sam's key sees Lumen Notes only, as Sam does.
    expect(await savePlan(await agent(PEOPLE.sam), { ref: eu.ref, step: "plan", title: "A plan", text: PLAN }, w.deps)).toMatchObject({ ok: false, error: "not_found" });
  });

  it("refuses a Done task, and a 21st version of a step", async () => {
    for (let n = 1; n <= WORK_LIMITS.planVersions; n++) value(await save());
    expect(await save()).toMatchObject({ ok: false, error: "plans_full" });
    value(await editTask(await w.scope(PEOPLE.nina), t.ref, { status: "done" }, w.deps));
    expect(await save({ step: "plan" })).toMatchObject({
      ok: false,
      error: "plan_closed",
    });
  });
});

describe("asking for an OK", () => {
  it("marks the step's newest link, says waiting the second time, and refuses a version with a decision", async () => {
    value(await save());
    w.at("2026-11-26T10:00:00.000Z");
    const asked = value(await ask());
    expect(asked).toMatchObject({
      waiting: false,
      link: {
        asked: {
          at: "2026-11-26T10:00:00.000Z",
          by: { kind: "coding_agent", id: NINA_LAPTOP },
        },
      },
    });
    const rows = w.us.dump(WORK_LOG).length;
    expect(value(await ask())).toMatchObject({ waiting: true });
    expect(w.us.dump(WORK_LOG)).toHaveLength(rows);
    expect((await page()).next).toBe("Plan v1 waits for a person's OK, asked 26 Nov. Stop and tell them. Don't check again in a loop.");
    value(await approve(asked.link, "b", PEOPLE.nina, "Keep each export under 5 MB."));
    expect(await ask()).toMatchObject({ ok: false, error: "plan_decided" });
    expect(await ask("build")).toMatchObject({
      ok: false,
      error: "plan_missing",
    });
  });
});

describe("approving a kept version", () => {
  it("is a decision on its id: approving v1 doesn't approve v2", async () => {
    const v1 = value(await save()).link;
    w.at("2026-11-26T10:00:00.000Z");
    const r = value(await approve(v1));
    expect(r.row.decision.plan).toEqual({ planId: v1.planId, version: "1" });
    expect((await page()).planLinks).toEqual([
      expect.objectContaining({
        planId: v1.planId,
        state: "approved",
        decided: expect.objectContaining({ by: NINA }),
      }),
    ]);
    w.at("2026-11-26T10:20:00.000Z");
    const v2 = value(await save({ text: "# v2" })).link;
    const p = await page();
    expect(p.planLinks).toEqual([
      expect.objectContaining({
        planId: v2.planId,
        version: "2",
        state: "not_approved_yet",
      }),
    ]);
    expect(p.gate?.state).toBe("ask_plan");
    // The task page's outside plan rows hold no kept version.
    expect(p.plans).toEqual([]);
  });

  it("refuses a version the task doesn't link, a version that isn't its own, a coding agent, and a changed mind on another plan", async () => {
    const v1 = value(await save()).link;
    expect(
      await recordDecision(
        await w.scope(PEOPLE.nina),
        {
          ref: t.ref,
          plan: { planId: "wp_aaaaaaaaaaaaaaaaaaaa" },
          chosen: "a",
        },
        w.deps,
      ),
    ).toMatchObject({ ok: false, error: "plan_link_missing" });
    expect(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { planId: v1.planId!, version: "2" }, chosen: "a" }, w.deps)).toMatchObject({ ok: false, error: "plan_link_missing" });
    expect(await recordDecision(await agent(), { ref: t.ref, plan: { planId: v1.planId! }, chosen: "a" }, w.deps)).toMatchObject({ ok: false, error: "agent_not_allowed" });
    const first = value(await approve(v1, "b"));
    const again = value(
      await recordDecision(
        await w.scope(PEOPLE.sam),
        {
          ref: t.ref,
          plan: { planId: v1.planId! },
          chosen: "a",
          replaces: first.row.id,
        },
        w.deps,
      ),
    );
    expect(again.row.decision).toMatchObject({
      plan: { planId: v1.planId },
      chosen: { option: "a", by: SAM },
      replaces: first.row.id,
    });
    expect(
      await recordDecision(
        await w.scope(PEOPLE.nina),
        {
          ref: t.ref,
          plan: { url: "https://docs.lumen.example/x" },
          chosen: "a",
          replaces: first.row.id,
        },
        w.deps,
      ),
    ).toMatchObject({ ok: false });
  });
});

describe("the build gate on the task", () => {
  it("walks from a plan to build with both approvals and a person's tick, then to review with a pull request", async () => {
    expect((await page()).next).toBe("Write a plan, save it with save_plan (step plan), then ask_plan_approval.");
    value(await save());
    w.at("2026-11-26T10:00:00.000Z");
    const plan = value(await ask()).link;
    w.at("2026-11-26T10:42:00.000Z");
    value(await approve(plan));
    expect((await page()).gate?.state).toBe("build_plan");
    w.at("2026-11-26T11:00:00.000Z");
    value(
      await save({
        step: "build",
        title: "Export notes build plan",
        text: "1. Add the route\n2. Add its test",
      }),
    );
    const build = value(await ask("build")).link;
    expect((await page()).gate?.state).toBe("wait_build_plan");
    w.at("2026-11-26T11:30:00.000Z");
    value(await approve(build));
    expect((await page()).gate).toMatchObject({
      state: "needs_tick",
      open: false,
    });
    // Sam, a member, may tick it (question 3): it is a change row naming him.
    value(await editTask(await w.scope(PEOPLE.sam), t.ref, { agentCanBuild: true }, w.deps));
    const ready = await page();
    expect(ready.gate).toMatchObject({ state: "build", open: true });
    expect(ready.task.agentCanBuild).toEqual({
      by: SAM,
      at: "2026-11-26T11:30:00.000Z",
    });
    expect(ready.next).toContain("You may build.");
    value(
      await editTask(
        await w.scope(PEOPLE.nina),
        t.ref,
        {
          typedLinks: [
            ...ready.task.typedLinks,
            {
              kind: "pull_request",
              provider: "github",
              repo: REPO,
              number: 251,
            },
          ],
        },
        w.deps,
      ),
    );
    expect((await page()).next).toBe("Pull request 251 is linked. A person reviews and merges it. Log what's left.");
    // A person's edit sent the kept versions back as they were: their steps and asks are kept.
    expect((await page()).task.typedLinks.filter((l) => l.kind === "plan").map((l) => [l.step, Boolean(l.asked)])).toEqual([
      ["plan", true],
      ["build", true],
    ]);
  });

  it("stays shut when the agent saves the approved Plan's page again as its Build plan, and asks nobody", async () => {
    const url = "https://docs.example.com/export";
    value(await save({ text: undefined, url, version: "1", title: "Export spec" }));
    w.at("2026-11-26T10:00:00.000Z");
    value(await ask());
    w.at("2026-11-26T10:30:00.000Z");
    value(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { url, version: "1" }, chosen: "a" }, w.deps));
    value(await editTask(await w.scope(PEOPLE.nina), t.ref, { agentCanBuild: true }, w.deps));
    w.at("2026-11-26T11:00:00.000Z");
    value(await save({ text: undefined, url, version: "1", title: "Export spec", step: "build" }));
    expect((await page()).gate).toMatchObject({ state: "ask_build_plan", open: false, buildPlan: { state: "not_approved_yet", asked: null } });
    // Asked and approved after the save, it opens.
    value(await ask("build"));
    w.at("2026-11-26T11:30:00.000Z");
    value(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { url, version: "1" }, chosen: "a" }, w.deps));
    expect((await page()).gate).toMatchObject({ state: "build", open: true });
  });

  it("keeps one page saved as both steps through a person's edit of Connected to, and approves each by the step it names", async () => {
    const url = "https://docs.example.com/export";
    value(await save({ text: undefined, url, version: "1", title: "Export spec" }));
    value(await ask());
    w.at("2026-11-26T10:00:00.000Z");
    value(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { url, version: "1", step: "plan" }, chosen: "a" }, w.deps));
    w.at("2026-11-26T11:00:00.000Z");
    value(await save({ text: undefined, url, version: "1", title: "Export build", step: "build" }));
    value(await ask("build"));
    const before = await page();
    // The editor sends the links back as any request does: without what Work sets, such as the step.
    const body = EditTaskBodySchema.parse({ typedLinks: before.task.typedLinks });
    expect(body.typedLinks!.some((l) => "step" in l)).toBe(false);
    value(await editTask(await w.scope(PEOPLE.nina), t.ref, body, w.deps));
    const after = await page();
    const plans = (p: typeof after) => p.task.typedLinks.flatMap((l) => (l.kind === "plan" ? [[l.step, l.title, Boolean(l.asked)]] : []));
    expect(plans(after)).toEqual([
      ["plan", "Export spec", true],
      ["build", "Export build", true],
    ]);
    expect(after.gate).toEqual(before.gate);
    // Each row's Approve names its step, so changing the Plan's choice never decides the Build plan.
    w.at("2026-11-26T12:00:00.000Z");
    value(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { url, version: "1", step: "plan" }, chosen: "b" }, w.deps));
    expect((await page()).planLinks.map((p) => [p.step, p.state])).toEqual([
      ["plan", "change_it"],
      ["build", "not_approved_yet"],
    ]);
  });

  it("stays shut when the agent saves an old Build plan page and version again after a newer Plan is approved", async () => {
    const plan = "https://docs.example.com/plan";
    const build = "https://docs.example.com/build";
    const nina = () => w.scope(PEOPLE.nina);
    value(await save({ text: undefined, url: plan, version: "1", title: "Plan" }));
    value(await ask());
    w.at("2026-11-26T10:00:00.000Z");
    value(await recordDecision(await nina(), { ref: t.ref, plan: { url: plan, version: "1" }, chosen: "a" }, w.deps));
    w.at("2026-11-26T11:00:00.000Z");
    value(await save({ text: undefined, url: build, version: "1", title: "Build", step: "build" }));
    value(await ask("build"));
    w.at("2026-11-26T11:30:00.000Z");
    value(await recordDecision(await nina(), { ref: t.ref, plan: { url: build, version: "1" }, chosen: "a" }, w.deps));
    value(await editTask(await nina(), t.ref, { agentCanBuild: true }, w.deps));
    expect((await page()).gate).toMatchObject({ state: "build", open: true });
    w.at("2026-11-27T09:00:00.000Z");
    value(await save({ text: undefined, url: plan, version: "2", title: "Plan" }));
    value(await ask());
    w.at("2026-11-27T10:00:00.000Z");
    value(await recordDecision(await nina(), { ref: t.ref, plan: { url: plan, version: "2" }, chosen: "a" }, w.deps));
    expect((await page()).gate).toMatchObject({ state: "build_plan", stale: true });
    w.at("2026-11-27T11:00:00.000Z");
    value(await save({ text: undefined, url: build, version: "1", title: "Build", step: "build" }));
    expect((await page()).gate).toMatchObject({ state: "ask_build_plan", open: false });
  });

  it("is left out of the task page while Work keys are off", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(await page()).toMatchObject({
      gate: null,
      next: null,
      can: { agentCanBuild: false },
    });
  });
});

describe("a kept version on a person's edit", () => {
  // Through the route's own shape, as the task page sends it.
  const edit = async (body: unknown) => editTask(await w.scope(PEOPLE.nina), t.ref, EditTaskBodySchema.parse(body), w.deps);

  it("can't be added as a link, and a person's version of one can't change its step", async () => {
    const v1 = value(await save()).link;
    const scope = await w.scope(PEOPLE.nina);
    expect(
      await edit({
        typedLinks: [
          {
            kind: "plan",
            planId: "wp_bbbbbbbbbbbbbbbbbbbb",
            title: "Made up",
            version: "1",
          },
        ],
      }),
    ).toMatchObject({ ok: false, error: "plan_kept_only" });
    // Sent back as the page read it, with a different title and a made up step, it is the task's own as stored.
    const r = value(
      await edit({
        notes: "Asked Nina",
        typedLinks: [
          {
            ...v1,
            title: "Renamed",
            step: "build",
            asked: {
              at: "2026-11-26T09:00:00.000Z",
              by: { kind: "person", id: NINA },
            },
          },
        ],
      }),
    );
    expect(r.task.task.typedLinks).toEqual([v1]);
    // Taken off, the gate goes back to a plan; the version itself is kept.
    const off = value(await editTask(scope, t.ref, { typedLinks: [] }, w.deps));
    expect(off.task.task.typedLinks).toEqual([]);
    expect(w.us.raw(WORK_PLANS, v1.planId!)).toBeDefined();
    expect((await page()).gate?.state).toBe("plan");
    // A new outside page a person links is for reference, whatever step it claims.
    const ref = value(
      await edit({
        typedLinks: [
          {
            kind: "plan",
            url: "https://docs.lumen.example/p",
            title: "Page",
            step: "build",
            by: { kind: "coding_agent", id: NINA_LAPTOP },
            at: "2026-11-26T09:00:00.000Z",
          },
        ],
      }),
    );
    expect(ref.task.task.typedLinks).toEqual([{ kind: "plan", url: "https://docs.lumen.example/p", title: "Page" }]);
  });
});

describe("removing a version's text", () => {
  it("is for admins and owners: the text goes, and the version, who wrote it and its decisions stay", async () => {
    const v1 = value(await save());
    value(await approve(v1.link, "c"));
    expect(await removePlanText(await w.scope(PEOPLE.sam), { ref: t.ref, planId: v1.plan!.id }, w.deps)).toMatchObject({ ok: false, error: "plan_text_admins" });
    expect(await removePlanText(await agent(), { ref: t.ref, planId: v1.plan!.id }, w.deps)).toMatchObject({ ok: false, error: "agent_not_allowed" });
    w.at("2026-12-03T09:00:00.000Z");
    const r = value(await removePlanText(await w.scope(PEOPLE.nina), { ref: t.ref, planId: v1.plan!.id }, w.deps));
    expect(r.plan).toMatchObject({
      id: v1.plan!.id,
      hash: v1.plan!.hash,
      step: "plan",
      n: 1,
      by: { kind: "coding_agent", id: NINA_LAPTOP },
      removed: { by: NINA, at: "2026-12-03T09:00:00.000Z" },
    });
    expect("text" in r.plan).toBe(false);
    const read = value(await readPlan(await w.scope(PEOPLE.sam), { ref: t.ref, step: "plan" }, w.deps));
    expect(read.plan).toMatchObject({ text: "", removed: { by: NINA } });
    expect(read.decisions.map((d) => d.decision.chosen?.option)).toEqual(["c"]);
    expect(await removePlanText(await w.scope(PEOPLE.nina), { ref: t.ref, planId: v1.plan!.id }, w.deps)).toMatchObject({ ok: false, error: "plan_text_removed" });
  });

  it("finds only a version of the task named", async () => {
    const v1 = value(await save());
    const other = value(await addTask(await w.scope(PEOPLE.nina), { title: "Another", brandId: LUMEN_US }, w.deps)).task.task;
    expect(await removePlanText(await w.scope(PEOPLE.nina), { ref: other.ref, planId: v1.plan!.id }, w.deps)).toMatchObject({ ok: false, error: "plan_missing" });
    expect(await removePlanText(await w.scope(PEOPLE.nina), { ref: t.ref, planId: "not a plan" }, w.deps)).toMatchObject({ ok: false, error: "plan_missing" });
  });
});

describe("deleting a task", () => {
  it("deletes its plan versions with it", async () => {
    value(await save());
    value(await save());
    value(await removeTask(await w.scope(PEOPLE.nina), t.ref, w.deps));
    expect(w.us.dump(WORK_PLANS)).toEqual([]);
  });
});
