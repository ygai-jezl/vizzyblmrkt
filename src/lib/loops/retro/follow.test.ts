import { describe, expect, it } from "vitest";
import { lookStart } from "@/lib/work/schedule";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { cellsAt, followUp, followUps, processCheck, type FollowInput, type RepoWeekCounts } from "./follow";
import { RetroFollowUpSchema, type RetroCardSignal } from "./types";
import { checkLineWords, followWhat, RETRO_STEP_WORDS } from "./words";

/**
 * How the weekly retro follows up each task it led to (learning loops step 6), from Work's own
 * lookStart. Made up: Acme's tasks #97, #93, #101 and #126, run in the week of 17 May 2027.
 */

const WEEK = "2027-W20";
const STALL = "plan_stall:image_style:free:stamped";
const CELLS = [{ id: "fh:image_style:2027-W14", cell: "stuck.stamped.p.free" }];

/** Rows across brands: the card's week and the newest closed week, with `then` and `now` organisations stuck. */
const rows = (then: number, now: number) =>
  new Map<string, unknown>([
    ["fh:image_style:2027-W14", { stuck: { stamped: { p: { free: then } } } }],
    [`fh:image_style:${WEEK}`, { stuck: { stamped: { p: { free: now } } } }],
  ]);

function input(signal: RetroCardSignal, over: Partial<FollowInput> = {}): FollowInput {
  return {
    card: { key: signal === "plan_stall" ? STALL : `${signal}:x`, signal, week: "2027-W14" },
    task: { id: "wt_aaaaaaaaaaaaaaaaaaab", ref: 97, title: "Image style learning is stuck on Free", status: "done", closedAt: "2027-04-19T10:00:00.000Z" },
    measureKind: "runs_better",
    lookStart: "2027-04-21T09:00:00.000Z",
    onForUsersAt: "2027-04-21T09:00:00.000Z",
    waitingForUsers: false,
    work: { due: "2027-05-19T07:00:00.000Z", read: null },
    week: WEEK,
    fleet: { cells: CELLS, rows: rows(21, 14) },
    ...over,
  };
}

const house = (s: string) => [...dashesIn(s), ...aiTellsIn(s)];

describe("a follow up of a count across brands", () => {
  it("reads 10 or more as numbers, from when it went on for users", () => {
    const fu = followUp(input("plan_stall"))!;
    expect(fu).toMatchObject({ ref: 97, key: STALL, from: "2027-04-21", was: { n: 21 }, now: { n: 14 }, call: "better" });
    expect(fu.words).toBe("#97 Image style learning is stuck on Free (from the retro of 5 Apr, done 19 Apr, on for users 21 Apr): organisations stuck at Stamped 21, now 14.");
    expect(checkLineWords(fu, followWhat(fu.key, (s) => RETRO_STEP_WORDS[s] ?? s))).toBe("The weekly retro counted 14 organisations stuck at Stamped now, against 21 when it suggested this.");
    expect(RetroFollowUpSchema.safeParse(fu).success).toBe(true);
  });

  it("keeps counts under 10 as fewer than 10, comparing the raw counts in memory", () => {
    const same = followUp(input("plan_stall", { task: { ...input("plan_stall").task, ref: 93, title: "Add the learning key to Pro's catalog" }, fleet: { cells: CELLS, rows: rows(6, 6) } }))!;
    expect(same).toMatchObject({ was: "fewer_than_10", now: "fewer_than_10", call: "same" });
    expect(same.words).toMatch(/: fewer than 10 organisations stuck at Stamped then and now; the retro reads it Same\. Open the Loops section for the counts\.$/);
    expect(JSON.stringify(same)).not.toMatch(/\b6\b/);
    const better = followUp(input("plan_stall", { fleet: { cells: CELLS, rows: rows(8, 4) } }))!;
    expect(better).toMatchObject({ was: "fewer_than_10", now: "fewer_than_10", call: "better" });
    expect(checkLineWords(better, "organisations stuck at Stamped")).toBe(
      "The weekly retro reads it Better: fewer organisations stuck at Stamped than when it suggested this. Both counts are under 10, so they show only in the Loops section.",
    );
    expect(JSON.stringify(better)).not.toMatch(/\b[48]\b/);
    const mixed = followUp(input("plan_stall", { fleet: { cells: CELLS, rows: rows(21, 4) } }))!;
    expect(mixed).toMatchObject({ was: { n: 21 }, now: "fewer_than_10", call: "better" });
    expect(mixed.words).not.toMatch(/\b4\b/);
  });

  it("says a Same reading as many as, and a share as a share, on the check line and in the entry", () => {
    const same = followUp(input("plan_stall", { fleet: { cells: CELLS, rows: rows(6, 6) } }))!;
    expect(checkLineWords(same, followWhat(same.key, (s) => RETRO_STEP_WORDS[s] ?? s))).toBe(
      "The weekly retro reads it Same: about as many organisations stuck at Stamped as when it suggested this. Both counts are under 10, so they show only in the Loops section.",
    );
    const STAMPS = "stamps_lost:post_image";
    const stampCells = [{ id: "fh:post_image:2027-W14", cell: "cov.stamped" }, { id: "fh:post_image:2027-W14", cell: "cov.unstamped" }, { id: "fh:post_image:2027-W14", cell: "cov.lost" }];
    const stampRows = (orgs: number, lostThen: number, lostNow: number) =>
      new Map<string, unknown>([
        ["fh:post_image:2027-W14", { cov: { stamped: 100 - lostThen, unstamped: 0, lost: lostThen, orgs } }],
        [`fh:post_image:${WEEK}`, { cov: { stamped: 100 - lostNow, unstamped: 0, lost: lostNow, orgs } }],
      ]);
    const what = followWhat(STAMPS, (s) => s);
    const counted = followUp(input("stamps_lost", { card: { key: STAMPS, signal: "stamps_lost", week: "2027-W14" }, fleet: { cells: stampCells, rows: stampRows(31, 5, 3) } }))!;
    expect(counted).toMatchObject({ was: { share: 0.05 }, now: { share: 0.03 }, call: "same" });
    expect(counted.words).toMatch(/: the share of saves that lost their stamp 5%, now 3%\.$/);
    expect(checkLineWords(counted, what)).toBe("The weekly retro read the share of saves that lost their stamp at 3% now, against 5% when it suggested this.");
    const floored = followUp(input("stamps_lost", { card: { key: STAMPS, signal: "stamps_lost", week: "2027-W14" }, fleet: { cells: stampCells, rows: stampRows(6, 20, 5) } }))!;
    expect(floored).toMatchObject({ was: null, now: null, call: "better" });
    expect(floored.words).toMatch(/: the share of saves that lost their stamp, fewer than 10 organisations behind it; the retro reads it Better\. Open the Loops section for the counts\.$/);
    expect(checkLineWords(floored, what)).toBe(
      "The weekly retro reads it Better: a smaller share of saves that lost their stamp than when it suggested this. Fewer than 10 organisations are behind it, so the shares show only in the Loops section.",
    );
    for (const fu of [same, counted, floored]) expect(house(`${fu.words} ${checkLineWords(fu, followWhat(fu.key, (s) => s))}`)).toEqual([]);
  });

  it("gives no reading, and says why, when the counts across brands weren't read: off on this copy, or a read that failed", () => {
    const off = followUp(input("plan_stall", { fleet: undefined, fleetUnread: "off" }))!;
    expect(off).toMatchObject({ was: null, now: null, call: "not_read" });
    expect(off.words).toMatch(/: not read this week, since counts across brands are off\.$/);
    const failed = followUp(input("plan_stall", { fleet: undefined, fleetUnread: "failed" }))!;
    expect(failed).toMatchObject({ was: null, now: null, call: "not_read" });
    expect(failed.words).toMatch(/: not read this week, since counts across brands couldn't be read\.$/);
    expect(RetroFollowUpSchema.safeParse(failed).success).toBe(true);
    expect(checkLineWords(off, "organisations stuck at Stamped")).toBe("The weekly retro didn't read it this week: counts across brands weren't read.");
    // A follow up Work counts doesn't need the counts across brands.
    expect(followUp(input("read_worse", { fleet: undefined, fleetUnread: "off" }))!.call).not.toBe("not_read");
  });

  it("gives no reading until a week that starts on or after lookStart has closed, nor while it isn't on for users", () => {
    const early = followUp(input("plan_stall", { lookStart: "2027-05-18T09:00:00.000Z" }))!;
    expect(early).toMatchObject({ from: "2027-05-18", call: "too_few", was: null, now: null });
    const waiting = followUp(input("plan_stall", { waitingForUsers: true, lookStart: "2027-04-26T10:00:00.000Z", onForUsersAt: null }))!;
    expect(waiting).toMatchObject({ call: "not_on_yet", was: null, now: null });
    expect(waiting.words).toMatch(/: not on for users yet\. The retro reads it once it is\.$/);
    expect(checkLineWords(waiting, "")).toBe("Done 26 Apr, not on for users yet. The weekly retro reads it once it is.");
  });

  it("takes Work's own lookStart: a baseline On for users never moves it, and the delivery line off reads from Done", () => {
    const task = { closedAt: "2027-04-19T10:00:00.000Z", delivery: { onForUsersAt: "2027-04-21T09:00:00.000Z", onForUsersObserved: false } } as Parameters<typeof lookStart>[0];
    expect(followUp(input("plan_stall", { lookStart: lookStart(task, { delivery: true }) }))!.from).toBe("2027-04-19");
    const seen = { ...task, delivery: { ...task.delivery!, onForUsersObserved: true } } as Parameters<typeof lookStart>[0];
    expect(followUp(input("plan_stall", { lookStart: lookStart(seen, { delivery: true }) }))!.from).toBe("2027-04-21");
    expect(followUp(input("plan_stall", { lookStart: lookStart(seen, { delivery: false }) }))!.from).toBe("2027-04-19");
  });

  it("stops after 26 weeks, and follows nothing open or dropped", () => {
    // From the week of 19 Apr (W16): 26 weeks on is W42.
    expect(followUp(input("plan_stall", { week: "2027-W42" }))).not.toBeNull();
    expect(followUp(input("plan_stall", { week: "2027-W43" }))).toBeNull();
    expect(followUp(input("plan_stall", { task: { ...input("plan_stall").task, closedAt: null, status: "in_progress" }, lookStart: null }))).toBeNull();
    expect(followUp(input("plan_stall", { task: { ...input("plan_stall").task, status: "dropped" } }))).toBeNull();
  });

  it("reads a share from the same cells in the newest week, with the band, and only from 10 organisations", () => {
    const cov = (stamped: number, lost: number, orgs: number) => ({ cov: { stamped, unstamped: 0, lost, orgs } });
    const cells = [
      { id: "fh:image_style:2027-W14", cell: "cov.stamped" },
      { id: "fh:image_style:2027-W14", cell: "cov.unstamped" },
      { id: "fh:image_style:2027-W14", cell: "cov.lost" },
    ];
    expect(cellsAt(cells, WEEK)[0]).toEqual({ id: `fh:image_style:${WEEK}`, cell: "cov.stamped" });
    const at = (now: { stamped: number; lost: number }, orgs = 31) =>
      followUp(input("stamps_lost", { fleet: { cells, rows: new Map<string, unknown>([["fh:image_style:2027-W14", cov(80, 20, orgs)], [`fh:image_style:${WEEK}`, cov(now.stamped, now.lost, orgs)]]) } }))!;
    expect(at({ stamped: 97, lost: 3 })).toMatchObject({ was: { share: 0.2 }, now: { share: 0.03 }, call: "better" });
    expect(at({ stamped: 82, lost: 18 }).call).toBe("same");
    expect(at({ stamped: 97, lost: 3 }, 8)).toMatchObject({ was: null, now: null, call: "better" });
  });
});

describe("a follow up of a failing check", () => {
  /** Weekly counts: `before` the weeks just before week `at`, the newest last, and `after` from week `at` on. */
  const weeks = (before: Array<[number, number]>, after: Array<[number, number]>, at = 18): RepoWeekCounts[] => [
    ...before.map(([merged, failed], i) => ({ week: `2027-W${String(at - before.length + i).padStart(2, "0")}`, merged, failed, fixes: 0, reverts: 0 })),
    ...after.map(([merged, failed], i) => ({ week: `2027-W${String(at + i).padStart(2, "0")}`, merged, failed, fixes: 0, reverts: 0 })),
  ];
  const MERGED = "2027-04-26T15:00:00.000Z";

  it("counts merges from when its own pull request merged, and reads too few under 10 a side", () => {
    const fu = followUp(
      input("checks_failing", {
        task: { id: "wt_aaaaaaaaaaaaaaaaaaab", ref: 101, title: "Run typecheck before pushing", status: "done", closedAt: "2027-04-24T10:00:00.000Z" },
        card: { key: "checks_failing:0123456789abcdef", signal: "checks_failing", week: "2027-W15" },
        repo: { name: "typecheck", pr: 460, mergedAt: MERGED, weeks: weeks([[5, 1], [6, 1], [5, 1], [6, 1]], [[5, 0], [4, 0]], 17) },
        week: "2027-W19",
      }),
    )!;
    expect(fu).toMatchObject({ from: "2027-04-26", call: "too_few", repo: { name: "typecheck", pr: 460, before: { hits: 4, n: 22 }, after: { hits: 0, n: 9 } } });
    expect(fu.words).toBe(
      "#101 Run typecheck before pushing (from the retro of 12 Apr, merged 26 Apr): merges with the typecheck check failing, 4 of 22 in the 4 weeks before, none of 9 since. Too few to tell yet: the first read needs 10 merges a side.",
    );
    expect(checkLineWords(fu, "")).toBe("The weekly retro counted none of 9 merges with the typecheck check failing since #460 merged, against 4 of 22 before. Too few to tell yet: the first read needs 10 merges a side.");
  });

  it("reads through the verdict's compare only at its looks, and the guard holds a better read back", () => {
    const from = "2027-05-03T00:00:00.000Z";
    expect(processCheck(weeks([[10, 5], [10, 5]], [[10, 0], [10, 0]]), from, "2027-W19")).toMatchObject({ before: { hits: 10, n: 20 }, after: { hits: 0, n: 20 }, call: "better" });
    expect(processCheck(weeks([[10, 5]], [[9, 0]]), from, "2027-W19").call).toBe("too_few");
    expect(processCheck(weeks([[20, 1]], [[20, 10]]), from, "2027-W18").call).toBe("worse");
    // Twice the fix merges and reverts since: the guard reads worse, so the check does too.
    const guarded = weeks([[20, 10]], [[20, 0]]).map((w) => (w.week >= "2027-W18" ? { ...w, fixes: 15, reverts: 3 } : w));
    expect(processCheck(guarded, from, "2027-W18").call).toBe("worse");
  });
});

describe("other follow ups", () => {
  it("lets Work count a Worse read's follow up, and a task held off follow the task it named", () => {
    const worse = followUp(input("read_worse", { measureKind: "used", work: { due: "2027-06-02T07:00:00.000Z", read: null } }))!;
    expect(worse.words).toMatch(/: Work's check is due 2 Jun\.$/);
    expect(followUp(input("read_worse", { measureKind: "used", work: { due: null, read: "better" } }))).toMatchObject({ call: "better" });
    const doneWin = followUp(input("read_worse", { measureKind: "done", task: { ...input("read_worse").task, ref: 9, title: "Add allergens to the class booking page" } }))!;
    expect(doneWin.words).toMatch(/^#9 Add allergens to the class booking page \(from the retro of 5 Apr, done 19 Apr, on for users 21 Apr\): Done is the win, so it has no check\. It shows here only\.$/);
    expect(doneWin.call).toBeUndefined();
    const held = followUp(input("held_off", { measureKind: "done", original: { ref: 118, state: "on" } }))!;
    expect(held.words).toMatch(/: #118 is on for users now\.$/);
  });

  it("keeps the 10 due soonest, and how many more, every line in house style and within its cap", () => {
    const items = Array.from({ length: 13 }, (_, i) => ({ fu: followUp(input("plan_stall", { task: { ...input("plan_stall").task, ref: 200 - i } })), due: `2027-06-${String(10 + i).padStart(2, "0")}` }));
    const r = followUps([...items, { fu: null, due: null }]);
    expect(r.followUps.map((f) => f.ref)).toEqual([200, 199, 198, 197, 196, 195, 194, 193, 192, 191]);
    expect(r.more).toBe(3);
    for (const f of r.followUps) {
      expect(house(f.words)).toEqual([]);
      expect(f.words.length).toBeLessThanOrEqual(280);
    }
  });
});
