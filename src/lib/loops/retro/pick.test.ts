import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentAction, AgentActionId, DeclineWhy } from "@/lib/types/agentAction";
import { aStoredTask, LUMEN_US, NINA, ORG } from "@/lib/work/testing/fixtures";
import { MeasureSchema, WorkLogRowSchema, type WorkDelivery, type WorkTask } from "@/lib/work/types";
import type { LoopsWeekRows } from "../loopsSection";
import { ROW_KINDS } from "../stages";
import { followedTask, heldOffSignals } from "./delivery";
import { learningSignals } from "./learning";
import { entryLines, keyHolds, pickWeek, restStart, retroActionId, retroCardOf, retroDedupeKey, roundForAction, roundOf, wakes, type PickInput } from "./pick";
import { registryWeek } from "./registry";
import { repoSignals } from "./repo";
import { buildCard } from "./task";
import { RETRO_CARD_SIGNALS, RetroEntrySchema, RetroLaneDocSchema, type RetroCardSignal, type RetroRest, type RetroSignal } from "./types";
import { workSignals } from "./work";
import { retroEntry } from "./testing/entry";

/**
 * How the weekly retro picks its cards (learning loops step 6, rule decision retro_pick). Made up:
 * Acme runs the copy for 48 organisations from acme/app; its Work is kept under Lumen's fixtures'
 * organisation. The week of 3 May 2027 (2027-W18), run on Tuesday 11 May.
 */

const W = "2027-W18";
const NOW = new Date("2027-05-11T08:00:00.000Z");
const DAY = 86_400_000;
const HOME = LUMEN_US;
const TASK = "wt_aaaaaaaaaaaaaaaaaaab";

afterEach(() => vi.restoreAllMocks());

// --- Signals -----------------------------------------------------------------------------------

/** A card signal that fires, with its facts. */
function sig(signal: RetroCardSignal, key: string, value: number, over: Partial<RetroSignal> = {}): RetroSignal {
  const facts: Record<RetroCardSignal, NonNullable<RetroSignal["card"]>> = {
    read_worse: { signal: "read_worse", task: { id: TASK, ref: 104, title: "Shorter first questions", brandId: null, region: "us" }, day: "2027-05-06", measure: null },
    held_off: { signal: "held_off", task: { id: TASK, ref: 118, title: "Export orders as CSV", brandId: null, region: "us" }, how: "switch", since: "2027-04-19", switches: ["EXPORT_CSV_ENABLED"] },
    plan_stall: { signal: "plan_stall", kind: "edit_mode", plan: "pro", step: "signalled", few: value < 10 },
    learner_failing: { signal: "learner_failing", kind: "image_style", few: value < 10 },
    stamps_lost: { signal: "stamps_lost", kind: "image_style" },
    lane_behind: { signal: "lane_behind" },
    checks_failing: { signal: "checks_failing", name: "unit tests", branch: "main", prs: [512, 517, 520], merges: value },
  };
  const fleet = !["read_worse", "held_off", "checks_failing"].includes(signal);
  return {
    signal,
    family: RETRO_CARD_SIGNALS[signal].family,
    key,
    words: `${signal} words.`,
    refs: [],
    who: [],
    value,
    cells: fleet ? [{ id: `fh:edit_mode:${W}`, cell: `stuck.signalled.p.${key.split(":")[2] ?? "pro"}`, n: value }] : [],
    fires: true,
    card: facts[signal],
    ...over,
  };
}

// --- The retro's earlier cards -----------------------------------------------------------------

/** One of the retro's own cards, suggested in `week` (round 0 unless said), open until 14 days on. */
function card(signal: RetroCardSignal, key: string, week: string, o: { round?: number; state?: AgentAction["state"]; why?: DeclineWhy | null; reason?: "dismissed" | "expired"; decidedAt?: string; edited?: string[]; taskId?: string } = {}): AgentAction {
  const round = o.round ?? 0;
  const monday = Date.parse(`${week === W ? "2027-05-03" : week === "2027-W17" ? "2027-04-26" : week === "2027-W16" ? "2027-04-19" : week === "2027-W15" ? "2027-04-12" : week === "2027-W14" ? "2027-04-05" : "2027-03-29"}T00:00:00.000Z`);
  const created = new Date(monday + 8 * DAY).toISOString();
  const state = o.state ?? "proposed";
  return {
    id: retroActionId(HOME, key, round),
    tenantId: HOME,
    dedupeKey: retroDedupeKey(key, round),
    agent: "retro",
    action: "work_task.retro",
    mode: "suggest",
    target: { type: "work_task", id: o.taskId ?? TASK },
    targetKey: `work_task:${o.taskId ?? TASK}`,
    personId: null,
    productUserId: null,
    state,
    rev: 1,
    proposal: {
      task: {},
      retro: { signal, key, family: RETRO_CARD_SIGNALS[signal].family, intent: RETRO_CARD_SIGNALS[signal].intent, week, ...(signal === "checks_failing" ? { rung: 1 } : {}), was: null, why: "", who: [] },
    },
    basis: null,
    fieldIds: [],
    signals: [],
    draft: null,
    review: { kind: "work_retro", href: "/admin/review" },
    requestedBy: { type: "agent", id: "retro" },
    decidedBy: null,
    decidedAt: state === "proposed" ? null : (o.decidedAt ?? created),
    actedBy: null,
    actedAt: null,
    result: state === "acted" ? { task: { id: o.taskId ?? TASK }, edited: o.edited ?? [] } : null,
    undo: null,
    undoneBy: null,
    undoneAt: null,
    declined: state === "declined" ? { reason: o.reason ?? "dismissed", ...(o.why ? { why: o.why } : {}) } : null,
    expiresAt: new Date(Date.parse(created) + 14 * DAY).toISOString(),
    clearDetailsOnClose: false,
    detailsClearedAt: null,
    blankedFieldIds: [],
    createdAt: created,
    updatedAt: created,
  } as AgentAction;
}

const input = (over: Partial<PickInput> = {}): PickInput => ({
  week: W,
  now: NOW,
  organisationId: ORG,
  homeBrandId: HOME,
  signals: [],
  cards: [],
  settled: new Set(),
  rests: [],
  restRows: new Map(),
  ...over,
});
const stateOf = (r: ReturnType<typeof pickWeek>, key: string) => r.lines.find((l) => l.signal.key === key)?.state;

// --- The mockup's week -------------------------------------------------------------------------

describe("the week of 3 May, as the mockup draws it", () => {
  const W0 = "2027-W17";
  const orgsRow = { orgs: 48, p: { free: 31, pro: 13, ultra: 4 }, visited: 52, reported: 52, listed: 52 };
  const editMode = {
    orgs: 20,
    week: { orgs: 20 },
    st: { stamped: { all: 12, p: { pro: 8, ultra: 4 } }, signalled: { all: 12, p: { pro: 8, ultra: 4 } }, learning: { all: 4, p: { ultra: 4 } } },
    stuck: { signalled: { all: 8, p: { pro: 8 }, why: { pro: { plan: 8 } } } },
  };
  const rows = (w: string): LoopsWeekRows => ({ week: w, orgs: orgsRow, rows: new Map(ROW_KINDS.map((r) => [r, r === "edit_mode" ? editMode : undefined])) });

  function weekSignals(): RetroSignal[] {
    const measure = MeasureSchema.parse({ kind: "used", counts: { purpose: "onboarding" }, look: { days: 14 }, setBy: NINA, setAt: "2027-04-01T09:00:00.000Z", proposed: null, then: null });
    const t104 = aStoredTask({ id: "wt_aaaaaaaaaaaaaaaaaaac", ref: 104, title: "Shorter first questions in onboarding", measure, status: "done", closedAt: "2027-04-20T10:00:00.000Z" });
    const read = WorkLogRowSchema.parse({
      id: "wl_aaaaaaaaaaaaaaaaaaaaaaaa",
      organisationId: ORG,
      brandId: LUMEN_US,
      region: "us",
      day: "2027-05-06",
      at: "2027-05-06T10:00:00.000Z",
      source: { who: { kind: "person", id: NINA }, tool: "work_page", session: null },
      kind: "check",
      taskId: t104.id,
      check: { action: "read", kind: "date", at: "2027-05-06T08:00:00.000Z", next: null, measureKind: "used", which: "first", counted: null, read: "worse" },
    });
    const work = workSignals({ homeRegion: "us", homeBrandId: HOME, orgName: "Acme", rows: [read], tasks: new Map([[t104.id, t104]]), brandNames: new Map([[LUMEN_US, "Acme"]]), checks: [], suggestions: [], sessions: null, window: { from: "2027-05-03T00:00:00.000Z", to: "2027-05-10T00:00:00.000Z" }, now: NOW });
    const t118 = aStoredTask({
      id: "wt_aaaaaaaaaaaaaaaaaaad",
      ref: 118,
      title: "Export orders as CSV",
      status: "done",
      typedLinks: [{ kind: "pull_request", provider: "github", repo: "acme/app", number: 118 }],
      delivery: {
        prs: [
          {
            key: "pr:github:acme/app#118",
            read: { ok: true },
            title: null,
            state: "merged",
            base: "main",
            headSha: null,
            mergeCommit: null,
            mergedAt: new Date(NOW.getTime() - 25 * DAY).toISOString(),
            checks: null,
            pushes: { checked: 4, failing: 0 },
            stamped: true,
            here: { state: "here", since: new Date(NOW.getTime() - 20 * DAY).toISOString(), comparedWith: null },
            etag: {},
            readAt: new Date(NOW.getTime() - DAY).toISOString(),
          },
        ] as WorkDelivery["prs"],
        switches: [{ name: "EXPORT_CSV_ENABLED", state: "off", heldBack: false, since: null }],
        onForUsersAt: null,
        onForUsersObserved: false,
        offForUsersAt: null,
        forSomeBrands: false,
        step: "in_this_copy",
      },
    } as Partial<WorkTask>);
    const held = heldOffSignals({ watching: [{ taskId: t118.id, ref: 118, since: "2027-04-19" }], tasks: new Map([[t118.id, followedTask(t118)]]), homeRegion: "us", ownRepo: "acme/app", brandNames: new Map(), now: NOW });
    const learn = learningSignals([rows(W), rows(W0)]).signals;
    const repo = repoSignals({
      repo: { branch: "main", merged: 31, promotions: 0, fixes: 3, fromForks: 2, reverts: 1, revertsListed: [], checksFailing: [{ name: "unit tests", n: 3, prs: [512, 517, 520] }], checksRead: 31, skipped: 0, statuses: false },
      last: null,
      path: "acme/app",
    });
    const registry = registryWeek("2027-05-11", null).signals;
    return [...work, ...held, ...learn, ...repo, ...registry];
  }

  it("gives exactly screen 2's three cards in order, the stall card's plain title, the task held off waiting, and the gaps as a line", () => {
    const signals = weekSignals();
    const r = pickWeek(input({ signals }));
    expect(r.picks.map((p) => p.signal)).toEqual(["read_worse", "plan_stall", "checks_failing"]);
    const titles = r.picks.map((p) => {
      const card = buildCard(signals.find((s) => s.key === p.key)!, { week: W, weekEnds: "2027-05-09", deliveryOn: true, firedBefore: 1 });
      if (!card.ok) throw new Error(p.key);
      return card.task.task.title;
    });
    expect(titles).toEqual(["Follow up #104 Shorter first questions in onboarding: read Worse on 6 May", "Check a learning stall in the Loops section", "The unit tests check keeps failing after merges to main"]);
    expect(stateOf(r, "held_off:wt_aaaaaaaaaaaaaaaaaaad")).toBe("waiting");
    expect(r.lines.find((l) => l.signal.signal === "gaps_due")?.state).toBe("listed");
    // Every pick is kept with no count and no title, in the lane document's shape.
    expect(RetroLaneDocSchema.safeParse({ pending: { organisationId: ORG, week: W, picks: r.picks }, failedDays: 0 }).success).toBe(true);
    const lines = entryLines(r.lines);
    expect(lines.slice(0, 4).map((l) => [l.signal, l.state])).toEqual([
      ["read_worse", "suggested"],
      ["plan_stall", "suggested"],
      ["checks_failing", "suggested"],
      ["held_off", "waiting"],
    ]);
    expect(RetroEntrySchema.safeParse(retroEntry({ lines })).success).toBe(true);
  });
});

// --- The pick ----------------------------------------------------------------------------------

describe("the pick", () => {
  const work1 = sig("read_worse", "read_worse:wt_aaaaaaaaaaaaaaaaaaae", 2);
  const work2 = sig("read_worse", "read_worse:wt_aaaaaaaaaaaaaaaaaaaf", 2);
  const held = sig("held_off", "held_off:wt_aaaaaaaaaaaaaaaaaaag", 1);
  const stallSmall = sig("plan_stall", "plan_stall:edit_mode:free:signalled", 4);
  const stallBig = sig("plan_stall", "plan_stall:edit_mode:pro:signalled", 14);
  const checks = sig("checks_failing", "checks_failing:0123456789abcdef", 3);
  const lane = sig("lane_behind", "lane_behind", 0.3);

  it("takes families in order, at most 1 per family and 3 a week, the biggest number first in a family", () => {
    const r = pickWeek(input({ signals: [checks, lane, stallSmall, held, work1, stallBig, work2] }));
    expect(r.picks.map((p) => p.key)).toEqual([work1.key, stallBig.key, checks.key]);
    expect(r.picks.map((p) => RETRO_CARD_SIGNALS[p.signal].family)).toEqual(["work", "learning", "repo"]);
    for (const k of [work2.key, held.key, stallSmall.key, lane.key]) expect(stateOf(r, k), k).toBe("waiting");
    expect(new Set(r.picks.map((p) => p.actionId)).size).toBe(3);
    expect(r.picks[0]!.actionId).toBe(retroActionId(HOME, work1.key, 0));
  });

  it("lists a line, and a card signal that doesn't fire or has no facts", () => {
    const quiet = { ...stallBig, fires: false, signal: "stall_under" as const, card: undefined };
    const noFacts = { ...work1, card: undefined };
    const r = pickWeek(input({ signals: [quiet, noFacts] }));
    expect(r.picks).toEqual([]);
    expect(r.lines.map((l) => l.state)).toEqual(["listed", "listed"]);
  });

  it("suggests nothing new while 3 cards from earlier weeks are open, and fills only the slots left", () => {
    const open3 = ["a", "b", "c"].map((x) => card("lane_behind", `lane_behind:${x}`, "2027-W17"));
    const none = pickWeek(input({ signals: [work1, stallBig, checks], cards: open3 }));
    expect(none.picks).toEqual([]);
    expect(none.stillOpen).toEqual({ n: 3, allFromLastWeek: true });
    expect(none.lines.every((l) => l.state === "waiting")).toBe(true);
    const two = pickWeek(input({ signals: [work1, stallBig, checks], cards: open3.slice(0, 2) }));
    expect(two.picks.map((p) => p.key)).toEqual([work1.key]);
  });

  it("never counts this week's own card as an earlier one, and reuses the picks kept for the same organisation and week", () => {
    const thisWeek = [card("read_worse", work1.key, W), card("plan_stall", stallBig.key, W), card("checks_failing", checks.key, W)];
    const first = pickWeek(input({ signals: [work1, stallBig, checks] }));
    const pending = { organisationId: ORG, week: W, picks: first.picks };
    const again = pickWeek(input({ signals: [work1, stallBig, checks, work2], cards: thisWeek, pending }));
    expect(again.picks).toEqual(first.picks);
    expect(again.stillOpen.n).toBe(0);
    expect(stateOf(again, work2.key)).toBe("waiting");
    // Another organisation's, or another week's, pending picks are never reused.
    expect(pickWeek(input({ signals: [work2], pending: { ...pending, organisationId: "org_ten_other" } })).picks.map((p) => p.key)).toEqual([work2.key]);
    expect(pickWeek(input({ signals: [work2], pending: { ...pending, week: "2027-W17" } })).picks.map((p) => p.key)).toEqual([work2.key]);
  });

  it("lists a key while it holds: open, added and unchecked, Not now for 30 days, any other reason for good", () => {
    const at = (cards: AgentAction[], settled: string[] = []) => pickWeek(input({ signals: [work1], cards, settled: new Set(settled) }));
    expect(stateOf(at([card("read_worse", work1.key, "2027-W17")]), work1.key)).toBe("open");
    expect(stateOf(at([card("read_worse", work1.key, "2027-W16", { state: "acted", taskId: "wt_aaaaaaaaaaaaaaaaaaah" })]), work1.key)).toBe("listed");
    // Its task's check read: the key may come back, under the next round.
    const settled = at([card("read_worse", work1.key, "2027-W16", { state: "acted", taskId: "wt_aaaaaaaaaaaaaaaaaaah" })], ["wt_aaaaaaaaaaaaaaaaaaah"]);
    expect(settled.picks.map((p) => p.actionId)).toEqual([retroActionId(HOME, work1.key, 1)]);
    // Not now: back after 30 days, not before.
    const notNow = (daysAgo: number) => card("read_worse", work1.key, "2027-W14", { state: "declined", why: "not_now", decidedAt: new Date(NOW.getTime() - daysAgo * DAY).toISOString() });
    expect(stateOf(at([notNow(29)]), work1.key)).toBe("dismissed");
    expect(at([notNow(31)]).picks.map((p) => p.actionId)).toEqual([retroActionId(HOME, work1.key, 1)]);
    // Not for us, or no reason: kept away while the key is the same.
    expect(stateOf(at([card("read_worse", work1.key, "2027-W14", { state: "declined", why: "not_for_us", decidedAt: new Date(NOW.getTime() - 60 * DAY).toISOString() })]), work1.key)).toBe("dismissed");
    expect(stateOf(at([card("read_worse", work1.key, "2027-W14", { state: "declined", why: null })]), work1.key)).toBe("dismissed");
    // Expired, by date or by the sweep: it may come back at once.
    expect(at([card("read_worse", work1.key, "2027-W15")]).picks.map((p) => p.actionId)).toEqual([retroActionId(HOME, work1.key, 1)]);
    expect(at([card("read_worse", work1.key, "2027-W16", { state: "declined", reason: "expired" })]).picks).toHaveLength(1);
  });

  it("follows each card's round, so a pick names its action id and finds its round again", () => {
    const holds = keyHolds([retroCardOf(card("read_worse", work1.key, "2027-W15", { round: 2 }), NOW)!], new Set(), NOW);
    expect(holds.get(work1.key)).toEqual({ hold: null, next: 3 });
    expect(roundOf(retroDedupeKey(work1.key, 7))).toBe(7);
    expect(roundOf("work_task.suggest|x|r1")).toBeNull();
    expect(roundForAction(HOME, work1.key, retroActionId(HOME, work1.key, 4))).toBe(4);
    expect(roundForAction(HOME, work1.key, `aa_${"0".repeat(40)}` as AgentActionId)).toBeNull();
    // A round another organisation's card holds in the home brand is passed over: the floor, or the next round if later.
    expect(pickWeek(input({ signals: [work1], floors: new Map([[work1.key, 2]]) })).picks.map((p) => p.actionId)).toEqual([retroActionId(HOME, work1.key, 2)]);
    expect(pickWeek(input({ signals: [work1], cards: [card("read_worse", work1.key, "2027-W15", { round: 3 })], floors: new Map([[work1.key, 2]]) })).picks.map((p) => p.actionId)).toEqual([retroActionId(HOME, work1.key, 4)]);
  });

  it("reads each earlier card's outcome, and the declined share over 8 weeks", () => {
    const cards = [
      card("read_worse", "read_worse:a", "2027-W17"),
      card("plan_stall", "plan_stall:a", "2027-W17", { state: "acted", edited: ["title"] }),
      card("checks_failing", "checks_failing:a", "2027-W16", { state: "acted" }),
      card("held_off", "held_off:a", "2027-W16", { state: "declined", why: "already_on_it" }),
      card("lane_behind", "lane_behind:a", "2027-W15"),
      card("stamps_lost", "stamps_lost:a", W),
    ];
    const r = pickWeek(input({ cards }));
    expect(r.outcomes.map((o) => [o.key, o.outcome, o.why ?? null])).toEqual([
      ["plan_stall:a", "edited", null],
      ["read_worse:a", "open", null],
      ["checks_failing:a", "added", null],
      ["held_off:a", "dismissed", "already_on_it"],
      ["lane_behind:a", "expired", null],
    ]);
    expect(r.declineShare).toEqual({ declined: 2, of: 4 });
    expect(pickWeek(input()).declineShare).toBeNull();
  });
});

// --- Rests -------------------------------------------------------------------------------------

describe("resting and waking", () => {
  const stall = (key: string, n: number) => sig("plan_stall", key, n);
  const PRO = "plan_stall:edit_mode:pro:signalled";
  const declinedCards = (kind: RetroCardSignal, n: number, kept = 0) => [
    ...Array.from({ length: n }, (_, i) => card(kind, `${kind}:d${i}`, i % 2 ? "2027-W16" : "2027-W17", { state: "declined", why: "not_for_us" })),
    ...Array.from({ length: kept }, (_, i) => card(kind, `${kind}:k${i}`, "2027-W15", { state: "acted", taskId: "wt_aaaaaaaaaaaaaaaaaaai" })),
  ];

  it("rests a kind whose cards were dismissed or expired more than half the time over 4 weeks, of at least 2", () => {
    const r = pickWeek(input({ signals: [stall(PRO, 4)], cards: declinedCards("plan_stall", 2, 1) }));
    expect(r.picks).toEqual([]);
    expect(stateOf(r, PRO)).toBe("resting");
    expect(r.resting).toHaveLength(1);
    const rest = r.resting[0]!;
    expect(rest.rest).toEqual({ signal: "plan_stall", since: W, until: "2027-W22", cells: [{ id: `fh:edit_mode:${W}`, cell: "stuck.signalled.p.pro" }] });
    expect(rest.tally).toEqual({ decided: 3, dismissed: { not_for_us: 2 }, expired: 0 });
    // A rest of a count across brands keeps its cells and no count.
    expect(JSON.stringify(rest.rest)).not.toMatch(/"n"|\b4\b/);
    // Exactly half, or one card, sets no rest.
    expect(pickWeek(input({ signals: [stall(PRO, 4)], cards: declinedCards("plan_stall", 1, 1) })).resting).toEqual([]);
    expect(pickWeek(input({ signals: [stall(PRO, 4)], cards: declinedCards("plan_stall", 1) })).resting).toEqual([]);
    // A rest of the home organisation's own count keeps the number.
    const own = pickWeek(input({ signals: [sig("checks_failing", "checks_failing:0123456789abcdef", 3)], cards: declinedCards("checks_failing", 2) }));
    expect(own.resting[0]!.rest).toEqual({ signal: "checks_failing", since: W, until: "2027-W22", n: 3 });
  });

  it("wakes when its number doubles, not at 1.9 times", () => {
    expect(wakes("checks_failing", 10, 19)).toBe(false);
    expect(wakes("checks_failing", 10, 20)).toBe(true);
    const rest: RetroRest = { signal: "checks_failing", since: "2027-W16", until: "2027-W20", n: 10 };
    const at = (n: number) => pickWeek(input({ signals: [sig("checks_failing", "checks_failing:0123456789abcdef", n)], rests: [rest] }));
    expect(at(19).resting.map((r) => r.rest)).toEqual([rest]);
    expect(at(19).picks).toEqual([]);
    expect(at(20).woke).toEqual(["checks_failing"]);
    expect(at(20).picks.map((p) => p.signal)).toEqual(["checks_failing"]);
  });

  it("wakes a rest that began at 0 only when its signal fires again", () => {
    const own: RetroRest = { signal: "read_worse", since: "2027-W17", until: "2027-W21", n: 0 };
    expect(pickWeek(input({ rests: [own] })).resting.map((r) => r.rest)).toEqual([own]);
    expect(pickWeek(input({ signals: [sig("read_worse", "read_worse:wt_aaaaaaaaaaaaaaaaaaae", 1)], rests: [own] })).woke).toEqual(["read_worse"]);
    const fleet: RetroRest = { signal: "plan_stall", since: "2027-W17", until: "2027-W21", cells: [] };
    expect(restStart(fleet, new Map())).toBe(0);
    expect(pickWeek(input({ signals: [{ ...stall(PRO, 2), signal: "stall_under", fires: false, card: undefined }], rests: [fleet] })).woke).toEqual([]);
    expect(pickWeek(input({ signals: [stall(PRO, 3)], rests: [fleet] })).woke).toEqual(["plan_stall"]);
  });

  it("wakes a rest that began at 4 organisations at 8, reading its cells again, with no count stored", () => {
    const rest: RetroRest = { signal: "plan_stall", since: "2027-W16", until: "2027-W20", cells: [{ id: "fh:edit_mode:2027-W16", cell: "stuck.signalled.p.pro" }] };
    const restRows = new Map([["fh:edit_mode:2027-W16", { stuck: { signalled: { p: { pro: 4 } } } }]]);
    expect(restStart(rest, restRows)).toBe(4);
    const at = (n: number, key = PRO) => pickWeek(input({ signals: [stall(key, n)], rests: [rest], restRows }));
    expect(at(7).woke).toEqual([]);
    expect(stateOf(at(7), PRO)).toBe("resting");
    expect(at(8).woke).toEqual(["plan_stall"]);
    expect(at(8).picks.map((p) => p.key)).toEqual([PRO]);
    // A new key of the rested kind counts: the number is the highest across its keys.
    expect(at(8, "plan_stall:image_style:free:stamped").woke).toEqual(["plan_stall"]);
    // Whatever it read, the rest it keeps holds no count.
    expect(JSON.stringify(at(7).resting)).not.toMatch(/\b[47]\b/);
  });

  it("ends a rest at its week, and never rests a kind again on the cards from before it", () => {
    const rest: RetroRest = { signal: "read_worse", since: "2027-W14", until: W, n: 1 };
    const cards = [card("read_worse", "read_worse:x", "2027-W15", { state: "declined", why: "not_for_us" }), card("read_worse", "read_worse:y", "2027-W17", { state: "declined", why: "not_for_us" })];
    const ended = pickWeek(input({ signals: [sig("read_worse", "read_worse:wt_aaaaaaaaaaaaaaaaaaae", 1)], rests: [rest], cards }));
    expect(ended.resting).toEqual([]);
    expect(ended.picks).toHaveLength(1);
    // A kind that woke this week starts no new rest on the cards that set the last one.
    const woke = pickWeek(input({ signals: [sig("read_worse", "read_worse:wt_aaaaaaaaaaaaaaaaaaae", 2)], rests: [{ ...rest, until: "2027-W19" }], cards }));
    expect([woke.woke, woke.resting]).toEqual([["read_worse"], []]);
    // And next week, with no rest left in last week's entry, the earlier entry's rest still counts.
    const next = pickWeek(input({ week: "2027-W19", now: new Date(NOW.getTime() + 7 * DAY), signals: [sig("read_worse", "read_worse:wt_aaaaaaaaaaaaaaaaaaae", 1)], cards, lastRested: new Map([["read_worse", "2027-W17"]]) }));
    expect(next.resting).toEqual([]);
  });
});

describe("the entry's lines", () => {
  it("lists a card that was held back, and keeps the order: by state, then by family", () => {
    const a = sig("read_worse", "read_worse:wt_aaaaaaaaaaaaaaaaaaae", 1);
    const b = sig("checks_failing", "checks_failing:0123456789abcdef", 3);
    const lines = entryLines(
      [
        { signal: { ...a, signal: "gaps_due", family: "registry", key: "gaps_due", fires: false, card: undefined }, state: "listed" },
        { signal: b, state: "suggested" },
        { signal: a, state: "suggested" },
      ],
      new Set([b.key]),
    );
    expect(lines.map((l) => [l.key, l.state])).toEqual([
      [a.key, "suggested"],
      // Within a state, by family: the repo before the registry.
      [b.key, "listed"],
      ["gaps_due", "listed"],
    ]);
  });
});
