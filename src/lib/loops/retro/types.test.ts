import { describe, expect, it } from "vitest";
import { jsonBytes } from "@/lib/ontology/events";
import { AGENT_ACTION_LIMITS, AGENT_NAMES, SIGNAL_KINDS, SignalRefSchema } from "@/lib/types/agentAction";
import { OrganisationIdSchema, OriginSchema, ProposedKindSchema, WORK_LIMITS, WORK_LOG_KINDS, WORK_TASK_ID, WorkLogRowSchema, type WorkLogRow } from "@/lib/work/types";
import { LOOP_RULES, RULE_DECISIONS } from "../registry";
import { compareCardSignals, familyRank } from "./pick";
import { RETRO_MEASURES } from "./measure";
import { fullRetroEntry, retroEntry } from "./testing/entry";
import {
  familyOf,
  isCardSignal,
  RETRO_CARD_ORDER,
  RETRO_CARD_SIGNALS,
  RETRO_FAMILIES,
  RETRO_IDS,
  RETRO_LIMITS,
  RETRO_LINE_SIGNALS,
  RETRO_SIGNALS,
  RetroEntrySchema,
  RetroLaneDocSchema,
  RetroLineSchema,
  RetroProposalSchema,
  RetroRefSchema,
  RetroWhoSchema,
  type RetroCardSignal,
} from "./types";

/**
 * The weekly retro's shapes (learning loops step 6): the entry a Work log row of kind retro holds,
 * a card's proposal, and the lane's retro document. What the shapes promise: no count field a
 * cell across brands could reach a task through, ids for people, and an entry that fits its cap at
 * every list's maximum.
 */

const TASK = "wt_aaaaaaaaaaaaaaaaaaab";
const ACTION = `aa_${"1".repeat(40)}`;
const CAPS = { ...RETRO_LIMITS, suggested: LOOP_RULES.retroSuggestions };

describe("the signals", () => {
  it("are seven card signals in three families, Work first, then learning, then the repo", () => {
    expect(RETRO_CARD_ORDER).toEqual(["read_worse", "held_off", "plan_stall", "learner_failing", "stamps_lost", "lane_behind", "checks_failing"]);
    expect([...RETRO_CARD_ORDER].sort(compareCardSignals)).toEqual(RETRO_CARD_ORDER);
    expect(new Set(RETRO_CARD_ORDER.map((s) => RETRO_CARD_SIGNALS[s].family))).toEqual(new Set(["work", "learning", "repo"]));
    // Vizzy keeps its slot second, for 6b; the registry's gaps stay a line until 6c.
    expect(RETRO_FAMILIES).toEqual(["work", "vizzy", "learning", "repo", "registry"]);
    expect(familyRank("vizzy")).toBe(1);
    expect(isCardSignal("vizzy_failing")).toBe(false);
    expect(isCardSignal("gaps_due")).toBe(false);
    expect(familyOf("gaps_due")).toBe("registry");
  });

  it("say Fix for faults and Enhance for Work's follow ups", () => {
    for (const s of RETRO_CARD_ORDER) expect(RETRO_CARD_SIGNALS[s].intent, s).toBe(RETRO_CARD_SIGNALS[s].family === "work" ? "enhance" : "fix");
  });

  it("never share a name between cards and lines, and each card has a measure", () => {
    const lines = Object.keys(RETRO_LINE_SIGNALS);
    expect(RETRO_CARD_ORDER.filter((s) => lines.includes(s))).toEqual([]);
    expect(new Set(RETRO_SIGNALS).size).toBe(RETRO_SIGNALS.length);
    expect(Object.keys(RETRO_MEASURES).sort()).toEqual([...RETRO_CARD_ORDER].sort());
  });

  it("propose whole measures whose reasons fit Work's proposed kind, by the retro", () => {
    for (const [signal, m] of Object.entries(RETRO_MEASURES) as Array<[RetroCardSignal, (typeof RETRO_MEASURES)[RetroCardSignal]]>) {
      const reasons = "fallback" in m ? [m.reason, m.fallback] : [m.reason];
      const kind = m.kind === "runs_better" ? "runs_better" : "done";
      for (const reason of reasons) {
        expect(ProposedKindSchema.safeParse({ kind, reason, by: "retro" }).success, signal).toBe(true);
        // Under 10 organisations a card names neither the kind nor the plan, so no reason does.
        expect(reason, signal).not.toMatch(/Edit mode|Image style|Pro\b|Free\b/);
      }
    }
    expect(RETRO_MEASURES.plan_stall).toMatchObject({ what: "errors", days: LOOP_RULES.stallDays });
    expect(RETRO_MEASURES.lane_behind).toMatchObject({ what: "speed" });
  });

  it("are the rules the registry names, in the two files it points at", () => {
    expect(RULE_DECISIONS.retro_pick.file).toBe("src/lib/loops/retro/pick.ts");
    expect(RULE_DECISIONS.retro_measure.file).toBe("src/lib/loops/retro/measure.ts");
  });
});

describe("what Work and the agent actions take from the retro", () => {
  it("keeps the retro's ids and title cap in step with Work's", () => {
    expect(RETRO_IDS.task.source).toBe(WORK_TASK_ID.source);
    expect(RETRO_LIMITS.title).toBe(WORK_LIMITS.title);
    expect(RETRO_LIMITS.signals).toBeLessThanOrEqual(AGENT_ACTION_LIMITS.signals);
    for (const id of ["org_acme", "org_ten_lumen-2", "org_", "acme", "org_a/b", `org_${"a".repeat(156)}`]) {
      expect(RETRO_IDS.organisation.test(id), id).toBe(OrganisationIdSchema.safeParse(id).success);
    }
  });

  it("names the retro as an agent, a suggestion's agent and a proposer of a kind of win", () => {
    expect(AGENT_NAMES).toContain("retro");
    expect(ProposedKindSchema.safeParse({ kind: "runs_better", reason: "The weekly retro counts the organisations stuck.", by: "retro" }).success).toBe(true);
    const origin = { kind: "suggestion", agent: "retro", agentActionId: ACTION, evidence: [{ kind: "work_task", ref: TASK }], by: "uid_nina" };
    expect(OriginSchema.safeParse(origin).success).toBe(true);
    // A key goes only with a coding agent's suggestion.
    expect(OriginSchema.safeParse({ ...origin, keyId: "wk_aaaaaaaaaaaaaaaaaaaa" }).success).toBe(false);
  });

  it("adds three signal kinds by id: a cell across brands, a registry line and a pull request in this copy's repo", () => {
    for (const k of ["fleet_cell", "loop_line", "repo_pull"] as const) expect(SIGNAL_KINDS).toContain(k);
    expect(SignalRefSchema.safeParse({ kind: "fleet_cell", ref: "fh:edit_mode:2027-W18|stuck.signalled.p.pro" }).success).toBe(true);
    expect(SignalRefSchema.safeParse({ kind: "repo_pull", ref: "github:512" }).success).toBe(true);
    expect(SignalRefSchema.safeParse({ kind: "repo_pull", ref: "acme/app#512 Fix the build" }).success).toBe(false);
    // The retro's own refs carry no value at all, so a cell's count can't ride along.
    expect(RetroRefSchema.safeParse({ kind: "fleet_cell", ref: "fh:edit_mode:2027-W18|stuck.signalled.p.pro" }).success).toBe(true);
    expect(RetroRefSchema.safeParse({ kind: "fleet_cell", ref: "fh:edit_mode:2027-W18|stuck.signalled.p.pro", value: 8 }).success).toBe(false);
    expect(RetroRefSchema.safeParse({ kind: "product_user", ref: "pu_1" }).success).toBe(false);
  });
});

describe("the retro row in Work's log", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: "wl_0123456789abcdef01234567",
    organisationId: "org_acme",
    brandId: null,
    region: "us",
    day: "2027-05-11",
    at: "2027-05-11T07:04:00.000Z",
    source: { who: { kind: "system", id: null }, tool: "loops_retro", session: null },
    kind: "retro",
    retro: retroEntry(),
    ...over,
  });

  it("is a log kind of its own, about no brand, with or without its body", () => {
    expect(WORK_LOG_KINDS).toContain("retro");
    expect(WorkLogRowSchema.safeParse(row()).success).toBe(true);
    const lean = row();
    delete (lean as { retro?: unknown }).retro;
    const parsed = WorkLogRowSchema.parse(lean) as WorkLogRow;
    expect(parsed.kind).toBe("retro");
    expect(parsed).not.toHaveProperty("retro");
    expect(WorkLogRowSchema.safeParse(row({ brandId: "ten_acme" })).success).toBe(false);
    expect(WorkLogRowSchema.safeParse(row({ retro: { ...retroEntry(), week: "2027-18" } })).success).toBe(false);
  });
});

describe("the entry", () => {
  it("parses a usual week", () => {
    expect(RetroEntrySchema.safeParse(retroEntry()).success).toBe(true);
  });

  it("fits its cap with every list at its maximum and every string at its longest, and refuses one more of any list", () => {
    const full = fullRetroEntry(CAPS);
    const parsed = RetroEntrySchema.safeParse(full);
    expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
    expect(jsonBytes(full)).toBeLessThanOrEqual(RETRO_LIMITS.entryBytes);
    // Well under Firestore's 1 MiB a document, beside the row's own fields.
    expect(RETRO_LIMITS.entryBytes).toBeLessThan(512 * 1024);
    for (const list of ["lines", "suggested", "outcomes", "followUps", "resting", "watching", "loops"] as const) {
      const over = { ...full, [list]: [...full[list], full[list][0]] };
      expect(RetroEntrySchema.safeParse(over).success, list).toBe(false);
    }
  });

  it("says a count across brands under 10 organisations only as fewer than 10, and keeps no value on a rest's cells", () => {
    const followUp = { taskId: TASK, ref: 97, key: "plan_stall:image_style:free:stamped", from: "2027-04-21", was: "fewer_than_10", now: "fewer_than_10", call: "same", words: "#93 reads Same." };
    expect(RetroEntrySchema.safeParse(retroEntry({ followUps: [followUp as never] })).success).toBe(true);
    expect(RetroEntrySchema.safeParse(retroEntry({ followUps: [{ ...followUp, was: 8 } as never] })).success).toBe(false);
    const rest = { signal: "plan_stall", since: "2027-W18", until: "2027-W22", cells: [{ id: "fh:edit_mode:2027-W18", cell: "stuck.signalled.p.pro" }] };
    expect(RetroEntrySchema.safeParse(retroEntry({ resting: [rest as never] })).success).toBe(true);
    expect(RetroEntrySchema.safeParse(retroEntry({ resting: [{ ...rest, cells: [{ ...rest.cells[0], n: 8 }] } as never] })).success).toBe(false);
    expect(RetroEntrySchema.safeParse(retroEntry({ resting: [{ ...rest, n: 4 } as never] })).success).toBe(false);
    // A rest of the home organisation's own count keeps its number.
    expect(RetroEntrySchema.safeParse(retroEntry({ resting: [{ signal: "checks_failing", since: "2027-W18", until: "2027-W22", n: 4 }] })).success).toBe(true);
  });

  it("keeps people as ids, never names or addresses, and Vizzy with no id", () => {
    expect(RetroWhoSchema.safeParse({ kind: "person", id: "uid_nina" }).success).toBe(true);
    expect(RetroWhoSchema.safeParse({ kind: "person", id: "nina@example.com" }).success).toBe(false);
    expect(RetroWhoSchema.safeParse({ kind: "person", id: "Nina Patel" }).success).toBe(false);
    expect(RetroWhoSchema.safeParse({ kind: "vizzy", id: null }).success).toBe(true);
    expect(RetroWhoSchema.safeParse({ kind: "vizzy", id: "vizzy" }).success).toBe(false);
    expect(RetroWhoSchema.safeParse({ kind: "person", id: null }).success).toBe(false);
  });

  it("keeps each line in its signal's family, on one line", () => {
    const line = retroEntry().lines[0]!;
    expect(RetroLineSchema.safeParse(line).success).toBe(true);
    expect(RetroLineSchema.safeParse({ ...line, family: "repo" }).success).toBe(false);
    expect(RetroLineSchema.safeParse({ ...line, words: "two\nlines" }).success).toBe(false);
    expect(RetroLineSchema.safeParse({ ...line, key: "read worse #104" }).success).toBe(false);
  });

  it("keeps from the repo pull request numbers, the branch and failing check names only", () => {
    const repo = fullRetroEntry(CAPS).repo!;
    expect(Object.keys(repo).sort()).toEqual(["branch", "checksFailing", "checksRead", "fixes", "fromForks", "merged", "promotions", "reverts", "revertsListed", "skipped", "statuses"]);
    expect(RetroEntrySchema.safeParse(retroEntry({ repo: { ...repo, checksFailing: [{ name: "unit tests", n: 3, prs: [512, 517, 520] }] } })).success).toBe(true);
    expect(RetroEntrySchema.safeParse(retroEntry({ repo: { ...repo, title: "Fix the build" } as never })).success).toBe(false);
    expect(RetroEntrySchema.safeParse(retroEntry({ repo: { ...repo, checksFailing: [{ name: "unit\ntests", n: 3, prs: [] }] } })).success).toBe(false);
  });
});

describe("a card's proposal", () => {
  const proposal = { signal: "plan_stall", key: "plan_stall:edit_mode:pro:signalled", family: "learning", intent: "fix", week: "2027-W18", was: "fewer_than_10", why: "Fewer than 10 organisations, so the counts show only in the Loops section.", who: [] };

  it("takes its family and intent from its signal, and a rung only for a failing check", () => {
    expect(RetroProposalSchema.safeParse(proposal).success).toBe(true);
    expect(RetroProposalSchema.safeParse({ ...proposal, intent: "enhance" }).success).toBe(false);
    expect(RetroProposalSchema.safeParse({ ...proposal, family: "repo" }).success).toBe(false);
    expect(RetroProposalSchema.safeParse({ ...proposal, rung: 2 }).success).toBe(false);
    const repo = { ...proposal, signal: "checks_failing", key: "checks_failing:3f2a9c", family: "repo", was: { n: 3 } };
    expect(RetroProposalSchema.safeParse({ ...repo, rung: 2 }).success).toBe(true);
    expect(RetroProposalSchema.safeParse(repo).success).toBe(false);
    expect(RetroProposalSchema.safeParse({ ...proposal, signal: "gaps_due" }).success).toBe(false);
  });

  it("has no field a raw count across brands could ride in", () => {
    expect(RetroProposalSchema.safeParse({ ...proposal, value: 7919 }).success).toBe(false);
    expect(RetroProposalSchema.safeParse({ ...proposal, cells: [{ id: "fh:edit_mode:2027-W18", cell: "stuck.signalled.p.pro", n: 8 }] }).success).toBe(false);
  });
});

describe("the lane's retro document", () => {
  it("starts empty, with no failed days", () => {
    expect(RetroLaneDocSchema.parse({})).toEqual({ failedDays: 0 });
  });

  it("holds one user id and ids, never an address", () => {
    const home = { organisationId: "org_acme", brandId: "ten_acme", setBy: "uid_nina", setAt: "2027-03-01T09:00:00.000Z" };
    expect(RetroLaneDocSchema.safeParse({ home }).success).toBe(true);
    expect(RetroLaneDocSchema.safeParse({ home: { ...home, setBy: "nina@example.com" } }).success).toBe(false);
    expect(RetroLaneDocSchema.safeParse({ home: { ...home, email: "nina@example.com" } }).success).toBe(false);
  });

  it("keeps picks with no count and no title, at most a week's worth, for one organisation and week", () => {
    const pick = { signal: "plan_stall", key: "plan_stall:edit_mode:pro:signalled", actionId: ACTION };
    const pending = { organisationId: "org_acme", week: "2027-W18", picks: [pick] };
    expect(RetroLaneDocSchema.safeParse({ pending }).success).toBe(true);
    expect(RetroLaneDocSchema.safeParse({ pending: { ...pending, picks: [{ ...pick, title: "Edit mode learning is stuck on Pro" }] } }).success).toBe(false);
    expect(RetroLaneDocSchema.safeParse({ pending: { ...pending, picks: [pick, pick, pick, pick] } }).success).toBe(false);
    expect(RetroLaneDocSchema.safeParse({ pending: { ...pending, week: undefined } }).success).toBe(false);
  });
});
