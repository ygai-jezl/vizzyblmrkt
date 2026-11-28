import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_TASKS } from "@/lib/tenant";
import { closeDraft, recordDraft } from "@/lib/agentRecord/record";
import { loadReview } from "@/lib/review/summary";
import { REVIEW_IDS, reviewRowHref } from "@/lib/review/ids";
import type { AgentAction } from "@/lib/types/agentAction";
import { logDay, type LogDayView } from "./log";
import type { WorkResult } from "./result";
import { workReviewItems } from "./review";
import { taskScreen } from "./screens";
import { logDraftHref } from "./screenWords";
import { editTask, removeTask } from "./service";
import { addSuggestion, dismissSuggestion, proposeWorkSuggestion } from "./suggestions";
import type { SuggestedTask } from "./suggestion";
import { LUMEN_US, NINA } from "./testing/fixtures";
import { makeWorld, PEOPLE, type World } from "./testing/world";

// The owner's rule (ADR-0030): one list of drafts. Work's Log is a view over the records Review
// reads, by the same ids and state; a draft that became a task keeps the join on the task, the Log
// and Review name the task, and the task links back to the draft. Made-up Lumen Notes, in New York.
const NOW = "2026-11-20T15:00:00.000Z";
const TODAY = "2026-11-20";

let w: World;
beforeEach(() => {
  vi.stubEnv("AGENT_RECORD_ENABLED", "true");
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_VIZZY_ENABLED", "true");
  w = makeWorld(NOW);
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}
const day = async (d: string | null = null, who = PEOPLE.nina): Promise<LogDayView> => value(await logDay(await w.scope(who), d, w.deps));
const stored = (id: string) => w.us.raw("agent_actions", id) as unknown as AgentAction;

const task: SuggestedTask = {
  title: "Check the test accounts",
  description: "After tonight's runs, check both test accounts got answers.",
  stage: "build",
  brandId: LUMEN_US,
  typedLinks: [],
  measure: null,
  proposed: null,
  from: "from today's log",
  why: "You logged the test accounts as waiting.",
};

async function suggest(): Promise<AgentAction> {
  return value(await proposeWorkSuggestion(await w.scope(PEOPLE.sam), { task }, w.deps)).action!;
}

describe("one list of drafts: Review and Work's Log", () => {
  it("lists a recorded draft under the same id while it waits, and once a person decides, it leaves Review and reads kept on the Log", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    w.us.seed("lifecycle_journeys", "lcj_1", { tenantId: LUMEN_US, name: "Spring repotting", authoredBy: "agent", publishedVersion: null, status: "draft" });
    await recordDraft(PEOPLE.sam, { action: "lifecycle_journey.draft", draft: { kind: "lifecycle_journey", ref: "lcj_1" }, href: "/admin/lifecycle/lcj_1", label: "Spring repotting", fingerprint: "aaaaaaaaaaaaaaaa" }, { db: w.us, nowMs: Date.parse(NOW) });

    const review = (await loadReview(PEOPLE.nina, { lifecycle: true, includeContent: false }, w.us)).items.filter((i) => i.kind === "agent_draft");
    const [row] = (await day()).drafts!;
    expect(review.map((i) => i.id)).toEqual([REVIEW_IDS.lifecycleJourney("lcj_1")]);
    // The same draft, by the same id, waiting in both, and the Log opens Review's row.
    expect(row).toMatchObject({ outcome: "waiting", reviewId: review[0]!.id, open: { to: "review", href: reviewRowHref(review[0]!.id) } });

    // Published on its own page: the record closes in the same request, so both read it at once.
    w.us.seed("lifecycle_journeys", "lcj_1", { tenantId: LUMEN_US, name: "Spring repotting", authoredBy: "agent", publishedVersion: 1, status: "active" });
    await closeDraft(PEOPLE.nina, { kind: "lifecycle_journey", ref: "lcj_1" }, { to: "acted", by: { type: "member", id: NINA }, fingerprint: "aaaaaaaaaaaaaaaa" }, { db: w.us, nowMs: Date.parse(NOW) + 60_000 });
    expect((await loadReview(PEOPLE.nina, { lifecycle: true, includeContent: false }, w.us)).items.filter((i) => i.kind === "agent_draft")).toEqual([]);
    expect((await day()).drafts![0]).toMatchObject({ outcome: "kept", keptAs: "published", reviewId: null, open: { to: "page", href: "/admin/lifecycle/lcj_1" } });
  });

  it("reads a task suggestion the same in Review and the Log, and once added, the task and the Review row point at each other", async () => {
    const a = await suggest();
    const nina = await w.scope(PEOPLE.nina);

    // Waiting: Review's row and the Log's row are the same suggestion, by the same id.
    const [item] = await workReviewItems(PEOPLE.nina, w.deps);
    const [waiting] = (await day()).drafts!;
    expect(item).toMatchObject({ id: REVIEW_IDS.agentAction(a.id), kind: "work_suggestion", work: { actionId: a.id } });
    expect(waiting).toMatchObject({
      id: a.id,
      kind: "work_task",
      label: "Check the test accounts",
      outcome: "waiting",
      requestedBy: { type: "member", id: PEOPLE.sam.userId },
      reviewId: item!.id,
      open: { to: "review", href: reviewRowHref(item!.id) },
    });

    // Nina adds it from Review after an edit.
    const added = value(await addSuggestion(nina, { actionId: a.id, rev: 1, task: { title: "Check both test accounts", brandId: LUMEN_US, stage: "build" } }, w.deps)).task.task;
    // The join is on the task (its origin names the suggestion) and on the suggestion (its target is the task).
    expect(added.origin).toMatchObject({ kind: "suggestion", agentActionId: a.id, by: NINA });
    expect(stored(a.id)).toMatchObject({ state: "acted", target: { type: "work_task", id: added.id }, result: { task: { id: added.id, ref: added.ref } } });

    // Review no longer lists the suggestion, and lists the task it became, by its ref, to start.
    const after = await workReviewItems(PEOPLE.nina, w.deps);
    expect(after.filter((i) => i.kind === "work_suggestion")).toEqual([]);
    expect(after.map((i) => [i.kind, i.title, i.href])).toEqual([["work_ready", `#${added.ref} Check both test accounts`, `/admin/work/${added.ref}`]]);
    // The Log reads it added, by Nina after edits, opening the task.
    const [row] = (await day()).drafts!;
    expect(row).toMatchObject({ id: a.id, outcome: "kept", keptAs: "added", edited: true, decidedBy: { type: "member", id: NINA }, reviewId: null, task: { ref: added.ref, title: "Check both test accounts" }, open: { to: "task", href: `/admin/work/${added.ref}` } });

    // Review's row, tapped again from a page opened before, names and links the task it became.
    expect(await addSuggestion(nina, { actionId: a.id, rev: 1 }, w.deps)).toMatchObject({ ok: false, error: "suggestion_decided", message: `Already added to Work as #${added.ref} Check both test accounts.`, task: { ref: added.ref, title: "Check both test accounts" } });
    expect(await dismissSuggestion(nina, { actionId: a.id, rev: 1 }, w.deps)).toMatchObject({ ok: false, error: "suggestion_decided", task: { ref: added.ref } });

    // The task shows where it came from, and links the suggestion's row on the Log: the same row.
    const screen = (await taskScreen(nina, added.ref, w.deps))!;
    expect(screen.suggested).toMatchObject({ from: "from today's log", log: { day: TODAY, href: logDraftHref(TODAY, row!.id) } });
    expect(w.us.dump(WORK_TASKS)).toHaveLength(1);
  });

  it("reads a dismissal in Review the same on the Log, with the reason the person tapped", async () => {
    const a = await suggest();
    value(await dismissSuggestion(await w.scope(PEOPLE.nina), { actionId: a.id, rev: 1, why: "not_for_us" }, w.deps));
    expect(await workReviewItems(PEOPLE.nina, w.deps)).toEqual([]);
    expect((await day()).drafts![0]).toMatchObject({ outcome: "dismissed", why: "not_for_us", decidedBy: { type: "member", id: NINA }, label: "Check the test accounts", task: null, open: null });
  });

  it("keeps the join when the task changes or goes: the Log and a stale Review row read the task as it is now", async () => {
    const a = await suggest();
    const nina = await w.scope(PEOPLE.nina);
    const added = value(await addSuggestion(nina, { actionId: a.id, rev: 1 }, w.deps)).task.task;
    value(await editTask(nina, added.ref, { title: "Check the test accounts each morning" }, w.deps));
    expect((await day()).drafts![0]).toMatchObject({ task: { ref: added.ref, title: "Check the test accounts each morning" } });
    expect(await addSuggestion(nina, { actionId: a.id, rev: 1 }, w.deps)).toMatchObject({ task: { title: "Check the test accounts each morning" } });

    value(await removeTask(nina, added.ref, w.deps));
    const [row] = (await day()).drafts!;
    // The suggestion is still the one that was added; the task it became is gone, and nothing links to it.
    expect(row).toMatchObject({ outcome: "kept", keptAs: "added", task: "deleted", open: null });
    const stale = await addSuggestion(nina, { actionId: a.id, rev: 1 }, w.deps);
    expect(stale).toMatchObject({ ok: false, error: "suggestion_decided" });
    expect(stale).not.toHaveProperty("task");
  });

  it("shows a member only the suggestions their view shows in Review, and no Work rows while Vizzy's Work tools are off", async () => {
    await suggest();
    expect((await day(null, PEOPLE.sam)).drafts!.map((d) => d.kind)).toEqual(["work_task"]);
    vi.stubEnv("WORK_VIZZY_ENABLED", "false");
    expect((await day(null, PEOPLE.sam)).drafts).toEqual([]);
  });
});
