import type { AgentActionId } from "@/lib/types/agentAction";
import { RETRO_SOURCES, type RetroEntry } from "../types";

/**
 * For tests: weekly retro entries with made up Acme data (learning loops step 6). `retroEntry` is a
 * small valid week; `fullRetroEntry` fills every list to its cap with every string at its longest,
 * the worst case an entry's byte cap must hold.
 */

const TASK = "wt_aaaaaaaaaaaaaaaaaaab";
const ACTION: AgentActionId = `aa_${"1".repeat(40)}`;

export function retroEntry(over: Partial<RetroEntry> = {}): RetroEntry {
  return {
    week: "2027-W18",
    weekEnds: "2027-05-09",
    read: {
      sources: Object.fromEntries(RETRO_SOURCES.map((s) => [s, s === "vizzy_fleet" ? { state: "not_yet" } : { state: "read" }])) as RetroEntry["read"]["sources"],
      regionsMissing: [],
      repo: { path: "acme/app", branch: "main" },
      counted: null,
      coverage: { all: true, reported: 52, listed: 52 },
    },
    lines: [
      {
        signal: "read_worse",
        family: "work",
        key: `read_worse:${TASK}`,
        words: "Follow up #104 Shorter first questions in onboarding: read Worse on 6 May. Edit mode",
        who: [{ kind: "person", id: "uid_nina" }],
        state: "suggested",
        refs: [{ kind: "work_task", ref: TASK }],
      },
    ],
    suggested: [{ agentActionId: ACTION, key: `read_worse:${TASK}`, title: "Follow up #104 Shorter first questions in onboarding: read Worse on 6 May" }],
    outcomes: [],
    followUps: [],
    followUpsMore: 0,
    resting: [],
    watching: [],
    delivery: { merged: 7919, closed: 0, inThisCopy: 11, onForUsers: 9, offForUsers: { n: 1, refs: [121] }, leftThisCopy: { n: 0, refs: [] }, mergeChecksFailing: { n: 2, refs: [512, 520] }, pushesFailing: 6 },
    registry: { byDecision: { learns: 5, fleet: 0, own: 20, none: 58, gap: 39 }, gapsDue: 0, gapKeys: ["image_style_pick"] },
    loops: [],
    declineShare: null,
    ...over,
  };
}

/** Every list at its cap and every string at its longest. */
export function fullRetroEntry(limits: {
  key: number;
  lines: number;
  words: number;
  who: number;
  refs: number;
  title: number;
  outcomes: number;
  followUps: number;
  resting: number;
  restCells: number;
  watching: number;
  following: number;
  revertsListed: number;
  checkNames: number;
  checkName: number;
  checkPrs: number;
  deliveryRefs: number;
  vizzyVersions: number;
  vizzyTools: number;
  loops: number;
  gapKeys: number;
  suggested: number;
}): RetroEntry {
  const words = "w".repeat(limits.words);
  const many = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
  const key = (i: number) => `plan_stall:${"k".repeat(64)}:${"p".repeat(20)}:${String(i).padStart(limits.key - 98, "0")}`;
  const ref = "r".repeat(200);
  const id = "u".repeat(128);
  const refList = (n: number) => ({ n: 1_000_000_000, refs: many(n, () => 999_999) });
  return retroEntry({
    read: {
      sources: Object.fromEntries(RETRO_SOURCES.map((s) => [s, { state: "partial", why: "x".repeat(40) }])) as RetroEntry["read"]["sources"],
      regionsMissing: ["us", "eu", "asia"],
      repo: { path: `${"o".repeat(99)}/${"n".repeat(100)}`, branch: "b".repeat(100) },
      counted: { merges: 1_000_000_000, of: 1_000_000_000 },
      coverage: { all: false, reported: 1_000_000_000, listed: 1_000_000_000 },
    },
    lines: many(limits.lines, (i) => ({
      signal: "plan_stall",
      family: "learning",
      key: key(i),
      words,
      who: many(limits.who, () => ({ kind: "coding_agent" as const, id })),
      state: "listed" as const,
      refs: many(limits.refs, () => ({ kind: "fleet_cell" as const, ref })),
    })),
    suggested: many(limits.suggested, (i) => ({ agentActionId: `aa_${String(i).padStart(40, "0")}` as AgentActionId, key: key(i), title: "t".repeat(limits.title) })),
    outcomes: many(limits.outcomes, (i) => ({
      agentActionId: `aa_${String(i).padStart(40, "0")}` as AgentActionId,
      week: "2027-W18",
      key: key(i),
      outcome: "edited" as const,
      taskId: TASK,
      edited: many(10, () => "f".repeat(24)),
    })),
    followUps: many(limits.followUps, (i) => ({ taskId: TASK, ref: 999_999, key: key(i), from: "2027-04-21", was: { share: 0.123456789 }, now: { n: 1_000_000_000 }, call: "too_few" as const, words, repo: { name: "n".repeat(limits.checkName), pr: 2_147_483_647, before: { hits: 1_000_000_000, n: 1_000_000_000 }, after: { hits: 1_000_000_000, n: 1_000_000_000 } } })),
    followUpsMore: 1_000_000_000,
    resting: many(limits.resting, () => ({
      signal: "plan_stall" as const,
      since: "2027-W18",
      until: "2027-W22",
      cells: many(limits.restCells, () => ({ id: `fh:${"k".repeat(64)}:2027-W18`, cell: "c".repeat(120) })),
    })),
    watching: many(limits.watching, () => ({ taskId: TASK, ref: 999_999, since: "2027-04-19" })),
    following: many(limits.following, () => ACTION),
    cardsAfter: TASK,
    repo: {
      branch: "b".repeat(100),
      merged: 1_000_000_000,
      promotions: 1_000_000_000,
      fixes: 1_000_000_000,
      fromForks: 1_000_000_000,
      reverts: 1_000_000_000,
      revertsListed: many(limits.revertsListed, () => ({ pr: 2_147_483_647, reverted: 2_147_483_647, days: 1_000_000_000 })),
      checksFailing: many(limits.checkNames, () => ({ name: "n".repeat(limits.checkName), n: 1_000_000_000, prs: many(limits.checkPrs, () => 2_147_483_647) })),
      checksRead: 1_000_000_000,
      skipped: 1_000_000_000,
      statuses: true,
    },
    delivery: {
      merged: 1_000_000_000,
      closed: 1_000_000_000,
      inThisCopy: 1_000_000_000,
      onForUsers: 1_000_000_000,
      offForUsers: refList(limits.deliveryRefs),
      leftThisCopy: refList(limits.deliveryRefs),
      mergeChecksFailing: refList(limits.deliveryRefs),
      pushesFailing: 1_000_000_000,
    },
    vizzyHome: {
      turns: 1_000_000_000,
      versions: many(limits.vizzyVersions, () => ({ vz: "4b90d1", turns: 1_000_000_000, engine: 1_000_000_000, broke: 1_000_000_000 })),
      toolErrors: many(limits.vizzyTools, () => ({ name: `g${"e".repeat(63)}`, calls: 1_000_000_000, errors: 1_000_000_000 })),
    },
    sessions: { started: 1_000_000_000, unlinked: 1_000_000_000 },
    registry: {
      byDecision: { learns: 1_000_000_000, fleet: 1_000_000_000, own: 1_000_000_000, none: 1_000_000_000, gap: 1_000_000_000 },
      gapsDue: 1_000_000_000,
      gapKeys: many(limits.gapKeys, () => `g${"k".repeat(63)}`),
    },
    loops: many(limits.loops, () => words),
    declineShare: { declined: 1_000_000_000, of: 1_000_000_000 },
  });
}
