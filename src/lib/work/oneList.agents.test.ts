import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REVIEW_IDS } from "@/lib/review/ids";
import type { AgentAction } from "@/lib/types/agentAction";
import { runKeyTool } from "./keyTools";
import { logDay, type LogDayView } from "./log";
import type { WorkResult } from "./result";
import { workReviewItems } from "./review";
import { taskScreen } from "./screens";
import type { SuggestedTask } from "./suggestion";
import { addSuggestion, dismissSuggestion, proposeWorkSuggestion } from "./suggestions";
import { WORK_SUGGEST_ACTION } from "./suggestion";
import { listOpenAgentActionsFrom } from "@/lib/ontology/agentActions";
import { LUMEN_US, NINA } from "./testing/fixtures";
import { keyCall } from "./testing/keyCall";
import { makeWorld, PEOPLE, type World } from "./testing/world";

// One list of drafts (ADR-0031) with coding agents beside Vizzy (K's Work slice, ADR-0034). A task
// a coding agent suggests through its person's Work key waits once, in Review's From your coding
// agents; Drafts from Vizzy on the Log stays Vizzy's, so it neither lists nor counts the agent's.
// Made up Lumen Notes, in New York: Nina owns it, Sam is a member.
const NOW = "2026-11-26T15:00:00.000Z";

let w: World;
beforeEach(() => {
  vi.stubEnv("AGENT_RECORD_ENABLED", "true");
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_VIZZY_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld(NOW);
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}
const day = async (who = PEOPLE.nina): Promise<LogDayView> => value(await logDay(await w.scope(who), null, w.deps));

const task = (title: string, from: string): SuggestedTask => ({
  title,
  description: "",
  stage: "build",
  brandId: LUMEN_US,
  typedLinks: [],
  measure: null,
  proposed: null,
  from,
  why: "",
});

/** Vizzy's suggestion in Sam's chat, and one from Nina's coding agent through her key. */
async function both(): Promise<{ vizzy: AgentAction; agent: AgentAction; call: Awaited<ReturnType<typeof keyCall>> }> {
  const vizzy = value(await proposeWorkSuggestion(await w.scope(PEOPLE.sam), { task: task("Check the test accounts", "from today's log") }, w.deps)).action!;
  const call = await keyCall(w, PEOPLE.nina);
  const agent = value(await proposeWorkSuggestion(call.scope, { task: task("Fix the flaky export test", "from the task's log") }, w.deps)).action!;
  return { vizzy, agent, call };
}

describe("one list of drafts, with coding agents beside Vizzy", () => {
  it("lists each suggestion once in Review, and Drafts from Vizzy only Vizzy's", async () => {
    const { vizzy, agent } = await both();
    expect(agent).toMatchObject({ agent: "coding_agent", review: { kind: "work_agent" } });

    const review = await workReviewItems(PEOPLE.nina, w.deps);
    const ids = review.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(review.filter((i) => i.kind === "work_suggestion").map((i) => i.id)).toEqual([REVIEW_IDS.agentAction(vizzy.id)]);
    expect(review.filter((i) => i.kind === "work_agent").map((i) => i.id)).toEqual([REVIEW_IDS.agentAction(agent.id)]);

    // The Log's drafts, and so the day's count, hold Vizzy's alone, for the owner and for a member.
    expect((await day()).drafts!.map((d) => [d.id, d.agent])).toEqual([[vizzy.id, "vizzy"]]);
    expect((await day(PEOPLE.sam)).drafts!.map((d) => d.id)).toEqual([vizzy.id]);
    // Sam isn't the key's person or an owner, so his Review shows Vizzy's and not the agent's.
    expect((await workReviewItems(PEOPLE.sam, w.deps)).map((i) => i.id)).toEqual([REVIEW_IDS.agentAction(vizzy.id)]);
  });

  it("joins the task an agent's suggestion became to its Review row, and links no Log row for it", async () => {
    const { vizzy, agent } = await both();
    const nina = await w.scope(PEOPLE.nina);
    const added = value(await addSuggestion(nina, { actionId: agent.id, rev: 1 }, w.deps)).task.task;
    expect(added.origin).toMatchObject({ kind: "suggestion", agent: "coding_agent", agentActionId: agent.id, by: NINA });

    // Review's row, tapped again from a page opened before, names and links the task it became.
    expect(await addSuggestion(nina, { actionId: agent.id, rev: 1 }, w.deps)).toMatchObject({
      ok: false,
      error: "suggestion_decided",
      message: `Already added to Work as #${added.ref} Fix the flaky export test.`,
      task: { ref: added.ref, title: "Fix the flaky export test" },
    });
    expect((await workReviewItems(PEOPLE.nina, w.deps)).filter((i) => i.kind === "work_agent")).toEqual([]);

    // Drafts from Vizzy still holds Vizzy's alone, and the task names where it came from with no Log link.
    expect((await day()).drafts!.map((d) => d.id)).toEqual([vizzy.id]);
    expect((await taskScreen(nina, added.ref, w.deps))!.suggested).toMatchObject({ from: "from the task's log", log: null });
  });

  it("keeps Vizzy's suggestions on the Log however many a coding agent made that day, and says at least only for Vizzy's", async () => {
    w.at("2026-11-26T14:00:00.000Z");
    const vizzy = value(await proposeWorkSuggestion(await w.scope(PEOPLE.sam), { task: task("Check the test accounts", "from today's log") }, w.deps)).action!;
    const nina = await w.scope(PEOPLE.nina);
    value(await dismissSuggestion(nina, { actionId: vizzy.id, rev: vizzy.rev }, w.deps));
    // Twenty from Nina's coding agent later that day, dismissed in two batches (within its caps).
    const call = await keyCall(w, PEOPLE.nina);
    for (const hour of ["15", "16"]) {
      for (let i = 0; i < 10; i++) {
        w.at(`2026-11-26T${hour}:0${i}:00.000Z`);
        const r = await runKeyTool(call, "suggest_task", { title: `Agent idea ${hour}-${i}` });
        expect(r).toMatchObject({ ok: true });
      }
      for (const a of await listOpenAgentActionsFrom(nina.ctx, { action: WORK_SUGGEST_ACTION, agent: "coding_agent", now: NOW, db: w.us as never })) {
        value(await dismissSuggestion(nina, { actionId: a.id, rev: a.rev }, w.deps));
      }
    }
    w.at("2026-11-26T20:00:00.000Z");
    const d = await day();
    expect(d.drafts!.map((x) => [x.id, x.outcome])).toEqual([[vizzy.id, "dismissed"]]);
    expect(d.draftsAtLeast).toBe(false);
  });

  it("gives a coding agent's get_log no Drafts from Vizzy, and reads none for it", async () => {
    const { call } = await both();
    const answer = await runKeyTool(call, "get_log", {});
    if (!answer?.ok) throw new Error("get_log refused");
    expect(answer.value).not.toHaveProperty("drafts");
    expect(answer.value).not.toHaveProperty("draftsAtLeast");
    expect(value(await logDay(call.scope, null, call.deps)).drafts).toBeNull();
  });
});
