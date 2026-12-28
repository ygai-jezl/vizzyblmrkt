import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loopWeekOf } from "@/lib/loops/count";
import { isHeldBack } from "@/lib/loops/read";
import { signStamp, verifyStamp } from "@/lib/loops/stamp";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { numberKeys } from "@/lib/metrics/meanings";
import { runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersion } from "@/lib/tenant/patternVersions";
import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { AgentAction, AgentActionId } from "@/lib/types/agentAction";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { agentDraftWorkDecision, agentDraftWorkLog, agentGetWork, agentSuggestWorkTask, LEARNED_DECISIONS_NOTE, LEARNED_NOTE } from "./agentApi";
import { savePlan } from "./plans";
import { dayIn } from "./schedule";
import { addTask } from "./service";
import { LUMEN_US, NINA } from "./testing/fixtures";
import { FERNHILL, makeWorld, PEOPLE, type World } from "./testing/world";

// Work draft learning (WORK_DRAFT_LEARNING_ENABLED, Work task 55): get_work gives Vizzy what the
// team's changes to its earlier task suggestions and Log notes taught, with each read's stamp signed,
// and a suggestion or note Vizzy makes brings that stamp back, so it is counted against the rules
// it was written with. The decisions Vizzy drafts do the same behind a switch of their own
// (WORK_DECISION_LEARNING_ENABLED, Work task 54). Made-up Lumen (Lumen Notes in the United States,
// owned by Nina) and Fernhill.
let w: World;
const NINA_AGENT: TenantContext = { tenantId: LUMEN_US, region: "us", source: "agent", userId: NINA, role: "admin" };
const FERNHILL_CTX: TenantContext = { tenantId: FERNHILL, region: "eu", source: "agent", role: "admin" };
const TASK_RULES = ["Start the title with the verb.", "Say in the description what done looks like."];
const NOTE_RULES = ["Keep the note to what changed today."];
const DECISION_RULES = ["Start with the option a customer sees first."];
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Scope = "work_task" | "work_log" | "work_decision";

function on(...learning: string[]) {
  for (const sw of ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", ...(learning.length ? learning : ["WORK_DRAFT_LEARNING_ENABLED"])]) vi.stubEnv(sw, "true");
}

/** A version of a Work scope's rules, in use. */
async function rules(db: FakeFirestore, scope: Scope, v: number, texts: readonly string[]) {
  const now = new Date().toISOString();
  await appendPatternVersion(
    NINA_AGENT,
    {
      channel: scope,
      version: v,
      directive: null,
      perform: [],
      avoid: [],
      judgeRationale: "",
      evidence: [],
      createdBy: "auto",
      createdAt: now,
      loop: "edits",
      setBy: "learned",
      items: texts.map((text, i) => ({ id: `r${i + 1}`, type: "rule" as const, text, trust: "own_content" as const, from: "edits" as const })),
    },
    db,
  );
}

async function inUse(db: FakeFirestore, scopes: Record<string, number>) {
  const pointers = { scopes: Object.fromEntries(Object.entries(scopes).map(([s, v]) => [s, { v, setBy: "learned" as const, adoptedAt: "2026-11-01T09:00:00.000Z" }])) };
  await runLoopsTransaction(NINA_AGENT, async (txn) => writeBrandPointersTx(txn, NINA_AGENT, pointers, db), db);
}

/** A day at 15:00 UTC in November when Nina's chat reads each scope as asked: held back or not. */
async function dayWhen(held: Partial<Record<Scope, boolean>>): Promise<string> {
  const tz = (await w.scope(PEOPLE.nina)).session.timeZone;
  for (let d = 1; d <= 400; d++) {
    const iso = new Date(Date.UTC(2026, 10, d, 15)).toISOString();
    const day = dayIn(new Date(iso), tz);
    if (Object.entries(held).every(([scope, want]) => isHeldBack(scope, `${NINA}:${day}`) === want)) return iso;
  }
  throw new Error("no day found");
}

const stored = (id: AgentActionId) => w.us.raw("agent_actions", id) as unknown as AgentAction;
const madeOf = (id: AgentActionId) => stored(id).made as LoopStamp;
const suggest = async (title: string, learnedStamp?: string) =>
  (await agentSuggestWorkTask(NINA_AGENT, { tool: "suggest_work_task", title, ...(learnedStamp !== undefined ? { learnedStamp } : {}) }, w.deps)).body as Body;
const note = async (workstream: string, learnedStamp?: string) =>
  (await agentDraftWorkLog(NINA_AGENT, { tool: "draft_work_log", workstream, state: "Doing", note: "Copy done", ...(learnedStamp !== undefined ? { learnedStamp } : {}) }, w.deps)).body as Body;
const refusals = () => (sumWeek(w.us, LUMEN_US, loopWeekOf(new Date())).u as Record<string, Record<string, number>> | undefined)?.vizzy_chat ?? {};

beforeEach(() => {
  w = makeWorld("2026-11-20T15:00:00.000Z");
});
afterEach(() => vi.unstubAllEnvs());

describe("get_work with Work draft learning", () => {
  beforeEach(async () => {
    await rules(w.us, "work_task", 2, TASK_RULES);
    await rules(w.us, "work_log", 1, NOTE_RULES);
    await inUse(w.us, { work_task: 2, work_log: 1 });
  });

  it("off, answers as before: no rules and no stamps, and a stamp sent back is left unread", async () => {
    for (const sw of ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED"]) vi.stubEnv(sw, "true");
    const b = (await agentGetWork(NINA_AGENT, { stamps: true }, w.deps)).body as Body;
    expect(b).not.toHaveProperty("learned");
    expect(b).not.toHaveProperty("learnedStamps");
    const s = await suggest("Compare three pricing pages", "not a token");
    expect(madeOf(s.card.id)).toMatchObject({ scope: "work_task", v: 0, arm: "none", by: "vizzy" });
    expect(refusals()).toEqual({});
  });

  it("on, gives each kind's rules and its signed stamp, in the list and on one task, with no bare number", async () => {
    on();
    w.at(await dayWhen({ work_task: false, work_log: false }));
    const r = await agentGetWork(NINA_AGENT, { stamps: true }, w.deps);
    const b = r.body as Body;
    expect(b.learned).toEqual({ note: LEARNED_NOTE, tasks: TASK_RULES, logNotes: NOTE_RULES });
    expect(Object.keys(b.learnedStamps).sort()).toEqual(["work_log", "work_task"]);
    const task = await verifyStamp(NINA_AGENT, b.learnedStamps.work_task, { now: w.deps.now!(), db: w.us });
    expect(task).toMatchObject({ ok: true, stamp: { kind: "vizzy_chat", scope: "work_task", v: 2, arm: "learned", by: "vizzy", items: ["r1", "r2"] } });
    expect(await verifyStamp(NINA_AGENT, b.learnedStamps.work_log, { now: w.deps.now!(), db: w.us })).toMatchObject({ ok: true, stamp: { scope: "work_log", v: 1, arm: "learned" } });
    expect([...numberKeys(r.body)]).toEqual([]);

    const nina = await w.scope(PEOPLE.nina);
    const t = await addTask(nina, { title: "Add a G2 listing", brandId: LUMEN_US }, w.deps);
    if (!t.ok) throw new Error("no task");
    const one = (await agentGetWork(NINA_AGENT, { ref: String(t.value.task.task.ref), stamps: true }, w.deps)).body as Body;
    expect(one.learned).toEqual(b.learned);
    expect(Object.keys(one.learnedStamps).sort()).toEqual(["work_log", "work_task"]);
  });

  it("holds a kind back for a person's whole day: its stamp says so, and its rules stay out", async () => {
    on();
    w.at(await dayWhen({ work_task: true, work_log: false }));
    const b = (await agentGetWork(NINA_AGENT, { stamps: true }, w.deps)).body as Body;
    expect(b.learned).toEqual({ note: LEARNED_NOTE, tasks: [], logNotes: NOTE_RULES });
    expect(await verifyStamp(NINA_AGENT, b.learnedStamps.work_task, { now: w.deps.now!(), db: w.us })).toMatchObject({ ok: true, stamp: { scope: "work_task", v: 2, arm: "holdback", items: [] } });
    // The same day reads the same.
    expect(((await agentGetWork(NINA_AGENT, { stamps: true }, w.deps)).body as Body).learned).toEqual(b.learned);
  });

  it("gives nothing learned to a Vizzy that doesn't say it sends stamps back", async () => {
    on();
    w.at(await dayWhen({ work_task: false, work_log: false }));
    const b = (await agentGetWork(NINA_AGENT, {}, w.deps)).body as Body;
    expect(b).not.toHaveProperty("learned");
    expect(b).not.toHaveProperty("learnedStamps");
  });

  it("with nothing learned, says so and signs each read, arm none at the version in use", async () => {
    on();
    await inUse(w.us, {});
    const b = (await agentGetWork(NINA_AGENT, { stamps: true }, w.deps)).body as Body;
    // Empty lists say nothing applies now, so rules an earlier read gave in the chat are dropped.
    expect(b.learned).toEqual({ note: LEARNED_NOTE, tasks: [], logNotes: [] });
    for (const scope of ["work_task", "work_log"]) {
      expect(await verifyStamp(NINA_AGENT, b.learnedStamps[scope], { now: w.deps.now!(), db: w.us })).toMatchObject({ ok: true, stamp: { scope, v: 0, arm: "none", items: [] } });
    }
  });

  it("after a Forget, signs the version with no rules, so the next version has a before side", async () => {
    on();
    w.at(await dayWhen({ work_task: false, work_log: false }));
    await rules(w.us, "work_task", 3, []);
    await inUse(w.us, { work_task: 3, work_log: 1 });
    const b = (await agentGetWork(NINA_AGENT, { stamps: true }, w.deps)).body as Body;
    expect(b.learned).toEqual({ note: LEARNED_NOTE, tasks: [], logNotes: NOTE_RULES });
    expect(await verifyStamp(NINA_AGENT, b.learnedStamps.work_task, { now: w.deps.now!(), db: w.us })).toMatchObject({ ok: true, stamp: { scope: "work_task", v: 3, arm: "none", items: [] } });
    const s = await suggest("Compare three pricing pages", b.learnedStamps.work_task);
    expect(madeOf(s.card.id)).toMatchObject({ scope: "work_task", v: 3, arm: "none" });
  });
});

describe("a Work draft brings back the stamp of what it was written with", () => {
  let stamps: { work_task: string; work_log: string };
  beforeEach(async () => {
    await rules(w.us, "work_task", 2, TASK_RULES);
    await rules(w.us, "work_log", 1, NOTE_RULES);
    await inUse(w.us, { work_task: 2, work_log: 1 });
    on();
    w.at(await dayWhen({ work_task: false, work_log: false }));
    stamps = ((await agentGetWork(NINA_AGENT, { stamps: true }, w.deps)).body as Body).learnedStamps;
  });

  it("stamps a suggestion and a note with the rules they were written with, made now", async () => {
    const s = await suggest("Compare three pricing pages", stamps.work_task);
    expect(s.outcome).toBe("suggested");
    expect(madeOf(s.card.id)).toMatchObject({ kind: "vizzy_chat", scope: "work_task", v: 2, arm: "learned", by: "vizzy", items: ["r1", "r2"], at: w.deps.now!().toISOString() });
    const n = await note("Pricing page", stamps.work_log);
    expect(madeOf(n.card.id)).toMatchObject({ scope: "work_log", v: 1, arm: "learned", by: "vizzy" });
    expect(refusals()).toEqual({});
  });

  it("with no stamp brought back, nothing learned reached it: arm none at version 0, never the rules or the version in use", async () => {
    const s = await suggest("Write the onboarding email");
    expect(madeOf(s.card.id)).toMatchObject({ scope: "work_task", v: 0, arm: "none", items: [] });
    const n = await note("Onboarding");
    expect(madeOf(n.card.id)).toMatchObject({ scope: "work_log", v: 0, arm: "none" });
    expect(refusals()).toEqual({});
  });

  it("counts a refused stamp by its reason and stamps the draft as one with nothing learned", async () => {
    const other = await signStamp(FERNHILL_CTX, (await verifyStamp(NINA_AGENT, stamps.work_task, { now: w.deps.now!(), db: w.us }) as { stamp: LoopStamp }).stamp, { now: w.deps.now!(), db: w.eu });
    const cases: Array<[string, string]> = [
      ["Buy a billboard", "not a token"],
      ["Rent a stand", stamps.work_log],
      ["Print flyers", other],
    ];
    for (const [title, token] of cases) {
      const s = await suggest(title, token);
      expect(s.outcome).toBe("suggested");
      expect(madeOf(s.card.id)).toMatchObject({ scope: "work_task", v: 0, arm: "none" });
    }
    w.at(new Date(w.deps.now!().getTime() + 8 * 86_400_000).toISOString());
    expect(madeOf((await note("Launch week", stamps.work_log)).card.id)).toMatchObject({ scope: "work_log", v: 0, arm: "none" });
    expect(refusals()).toEqual({ token_malformed: 1, token_invalid: 1, token_signature: 1, token_expired: 1 });
    // The same draft again makes nothing, so its stamp counts nothing more.
    expect(await note("Launch week", stamps.work_log)).toMatchObject({ outcome: "waiting" });
    expect(await suggest("Buy a billboard", "not a token")).toMatchObject({ outcome: "waiting" });
    expect(refusals()).toEqual({ token_malformed: 1, token_invalid: 1, token_signature: 1, token_expired: 1 });
  });

  it("with decision learning off, keeps a decision's stamp as before, and refuses a stamp longer than a token can be", async () => {
    const nina = await w.scope(PEOPLE.nina);
    const t = await addTask(nina, { title: "Add a G2 listing", brandId: LUMEN_US }, w.deps);
    if (!t.ok) throw new Error("no task");
    const d = (await agentDraftWorkDecision(NINA_AGENT, { tool: "draft_work_decision", task: t.value.task.task.ref, question: "Which listing first?", options: ["G2", "Capterra"] }, w.deps)).body as Body;
    expect(madeOf(d.card.id)).toMatchObject({ scope: "work_decision", v: 0, arm: "none" });
    expect(await agentSuggestWorkTask(NINA_AGENT, { tool: "suggest_work_task", title: "Too long", learnedStamp: "x".repeat(2001) }, w.deps)).toMatchObject({ status: 400 });
  });
});

describe("decisions with decision learning (WORK_DECISION_LEARNING_ENABLED)", () => {
  const FREE = { work_task: false, work_log: false, work_decision: false };
  const both = { stamps: true, decisionStamps: true };
  let ref: string;
  const learnedOf = async (query: Body) => (await agentGetWork(NINA_AGENT, query, w.deps)).body as Body;
  const decide = async (question: string, learnedStamp?: string) =>
    (await agentDraftWorkDecision(NINA_AGENT, { tool: "draft_work_decision", task: ref, question, options: ["G2", "Capterra"], recommended: "a", reason: "More of our buyers read it.", ...(learnedStamp !== undefined ? { learnedStamp } : {}) }, w.deps)).body as Body;

  beforeEach(async () => {
    await rules(w.us, "work_task", 2, TASK_RULES);
    await rules(w.us, "work_decision", 3, DECISION_RULES);
    await inUse(w.us, { work_task: 2, work_decision: 3 });
    vi.stubEnv("WORK_ENABLED", "true");
    const t = await addTask(await w.scope(PEOPLE.nina), { title: "Add a G2 listing", brandId: LUMEN_US }, w.deps);
    if (!t.ok) throw new Error("no task");
    ref = String(t.value.task.task.ref);
    w.at(await dayWhen(FREE));
  });

  it("off, says nothing of decisions beside the wording, and a stamp sent back is left unread", async () => {
    on();
    const b = await learnedOf(both);
    expect(b.learned).toEqual({ note: LEARNED_NOTE, tasks: TASK_RULES, logNotes: [] });
    expect(Object.keys(b.learnedStamps).sort()).toEqual(["work_log", "work_task"]);
    expect(madeOf((await decide("Which listing first?", "not a token")).card.id)).toMatchObject({ scope: "work_decision", v: 0, arm: "none" });
    expect(refusals()).toEqual({});
  });

  it("on by itself, gives only what the overruled decisions taught, with its own note and stamp", async () => {
    on("WORK_DECISION_LEARNING_ENABLED");
    const r = await agentGetWork(NINA_AGENT, both, w.deps);
    const b = r.body as Body;
    expect(b.learned).toEqual({ note: LEARNED_DECISIONS_NOTE, decisions: DECISION_RULES });
    expect(Object.keys(b.learnedStamps)).toEqual(["work_decision"]);
    expect(await verifyStamp(NINA_AGENT, b.learnedStamps.work_decision, { now: w.deps.now!(), db: w.us })).toMatchObject({ ok: true, stamp: { kind: "vizzy_chat", scope: "work_decision", v: 3, arm: "learned", by: "vizzy", items: ["r1"] } });
    expect([...numberKeys(r.body)]).toEqual([]);
    // On one task too, where a decision is drafted from.
    expect((await learnedOf({ ...both, ref })).learned).toEqual(b.learned);
  });

  it("comes with a plan read too, so reading one between two drafts never reads as nothing learned", async () => {
    on("WORK_DRAFT_LEARNING_ENABLED", "WORK_DECISION_LEARNING_ENABLED");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    const saved = await savePlan(await w.scope(PEOPLE.nina), { ref: Number(ref), step: "plan", title: "The listing", text: "List it on G2 first." }, w.deps);
    if (!saved.ok) throw new Error(saved.error);
    const plan = await learnedOf({ ...both, ref, plan: "plan" });
    expect(plan.text.quoted).toContain("List it on G2 first.");
    expect(plan.learned).toEqual({ note: `${LEARNED_NOTE} ${LEARNED_DECISIONS_NOTE}`, tasks: TASK_RULES, logNotes: [], decisions: DECISION_RULES });
    expect(Object.keys(plan.learnedStamps).sort()).toEqual(["work_decision", "work_log", "work_task"]);
    // A Vizzy that sends no stamps back, or a plan that isn't there, gets none.
    expect(await learnedOf({ ref, plan: "plan" })).not.toHaveProperty("learned");
    const missing = await agentGetWork(NINA_AGENT, { ...both, ref, plan: "build" }, w.deps);
    expect(missing.status).toBe(404);
    expect(missing.body).not.toHaveProperty("learned");
  });

  it("beside wording, gives both, each under its own name", async () => {
    on("WORK_DRAFT_LEARNING_ENABLED", "WORK_DECISION_LEARNING_ENABLED");
    const b = await learnedOf(both);
    expect(b.learned).toEqual({ note: `${LEARNED_NOTE} ${LEARNED_DECISIONS_NOTE}`, tasks: TASK_RULES, logNotes: [], decisions: DECISION_RULES });
    expect(Object.keys(b.learnedStamps).sort()).toEqual(["work_decision", "work_log", "work_task"]);
  });

  it("gives them only to a Vizzy that says it sends a decision's stamp back, so one from before never picks by rules it can't be counted against", async () => {
    on("WORK_DRAFT_LEARNING_ENABLED", "WORK_DECISION_LEARNING_ENABLED");
    const b = await learnedOf({ stamps: true });
    expect(b.learned).toEqual({ note: LEARNED_NOTE, tasks: TASK_RULES, logNotes: [] });
    expect(Object.keys(b.learnedStamps).sort()).toEqual(["work_log", "work_task"]);
  });

  it("holds them back for a person's whole day: the stamp says so, and the list is empty", async () => {
    on("WORK_DECISION_LEARNING_ENABLED");
    w.at(await dayWhen({ work_decision: true }));
    const b = await learnedOf(both);
    expect(b.learned).toEqual({ note: LEARNED_DECISIONS_NOTE, decisions: [] });
    expect(await verifyStamp(NINA_AGENT, b.learnedStamps.work_decision, { now: w.deps.now!(), db: w.us })).toMatchObject({ ok: true, stamp: { v: 3, arm: "holdback", items: [] } });
  });

  it("stamps a decision with the learnings it was picked by, or with nothing learned when none came back", async () => {
    on("WORK_DECISION_LEARNING_ENABLED");
    const { work_decision: stamp } = (await learnedOf(both)).learnedStamps;
    const d = await decide("Which listing first?", stamp);
    expect(d.outcome).toBe("drafted");
    expect(madeOf(d.card.id)).toMatchObject({ kind: "vizzy_chat", scope: "work_decision", v: 3, arm: "learned", by: "vizzy", items: ["r1"], at: w.deps.now!().toISOString() });
    expect(madeOf((await decide("Who writes it?")).card.id)).toMatchObject({ scope: "work_decision", v: 0, arm: "none", items: [] });
    expect(refusals()).toEqual({});
  });

  it("refuses another kind's stamp, counts it once by its reason, and drafts the decision all the same", async () => {
    on("WORK_DRAFT_LEARNING_ENABLED", "WORK_DECISION_LEARNING_ENABLED");
    const { work_task: stamp } = (await learnedOf(both)).learnedStamps;
    const d = await decide("Which listing first?", stamp);
    expect(d.outcome).toBe("drafted");
    expect(madeOf(d.card.id)).toMatchObject({ scope: "work_decision", v: 0, arm: "none" });
    expect(await decide("Which listing first?", stamp)).toMatchObject({ outcome: "waiting" });
    expect(refusals()).toEqual({ token_invalid: 1 });
  });
});
