import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_LOG } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { AgentAction, AgentActionId } from "@/lib/types/agentAction";
import { draftWorkDecision, draftWorkLog, saveDecisionDraft, saveLogDraft } from "./drafts";
import { addLogEntry } from "./log";
import { removePlanText } from "./plans";
import type { WorkResult } from "./result";
import { actOnCheck, addTask, editTask, importTasks, previewImport, recordDecision, removeTask, sourceOf, taskPage, writeOf } from "./service";
import { addSuggestion, dismissSuggestion, proposeWorkSuggestion } from "./suggestions";
import type { SuggestedTask } from "./suggestion";
import { workScopeFor } from "./scope";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "./testing/fixtures";
import { agentScope, NINA_LAPTOP, SAM_DESK } from "./testing/keys";
import { makeWorld, PEOPLE, type World } from "./testing/world";
import type { WorkTask } from "./types";

// A coding agent in Work through its person's Work key (K's Work slice): who it acts as, what it
// writes and how it is named, the gates people keep, and its own caps. Made up Lumen (Lumen Notes
// in the United States with a repo, Lumen Europe with none) and its people.

let w: World;
let t: WorkTask;

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const keyCtx = (p: TenantContext): TenantContext => ({
  tenantId: p.tenantId,
  region: p.region,
  userId: p.userId,
  role: p.role,
  source: "work_key",
});
const ACTOR = {
  kind: "coding_agent" as const,
  keyId: NINA_LAPTOP,
  app: "claude_code" as const,
  session: null,
};

beforeEach(async () => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
  t = value(await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps)).task.task;
});
afterEach(() => vi.unstubAllEnvs());

describe("who acts", () => {
  it("is a coding agent only on a Work key's context that names it, and a person only on any other", async () => {
    expect((await w.scope(PEOPLE.nina)).actor).toEqual({ kind: "person" });
    expect(await workScopeFor(keyCtx(PEOPLE.nina), w.deps)).toEqual({
      ok: false,
      why: "signed_out",
    });
    expect(await workScopeFor(PEOPLE.nina, w.deps, { actor: ACTOR })).toEqual({
      ok: false,
      why: "signed_out",
    });
    expect(
      await workScopeFor(keyCtx(PEOPLE.nina), w.deps, {
        actor: { ...ACTOR, keyId: "not a key" },
      }),
    ).toEqual({ ok: false, why: "signed_out" });
    expect(
      await workScopeFor(keyCtx(PEOPLE.nina), w.deps, {
        actor: { ...ACTOR, session: "has spaces" },
      }),
    ).toEqual({ ok: false, why: "signed_out" });
    const r = await workScopeFor(keyCtx(PEOPLE.nina), w.deps, { actor: ACTOR });
    expect(r).toMatchObject({
      ok: true,
      scope: {
        actor: ACTOR,
        owner: true,
        view: "organisation",
        canDelete: false,
        canImport: false,
        operator: false,
      },
    });
  });

  it("writes rows naming the agent by its key, with its tool and session, and the key the store checks", async () => {
    const scope = await agentScope(w, PEOPLE.nina, {
      session: "ms_0123456789abcdef01234567",
    });
    const now = new Date("2026-11-26T09:00:00.000Z");
    expect(sourceOf(scope, "add_log_entry")).toEqual({
      who: { kind: "coding_agent", id: NINA_LAPTOP },
      tool: "add_log_entry",
      session: "ms_0123456789abcdef01234567",
    });
    expect(writeOf(scope, now, "add_log_entry")).toMatchObject({
      viaKey: NINA_LAPTOP,
      day: "2026-11-26",
    });
    expect(writeOf(await w.scope(PEOPLE.nina), now)).not.toHaveProperty("viaKey");
    const row = value(
      await addLogEntry(
        scope,
        {
          workstream: "Export notes",
          state: "doing",
          note: "Saved plan v1 and asked for an OK",
          ref: t.ref,
        },
        w.deps,
        { tool: "add_log_entry" },
      ),
    ).row;
    expect(row).toMatchObject({
      taskId: t.id,
      source: {
        who: { kind: "coding_agent", id: NINA_LAPTOP },
        tool: "add_log_entry",
        session: "ms_0123456789abcdef01234567",
      },
    });
  });
});

describe("the gates people keep", () => {
  it("refuse a coding agent every one, with nothing written", async () => {
    const agent = await agentScope(w, PEOPLE.nina);
    const before = w.us.dump(WORK_LOG).length;
    const id = "aa_aaaaaaaaaaaaaaaaaaaaaaaa" as AgentActionId;
    const tries: Array<[string, Promise<unknown>]> = [
      ["add", addTask(agent, { title: "Straight onto the list" }, w.deps)],
      ["Must have", editTask(agent, t.ref, { mustHave: true }, w.deps)],
      ["a status", editTask(agent, t.ref, { status: "in_progress" }, w.deps)],
      ["Done", editTask(agent, t.ref, { status: "done" }, w.deps)],
      ["Agent can build", editTask(agent, t.ref, { agentCanBuild: true }, w.deps)],
      ["a field", editTask(agent, t.ref, { title: "Renamed by an agent" }, w.deps)],
      ["a check", actOnCheck(agent, { ref: t.ref, action: "checked" }, w.deps)],
      [
        "a choice",
        recordDecision(
          agent,
          {
            ref: t.ref,
            question: "Which format?",
            options: ["Tables", "Text"],
            chosen: "a",
          },
          w.deps,
        ),
      ],
      [
        "a plan approval",
        recordDecision(
          agent,
          {
            ref: t.ref,
            plan: { url: "https://docs.lumen.example/p" },
            chosen: "a",
          },
          w.deps,
        ),
      ],
      ["a delete", removeTask(agent, t.ref, w.deps)],
      ["an import", importTasks(agent, { mode: "import", text: "Task\nOne" }, w.deps)],
      ["an import preview", previewImport(agent, { mode: "preview", text: "Task\nOne" }, w.deps)],
      ["adding a suggestion", addSuggestion(agent, { actionId: id, rev: 1 }, w.deps)],
      ["dismissing a suggestion", dismissSuggestion(agent, { actionId: id, rev: 1 }, w.deps)],
      ["saving a note draft", saveLogDraft(agent, { workstream: "x", state: "doing", draft: { id, rev: 1 } }, w.deps)],
      ["saving a decision draft", saveDecisionDraft(agent, { ref: t.ref, chosen: "a", draft: { id, rev: 1 } }, w.deps)],
      ["drafting a note", draftWorkLog(agent, { workstream: "x" }, w.deps)],
      ["removing plan text", removePlanText(agent, { ref: t.ref, planId: "wp_aaaaaaaaaaaaaaaaaaaa" }, w.deps)],
    ];
    for (const [name, p] of tries)
      expect(await p, name).toMatchObject({
        ok: false,
        status: 403,
        error: "agent_not_allowed",
      });
    expect(w.us.dump(WORK_LOG)).toHaveLength(before);
  });
});

describe("Agent can build", () => {
  it("is ticked by anyone who can edit the task, members included, with a change row naming them", async () => {
    value(await editTask(await w.scope(PEOPLE.sam), t.ref, { agentCanBuild: true }, w.deps));
    expect(
      (await taskPage(await w.scope(PEOPLE.nina), t.ref, w.deps)) as {
        value?: { task: WorkTask };
      },
    ).toMatchObject({
      value: {
        task: { agentCanBuild: { by: SAM, at: "2026-11-26T09:00:00.000Z" } },
      },
    });
    const row = w.us.dump(WORK_LOG).find((r) => r.field === "agentCanBuild");
    expect(row).toMatchObject({
      kind: "change",
      before: null,
      after: { by: SAM },
      source: { who: { kind: "person", id: SAM } },
    });
    // Ticked again by someone else, it keeps who ticked it first; unticked, it is a change row too.
    w.at("2026-11-26T10:00:00.000Z");
    const again = await editTask(await w.scope(PEOPLE.nina), t.ref, { agentCanBuild: true }, w.deps);
    expect(value(again).task.task.agentCanBuild).toEqual({
      by: SAM,
      at: "2026-11-26T09:00:00.000Z",
    });
    value(await editTask(await w.scope(PEOPLE.nina), t.ref, { agentCanBuild: false }, w.deps));
    expect(
      w.us
        .dump(WORK_LOG)
        .filter((r) => r.field === "agentCanBuild")
        .map((r) => r.after),
    ).toEqual([{ by: SAM, at: "2026-11-26T09:00:00.000Z" }, null]);
  });

  it("needs a connected repo, shows only with one, and waits for Work keys", async () => {
    const eu = value(await addTask(await w.scope(PEOPLE.nina), { title: "Europe only", brandId: LUMEN_EU }, w.deps)).task.task;
    expect(await editTask(await w.scope(PEOPLE.nina), eu.ref, { agentCanBuild: true }, w.deps)).toMatchObject({ ok: false, error: "agent_build_no_repo" });
    expect(value(await taskPage(await w.scope(PEOPLE.nina), eu.ref, w.deps)).can.agentCanBuild).toBe(false);
    expect(value(await taskPage(await w.scope(PEOPLE.nina), t.ref, w.deps)).can.agentCanBuild).toBe(true);
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(await editTask(await w.scope(PEOPLE.nina), t.ref, { agentCanBuild: true }, w.deps)).toMatchObject({ ok: false, error: "invalid_input" });
  });
});

describe("the day's entries", () => {
  const seed = (n: number, kind: "person" | "coding_agent", from = 0) => {
    for (let i = from; i < from + n; i++) {
      w.us.seed(WORK_LOG, `wl_${i.toString(16).padStart(24, "0")}`, {
        organisationId: "org_ten_lumen",
        day: "2026-11-26",
        kind: "entry",
        source: {
          who: { kind, id: kind === "person" ? NINA : NINA_LAPTOP },
          tool: "work_log",
          session: null,
        },
      });
    }
  };

  it("give coding agents their own 200, so a person can still write their 500th", async () => {
    seed(200, "coding_agent");
    seed(499, "person", 1000);
    const agent = await agentScope(w, PEOPLE.nina);
    expect(await addLogEntry(agent, { workstream: "Export notes", state: "doing" }, w.deps)).toMatchObject({ ok: false, status: 409, error: "agent_entries_full" });
    value(await addLogEntry(await w.scope(PEOPLE.sam), { workstream: "Pricing page", state: "doing" }, w.deps));
    expect(await addLogEntry(await w.scope(PEOPLE.nina), { workstream: "One more", state: "doing" }, w.deps)).toMatchObject({ ok: false, error: "entries_full" });
  });
});

describe("a coding agent's suggestion", () => {
  const task = (over: Partial<SuggestedTask> = {}): SuggestedTask => ({
    title: "Fix the flaky export test",
    description: "The export test failed 3 times this week on main.",
    stage: "build",
    brandId: LUMEN_US,
    typedLinks: [],
    measure: { kind: "runs_better", what: "errors", look: { days: 7 } },
    proposed: {
      kind: "runs_better",
      reason: "The export test failed 3 times this week on main.",
    },
    from: "from the build log",
    why: "It keeps failing.",
    ...over,
  });

  it("is kept as the agent's, named by its key, and added by a person with an origin that keeps the key", async () => {
    const made = value(await proposeWorkSuggestion(await agentScope(w, PEOPLE.nina), { task: task() }, w.deps));
    expect(made.outcome).toBe("created");
    expect(made.action).toMatchObject({
      agent: "coding_agent",
      requestedBy: { type: "agent", id: NINA_LAPTOP },
      proposal: { key: { id: NINA_LAPTOP, userId: NINA, app: "claude_code" } },
    });
    const added = value(await addSuggestion(await w.scope(PEOPLE.nina), { actionId: made.action!.id, rev: made.action!.rev }, w.deps));
    expect(added.task.task.origin).toEqual({
      kind: "suggestion",
      agent: "coding_agent",
      keyId: NINA_LAPTOP,
      agentActionId: made.action!.id,
      evidence: [],
      by: NINA,
    });
    expect(added.task.task.measure?.proposed).toMatchObject({
      kind: "runs_better",
      by: "coding_agent",
    });
    expect(added.task.fromVizzy).toBe(false);
  });

  it("shares Vizzy's dedupe, so one dismissed stays away whoever suggests it again, and never sets Must have", async () => {
    const vizzy = value(await proposeWorkSuggestion(await w.scope(PEOPLE.nina), { task: task() }, w.deps)).action as AgentAction;
    value(await dismissSuggestion(await w.scope(PEOPLE.nina), { actionId: vizzy.id, rev: vizzy.rev, why: "not_for_us" }, w.deps));
    expect(value(await proposeWorkSuggestion(await agentScope(w, PEOPLE.nina), { task: task() }, w.deps)).outcome).toBe("decided");
    expect(await proposeWorkSuggestion(await agentScope(w, PEOPLE.nina), { task: { ...task({ title: "Another" }), mustHave: true } }, w.deps)).toMatchObject({
      ok: false,
      error: "suggestion_must_have",
    });
  });

  it("for a brand in another region is refused with where it would live and where the key's suggestions wait", async () => {
    const r = await proposeWorkSuggestion(await agentScope(w, PEOPLE.nina), { task: task({ brandId: LUMEN_EU }) }, w.deps);
    expect(r).toMatchObject({
      ok: false,
      error: "suggestion_other_region",
      message: "This task would live in Lumen Europe, and this key's suggestions wait in Lumen Notes' Review. Make a key in Lumen Europe to suggest its tasks.",
    });
  });
});

describe("a coding agent's drafted decision", () => {
  it("is kept as the agent's, never Approve the plan, and a person's choice keeps its pick named by its app", async () => {
    const agent = await agentScope(w, PEOPLE.sam, {
      keyId: SAM_DESK,
      app: "cursor",
    });
    expect(
      await draftWorkDecision(
        agent,
        {
          ref: t.ref,
          question: "Approve the plan",
          options: ["Approve", "Change it", "Not now"],
        },
        w.deps,
      ),
    ).toMatchObject({ ok: false, error: "plan_drafted" });
    const d = value(
      await draftWorkDecision(
        agent,
        {
          ref: t.ref,
          question: "Which format do tables use?",
          options: ["GitHub tables", "HTML tables", "Plain text"],
          recommended: "a",
          reason: "They open in most editors.",
        },
        w.deps,
      ),
    );
    expect(d.action).toMatchObject({
      agent: "coding_agent",
      requestedBy: { type: "agent", id: SAM_DESK },
      proposal: { key: { id: SAM_DESK, userId: SAM, app: "cursor" } },
    });
    const saved = value(
      await saveDecisionDraft(
        await w.scope(PEOPLE.nina),
        {
          ref: t.ref,
          chosen: "b",
          why: "We already render HTML",
          draft: { id: d.action.id, rev: d.action.rev },
        },
        w.deps,
      ),
    );
    expect(saved.row.decision).toMatchObject({
      recommended: {
        option: "a",
        by: { kind: "coding_agent", name: "Cursor" },
        reason: "They open in most editors.",
      },
      chosen: { option: "b", by: NINA },
      agreed: false,
    });
    expect(saved.row.source.who).toEqual({ kind: "person", id: NINA });
  });
});
