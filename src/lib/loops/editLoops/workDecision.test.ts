import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  brandMap: vi.fn(async (): Promise<unknown> => ({
    state: "ok",
    map: { rev: 2, identity: { name: "Lumen", category: "note taking", avoid: [] }, names: [{ name: "Lumen Notes", aliases: [] }], subjects: [] },
  })),
}));
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: reads.brandMap }));
const team = vi.hoisted(() => ({ names: vi.fn(async (): Promise<string[] | null> => ["Nina Rossi", "Sam Rivera"]) }));
vi.mock("@/lib/team/names", async (real) => ({ ...(await real<typeof import("@/lib/team/names")>()), namesToHide: team.names }));

import { getPatternVersion } from "@/lib/tenant/patternVersions";
import { loopDayId, mergeLoopDay, readBrandPointers } from "@/lib/tenant/loops";
import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { AgentAction, AgentActionId } from "@/lib/types/agentAction";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { agentDraftWorkDecision, agentSuggestWorkTask } from "@/lib/work/agentApi";
import { WORK_DECISION_DRAFT_ACTION } from "@/lib/work/draft";
import { draftWorkDecision, saveDecisionDraft } from "@/lib/work/drafts";
import { addTask, editTask, recordDecision, removeTask } from "@/lib/work/service";
import { LUMEN_EU, LUMEN_US, NINA, ORG } from "@/lib/work/testing/fixtures";
import { agentScope, storedKey } from "@/lib/work/testing/keys";
import { FERNHILL, makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { goBackReviewItem, openGoBackCards } from "../cards";
import { versionAdds } from "../fold";
import { runEditsLearner } from "../learners/edits";
import { newLearnRun } from "../learners/votes";
import { learnedFor } from "../read";
import { goBackEditRules, setEditLearningPaused } from "./actions";
import { editLoopOfKind, editLoopOfScope, editLoopsOn } from "./registry";
import { runEditVerdicts } from "./verdict";
import { editLearnedView } from "./view";
import { WORK_EDIT_LOOP } from "./work";
import { overruledDraftOf, WORK_DECISION_LOOP } from "./workDecision";

/**
 * The decisions Vizzy drafts for Work as a loop that reads choices (Work task 54), made and answered
 * by Work's own calls: what Vizzy offered Lumen's team and what they chose instead, with why, as the
 * Log holds it. The team, its suppliers and the tasks are made up.
 */

const SCOPE = "work_decision";
const SWITCHES = ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DECISION_LEARNING_ENABLED"];
const ctx: TenantContext = { tenantId: LUMEN_US, region: "us", source: "agent", userId: NINA, role: "admin" };
const fernhill: TenantContext = { tenantId: FERNHILL, region: "eu", source: "agent", role: "admin" };
const T = "2027-01-10T15:00:00.000Z";
const at = (day: number) => new Date(Date.parse(T) + day * 86_400_000).toISOString();
/** Answered that day: Work times a row just after the one before it. */
const answered = (day: number) => expect.stringContaining(at(day).slice(0, 10));

const COURIER = { question: "Which courier first?", options: ["Swift Vans", "Harbour Post", "Wait until spring"], recommended: "a", reason: "Swift Vans answered Priya Okafor within 2 days." };
const LAUNCH = { question: "How do we tell people about Lumen Notes 3?", options: ["Email the list", "Write it up on the blog"], recommended: "a", reason: "Everyone on the list asked for it." };

let w: World;
let db: FakeFirestore;
type Id = AgentActionId;

const rowOf = (id: Id) => db.raw("agent_actions", id) as unknown as AgentAction;
const seedAction = (id: string, over: Partial<AgentAction>, from: Id) => db.seed("agent_actions", id, { ...(rowOf(from) as unknown as Record<string, unknown>), id, dedupeKey: `${WORK_DECISION_DRAFT_ACTION}|${id}`, ...over });

async function task(title = "Ship the paper notebook", brandId: string | null = LUMEN_US): Promise<number> {
  const t = await addTask(await w.scope(PEOPLE.nina), { title, brandId }, w.deps);
  if (!t.ok) throw new Error(t.error);
  return t.value.task.task.ref;
}

/** Vizzy drafts a decision in Nina's chat. */
async function draft(ref: number, d: { question: string; options: string[]; recommended?: string; reason?: string }): Promise<Id> {
  const r = await agentDraftWorkDecision(ctx, { tool: "draft_work_decision", task: ref, ...d }, w.deps);
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  return (r.body as { card: { id: Id } }).card.id;
}

/** Nina answers it on the task's page. */
async function choose(ref: number, id: Id, chosen: "a" | "b" | "c", o: { why?: string; replaces?: string } = {}) {
  const r = await saveDecisionDraft(await w.scope(PEOPLE.nina), { ref, chosen, ...o, draft: { id, rev: 1 } }, w.deps);
  if (!r.ok) throw new Error(r.error);
  return r.value.row.id;
}

/** A decision Vizzy drafted and Nina answered with another option, on a day and a task of its own. */
async function overruled(day: number, d: typeof COURIER, chosen: "b" | "c", why?: string, brandId: string | null = LUMEN_US): Promise<{ id: Id; ref: number; row: string }> {
  w.at(at(day));
  const ref = await task(`${d.question} ${day}`, brandId);
  const id = await draft(ref, d);
  return { id, ref, row: await choose(ref, id, chosen, why ? { why } : {}) };
}

const pairs = () => WORK_DECISION_LOOP.readPairs(ctx, SCOPE, db);
const prepared = async () => WORK_DECISION_LOOP.prepare(ctx, await pairs(), db);

beforeEach(() => {
  w = makeWorld(T, { oneDb: true });
  db = w.us;
  for (const sw of [...SWITCHES, "BRAND_MAP_ENABLED"]) vi.stubEnv(sw, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  reads.brandMap.mockClear();
  team.names.mockClear();
});

describe("the Work decision loop", () => {
  it("is found by its scope, beside the loop for Work's words, which its kind still names first", () => {
    expect(WORK_DECISION_LOOP.scopes).toEqual([SCOPE]);
    expect(editLoopOfScope(SCOPE)).toBe(WORK_DECISION_LOOP);
    expect(editLoopOfKind("vizzy_chat", SCOPE)).toBe(WORK_DECISION_LOOP);
    for (const scope of [undefined, "work_task", "work_log", "something_else"]) expect(editLoopOfKind("vizzy_chat", scope), String(scope)).toBe(WORK_EDIT_LOOP);
    // It learns with the choices prompt.
    expect(WORK_DECISION_LOOP.choice).toBeDefined();
  });

  it("is on only with Work, Vizzy's Work tools, the loops and its own switch, apart from the one for words", () => {
    expect(editLoopsOn()).toEqual([WORK_DECISION_LOOP]);
    for (const sw of SWITCHES) {
      vi.stubEnv(sw, "1");
      expect(WORK_DECISION_LOOP.isOn(), sw).toBe(false);
      vi.stubEnv(sw, "true");
    }
    vi.stubEnv("WORK_DRAFT_LEARNING_ENABLED", "true");
    vi.stubEnv("WORK_DECISION_LEARNING_ENABLED", "");
    // Tasks and Log notes still learn with this one off.
    expect(editLoopsOn()).toEqual([WORK_EDIT_LOOP]);
  });

  it("reads this brand's decisions where a person chose another option than Vizzy's pick, newest first", async () => {
    const older = await overruled(1, COURIER, "b");
    const newer = await overruled(2, LAUNCH as typeof COURIER, "b");
    const ref = await task("Pick a printer");
    // Taken as picked, and one where Vizzy picked none: nothing to learn from.
    await choose(ref, await draft(ref, { ...COURIER, question: "Which printer?" }), "a");
    await choose(ref, await draft(ref, { question: "Which paper?", options: ["Plain", "Lined"] }), "b");
    // Still waiting, dismissed, and another brand's.
    await draft(ref, { ...COURIER, question: "Which cover?" });
    seedAction(`aa_${"d".repeat(40)}`, { state: "declined", actedAt: null, actedBy: null, result: null }, older.id);
    seedAction(`aa_${"e".repeat(40)}`, { tenantId: FERNHILL }, older.id);
    const read = await pairs();
    expect(read.map((p) => p.id)).toEqual([newer.id, older.id]);
    expect(read[1]).toMatchObject({ at: answered(1), question: COURIER.question, pick: { option: "a", reason: COURIER.reason }, chosen: "b", why: null, by: NINA });
    for (const p of read) expect(WORK_DECISION_LOOP.changedEnough(p)).toBe(true);
    expect(await WORK_DECISION_LOOP.readPairs(ctx, "work_task", db)).toEqual([]);
  });

  it("never learns from a coding agent's pick", async () => {
    const mine = await overruled(1, COURIER, "b");
    const key = { id: "wk_aaaaaaaaaaaaaaaaaaaa", userId: NINA, app: "claude_code" };
    const id = `aa_${"c".repeat(40)}`;
    seedAction(id, { agent: "coding_agent", proposal: { ...rowOf(mine.id).proposal, key }, result: { ...rowOf(mine.id).result, agreed: false } }, mine.id);
    expect((await pairs()).map((p) => p.id)).toEqual([mine.id]);
    expect(await WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [mine.id, id], db)).toEqual({ code: "evidence" });
    expect(overruledDraftOf(null)).toBeNull();
    // Nor from one undone since, which keeps what was chosen.
    expect(overruledDraftOf(rowOf(mine.id))).not.toBeNull();
    expect(overruledDraftOf({ ...rowOf(mine.id), state: "undone" })).toBeNull();
  });

  it("shows the question, the options and Vizzy's pick with why, beside the option chosen and why, with people, suppliers and figures out and the brand's names in", async () => {
    await overruled(1, COURIER, "c", "Sam says Harbour Post is cheaper, but we hold 400 boxes until then. Ask nina@lumen.example.");
    await overruled(2, LAUNCH as typeof COURIER, "b");
    const p = await prepared();
    expect(p.kept).toHaveLength(2);
    expect(p.shown).toEqual([
      {
        draft: "Question: How do we tell people about Lumen Notes [figure]?\n(a) Email the list\n(b) Write it up on the blog\nVizzy picked: (a). Why: Everyone on the list asked for it.",
        // No why: nothing is said about one.
        sent: "Chose: (b)",
      },
      {
        draft: "Question: Which courier first?\n(a) [name] [name]\n(b) [name] [name]\n(c) Wait until spring\nVizzy picked: (a). Why: [name] [name] answered [name] [name] within [figure] days.",
        sent: "Chose: (c)\nWhy: [person] says [name] [name] is cheaper, but we hold [figure] boxes until then. Ask [email].",
      },
    ]);
    for (const named of ["Pick Swift Vans.", "Ask Sam first.", "Do what Priya Okafor asked."]) expect(p.namesSomeone(named), named).toBe(true);
    for (const plain of ["Wait where nothing is lost by waiting.", "Write about Lumen Notes on the blog first."]) expect(p.namesSomeone(plain), plain).toBe(false);
  });

  it("shows why as it was typed, with the names Vizzy wrote out of it in any case and its plain words in", async () => {
    await overruled(1, { question: "Who do we call first?", options: ["Okafor Dental", "Daniel Mensah", "Nobody yet"], recommended: "a", reason: "Okafor Dental asked last week." }, "b", "Price matters more. We know daniel mensah pays on time, billboards or not, and our printer Tom Adeyemi agrees.");
    const p = await prepared();
    // Tom is in nobody's words but Nina's.
    expect(p.shown[0]!.sent).toBe("Chose: (b)\nWhy: Price matters more. We know [name] [name] pays on time, billboards or not, and our printer [name] [name] agrees.");
    for (const named of ["Call Daniel Mensah first.", "Ask Tom first."]) expect(p.namesSomeone(named), named).toBe(true);
    for (const plain of ["Price comes first.", "Call whoever pays on time."]) expect(p.namesSomeone(plain), plain).toBe(false);
  });

  it("takes a changed mind as what it was changed to, and learns nothing from one changed back to Vizzy's pick", async () => {
    const moved = await overruled(1, COURIER, "b", "It is cheaper.");
    const back = await overruled(2, { ...COURIER, question: "Which courier next?" }, "b");
    const nina = await w.scope(PEOPLE.nina);
    w.at(at(3));
    const again = { question: COURIER.question, options: COURIER.options, chosen: "c" as const, why: "Nobody orders in winter." };
    expect(await recordDecision(nina, { ref: moved.ref, ...again, replaces: moved.row }, w.deps)).toMatchObject({ ok: true });
    // Changed twice: each answers the one before it.
    const next = { ref: back.ref, ...again, question: "Which courier next?" };
    const once = await recordDecision(nina, { ...next, replaces: back.row }, w.deps);
    if (!once.ok) throw new Error(once.error);
    expect(await recordDecision(nina, { ...next, chosen: "a", replaces: once.value.row.id }, w.deps)).toMatchObject({ ok: true });
    // Both still say overruled where they were saved: what stands is on the Log.
    for (const id of [moved.id, back.id]) expect(overruledDraftOf(rowOf(id))).not.toBeNull();
    const p = await prepared();
    expect(p.kept.map((x) => x.id)).toEqual([moved.id]);
    expect(p.shown[0]!.sent).toBe("Chose: (c)\nWhy: Nobody orders in winter.");
    expect(await WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [moved.id, back.id], db)).toEqual({ code: "evidence" });
  });

  it("learns nothing from an option that says the same as Vizzy's pick", async () => {
    await overruled(1, { ...COURIER, options: ["Swift Vans", "swift  vans.", "Wait until spring"] }, "b");
    expect(await pairs()).toEqual([]);
  });

  it("never reads a pick the team first took from Vizzy and changed later, as its draft says they agreed", async () => {
    w.at(at(1));
    const ref = await task();
    const id = await draft(ref, COURIER);
    const row = await choose(ref, id, "a");
    w.at(at(2));
    expect(await recordDecision(await w.scope(PEOPLE.nina), { ref, question: COURIER.question, options: COURIER.options, chosen: "b", replaces: row }, w.deps)).toMatchObject({ ok: true });
    expect(overruledDraftOf(rowOf(id))).toBeNull();
    expect(await pairs()).toEqual([]);
  });

  it("counts a question Vizzy drafted again, and the team answered again, once", async () => {
    const first = await overruled(1, COURIER, "b");
    w.at(at(2));
    // Nothing on a screen says the second answers the first: the question and its options do.
    const second = await draft(first.ref, { ...COURIER, question: "which  courier first", reason: "They have more vans." });
    await choose(first.ref, second, "c");
    for (const id of [first.id, second]) expect(overruledDraftOf(rowOf(id))).not.toBeNull();
    const p = await prepared();
    expect(p.kept.map((x) => x.id)).toEqual([second]);
    expect(p.shown[0]!.draft).toContain("They have more vans.");
    expect(await WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [second, first.id], db)).toEqual({ code: "evidence" });
    // The same question with other options, or on another task, is another decision.
    w.at(at(3));
    const other = await draft(first.ref, { ...COURIER, options: ["Swift Vans", "Harbour Post"] });
    await choose(first.ref, other, "b");
    const elsewhere = await overruled(4, COURIER, "b");
    expect((await pairs()).map((x) => x.id)).toEqual([elsewhere.id, other, second]);
  });

  it("reads the last answer by its words, as a question drafted again may list its options in another order", async () => {
    const turned = { ...COURIER, options: ["Harbour Post", "Wait until spring", "Swift Vans"] };
    const back = await overruled(1, COURIER, "b");
    w.at(at(2));
    // Vizzy picks Harbour Post this time, and the team goes with Swift Vans, its first pick.
    const again = await draft(back.ref, { ...turned, reason: "You chose it before." });
    await choose(back.ref, again, "c");
    const read = await pairs();
    expect(read.map((x) => x.id)).toEqual([again]);
    expect(read[0]).toMatchObject({ chosen: "c", pick: { option: "a" } });

    const kept = await overruled(3, COURIER, "c", "Nobody orders in winter.");
    w.at(at(4));
    // Vizzy picks what the team chose, and the team takes it: the first still says what it was overruled with.
    await choose(kept.ref, await draft(kept.ref, { ...turned, recommended: "b", reason: "You chose it before." }), "b");
    const p = await prepared();
    expect(p.kept.map((x) => x.id)).toEqual([kept.id, again]);
    expect(p.shown[0]!.sent).toBe("Chose: (c)");
  });

  it("learns nothing from a choice recorded from a coding agent's chat, where the agent worded why", async () => {
    for (const sw of ["WORK_KEYS_ENABLED", "WORK_SIGNALS_ENABLED"]) vi.stubEnv(sw, "true");
    const kept = await overruled(1, COURIER, "b");
    const said = await overruled(2, COURIER, "b", "It is cheaper.");
    expect((await pairs()).map((p) => p.id)).toEqual([said.id, kept.id]);
    // Nina changes her mind in Claude Code, which drafts what she said for her to record in one tap.
    w.at(at(3));
    const { key } = await storedKey(w.control, NINA, LUMEN_US);
    const chat = await draftWorkDecision(await agentScope(w, PEOPLE.nina, { keyId: key.id, app: key.app }), { ref: said.ref, question: COURIER.question, options: COURIER.options, recommended: "c", reason: "Nina would rather wait.", chosenInChat: true }, w.deps);
    if (!chat.ok) throw new Error(chat.error);
    expect(await saveDecisionDraft(await w.scope(PEOPLE.nina), { ref: said.ref, chosen: "c", draft: { id: chat.value.action.id, rev: 1 } }, w.deps)).toMatchObject({ value: { row: { decision: { chosenIn: "chat" } } } });
    expect((await pairs()).map((p) => p.id)).toEqual([kept.id]);
    expect(await WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [kept.id, said.id], db)).toEqual({ code: "evidence" });
  });

  it("learns only from tasks everyone in the brand sees: never one only owners see, or another brand's", async () => {
    const mine = await overruled(1, COURIER, "b");
    const whole = await overruled(2, COURIER, "b", "We are selling the company.", null);
    // Drafted in this brand's chat about the other brand's task, which its own people see.
    const theirs = await overruled(3, COURIER, "b", undefined, LUMEN_EU);
    expect((await pairs()).map((p) => p.id)).toEqual([mine.id]);
    for (const id of [whole.id, theirs.id]) expect(await WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [mine.id, id], db), id).toEqual({ code: "evidence" });
    // Where the brand is its organisation's only one, everyone sees the whole business's tasks.
    const org = w.control.raw("organisations", ORG) as Record<string, unknown>;
    w.control.seed("organisations", ORG, { ...org, brandIds: [LUMEN_US] });
    expect((await pairs()).map((p) => p.id)).toEqual([whole.id, mine.id]);
  });

  it("learns nothing more from a decision once its task is for the whole business", async () => {
    const mine = await overruled(1, COURIER, "b");
    const moved = await overruled(2, COURIER, "b", "We are selling the company.");
    expect((await pairs()).map((p) => p.id)).toEqual([moved.id, mine.id]);
    expect(await editTask(await w.scope(PEOPLE.nina), moved.ref, { brandId: null }, w.deps)).toMatchObject({ ok: true });
    expect((await pairs()).map((p) => p.id)).toEqual([mine.id]);
    expect(await WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [mine.id, moved.id], db)).toEqual({ code: "evidence" });
  });

  it("leaves out a decision whose task was deleted, and tries again when a region doesn't answer", async () => {
    const kept = await overruled(1, COURIER, "b");
    const gone = await overruled(2, LAUNCH as typeof COURIER, "b");
    expect(await removeTask(await w.scope(PEOPLE.nina), gone.ref, w.deps)).toMatchObject({ ok: true });
    expect((await prepared()).kept.map((x) => x.id)).toEqual([kept.id]);
    // Its task may be kept there: nothing is taken for gone.
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "work_tasks") throw new Error("region down");
      return real(name);
    });
    await expect(pairs()).rejects.toThrow("work_unread");
    await expect(WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [kept.id], db)).rejects.toThrow("work_unread");
    vi.restoreAllMocks();
  });

  it("checks a learning's evidence: this brand's decisions where the team overruled Vizzy", async () => {
    const a = await overruled(1, COURIER, "b", "Priya Okafor knows them.");
    const b = await overruled(4, LAUNCH as typeof COURIER, "b");
    const ok = await WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [a.id, b.id], db);
    if ("code" in ok) throw new Error("expected evidence");
    expect(ok).toMatchObject({ changed: 2, newestAt: answered(4) });
    expect(ok.namesSomeone("Pick whoever Priya knows.")).toBe(true);
    expect(ok.namesSomeone("Pick what costs less.")).toBe(false);
    const ref = await task("Pick a printer");
    const agreed = await draft(ref, { ...COURIER, question: "Which printer?" });
    await choose(ref, agreed, "a");
    for (const ids of [[a.id, agreed], [a.id, "wt_aaaaaaaaaaaaaaaaaaaa"], [a.id, `aa_${"9".repeat(40)}`]]) expect(await WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, ids, db), ids.join()).toEqual({ code: "evidence" });
    expect(await WORK_DECISION_LOOP.readEvidence(ctx, "work_task", [a.id, b.id], db)).toEqual({ code: "evidence" });
    expect(await WORK_DECISION_LOOP.readEvidence(fernhill, SCOPE, [a.id, b.id], db)).toEqual({ code: "evidence" });
    // A read that fails throws, so the learner tries again instead of remembering a refusal.
    team.names.mockResolvedValueOnce(null);
    await expect(WORK_DECISION_LOOP.readEvidence(ctx, SCOPE, [a.id, b.id], db)).rejects.toThrow("team_names_unread");
  });

  it("says when each of this brand's decisions was answered, and nothing of another's", async () => {
    const a = await overruled(5, COURIER, "b");
    expect(await WORK_DECISION_LOOP.readAt(ctx, [a.id, "not_an_id"], db)).toEqual([{ id: a.id, at: answered(5) }]);
    expect(await WORK_DECISION_LOOP.readAt(fernhill, [a.id], db)).toEqual([]);
  });

  it("pauses by itself: Work edits still learn", async () => {
    await setEditLearningPaused({ ...ctx, role: "admin", userId: "uid_nina" }, WORK_DECISION_LOOP, true, { db, now: new Date(at(9)) });
    const { pause } = await readBrandPointers(ctx, db);
    expect(pause).toEqual({ work_decisions: { at: at(9) } });
    expect((await editLearnedView(ctx, WORK_DECISION_LOOP, { db, now: new Date(at(9)) })).paused).toBe(true);
    expect((await editLearnedView(ctx, WORK_EDIT_LOOP, { db, now: new Date(at(9)) })).paused).toBe(false);
  });

  it("reads as a choice in the learning prompt, with nothing said about what to look for", () => {
    const words = WORK_DECISION_LOOP.words(SCOPE);
    expect(words).toContain("chose another option than the one Vizzy picked");
    expect(words).not.toMatch(/prefer|for example|such as|usually|should|always|never/i);
  });
});

describe("learning from decisions", () => {
  const NOW = new Date(at(10));

  it("offers to go back once the team overrules more of the picks made with it, and Vizzy then picks without it", async () => {
    await overruled(6, COURIER, "b", "It costs less.");
    await overruled(8, LAUNCH as typeof COURIER, "b", "It costs nothing.");
    const answer = JSON.stringify({ learnings: [{ text: "Pick what costs less over what is faster.", pairs: [1, 2] }] });
    await runEditsLearner(ctx, newLearnRun({ deadlineMs: 60_000 }), { db, now: NOW, clock: () => 0, log: vi.fn(), loadTenant: async () => null, loops: [WORK_DECISION_LOOP], synthesize: async () => answer });
    const pick = async () => (await learnedFor(ctx, "vizzy_chat", { scope: SCOPE, by: "vizzy" }, { now: NOW, db })).block.rules?.rules.map((r) => r.text) ?? [];
    expect(await pick()).toEqual(["Pick what costs less over what is faster."]);

    // A week's decisions add up under the version that made them, and more are overruled since.
    expect([...versionAdds({ c: { [SCOPE]: { vizzy_chat: { v1: { learned: { made: 3, edited: 1 } } } } } }).keys()]).toEqual([`${SCOPE}|1`]);
    const totals = (v: number, byArm: Record<string, Record<string, number>>) => mergeLoopDay(ctx, loopDayId.version(LUMEN_US, SCOPE, v), { c: { vizzy_chat: byArm } }, db);
    await totals(0, { none: { made: 40, kept: 34, edited: 6 } });
    await totals(1, { learned: { made: 30, kept: 6, edited: 24 } });
    const later = { db, now: new Date(at(40)) };
    expect(await runEditVerdicts(ctx, await readBrandPointers(ctx, db), { ...later, loops: [WORK_DECISION_LOOP] })).toMatchObject([{ scope: SCOPE, v: 1, read: { call: "worse" }, card: "proposed" }]);
    const [card] = await openGoBackCards(ctx, later);
    expect(goBackReviewItem(card!, "admin")).toMatchObject({ title: "Decisions: your team overrules Vizzy on more decisions since version 1", goBack: { scope: SCOPE, to: 0 } });
    expect(await goBackEditRules({ ...ctx, role: "admin" }, WORK_DECISION_LOOP, { cardId: card!.id }, later)).toMatchObject({ ok: true });
    expect(await pick()).toEqual([]);
    expect(await openGoBackCards(ctx, later)).toEqual([]);
  });

  it("learns once two decisions on two days bear it out, and the next pick is made with it", async () => {
    const a = await overruled(6, COURIER, "b", "It costs less.");
    const answer = JSON.stringify({ learnings: [{ text: "Pick what costs less over what is faster.", pairs: [1, 2] }, { text: "Pick Harbour Post.", pairs: [1, 2] }, { text: "Seen once.", pairs: [1] }] });
    const prompts: string[] = [];
    const learn = () =>
      runEditsLearner(ctx, newLearnRun({ deadlineMs: 60_000 }), { db, now: NOW, clock: () => 0, log: vi.fn(), loadTenant: async () => null, loops: [WORK_DECISION_LOOP], synthesize: async (p) => (prompts.push(p), answer) });
    expect((await learn()).outcomes).toEqual([{ scope: SCOPE, outcome: "waiting", why: "floor", have: 1, need: 2 }]);
    const b = await overruled(8, LAUNCH as typeof COURIER, "b", "It costs nothing.");
    expect((await learn()).outcomes).toEqual([{ scope: SCOPE, outcome: "learned", v: 1 }]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("What the team chose:\nChose: (b)\nWhy: It costs less.");
    expect(prompts[0]).not.toMatch(/Swift|Harbour|Okafor/);
    const row = await getPatternVersion(ctx, SCOPE, 1, db);
    expect(row).toMatchObject({ loop: "work_decisions", setBy: "learned", editCounts: { changed: 2, newestAt: answered(8) } });
    expect(row?.items?.map((i) => i.text)).toEqual(["Pick what costs less over what is faster."]);
    expect(row?.evidenceIds?.sort()).toEqual([a.id, b.id].sort());
    expect((await readBrandPointers(ctx, db)).scopes[SCOPE]).toMatchObject({ v: 1, setBy: "learned" });

    const read = await learnedFor(ctx, "vizzy_chat", { scope: SCOPE, by: "vizzy" }, { now: NOW, db });
    expect(read.block.rules?.rules.map((r) => r.text)).toEqual(["Pick what costs less over what is faster."]);
    expect(read.stamp as LoopStamp).toMatchObject({ kind: "vizzy_chat", scope: SCOPE, v: 1, arm: "learned", by: "vizzy" });
    // Off, a decision is stamped as before, and a task's words are none of its business.
    vi.stubEnv("WORK_DECISION_LEARNING_ENABLED", "");
    expect((await learnedFor(ctx, "vizzy_chat", { scope: SCOPE, by: "vizzy" }, { now: NOW, db })).stamp).toMatchObject({ scope: SCOPE, v: 0, arm: "none" });
    expect((await agentSuggestWorkTask(ctx, { tool: "suggest_work_task", title: "Ask for a quote" }, w.deps)).status).toBe(200);
  });
});
