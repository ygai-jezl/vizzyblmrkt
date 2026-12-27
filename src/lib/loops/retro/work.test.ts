import { beforeEach, describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { AgentAction } from "@/lib/types/agentAction";
import { aStoredTask, LUMEN_EU, LUMEN_US, NINA, ORG, SAM } from "@/lib/work/testing/fixtures";
import { shipPath } from "@/lib/work/shipPath/path";
import type { ShipPath } from "@/lib/work/shipPath/types";
import { notesApp } from "@/lib/work/testing/shipPath";
import { PLAN_APPROVAL_OPTIONS, PLAN_APPROVAL_QUESTION, WorkLogRowSchema, type WorkLogRow, type WorkRead, type WorkTask } from "@/lib/work/types";
import { retroActionId } from "./pick";
import { RETRO_KEY, RetroRefSchema, RetroWhoSchema, type RetroSignal } from "./types";
import { whoOf, workSignals, type WorkWeekInput } from "./work";

/**
 * The weekly retro's Work signals (learning loops step 6). Made up: Lumen's Work, its brands Lumen
 * (US, the home) and Lumen Europe; Nina and Sam on its team.
 */

const WEEK = { from: "2027-05-03T00:00:00.000Z", to: "2027-05-10T00:00:00.000Z" };
const NOW = new Date("2027-05-11T08:00:00.000Z");
let n = 0;
const id = (prefix: string, len: number, alphabet = "abcdefghijklmnopqrstuvwxyz234567") => `${prefix}${String(++n).padStart(4, "a").replace(/\d/g, (d) => alphabet[Number(d)]!)}${"a".repeat(len - 4)}`;
const logId = () => id("wl_", 24, "abcdef0123");
const tid = () => id("wt_", 20);

function task(ref: number, over: Partial<WorkTask> = {}): WorkTask {
  return aStoredTask({ id: tid(), ref, title: `Task ${ref}`, ...over });
}

const base = (at: string, region: "us" | "eu" = "us") => ({
  id: logId(),
  organisationId: ORG,
  brandId: region === "us" ? LUMEN_US : LUMEN_EU,
  region,
  day: at.slice(0, 10),
  at,
  source: { who: { kind: "person" as const, id: NINA }, tool: "work_page", session: null },
});

function readRow(t: WorkTask, read: WorkRead, at = "2027-05-06T10:00:00.000Z"): WorkLogRow {
  return WorkLogRowSchema.parse({
    ...base(at, t.region as "us" | "eu"),
    kind: "check",
    taskId: t.id,
    check: { action: "read", kind: "date", at: "2027-05-06T08:00:00.000Z", next: null, measureKind: "used", which: "first", counted: null, read },
  });
}

function decisionRow(over: Record<string, unknown>, at = "2027-05-05T10:00:00.000Z", taskId = tid()): WorkLogRow {
  return WorkLogRowSchema.parse({
    ...base(at),
    kind: "decision",
    taskId,
    decision: {
      question: "Which stage first?",
      options: [
        { id: "a", label: "Market" },
        { id: "b", label: "Build" },
      ],
      recommended: { option: "a", by: { kind: "vizzy" }, reason: "More sign ups." },
      chosen: { option: "a", by: NINA },
      agreed: true,
      why: null,
      replaces: null,
      plan: null,
      ...over,
    },
  });
}

const input = (over: Partial<WorkWeekInput> = {}): WorkWeekInput => ({
  homeRegion: "us",
  homeBrandId: LUMEN_US,
  orgName: "Lumen",
  rows: [],
  tasks: new Map(),
  brandNames: new Map([
    [LUMEN_US, "Lumen"],
    [LUMEN_EU, "Lumen Europe"],
  ]),
  checks: [],
  suggestions: [],
  sessions: null,
  window: WEEK,
  now: NOW,
  ...over,
});

const tasksOf = (...ts: WorkTask[]) => new Map(ts.map((t) => [t.id, t]));
const of = (signals: RetroSignal[], name: string) => signals.filter((s) => s.signal === name);
function storable(signals: RetroSignal[]) {
  for (const s of signals) {
    expect(RETRO_KEY.test(s.key), s.key).toBe(true);
    for (const r of s.refs) expect(RetroRefSchema.safeParse(r).success).toBe(true);
    for (const w of s.who) expect(RetroWhoSchema.safeParse(w).success).toBe(true);
    expect(s.words.length).toBeLessThanOrEqual(280);
    expect([...dashesIn(s.words), ...aiTellsIn(s.words)], s.words).toEqual([]);
  }
}

describe("a Worse read", () => {
  it("is a read_worse card signal on a task in the home brand's region, with the reader by id", () => {
    const t = task(104, { title: "Shorter first questions in onboarding" });
    const row = readRow(t, "worse");
    const [s] = of(workSignals(input({ rows: [row], tasks: tasksOf(t) })), "read_worse");
    expect(s).toMatchObject({
      family: "work",
      key: `read_worse:${t.id}`,
      fires: true,
      value: 1,
      words: "Follow up #104 Shorter first questions in onboarding: read Worse on 6 May.",
      who: [{ kind: "person", id: NINA }],
      refs: [
        { kind: "work_task", ref: t.id },
        { kind: "work_log", ref: row.id },
      ],
    });
  });

  it("in another region is listed by ref and region, never with its title, never a card", () => {
    const eu = task(88, { region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU, title: "Secret European title" });
    const signals = workSignals(input({ rows: [readRow(eu, "worse", "2027-05-05T10:00:00.000Z")], tasks: tasksOf(eu) }));
    expect(of(signals, "read_worse")).toEqual([]);
    const [line] = of(signals, "worse_elsewhere");
    expect(line).toMatchObject({ fires: false, words: "#88, in Europe, read Worse on 5 May. Open it in Lumen Europe to follow it up." });
    expect(JSON.stringify(signals)).not.toContain("Secret European title");
  });

  it("on a task from the retro's own follow up of a Worse read is listed, never suggested again", () => {
    const original = tid();
    // Round 1 of the follow up of the original's Worse read, in the home brand: the card's id is its key's.
    const t = task(126, { origin: { kind: "suggestion", agent: "retro", agentActionId: retroActionId(LUMEN_US, `read_worse:${original}`, 1), evidence: [{ kind: "work_task", ref: original }], by: NINA } });
    const [s] = of(workSignals(input({ rows: [readRow(t, "worse")], tasks: tasksOf(t) })), "read_worse");
    expect(s).toMatchObject({ fires: false, words: "#126 Task 126 read Worse on 6 May. It came from the weekly retro, which follows it up." });
  });

  it("on a task from any other retro card is a follow up card like any other", () => {
    // A learning stall's card: its task keeps no work_task evidence.
    const stall = task(131, { title: "Turn on Edit mode learning for Pro", origin: { kind: "suggestion", agent: "retro", agentActionId: retroActionId(LUMEN_US, "plan_stall:edit_mode:pro:signalled", 0), evidence: [], by: NINA } });
    // A task held off's card names the original as evidence too, but under its own key.
    const original = tid();
    const held = task(132, { origin: { kind: "suggestion", agent: "retro", agentActionId: retroActionId(LUMEN_US, `held_off:${original}`, 0), evidence: [{ kind: "work_task", ref: original }], by: NINA } });
    const signals = of(workSignals(input({ rows: [readRow(stall, "worse"), readRow(held, "worse")], tasks: tasksOf(stall, held) })), "read_worse");
    expect(signals.map((s) => [s.key, s.fires, s.words])).toEqual([
      [`read_worse:${stall.id}`, true, "Follow up #131 Turn on Edit mode learning for Pro: read Worse on 6 May."],
      [`read_worse:${held.id}`, true, "Follow up #132 Task 132: read Worse on 6 May."],
    ]);
  });

  it("is passed over when its task wasn't read, and counts every Worse read as the kind's number", () => {
    const a = task(1);
    const b = task(2);
    const signals = workSignals(input({ rows: [readRow(a, "worse"), readRow(b, "worse")], tasks: tasksOf(a) }));
    expect(of(signals, "read_worse").map((s) => [s.key, s.value])).toEqual([[`read_worse:${a.id}`, 2]]);
  });
});

describe("the week's other Work lines", () => {
  it("lists wins and the week's reads, with how many were in another region", () => {
    const a = task(112, { title: "Turn on image versions on Pro" });
    const eu = task(90, { region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU });
    const rows = [readRow(a, "better", "2027-05-04T10:00:00.000Z"), readRow(eu, "worse"), readRow(task(3), "same"), readRow(task(4), "too_soon"), readRow(task(5), "too_soon"), readRow(task(6), "worse")];
    const signals = workSignals(input({ rows, tasks: tasksOf(a, eu) }));
    expect(of(signals, "win")[0]!.words).toBe("Win: #112 Turn on image versions on Pro read Better on 4 May.");
    expect(of(signals, "reads")[0]!.words).toBe("Reads this week: Better 1, Same 1, Worse 2 (1 in Europe), Too soon to tell 2.");
    storable(signals);
  });

  it("lists checks unread more than 7 days after they came due, oldest first", () => {
    const due = (ref: number, at: string) => task(ref, { measure: { kind: "used", purpose: "onboarding" } as never, status: "done", check: { kind: "date", at, taskId: null, note: "", setBy: "measure", setAt: at, which: "first" } as never });
    const checks = [due(95, "2027-05-02T00:00:00.000Z"), due(90, "2027-04-20T00:00:00.000Z"), due(99, "2027-05-05T00:00:00.000Z"), task(7)];
    const [s] = of(workSignals(input({ checks })), "checks_unread");
    expect(s).toMatchObject({ value: 2, words: "2 checks are still unread more than 7 days after they came due: #90 and #95." });
  });

  it("counts decisions, where the recommended pick was overruled and by whose recommendation, once each", () => {
    const first = decisionRow({ chosen: { option: "b", by: NINA }, agreed: false });
    const changed = decisionRow({ chosen: { option: "a", by: NINA }, agreed: true, replaces: first.id }, "2027-05-05T11:00:00.000Z");
    const rows = [
      first,
      changed,
      decisionRow({ chosen: { option: "b", by: SAM }, agreed: false }),
      decisionRow({ recommended: { option: "a", by: { kind: "coding_agent" }, reason: "Smaller." }, chosen: { option: "b", by: NINA }, agreed: false }),
      decisionRow({}),
    ];
    const [s] = of(workSignals(input({ rows })), "decision_overruled");
    expect(s!.words).toBe("Decisions: 4 recorded. The recommended pick was overruled in 2: Vizzy's 1 and a coding agent's 1.");
    expect(s!.who).toEqual([
      { kind: "person", id: SAM },
      { kind: "person", id: NINA },
    ]);
  });

  it("counts plans approved and sent back with Change it", () => {
    const plan = (option: "a" | "b") =>
      decisionRow({ question: PLAN_APPROVAL_QUESTION, options: [...PLAN_APPROVAL_OPTIONS], recommended: null, chosen: { option, by: NINA }, agreed: null, plan: { url: "https://docs.example.com/plan", version: "v1" } });
    const [s] = of(workSignals(input({ rows: [plan("a"), plan("a"), plan("b")] })), "plan_sent_back");
    expect(s).toMatchObject({ value: 1, words: "Plans: 2 approved and 1 sent back with Change it." });
  });

  it("says what became of the week's task suggestions from Vizzy and coding agents", () => {
    const a = (over: Partial<AgentAction>) => ({ agent: "vizzy", state: "proposed", createdAt: "2027-05-04T00:00:00.000Z", result: null, declined: null, ...over }) as AgentAction;
    const suggestions = [
      a({ state: "acted", result: { edited: ["title"] } }),
      a({ state: "acted", result: { edited: [] } }),
      a({ state: "acted" }),
      a({ state: "declined", declined: { reason: "dismissed", why: "not_now" } }),
      a({ state: "declined", declined: { reason: "dismissed", why: "not_now" } }),
      a({}),
      a({ agent: "coding_agent", state: "acted" }),
      a({ agent: "coding_agent", state: "acted" }),
      a({ agent: "coding_agent" }),
      a({ createdAt: "2027-04-20T00:00:00.000Z" }),
    ];
    const [s] = of(workSignals(input({ suggestions })), "task_suggestions");
    expect(s!.words).toBe("Task suggestions at Lumen: Vizzy 6 made, 3 added (1 edited first), 2 dismissed (Not now 2), 1 waiting; coding agents 3 made, 2 added, 1 waiting.");
  });

  it("counts coding sessions, and says nothing with none", () => {
    expect(of(workSignals(input({ sessions: { started: 14, unlinked: 3 } })), "sessions")[0]!.words).toBe("Coding sessions: 14 started this week; 3 not linked to a task.");
    expect(of(workSignals(input({ sessions: { started: 0, unlinked: 0 } })), "sessions")).toEqual([]);
    expect(of(workSignals(input({ sessions: null })), "sessions")).toEqual([]);
  });

  it("keeps a writer as an id, and the system as nobody", () => {
    expect(whoOf({ kind: "person", id: NINA })).toEqual({ kind: "person", id: NINA });
    expect(whoOf({ kind: "vizzy", id: null })).toEqual({ kind: "vizzy", id: null });
    expect(whoOf({ kind: "coding_agent", id: "wk_abc" })).toEqual({ kind: "coding_agent", id: "wk_abc" });
    expect(whoOf({ kind: "system", id: null })).toBeNull();
  });
});

describe("the lines from Work's signals (WORK_SIGNALS_ENABLED)", () => {
  // Every merge is logged the moment it happened, unless `at` says when the lane saw it.
  const merges: WorkLogRow[] = [];
  beforeEach(() => void merges.splice(0));
  const pr = (title: string | null, mergedAt: string | null, at = mergedAt) => ({ title, mergedAt, at });
  let n = 0;
  const shipped = (ref: number, ...prs: Array<ReturnType<typeof pr>>) => {
    const keyed = prs.map((p) => ({ ...p, number: ++n, key: `pr:github:acme/yougrow#${n}` }));
    const t = task(ref, { delivery: { prs: keyed } as unknown as WorkTask["delivery"] });
    for (const p of keyed)
      if (p.at && p.at >= WEEK.from && p.at < WEEK.to) merges.push({ kind: "delivery", moment: "merged", taskId: t.id, at: p.at, detail: { pr: { provider: "github", repo: "Acme/yougrow", number: p.number } } } as unknown as WorkLogRow);
    return t;
  };
  const fixes = (...ts: WorkTask[]) => of(workSignals(input({ rows: merges, tasks: tasksOf(...ts), signals: { drafts: [] } })), "fix_after_merge");

  it("names tasks whose fix merged this week within 3 days of the change before it", () => {
    const signals = fixes(
      shipped(55, pr("feat(work): export notes", "2027-05-04T09:00:00.000Z"), pr("fix(work): export an empty note", "2027-05-06T09:00:00.000Z")),
      shipped(57, pr("Add images", "2027-05-01T10:00:00.000Z"), pr("fix: image size", "2027-05-04T09:00:00.000Z")),
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ value: 2, fires: false, words: "Fixes after a merge: 2 tasks had a fix merged within 3 days of the change it fixes: #55 and #57." });
    storable(signals);
  });

  it("counts a fix merged just before the week and logged in it, once", () => {
    const before = new Date(Date.parse(WEEK.from) - 3_600_000).toISOString();
    const early = new Date(Date.parse(WEEK.from) - 90_000_000).toISOString();
    const after = new Date(Date.parse(WEEK.to) + 3_600_000).toISOString();
    const last = new Date(Date.parse(WEEK.to) - 3_600_000).toISOString();
    expect(fixes(shipped(58, pr("Add tags", early), pr("fix: tag order", before, WEEK.from)))[0]).toMatchObject({ value: 1 });
    // Merged in the week and logged after it: the next week's.
    merges.splice(0);
    expect(fixes(shipped(59, pr("Add tags", early), pr("fix: tag order", last, after)))).toEqual([]);
  });

  it("leaves out a fix too late, before the change, on its own, not merged, or outside the week", () => {
    expect(
      fixes(
        shipped(1, pr("Add images", "2027-04-30T08:00:00.000Z"), pr("fix: image size", "2027-05-04T09:00:00.000Z")),
        shipped(2, pr("fix: image size", "2027-05-04T09:00:00.000Z"), pr("Add images", "2027-05-05T09:00:00.000Z")),
        shipped(3, pr("fix: image size", "2027-05-04T09:00:00.000Z"), pr("fix: image size again", "2027-05-05T09:00:00.000Z")),
        shipped(4, pr("Add images", "2027-05-04T09:00:00.000Z"), pr("fix: image size", null)),
        shipped(5, pr("Add images", "2027-05-01T09:00:00.000Z"), pr("fix: image size", "2027-05-02T09:00:00.000Z")),
        task(6),
      ),
    ).toEqual([]);
  });

  it("names the tasks whose drafted decisions have waited more than 3 days", () => {
    const [a, b] = [tid(), tid()];
    const drafts = [
      { taskId: b, ref: 60, at: "2027-05-06T08:00:00.000Z" },
      { taskId: a, ref: 55, at: "2027-05-05T08:00:00.000Z" },
      { taskId: a, ref: 55, at: "2027-05-05T09:00:00.000Z" },
      { taskId: tid(), ref: 61, at: "2027-05-10T08:00:00.000Z" },
    ];
    const signals = of(workSignals(input({ signals: { drafts } })), "decisions_waiting");
    expect(signals[0]).toMatchObject({ value: 3, words: "Decisions waiting: 3 drafted by coding agents have waited more than 3 days in Review, on #55 and #60." });
    storable(signals);
    expect(of(workSignals(input({ signals: { drafts: drafts.slice(0, 1) } })), "decisions_waiting")[0]!.words).toBe("Decisions waiting: 1 drafted by coding agents has waited more than 3 days in Review, on #60.");
  });

  it("makes neither with the switch off, or when the drafts weren't read", () => {
    const t = shipped(55, pr("Add images", "2027-05-04T09:00:00.000Z"), pr("fix: image size", "2027-05-05T09:00:00.000Z"));
    const names = workSignals(input({ rows: merges, tasks: tasksOf(t) })).map((s) => s.signal);
    expect(names).not.toContain("fix_after_merge");
    expect(of(workSignals(input({ signals: { drafts: null } })), "decisions_waiting")).toEqual([]);
  });
});

describe("how this copy's own code ships (WORK_SHIP_PATH_ENABLED)", () => {
  const path = shipPath(notesApp().tasks)!;
  const line = (ships: ShipPath | null) => of(workSignals(input({ ships })), "merge_to_users");

  it("says the middle time from a merge to its users, and how many of its steps people take", () => {
    const signals = line(path);
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ family: "work", value: 3, fires: false, words: "From merge to users: median 2 hours, people take 3 of 6 steps." });
    storable(signals);
  });

  it("says how far it goes when Work can't see it reach users, and gives no time it doesn't know", () => {
    expect(line({ ...path, toEnd: { hours: 26, tasks: 5, branch: "main" } })[0]!.words).toBe("From merge to main: median 26 hours, people take 3 of 6 steps.");
    expect(line({ ...path, steps: path.steps.slice(0, 1), toEnd: null })[0]).toMatchObject({ value: 0, words: "How this copy's code ships: people take 0 of 1 step." });
  });

  it("makes no line with the switch off, or before a path is learned", () => {
    expect(line(null)).toEqual([]);
    expect(of(workSignals(input()), "merge_to_users")).toEqual([]);
  });
});
