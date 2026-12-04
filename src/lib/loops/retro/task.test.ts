import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { checkMeasure } from "@/lib/work/validate";
import { MeasureSchema, type Measure } from "@/lib/work/types";
import type { LoopsWeekRows } from "../loopsSection";
import { ROW_KINDS } from "../stages";
import { learningSignals } from "./learning";
import { retroScope } from "./scope";
import { buildCard, noFleetNumbers, retroProposal, retroTask, wasOf, type RetroCardFacts, type RetroTaskInput } from "./task";
import { RetroProposalSchema, type RetroRef, type RetroSignal } from "./types";

/**
 * The weekly retro's one task builder (learning loops step 6): the type and the second net that
 * keep counts across brands off a task, the floor of 10, the measures and the words. Made up: a copy
 * of 48 organisations run by Acme from acme/app, Edit mode on Pro stuck at Signalled.
 */

const W = "2027-W18";
const W0 = "2027-W17";
const ENDS = "2027-05-09";
const TASK = "wt_aaaaaaaaaaaaaaaaaaab";
const LOG = "wl_0123456789abcdef01234567";

const orgsRow = () => ({ orgs: 48, p: { free: 31, pro: 13, ultra: 4 }, visited: 52, reported: 52, listed: 52 });
function editMode(stuck: number) {
  return {
    orgs: 20,
    week: { orgs: 20 },
    st: { stamped: { all: stuck + 4, p: { pro: stuck, ultra: 4 } }, signalled: { all: stuck + 4, p: { pro: stuck, ultra: 4 } }, learning: { all: 4, p: { ultra: 4 } } },
    stuck: { signalled: { all: stuck, p: { pro: stuck }, why: { pro: { plan: stuck } } } },
    refused: { error: stuck },
  };
}
const week = (w: string, rows: Record<string, unknown>): LoopsWeekRows => ({ week: w, orgs: orgsRow(), rows: new Map(ROW_KINDS.map((r) => [r, rows[r]])) });

/** The learning signals of a week where Edit mode on Pro is stuck (and failing) in `n` organisations. */
function learning(n: number): RetroSignal[] {
  return learningSignals([week(W, { edit_mode: editMode(n) }), week(W0, { edit_mode: editMode(n) })]).signals;
}
const one = (signals: RetroSignal[], name: string) => signals.find((s) => s.signal === name && s.fires)!;

const house = (text: string) => [...dashesIn(text), ...aiTellsIn(text)];
const built = (i: Partial<RetroTaskInput> & { facts: RetroCardFacts }) => retroTask({ week: W, weekEnds: ENDS, deliveryOn: false, refs: [], ...i });
const textOf = (t: ReturnType<typeof retroTask>) => [t.task.title, t.task.description, t.measureWords, t.task.from, t.task.why].join("\n");

const usedOnboarding: Measure = MeasureSchema.parse({ kind: "used", counts: { purpose: "onboarding" }, look: { days: 14 }, setBy: "uid_nina", setAt: "2027-04-01T09:00:00.000Z", proposed: null, then: null });

const ALL_FACTS: RetroCardFacts[] = [
  { signal: "read_worse", task: { id: TASK, ref: 104, title: "Shorter first questions in onboarding", brandId: "ten_acme", region: "us" }, day: "2027-05-06", measure: usedOnboarding },
  { signal: "held_off", task: { id: TASK, ref: 118, title: "Export orders as CSV", brandId: null, region: "us" }, how: "switch", since: "2027-04-19T10:00:00.000Z", switches: ["EXPORT_CSV_ENABLED"] },
  { signal: "held_off", task: { id: TASK, ref: 118, title: "Export orders as CSV", brandId: null, region: "us" }, how: "not_here", since: "2027-04-19T10:00:00.000Z", switches: [] },
  { signal: "plan_stall", kind: "edit_mode", plan: "pro", step: "signalled", few: true },
  { signal: "plan_stall", kind: "edit_mode", plan: "pro", step: "signalled", few: false },
  { signal: "learner_failing", kind: "image_style", few: true },
  { signal: "learner_failing", kind: "image_style", few: false },
  { signal: "stamps_lost", kind: "image_style" },
  { signal: "lane_behind" },
  { signal: "checks_failing", name: "unit tests", branch: "main", prs: [512, 517, 520], merges: 3 },
];

afterEach(() => vi.restoreAllMocks());

describe("the input type", () => {
  it("has no field for a count across brands, only kinds, plans, steps, refs and the home organisation's own merges", () => {
    type Keys<T> = T extends unknown ? keyof T : never;
    expectTypeOf<Keys<RetroCardFacts>>().toEqualTypeOf<"signal" | "task" | "day" | "measure" | "how" | "since" | "switches" | "kind" | "plan" | "step" | "few" | "name" | "branch" | "prs" | "merges">();
    expectTypeOf<keyof RetroTaskInput>().toEqualTypeOf<"facts" | "week" | "weekEnds" | "deliveryOn" | "firedBefore" | "originalRefused" | "refs">();
  });
});

describe("the readers' facts", () => {
  it("come only with a card signal that fires, and hold whether a cell was under 10, never its count", () => {
    for (const n of [8, 14]) {
      for (const s of learning(n)) {
        if (!s.card) continue;
        expect(s.fires, s.key).toBe(true);
        expect(s.card.signal, s.key).toBe(s.signal);
        if ("few" in s.card) expect(s.card.few, s.key).toBe(n < 10);
        expect(Object.values(s.card).filter((v) => typeof v === "number"), s.key).toEqual([]);
      }
      expect(learning(n).filter((s) => !s.fires).every((s) => s.card === undefined)).toBe(true);
    }
  });
});

describe("the sentinel count", () => {
  it("never reaches a task: 7919 organisations stuck and failing give cards with no 7919 anywhere", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const signals = learning(7919);
    for (const name of ["plan_stall", "learner_failing"]) {
      const s = one(signals, name);
      expect(s.cells.some((c) => c.n === 7919), name).toBe(true);
      const card = buildCard(s, { week: W, weekEnds: ENDS, deliveryOn: true });
      expect(card.ok, name).toBe(true);
      if (!card.ok) continue;
      expect(JSON.stringify(card.task), name).not.toContain("7919");
      expect(noFleetNumbers(card.task, s), name).toEqual([]);
      // Only the operators' evidence keeps it, as 10 or more: the card's own number.
      expect(card.proposal.was, name).toEqual({ n: 7919 });
    }
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("trips the net when it reaches a count phrase, and refs, dates and rule constants equal to a count never do", () => {
    const task = (description: string) => ({ task: { ...built({ facts: ALL_FACTS[8]! }).task, description }, measureWords: "" });
    const cells = (n: number) => ({ cells: [{ id: `fh:edit_mode:${W}`, cell: "stuck.signalled.p.pro", n }] });
    expect(noFleetNumbers(task("7919 organisations are stuck."), cells(7919))).toEqual([7919]);
    expect(noFleetNumbers(task("Stuck in 7,919 brands."), cells(7919))).toEqual([7919]);
    expect(noFleetNumbers(task("7919 of the 8000 that reached it."), cells(7919))).toEqual([7919]);
    expect(noFleetNumbers(task("14 of 31 organisations."), cells(14))).toEqual([14]);
    expect(noFleetNumbers(task("Follow up #14, done 14 May, read 14 days after it's done, at 14:00, version 1.14."), cells(14))).toEqual([]);
    expect(noFleetNumbers(task("28 days after it's done."), cells(28))).toEqual([]);
    // Another number in a count phrase isn't this signal's: the net looks only for its own counts.
    expect(noFleetNumbers(task("3 organisations"), cells(14))).toEqual([]);
    // A signal from no cell (the home organisation's own counts) has nothing to look for.
    expect(noFleetNumbers(task("3 merges of 31"), { cells: [] })).toEqual([]);
  });

  it("holds a card back that would carry one, and logs only its signal", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // A check's name is data: here it would carry the cell's count into the title.
    const s: RetroSignal = {
      signal: "checks_failing",
      family: "repo",
      key: "checks_failing:0123456789abcdef",
      words: "x",
      refs: [],
      who: [],
      value: 3,
      cells: [{ id: `fh:edit_mode:${W}`, cell: "stuck.signalled.p.pro", n: 7919 }],
      fires: true,
      card: { signal: "checks_failing", name: "7919 organisations", branch: "main", prs: [1, 2, 3], merges: 3 },
    };
    expect(buildCard(s, { week: W, weekEnds: ENDS, deliveryOn: false })).toEqual({ ok: false, why: "fleet_numbers" });
    expect(warn).toHaveBeenCalledWith("[loops] retro card held: checks_failing");
    // A signal with no facts never becomes a card.
    expect(buildCard({ ...s, card: undefined }, { week: W, weekEnds: ENDS, deliveryOn: false })).toEqual({ ok: false, why: "no_facts" });
  });
});

describe("the floor of 10", () => {
  it("at 8 organisations names neither the kind nor the plan on the task, and keeps them in the evidence", () => {
    const signals = learning(8);
    for (const name of ["plan_stall", "learner_failing"]) {
      const s = one(signals, name);
      const card = buildCard(s, { week: W, weekEnds: ENDS, deliveryOn: true });
      if (!card.ok) throw new Error(name);
      const text = textOf(card.task);
      expect(text, name).not.toMatch(/Edit mode|Pro\b|\b8\b/);
      expect(card.task.task.title).toMatch(/in the Loops section$/);
      expect(card.task.task.description).toMatch(/^To read the check: the (learning stall|failing learning) the Loops section shows, which only the people who run this copy see\.$/);
      // The evidence is the operators': floored, kind and plan named.
      expect(card.proposal.was).toBe("fewer_than_10");
      expect(card.proposal.why).toMatch(/Edit mode/);
      expect(card.proposal.why).toMatch(/fewer than 10 organisations/i);
      expect(card.proposal.why).not.toMatch(/\b8\b/);
      expect(JSON.stringify({ ...card, proposal: { ...card.proposal, why: "" } })).not.toMatch(/\b8\b/);
    }
  });

  it("at 14 organisations names them, still with no count on the task", () => {
    const signals = learning(14);
    const stall = buildCard(one(signals, "plan_stall"), { week: W, weekEnds: ENDS, deliveryOn: false });
    const failing = buildCard(one(signals, "learner_failing"), { week: W, weekEnds: ENDS, deliveryOn: false });
    if (!stall.ok || !failing.ok) throw new Error("cards");
    expect(stall.task.task.title).toBe("Edit mode learning is stuck on Pro");
    expect(stall.task.task.description).toBe(
      "Edit mode learning on Pro is stuck at Signalled: organisations that reach it don't move on. To read the check: organisations stuck at Signalled for Edit mode on Pro, which the weekly retro counts.",
    );
    expect(failing.task.task.title).toBe("Edit mode learning keeps failing");
    for (const c of [stall, failing]) {
      // "14 days" is a rule constant, not the count: the net never trips on it.
      expect(textOf(c.task).replace(/14 days/g, "")).not.toMatch(/\b14\b/);
      expect(noFleetNumbers(c.task, one(signals, c.proposal.signal))).toEqual([]);
      expect(c.proposal.was).toEqual({ n: 14 });
    }
  });
});

describe("every card's task", () => {
  it("is a task Work keeps, in house style, from the weekly retro, ending with what to read the check on", () => {
    for (const facts of ALL_FACTS) {
      const t = built({ facts, deliveryOn: true, firedBefore: 1 });
      expect(t.task.from).toBe("from the weekly retro of 3 May");
      expect(t.task.why).toBe("");
      expect(t.task.description).toMatch(/To read the check: [^:]+\.$/);
      expect(house(textOf(t)), facts.signal).toEqual([]);
    }
  });

  it("passes Work's own measure check for an operator, as the retro's scope", async () => {
    const scope = retroScope({ organisationId: "org_ten_acme", brandId: "ten_acme" }, { name: "Acme", brandIds: ["ten_acme"] }, [{ id: "ten_acme", name: "Acme", region: "us", timeZone: "Europe/London", suspended: false }])!;
    for (const facts of ALL_FACTS) {
      const t = built({ facts });
      const m = await checkMeasure(scope, t.task.measure, { title: t.task.title, description: t.task.description, stage: null, brandId: null, ideaId: null, typedLinks: [], brand: scope.session, current: null, proposed: { ...t.task.proposed!, by: "retro" } }, {}, new Date("2027-05-11T08:00:00.000Z"));
      expect(m.ok, facts.signal).toBe(true);
      if (m.ok) expect(m.measure?.proposed?.by).toBe("retro");
    }
  });

  it("says after it's done, adds the line about linking a pull request with delivery on, and counts a check from its pull request's merge", () => {
    const stall = ALL_FACTS[3]!;
    expect(built({ facts: stall }).measureWords).toBe("Runs better, 28 days after it's done. The weekly retro counts the organisations stuck.");
    expect(built({ facts: stall, deliveryOn: true }).measureWords).toBe(
      "Runs better, 28 days after it's done. The weekly retro counts the organisations stuck. Once a pull request from this copy's repo is linked, Work counts from when it's on for users.",
    );
    const checks = built({ facts: ALL_FACTS[9]!, deliveryOn: true });
    expect(checks.measureWords).toBe("Runs better, 28 days after it's done. The weekly retro counts merges whose unit tests check failed, from when this task's pull request merges.");
    expect(checks.task.measure).toEqual({ kind: "runs_better", what: "errors", look: { days: 28 } });
    expect(built({ facts: ALL_FACTS[1]! }).task.measure).toEqual({ kind: "done" });
    expect(built({ facts: ALL_FACTS[1]! }).measureWords).toBe("Done is the win. The weekly retro follows whether #118 is on for users or dropped.");
  });

  it("follows a Worse read up with the original's first measure in its brand, or Done is the win when Work refuses it", () => {
    const facts = ALL_FACTS[0] as Extract<RetroCardFacts, { signal: "read_worse" }>;
    const t = built({ facts, deliveryOn: true });
    expect(t.task.title).toBe("Follow up #104 Shorter first questions in onboarding: read Worse on 6 May");
    expect(t.task.brandId).toBe("ten_acme");
    expect(t.task.measure).toEqual({ kind: "used", counts: { purpose: "onboarding" }, look: { days: 14 } });
    expect(t.task.description).toBe("#104 read Worse on 6 May, so this follows it up. To read the check: uses of Getting to know you, the same measure #104 had.");
    expect(t.measureWords).toMatch(/^Used: .*14 days after it's done\. Once a pull request from this copy's repo is linked, Work counts from when it's on for users\.$/);
    const refused = built({ facts, originalRefused: true });
    expect(refused.task.measure).toEqual({ kind: "done" });
    expect(refused.measureWords).toBe("Done is the win. The original's measure can't be counted for this task, so Done is the win.");
    expect(built({ facts: { ...facts, measure: null } }).task.measure).toEqual({ kind: "done" });
  });

  it("puts a repo card's evidence in its description with the branch and no repo name, and climbs the ladder", () => {
    const facts = ALL_FACTS[9] as Extract<RetroCardFacts, { signal: "checks_failing" }>;
    const rung = (firedBefore: number) => built({ facts, firedBefore });
    expect(rung(0).task.description).toMatch(/^Write down what went wrong and why, where your team keeps notes\. The unit tests check failed on the merge commits of #512, #517 and #520, merged into main in the 2 weeks to 9 May\. The first time in 8 weeks\./);
    expect(rung(1).task.description).toMatch(/^Add a line to AGENTS\.md or a step to a skill\. .* The second time in 8 weeks\./);
    expect(rung(2).task.description).toMatch(/^Add a test, lint rule, hook or doctor check\. .* The third time in 8 weeks\./);
    expect([rung(0).rung, rung(1).rung, rung(5).rung]).toEqual([1, 2, 3]);
    expect(rung(1).task.description).not.toContain("acme/app");
    expect(rung(1).task.title).toBe("The unit tests check keeps failing after merges to main");
    const odd = built({ facts: { ...facts, name: "build \u2014 node" } });
    expect(odd.task.title).toBe("A check keeps failing after merges to main");
    expect(odd.task.description).toContain('The check "build \u2014 node" failed');
    expect(built({ facts: { ...facts, merges: 8, prs: [1, 2, 3, 4, 5] } }).task.description).toContain("#1, #2, #3, #4 and #5 and more");
  });

  it("lets only task, log and pull request refs reach the task, and keeps every ref on the action", () => {
    const refs: RetroRef[] = [
      { kind: "work_task", ref: TASK },
      { kind: "work_log", ref: LOG },
      { kind: "repo_pull", ref: "github:512" },
      { kind: "fleet_cell", ref: `fh:edit_mode:${W}|stuck.signalled.p.pro` },
      { kind: "loop_line", ref: "edit_mode" },
    ];
    const t = built({ facts: ALL_FACTS[3]!, refs });
    expect(t.evidence.map((r) => r.kind)).toEqual(["work_task", "work_log", "repo_pull"]);
    expect(t.signals.map((r) => r.kind)).toEqual(["work_task", "work_log", "repo_pull", "fleet_cell", "loop_line"]);
  });
});

describe("the card's proposal", () => {
  it("keeps the number it began at floored, its family and intent, and people as ids", () => {
    expect(wasOf({ signal: "plan_stall", value: 9 })).toBe("fewer_than_10");
    expect(wasOf({ signal: "plan_stall", value: 10 })).toEqual({ n: 10 });
    expect(wasOf({ signal: "stamps_lost", value: 0.123456 })).toEqual({ share: 0.1235 });
    expect(wasOf({ signal: "lane_behind", value: 0.3 })).toBeNull();
    expect(wasOf({ signal: "checks_failing", value: 3 })).toEqual({ n: 3 });
    const s: RetroSignal = {
      signal: "read_worse",
      family: "work",
      key: `read_worse:${TASK}`,
      words: "Follow up #104 Shorter first questions in onboarding: read Worse on 6 May.",
      refs: [],
      who: [{ kind: "person", id: "uid_nina" }],
      value: 2,
      cells: [],
      fires: true,
    };
    const p = retroProposal(s, { week: W, rung: null });
    expect(RetroProposalSchema.safeParse(p).success).toBe(true);
    expect(p).toMatchObject({ signal: "read_worse", family: "work", intent: "enhance", week: W, was: { n: 2 }, who: [{ kind: "person", id: "uid_nina" }] });
    expect(p.why).not.toMatch(/Nina/);
  });
});
