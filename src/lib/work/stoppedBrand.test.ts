import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_LOG, WORK_TASKS } from "@/lib/tenant";
import { setStopped } from "@/lib/tenant/testing/brand";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import type { AgentActionId } from "@/lib/types/agentAction";
import { agentGetWork, checkedEvidence } from "./agentApi";
import { draftWorkDecision, draftWorkLog, readDecisionDraft, readLogDraft } from "./drafts";
import { filtersOf } from "./inputs";
import { runKeyTool } from "./keyTools";
import { addLogEntry, carryOver, logDay } from "./log";
import type { WorkResult } from "./result";
import { workReviewItems } from "./review";
import { addScreen, listScreen, logScreen, suggestionScreen, taskScreen } from "./screens";
import { addTask, listTasks, recordDecision } from "./service";
import type { SuggestedTask } from "./suggestion";
import { addSuggestion, dismissSuggestion, proposeWorkSuggestion, suggestionForForm } from "./suggestions";
import { LUMEN_EU, LUMEN_US } from "./testing/fixtures";
import { keyCall } from "./testing/keyCall";
import { makeWorld, PEOPLE, type World } from "./testing/world";

/**
 * A brand somebody stopped leaves Work with everything that is for it, wherever it is read: the
 * list, the Log, Review, Vizzy and a Work key. Nothing of it is erased, so started again it is as
 * it was. Made-up Lumen, owned by Nina: she is in Lumen Notes, and somebody stops Lumen Europe,
 * here kept in the same region, as Vizzy suggests a task only for a brand kept where the chat's is.
 */
let w: World;
beforeEach(() => {
  __resetRateLimitState();
  for (const k of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_VIZZY_ENABLED", "AGENT_RECORD_ENABLED"]) vi.stubEnv(k, "true");
  w = makeWorld("2026-11-24T15:00:00.000Z");
  w.control.seed("tenants", LUMEN_EU, { ...w.control.raw("tenants", LUMEN_EU)!, region: "us" });
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const nina = () => w.scope(PEOPLE.nina);
const vizzy: TenantContext = { ...PEOPLE.nina, source: "agent" };
const suggestion = (over: Partial<SuggestedTask>): SuggestedTask => ({
  title: "Suggested",
  description: "",
  stage: "market",
  brandId: LUMEN_EU,
  typedLinks: [],
  measure: { kind: "moves", meaning: "searchClicks", look: { days: 28 } },
  proposed: { kind: "moves", reason: "It answers a question people search for." },
  from: "from your numbers",
  why: "41 searches asked it last month.",
  ...over,
});

/** One of everything Work keeps, for each of Lumen's brands and the whole business, all made from Lumen Notes. */
async function oneOfEach() {
  const scope = await nina();
  const ids: Record<string, { ref: number; row: string; logDraft: AgentActionId; decisionDraft: AgentActionId; waiting: AgentActionId }> = {};
  for (const [name, brandId] of [["Notes", LUMEN_US], ["Europe", LUMEN_EU], ["Whole", null]] as const) {
    const task = value(await addTask(scope, { title: `${name} task`, brandId, stage: "market" }, w.deps)).task.task;
    const row = value(await addLogEntry(scope, { workstream: `${name} line`, state: "doing", brandId }, w.deps)).row;
    value(await recordDecision(scope, { ref: task.ref, question: `${name} decision?`, options: ["Yes", "No"], chosen: "a" }, w.deps));
    const logDraft = value(await draftWorkLog(scope, { workstream: `${name} drafted line`, brandId }, w.deps)).action.id;
    const decisionDraft = value(await draftWorkDecision(scope, { ref: task.ref, question: `${name} drafted decision?`, options: ["Yes", "No"], recommended: "a", reason: "It is quicker." }, w.deps)).action.id;
    const waiting = value(await proposeWorkSuggestion(scope, { task: suggestion({ title: `${name} waiting`, brandId }) }, w.deps)).action!.id;
    const gone = value(await proposeWorkSuggestion(scope, { task: suggestion({ title: `${name} dismissed`, brandId }) }, w.deps)).action!;
    value(await dismissSuggestion(scope, { actionId: gone.id, rev: gone.rev, why: "not_now" }, w.deps));
    ids[name] = { ref: task.ref, row: row.id, logDraft, decisionDraft, waiting };
  }
  return ids;
}

/** Which of the three names a thing Work answered with, in any of its words. */
const NAMES = ["Notes", "Europe", "Whole"];
const named = (x: unknown) => NAMES.filter((n) => new RegExp(`${n} (task|line|decision|drafted|waiting|dismissed)`).test(JSON.stringify(x)));

describe("a stopped brand in Work", () => {
  it("takes its tasks, log, decisions, drafts and suggestions with it, and brings them back as they were", async () => {
    const ids = await oneOfEach();
    const kept = () => [WORK_TASKS, WORK_LOG, "agent_actions"].map((c) => w.us.dump(c));
    /** Every place Nina, Vizzy or her coding agent reads Work, and which of the three each shows. */
    const shown = async () => {
      const scope = await nina();
      const key = await keyCall(w, PEOPLE.nina);
      const tool = async (name: string, args = {}) => {
        const r = await runKeyTool(key, name, args);
        if (!r?.ok) throw new Error(`${name}: ${JSON.stringify(r)}`);
        return r.value as Record<string, unknown>;
      };
      const day = value(await logDay(scope, null, w.deps));
      const chat = (await agentGetWork(vizzy, {}, w.deps)).body as Record<string, unknown>;
      const opens = async (read: (id: (typeof ids)[string]) => Promise<boolean>) => {
        const out: string[] = [];
        for (const n of NAMES) if (await read(ids[n]!)) out.push(n);
        return out;
      };
      return {
        list: named(value(await listTasks(scope, filtersOf(new URLSearchParams()), w.deps)).tasks.map((v) => v.task.title)),
        page: await opens(async (x) => (await taskScreen(scope, x.ref, w.deps)) !== null),
        entries: named(day.entries),
        inFlight: named(day.inFlight),
        decisions: named(day.decisions),
        drafts: named(day.drafts),
        review: named(await workReviewItems(PEOPLE.nina, w.deps)),
        logDraft: await opens(async (x) => (await readLogDraft(scope, x.logDraft, w.deps)).ok),
        decisionDraft: await opens(async (x) => (await readDecisionDraft(scope, x.decisionDraft, w.deps)).ok),
        suggestion: await opens(async (x) => (await suggestionForForm(scope, x.waiting, w.deps)).ok),
        evidence: await opens(async (x) => (await checkedEvidence(scope, [{ kind: "work_log", ref: x.row }], w.deps)).refs.length === 1),
        chatTasks: named(chat.tasks),
        chatLog: named(chat.log),
        chatWaiting: named(chat.suggestionsWaiting),
        chatDismissed: named(chat.dismissedLately),
        keyTasks: named(await tool("list_tasks")),
        keyLog: named(await tool("get_log")),
        keyDecisions: named(await tool("list_decisions")),
      };
    };
    const all = Object.fromEntries(Object.keys(await shown()).map((k) => [k, NAMES]));
    expect(await shown()).toEqual(all);

    const before = kept();
    setStopped(w.control, LUMEN_EU, true);
    expect(await shown()).toEqual(Object.fromEntries(Object.keys(all).map((k) => [k, ["Notes", "Whole"]])));
    expect(kept()).toEqual(before);

    setStopped(w.control, LUMEN_EU, false);
    expect(await shown()).toEqual(all);
  });

  it("takes nothing new, and nothing of it is carried over, added or decided until it is started again", async () => {
    const ids = await oneOfEach();
    const eu = ids.Europe!;
    setStopped(w.control, LUMEN_EU, true);
    const tries = async () => {
      const scope = await nina();
      return [
        await addTask(scope, { title: "Europe task two", brandId: LUMEN_EU }, w.deps),
        await addLogEntry(scope, { workstream: "Europe line two", state: "doing", brandId: LUMEN_EU }, w.deps),
        await recordDecision(scope, { ref: eu.ref, question: "Europe decision two?", options: ["Yes", "No"], chosen: "a" }, w.deps),
        await addSuggestion(scope, { actionId: eu.waiting, rev: 1 }, w.deps),
      ].map((r) => (r.ok ? "taken" : r.error));
    };
    expect(await tries()).toEqual(["brand_unknown", "brand_unknown", "not_found", "suggestion_missing"]);

    w.at("2026-11-25T15:00:00.000Z");
    const carried = async () => value(await carryOver(await nina(), { day: "2026-11-25" }, w.deps)).carried.map((r) => r.workstream).sort();
    expect(await carried()).toEqual(["Notes line", "Whole line"]);
    setStopped(w.control, LUMEN_EU, false);
    expect(await carried()).toEqual(["Europe line"]);
    expect(await tries()).toEqual(["taken", "taken", "taken", "taken"]);
  });

  it("still asks which brand something new is for, so what is added meanwhile reaches the open brand's members", async () => {
    setStopped(w.control, LUMEN_EU, true);
    const scope = await nina();
    const form = await addScreen(scope, w.deps);
    expect(form).toMatchObject({ multiBrand: true, oneBrand: false, defaultBrandId: LUMEN_US });
    expect([form.options.brands.map((b) => b.id), form.options.wholeBusiness]).toEqual([[LUMEN_US], true]);
    // The add page sends the brand it shows, whenever it asks (TaskForm).
    const add = async (title: string, brandId: string | null) => value(await addTask(scope, { title, stage: "market", ...(form.multiBrand ? { brandId } : {}) }, w.deps)).task.task;
    const task = await add("Write the pricing page", form.defaultBrandId);
    const whole = await add("Renew the insurance", null);
    expect([task.brandId, whole.brandId]).toEqual([LUMEN_US, null]);
    const sams = value(await listTasks(await w.scope(PEOPLE.sam), filtersOf(new URLSearchParams()), w.deps)).tasks.map((v) => v.task.title);
    expect(sams).toEqual(["Write the pricing page"]);

    // And wherever Work lists them, each says which brand it is for.
    const words = { "Write the pricing page": "Lumen Notes", "Renew the insurance": "Whole business" };
    const list = await listScreen(scope, new URLSearchParams(), w.deps);
    expect([list.multiBrand, list.brands.map((b) => b.name)]).toEqual([true, ["Lumen Notes"]]);
    const logged = await logScreen(scope, null, w.deps);
    expect(logged).toMatchObject({ ok: true, screen: { multiBrand: true, wholeBusiness: true, logBrands: [{ id: LUMEN_US }] } });
    const said = (rows: unknown) => Object.fromEntries((rows as Array<Record<string, unknown>>).map((t) => [JSON.stringify(t).includes("pricing") ? "Write the pricing page" : "Renew the insurance", t.brand]));
    expect(said(((await agentGetWork(vizzy, {}, w.deps)).body as Record<string, unknown>).tasks)).toEqual(words);
    const listed = await runKeyTool(await keyCall(w, PEOPLE.nina), "list_tasks", {});
    expect(said(listed?.ok ? (listed.value as Record<string, unknown>).tasks : [])).toEqual(words);
    const ready = (await workReviewItems(PEOPLE.nina, w.deps)).filter((i) => Object.keys(words).some((t) => i.title.includes(t)));
    expect(ready.map((i) => i.detail).sort()).toEqual([expect.stringContaining("Lumen Notes"), expect.stringContaining("Whole business")]);
  });

  it("leaves the rest of a task added from its suggestion as it was, with no link to a row that doesn't show", async () => {
    const scope = await nina();
    // Suggested for Lumen Europe, and moved to Lumen Notes as it was added.
    const a = value(await proposeWorkSuggestion(scope, { task: suggestion({ title: "Europe waiting" }) }, w.deps)).action!;
    const added = value(await addSuggestion(scope, { actionId: a.id, rev: a.rev, task: { title: "Moved", brandId: LUMEN_US } }, w.deps)).task.task;
    const suggested = async () => (await taskScreen(await nina(), added.ref, w.deps))!.suggested;
    expect((await suggested())!.log).toMatchObject({ day: "2026-11-24" });
    setStopped(w.control, LUMEN_EU, true);
    expect(await suggested()).toMatchObject({ from: "from your numbers", log: null });
    expect(await suggestionScreen(await nina(), a.id, w.deps)).toMatchObject({ ok: false });
  });
});
