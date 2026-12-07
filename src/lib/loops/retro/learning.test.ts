import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { LoopsWeekRows } from "../loopsSection";
import { ROW_KINDS } from "../stages";
import { learningSignals } from "./learning";
import { RETRO_KEY, RETRO_LIMITS, RetroCellSchema, RetroRefSchema, type RetroSignal } from "./types";

/**
 * The weekly retro's learning signals (learning loops step 6) from hand made counts across brands.
 * Made up: a copy of 48 organisations, Hearth Bakery and Lumen among them; Edit mode on Pro stuck at
 * Signalled in 8 of them; and a bakery's own copy of one organisation.
 */

const W = "2027-W18";
const W0 = "2027-W17";

const orgsRow = (over: Record<string, unknown> = {}) => ({ orgs: 48, p: { free: 31, pro: 13, ultra: 4 }, visited: 52, reported: 52, listed: 52, ...over });

/** Edit mode's row: Pro organisations at Signalled, `stuck` of them stuck there, `learning` gone on to Learning. */
function editMode(stuck: number, reached: number, learning = 0) {
  return {
    orgs: 20,
    week: { orgs: 20 },
    st: { stamped: { all: 20, p: { pro: 13, ultra: 4 } }, signalled: { all: reached + 4, p: { pro: reached, ultra: 4 } }, learning: { all: learning + 4, p: { pro: learning, ultra: 4 } } },
    stuck: { signalled: { all: stuck, p: { pro: stuck }, why: { pro: { plan: stuck } } } },
  };
}

/** The image pool's row with this week's stamp coverage. */
function images(cov: { stamped: number; unstamped: number; lost: number; orgs: number }, made = cov.orgs, extra: Record<string, unknown> = {}) {
  return { orgs: 31, week: { orgs: 31 }, made: { orgs: made }, cov, st: { stamped: { all: 31, p: { free: 31 } } }, ...extra };
}

function week(w: string, orgs: unknown, rows: Record<string, unknown> = {}): LoopsWeekRows {
  return { week: w, orgs, rows: new Map(ROW_KINDS.map((r) => [r, rows[r]])) };
}

const of = (signals: RetroSignal[], name: string) => signals.filter((s) => s.signal === name);

/** Every signal is storable as a line: its key, refs and cells parse, and its words are one line within the cap, in house style. */
function storable(signals: RetroSignal[]) {
  for (const s of signals) {
    expect(RETRO_KEY.test(s.key), s.key).toBe(true);
    for (const r of s.refs) expect(RetroRefSchema.safeParse(r).success, JSON.stringify(r)).toBe(true);
    for (const c of s.cells) expect(RetroCellSchema.safeParse({ id: c.id, cell: c.cell }).success, JSON.stringify(c)).toBe(true);
    expect(s.words.length).toBeLessThanOrEqual(RETRO_LIMITS.words);
    expect(s.words).not.toMatch(/[\r\n]/);
    expect([...dashesIn(s.words), ...aiTellsIn(s.words)], s.words).toEqual([]);
  }
}

describe("a plan stuck at a step", () => {
  it("fires when every Pro organisation that reached Signalled is stuck there, naming neither count under 10", () => {
    const r = learningSignals([week(W, orgsRow(), { edit_mode: editMode(8, 8) }), week(W0, orgsRow())]);
    const [stall] = of(r.signals, "plan_stall");
    expect(stall).toMatchObject({ family: "learning", key: "plan_stall:edit_mode:pro:signalled", fires: true, value: 8 });
    expect(stall!.words).toMatch(/^Edit mode, Pro: every organisation that reached Signalled is stuck there, none Learning for 28 days\. Fewer than 10 organisations\. Top reason: not in the brand's plan\.$/);
    expect(stall!.words).not.toMatch(/\b8\b/);
    // The raw counts stay in memory, as cells a rest can read again.
    expect(stall!.cells).toEqual([
      { id: `fh:edit_mode:${W}`, cell: "stuck.signalled.p.pro", n: 8 },
      { id: `fh:edit_mode:${W}`, cell: "st.signalled.p.pro", n: 8 },
    ]);
    expect(stall!.refs).toEqual([{ kind: "fleet_cell", ref: `fh:edit_mode:${W}|stuck.signalled.p.pro` }, { kind: "loop_line", ref: "edit_mode" }]);
    storable(r.signals);
  });

  it("fires at 3 organisations all stuck, and lists 2 as a stall under the line", () => {
    const at = (n: number) => learningSignals([week(W, orgsRow(), { edit_mode: editMode(n, n) })]).signals.find((s) => s.key.endsWith(":edit_mode:pro:signalled"))!;
    expect([at(2).signal, at(2).fires]).toEqual(["stall_under", false]);
    expect([at(3).signal, at(3).fires]).toEqual(["plan_stall", true]);
    expect([at(4).signal, at(4).fires]).toEqual(["plan_stall", true]);
  });

  it("fires when half or more of those that reached the step are stuck, from 5 of them", () => {
    const at = (stuck: number, reached: number) => learningSignals([week(W, orgsRow(), { edit_mode: editMode(stuck, reached, 1) })]).signals.find((s) => s.key.endsWith(":edit_mode:pro:signalled"))!;
    expect(at(6, 12)).toMatchObject({ signal: "plan_stall", words: "Edit mode, Pro: fewer than 10 of the 12 organisations that reached Signalled are stuck there. Top reason: not in the brand's plan." });
    expect(at(5, 11).signal).toBe("stall_under");
    expect(at(5, 10).signal).toBe("plan_stall");
    expect(at(4, 8)).toMatchObject({ signal: "stall_under", words: "Edit mode, Pro: half or more of the organisations that reached Signalled are stuck there, fewer than 10 organisations. Top reason: not in the brand's plan." });
  });

  it("shows a count of 10 or more", () => {
    const [stall] = of(learningSignals([week(W, orgsRow(), { edit_mode: editMode(14, 14) })]).signals, "plan_stall");
    expect(stall!.words).toMatch(/^Edit mode, Pro: all 14 organisations that reached Signalled are stuck there, none Learning for 28 days\./);
  });
});

const failing = (n: number) => ({ ...images({ stamped: 100, unstamped: 0, lost: 0, orgs: 12 }), refused: { error: n } });

describe("learning failing, stamps lost and runs behind", () => {
  it("learning failing fires on error refusals in 2 organisations 2 closed weeks running, not one", () => {
    const fires = learningSignals([week(W, orgsRow(), { image_style: failing(2) }), week(W0, orgsRow(), { image_style: failing(3) })]);
    const [f] = of(fires.signals, "learner_failing");
    expect(f).toMatchObject({ key: "learner_failing:image_style", value: 2, fires: true });
    expect(f!.words).toBe("Image style: learning failed in fewer than 10 organisations this week, and the week before, because the model failed or timed out.");
    expect(of(learningSignals([week(W, orgsRow(), { image_style: failing(2) }), week(W0, orgsRow(), { image_style: failing(1) })]).signals, "learner_failing")).toEqual([]);
    expect(of(learningSignals([week(W, orgsRow(), { image_style: failing(1) }), week(W0, orgsRow(), { image_style: failing(5) })]).signals, "learner_failing")).toEqual([]);
    storable(fires.signals);
  });

  it("stamps lost fires under 95% coverage for a kind made and saved in 10 or more organisations", () => {
    const lost = of(learningSignals([week(W, orgsRow(), { image_style: images({ stamped: 90, unstamped: 6, lost: 4, orgs: 12 }) })]).signals, "stamps_lost");
    expect(lost).toHaveLength(1);
    expect(lost[0]!.words).toBe("Image style: 90% of saves kept their stamp this week, under 95%, in 12 organisations.");
    expect(lost[0]!.value).toBeCloseTo(0.1);
    expect(lost[0]!.cells.map((c) => [c.cell, c.n])).toEqual([
      ["cov.stamped", 90],
      ["cov.unstamped", 6],
      ["cov.lost", 4],
    ]);
    // At 95% or over it is a line; made in under 10 organisations it is nothing.
    const fine = learningSignals([week(W, orgsRow(), { image_style: images({ stamped: 97, unstamped: 3, lost: 0, orgs: 12 }) })]).signals;
    expect(of(fine, "stamps_lost")).toEqual([]);
    expect(of(fine, "kind_week")[0]!.words).toBe("Image style: 97% of saves kept their stamp this week.");
    expect(of(learningSignals([week(W, orgsRow(), { image_style: images({ stamped: 50, unstamped: 50, lost: 0, orgs: 12 }, 9) })]).signals, "stamps_lost")).toEqual([]);
  });

  it("runs behind fires when the lane visits under 90% of listed brands, 2 weeks running", () => {
    const behind = orgsRow({ visited: 40 });
    const r = learningSignals([week(W, behind), week(W0, behind)]);
    const [lane] = of(r.signals, "lane_behind");
    expect(lane).toMatchObject({ key: "lane_behind", fires: true });
    expect(lane!.value).toBeCloseTo(12 / 52);
    expect(lane!.words).toBe("Learning runs are behind, 2 weeks running. The lane visited 76% of listed brands this week.");
    expect(of(learningSignals([week(W, behind), week(W0, orgsRow())]).signals, "lane_behind")).toEqual([]);
    // 46 of 52 is under 90%, 47 of 52 isn't.
    expect(of(learningSignals([week(W, orgsRow({ visited: 46 })), week(W0, orgsRow({ visited: 46 }))]).signals, "lane_behind")).toHaveLength(1);
    expect(of(learningSignals([week(W, orgsRow({ visited: 47 })), week(W0, orgsRow({ visited: 47 }))]).signals, "lane_behind")).toEqual([]);
    const fold = orgsRow({ foldBehind: { w7: 1 } });
    expect(of(learningSignals([week(W, fold), week(W0, fold)]).signals, "lane_behind")[0]!.words).toBe("Learning runs are behind, 2 weeks running. The oldest week not yet added up is 7 weeks behind.");
  });
});

describe("the lines, the Loops section's week and the Read line", () => {
  it("lists looks waiting and Go back cards, floored", () => {
    const row = { ...images({ stamped: 100, unstamped: 0, lost: 0, orgs: 12 }), wait: { orgs: 4, m: { m3: 1 } }, cards: { orgs: 3 } };
    const r = learningSignals([week(W, orgsRow(), { image_style: row })]);
    expect(of(r.signals, "looks_waiting")[0]!.words).toBe("Image style: learned looks are waiting for a first check in fewer than 10 organisations. The Loops section shows the count and the longest wait.");
    expect(of(r.signals, "go_back_cards")[0]!.words).toBe("Image style: Go back cards in fewer than 10 organisations.");
    const many = learningSignals([week(W, orgsRow(), { image_style: { ...row, wait: { orgs: 14, m: { m3: 1 } } } })]);
    expect(of(many.signals, "looks_waiting")[0]!.words).toBe("Image style: 14 organisations have a learned look waiting for a first check, the longest 3 months.");
    storable(r.signals);
  });

  it("puts the Loops section's week in words with every count under 10 floored", () => {
    const r = learningSignals([week(W, orgsRow({ refused: { plan: 8 } }), { edit_mode: editMode(8, 8) })]);
    expect(r.loops).toContain("Organisations that sent counts this week: 48.");
    expect(r.loops).toContain("Brands visited: 52 of 52; 52 reported.");
    expect(r.loops).toContain("Why learners didn't learn: not in the brand's plan, fewer than 10 organisations.");
    expect(r.loops.find((l) => l.startsWith("Edit mode"))).toBe("Edit mode, organisations at each step: Stamped 20, Signalled 12 and Learning fewer than 10.");
    expect(of(r.signals, "loops_week")[0]!.words).toBe(`The Loops section's week, in words (${r.loops.length} lines).`);
    for (const l of r.loops) expect([...dashesIn(l), ...aiTellsIn(l)], l).toEqual([]);
  });

  it("on a bakery's own copy of one organisation, the Read line and the week say no number", () => {
    const r = learningSignals([week(W, { orgs: 1, p: { free: 1 }, visited: 1, reported: 1, listed: 1 })]);
    expect(r.coverage).toEqual({ all: true });
    expect(r.loops).toEqual(["Organisations that sent counts this week: fewer than 10.", "Every listed brand reported."]);
    const late = learningSignals([week(W, { orgs: 1, visited: 2, reported: 1, listed: 2 })]);
    expect(late.coverage).toEqual({ all: false });
    expect(learningSignals([week(W, orgsRow())]).coverage).toEqual({ all: true, reported: 52, listed: 52 });
  });

  it("reads nothing from a week with no counts", () => {
    expect(learningSignals([week(W, undefined)])).toEqual({ hasCounts: false, signals: [], loops: [], coverage: null });
    expect(learningSignals([])).toEqual({ hasCounts: false, signals: [], loops: [], coverage: null });
  });

  it("never words a count across brands under 10 as a number, whatever the cells hold", () => {
    const small = learningSignals([
      week(W, orgsRow({ orgs: 7, visited: 6, listed: 9, reported: 6, refused: { error: 3 } }), { edit_mode: editMode(7, 7), image_style: { ...failing(3), wait: { orgs: 7 }, cards: { orgs: 7 } } }),
      week(W0, orgsRow({ orgs: 7, visited: 6, listed: 9, reported: 6 }), { image_style: failing(3) }),
    ]);
    const all = [...small.signals.map((s) => s.words), ...small.loops];
    for (const w of all) expect(w, w).not.toMatch(/\b[1-9] (?:organisations?|of)\b/);
    expect(small.coverage).toEqual({ all: false });
  });
});
