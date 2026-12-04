import { describe, expect, it } from "vitest";
import type { PullReading } from "@/lib/integrations/githubDelivery";
import { DeliverySchema, type DeliveryPr, type Measure, type TypedLink, type WorkCheck, type WorkDelivery } from "../types";
import {
  checksDue,
  compareDue,
  DELIVERY_CADENCE,
  movedCheck,
  nextDelivery,
  pullDue,
  pullPlanOf,
  readsFit,
  stepWords,
  watchOf,
  type LineCopy,
  type LineOutcome,
  type LineTask,
  type PrFetch,
  type PullPlan,
} from "./line";

/**
 * Work's delivery line (ADR-0038), worked out from made-up reads: Acme's own repo acme/yougrow, and
 * Hearth Bakery's hearth/ovens as another repo. No real repos, people or switches.
 */

const T0 = new Date("2026-12-01T12:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const HEAD = "b".repeat(40);
const HEAD2 = "e".repeat(40);
const MERGE = "a".repeat(40);
const COPY = "c".repeat(40);
const COPY2 = "d".repeat(40);

const PR: TypedLink = { kind: "pull_request", provider: "github", repo: "Acme/YouGrow", number: 118 };
const KEY = "pr:github:acme/yougrow#118";
const PR2: TypedLink = { kind: "pull_request", provider: "github", repo: "acme/yougrow", number: 119 };
const KEY2 = "pr:github:acme/yougrow#119";
const OTHER: TypedLink = { kind: "pull_request", provider: "github", repo: "hearth/ovens", number: 7 };
const OTHER_KEY = "pr:github:hearth/ovens#7";
const SWITCH: TypedLink = { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" };
type PrLink = Extract<TypedLink, { kind: "pull_request" }>;

function copyOf(over: { commit?: string | null; ownRepo?: string | null; switches?: Record<string, "on" | "off">; held?: string[]; resumedAt?: string | null } = {}): LineCopy {
  const switches = over.switches ?? {};
  return {
    commit: over.commit === undefined ? COPY : over.commit,
    ownRepo: over.ownRepo === undefined ? "acme/yougrow" : over.ownRepo,
    switchOf: (name) => (switches[name] ? { state: switches[name]!, since: null } : { state: "not_here", since: null }),
    heldBack: (name) => (over.held ?? []).includes(name),
    resumedAt: over.resumedAt ?? null,
  };
}

function pull(over: Partial<PullReading> = {}, etag: string | null = 'W/"p1"'): PrFetch["pull"] {
  return { value: { state: "open", merged: false, mergedAt: null, mergeCommit: null, headSha: HEAD, base: "main", repoPrivate: false, title: "Shared notebooks", stampedRefs: [12], ...over }, etag };
}

const merged = (mergedAt: Date = T0): PrFetch["pull"] => pull({ state: "merged", merged: true, mergedAt: mergedAt.toISOString(), mergeCommit: MERGE });

function checks(on: "head" | "merge", sha: string, state: "none" | "running" | "waiting" | "passing" | "failing"): PrFetch["checks"] {
  const n = { passed: state === "passing" ? 3 : 0, failed: state === "failing" ? 1 : 0, running: state === "running" ? 2 : 0 };
  return { on, sha, value: { state, ...n, total: n.passed + n.failed + n.running, waiting: state === "waiting" }, etags: { runs: 'W/"r"', suites: 'W/"s"', status: null } };
}

const here = (comparedWith = COPY): PrFetch["here"] => ({ result: { state: "here" }, comparedWith });
const notYet = (comparedWith = COPY): PrFetch["here"] => ({ result: { state: "not_yet" }, comparedWith });

function taskOf(over: Partial<LineTask> = {}): LineTask {
  return { ref: 12, typedLinks: [PR], status: "in_progress", closedAt: null, check: null, measure: null, delivery: null, ...over };
}

function run(task: LineTask, reads: Record<string, PrFetch>, opts: { copy?: LineCopy; now?: Date } = {}): LineOutcome {
  const out = nextDelivery({ task, reads: new Map(Object.entries(reads)), copy: opts.copy ?? copyOf(), timeZone: "Europe/London", now: opts.now ?? T0 });
  // Whatever it gives is what the store can keep.
  if (out.delivery) expect(DeliverySchema.safeParse(out.delivery).success).toBe(true);
  return out;
}

/** Nothing more to read on GitHub while a title is kept: access is looked at once a day. */
const dailyLook = (now: Date = T0) => new Date(now.getTime() + DELIVERY_CADENCE.accessRetryMs).toISOString();

/** The task after a run, as the store would hand it to the next one. */
const after = (task: LineTask, out: LineOutcome): LineTask => ({ ...task, delivery: out.delivery, ...(out.moveCheck ? { check: out.moveCheck } : {}) });

describe("each rung, read from evidence", () => {
  it("reads a draft as Building and an open pull request as In review, with its title and stamp", () => {
    const draft = run(taskOf(), { [KEY]: { pull: pull({ state: "draft" }) } });
    expect(draft.delivery?.step).toBe("building");
    const open = run(taskOf(), { [KEY]: { pull: pull() } });
    expect(open.delivery).toMatchObject({ step: "in_review", prs: [{ key: KEY, state: "open", title: "Shared notebooks", stamped: true, headSha: HEAD, base: "main", etag: { pr: 'W/"p1"' } }] });
    expect(run(taskOf({ ref: 13 }), { [KEY]: { pull: pull() } }).delivery?.prs[0]?.stamped).toBe(false);
  });

  it("walks an own repo pull request from In review to On for users, one row per move", () => {
    let task = taskOf();
    let out = run(task, { [KEY]: { pull: pull(), checks: checks("head", HEAD, "running") } });
    expect(out.rows).toEqual([]);
    task = after(task, out);

    out = run(task, { [KEY]: { pull: merged(at(HOUR)), checks: checks("merge", MERGE, "running"), here: notYet() } }, { now: at(HOUR) });
    expect(out.delivery?.step).toBe("merged");
    expect(out.rows).toEqual([{ moment: "merged", before: "open", after: "merged", detail: { pr: { provider: "github", repo: "Acme/YouGrow", number: 118 }, sha: MERGE, githubAt: at(HOUR).toISOString() } }]);
    expect(out.nextAt).toBe(at(HOUR + DELIVERY_CADENCE.everyRunMs).toISOString());
    task = after(task, out);

    out = run(task, { [KEY]: { checks: checks("merge", MERGE, "passing") } }, { now: at(2 * HOUR) });
    expect(out.rows).toEqual([{ moment: "checks", before: null, after: "passing", detail: { pr: { provider: "github", repo: "Acme/YouGrow", number: 118 }, sha: MERGE, passed: 3, failed: 0 } }]);
    task = after(task, out);

    // The same settled checks read again write nothing more.
    expect(run(task, { [KEY]: { checks: checks("merge", MERGE, "passing") } }, { now: at(3 * HOUR) }).rows).toEqual([]);

    out = run(task, { [KEY]: { here: here(COPY2) } }, { copy: copyOf({ commit: COPY2 }), now: at(4 * HOUR) });
    expect(out.delivery).toMatchObject({ step: "on_for_users", onForUsersAt: at(4 * HOUR).toISOString(), onForUsersObserved: true, offForUsersAt: null, forSomeBrands: false });
    expect(out.rows.map((r) => r.moment)).toEqual(["in_this_copy", "on_for_users"]);
    expect(out.rows[0]).toMatchObject({ before: "not_yet", after: COPY2.slice(0, 12), detail: { commit: COPY2 } });
    expect(out.rows[1]).toMatchObject({ before: "off", after: "on", detail: { pr: { number: 118 }, commit: COPY2, forSomeBrands: false } });
    expect(out.nextAt).toBe(at(4 * HOUR + DELIVERY_CADENCE.everyThirdRunMs).toISOString());
  });

  it("stops another repo's line at Merged, once its merge checks settle, looking at access once a day while it keeps the title", () => {
    let task = taskOf({ typedLinks: [OTHER] });
    let out = run(task, { [OTHER_KEY]: { pull: pull() } });
    task = after(task, out);
    out = run(task, { [OTHER_KEY]: { pull: merged(), checks: checks("merge", MERGE, "running") } });
    expect(out.delivery).toMatchObject({ step: "merged", switches: [], prs: [{ here: null }] });
    expect(out.nextAt).not.toBeNull();
    task = after(task, out);
    out = run(task, { [OTHER_KEY]: { checks: checks("merge", MERGE, "failing") } });
    expect(out.rows.map((r) => [r.moment, r.after])).toEqual([["checks", "failing"]]);
    expect(out.delivery?.step).toBe("merged");
    expect(out.nextAt).toBe(dailyLook());
  });

  it("leaves a closed pull request out of the step, with one row when it closes", () => {
    let task = taskOf({ typedLinks: [PR, PR2] });
    let out = run(task, { [KEY]: { pull: pull() }, [KEY2]: { pull: pull({ state: "draft", headSha: HEAD2 }) } });
    expect(out.delivery?.step).toBe("building");
    task = after(task, out);
    out = run(task, { [KEY]: { pull: pull() }, [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) } });
    expect(out.delivery?.step).toBe("in_review");
    expect(out.rows).toEqual([{ moment: "closed", before: "draft", after: "closed", detail: { pr: { provider: "github", repo: "acme/yougrow", number: 119 } } }]);
    // A closed pull request's pull is still needed, since GitHub lets it be reopened: once a day on its own.
    expect(pullDue(out.delivery!.prs.find((p) => p.key === KEY2))).toBe(true);
    expect(out.nextAt).toBe(at(DELIVERY_CADENCE.everyRunMs).toISOString());
    task = after(task, { ...out });
    // On its own, once a day while it keeps its title.
    const closedOnly = after(taskOf({ typedLinks: [PR2] }), run(taskOf({ typedLinks: [PR2] }), { [KEY2]: { pull: pull({ state: "draft" }) } }));
    const closed = run(closedOnly, { [KEY2]: { pull: pull({ state: "closed" }) } });
    expect(closed.delivery?.step).toBeNull();
    expect(closed.nextAt).toBe(at(DELIVERY_CADENCE.closedMs).toISOString());
  });

  it("reads a closed pull request again, so one reopened on GitHub is back in the step, and its merge is a move", () => {
    // 118 closed, 119 merged and in this copy: On for users through 119 alone.
    let task = taskOf({ typedLinks: [PR, PR2] });
    task = after(task, run(task, { [KEY]: { pull: pull() }, [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { now: at(-DAY) }));
    const merged119 = pull({ state: "merged", merged: true, mergedAt: at(-HOUR).toISOString(), mergeCommit: MERGE, headSha: HEAD2 });
    task = after(task, run(task, { [KEY]: { pull: pull({ state: "closed" }) }, [KEY2]: { pull: merged119, checks: checks("merge", MERGE, "passing"), here: here() } }, { now: at(-HOUR) }));
    expect(task.delivery?.step).toBe("on_for_users");
    // Reopened on GitHub: its pull is read again, and the task is back In review, with no row (nothing went off).
    const reopened = run(task, { [KEY]: { pull: pull() } });
    expect(reopened.delivery?.step).toBe("in_review");
    expect(reopened.rows).toEqual([]);
    expect(reopened.delivery?.prs.find((p) => p.key === KEY)?.seenAt).toBe(T0.toISOString());
    // Reopened and merged between two reads: the merge is a move from the closed reading.
    const mergedAfter = run(task, { [KEY]: { pull: merged(at(-MIN)), checks: checks("merge", MERGE, "passing"), here: here() } });
    expect(mergedAfter.rows.map((r) => [r.moment, r.before])).toEqual([
      ["merged", "closed"],
      ["checks", null],
      ["in_this_copy", null],
    ]);
    expect(mergedAfter.delivery?.step).toBe("on_for_users");
  });

  it("holds the step below In this copy while a closed pull request isn't seen closed this run, as it may have been reopened", () => {
    // 118 closed, 119 merged and not in this copy yet.
    let task = taskOf({ typedLinks: [PR, PR2] });
    task = after(task, run(task, { [KEY]: { pull: pull() }, [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { now: at(-DAY) }));
    const merged119 = pull({ state: "merged", merged: true, mergedAt: at(-HOUR).toISOString(), mergeCommit: MERGE, headSha: HEAD2 });
    task = after(task, run(task, { [KEY]: { pull: pull({ state: "closed" }) }, [KEY2]: { pull: merged119, checks: checks("merge", MERGE, "passing"), here: notYet() } }, { now: at(-HOUR) }));
    expect(task.delivery?.step).toBe("merged");
    // This copy counts COPY2, which has 119; 118's read fails: it may be open again, so the step holds at Merged.
    const c2 = copyOf({ commit: COPY2 });
    for (const failed of [{ failed: { why: "error" as const } }, { cut: true as const }, { failed: { why: "slow_down" as const, until: at(HOUR).toISOString() } }]) {
      const out = run(task, { [KEY]: failed, [KEY2]: { here: here(COPY2) } }, { copy: c2 });
      expect(out.delivery?.step).toBe("merged");
      expect(out.rows.map((r) => r.moment)).toEqual(["in_this_copy"]);
      // Seen closed at the next run: On for users, observed.
      const next = run(after(task, out), { [KEY]: { pull: pull({ state: "closed" }) } }, { copy: c2, now: at(HOUR + MIN) });
      expect(next.delivery?.step).toBe("on_for_users");
      expect(next.rows.map((r) => r.moment)).toEqual(["on_for_users"]);
    }
  });

  it("never moves the step up past a closed pull request this run didn't see closed, from where it was, though another merges", () => {
    // 118 open, 119 closed: In review.
    let task = taskOf({ typedLinks: [PR, PR2] });
    task = after(task, run(task, { [KEY]: { pull: pull() }, [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { now: at(-DAY) }));
    task = after(task, run(task, { [KEY]: { pull: pull() }, [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) } }, { now: at(-HOUR) }));
    expect(task.delivery?.step).toBe("in_review");
    // 118 merges and is in this copy; 119 isn't read this run, and may be open or a draft again on GitHub: the step stays In review.
    const out = run(task, { [KEY]: { pull: merged(at(-MIN)), checks: checks("merge", MERGE, "passing"), here: here() } });
    expect(out.delivery?.step).toBe("in_review");
    expect(out.rows.map((r) => r.moment)).toEqual(["merged", "checks", "in_this_copy"]);
    // Due at once, so the next run reads it ahead of the tasks this run read or left.
    expect(out.nextAt).toBe(T0.toISOString());
    // The next run reads 119, as the step could move up past it, and moves the step once it sees it closed.
    const next = after(task, out);
    const plan = pullPlanOf(next, copyOf(), at(10 * MIN), false);
    expect(pullDue(next.delivery!.prs.find((p) => p.key === KEY2), plan)).toBe(true);
    const seen = run(next, { [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) } }, { now: at(10 * MIN) });
    expect(seen.delivery?.step).toBe("on_for_users");
    expect(seen.rows.map((r) => r.moment)).toEqual(["on_for_users"]);
    // From no step at all: a pull request linked beside one held closed doesn't move it either.
    const closedOnly = after(taskOf({ typedLinks: [PR2] }), run(taskOf({ typedLinks: [PR2] }), { [KEY2]: { pull: pull({ state: "closed" }) } }, { now: at(-HOUR) }));
    const linked = run({ ...closedOnly, typedLinks: [PR2, PR] }, { [KEY]: { pull: pull() } });
    expect(linked.delivery?.step).toBeNull();
  });

  it("takes the least advanced pull request for the task, and one never read keeps it short of In this copy", () => {
    let task = taskOf({ typedLinks: [PR, PR2] });
    const out = run(task, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here() }, [KEY2]: { pull: pull({ headSha: HEAD2 }) } });
    expect(out.delivery?.step).toBe("in_review");
    task = taskOf({ typedLinks: [PR, PR2] });
    const one = run(task, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here() } });
    expect(one.delivery?.prs.map((p) => p.key)).toEqual([KEY]);
    expect(one.delivery?.step).toBe("merged");
    expect(one.nextAt).toBe(at(DELIVERY_CADENCE.everyRunMs).toISOString());
  });
});

describe("the baseline", () => {
  it("writes no rows for first readings, and keeps On for users reached that way as not observed", () => {
    const task = taskOf({ typedLinks: [PR, SWITCH], status: "done", closedAt: at(-2 * DAY).toISOString() });
    const out = run(task, { [KEY]: { pull: merged(at(-3 * DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { copy: copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "on" } }) });
    expect(out.rows).toEqual([]);
    expect(out.moveCheck).toBeNull();
    expect(out.delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false, onForUsersAt: T0.toISOString() });
  });

  const runs7: Measure = { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: "uid_nina", setAt: "2026-11-01T00:00:00.000Z" };
  const check: WorkCheck = { kind: "date", at: "2026-12-06T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: "2026-11-29T12:00:00.000Z", which: "first", counted: null };
  const doneTask = (links: TypedLink[] = [PR]) => taskOf({ typedLinks: links, status: "done", closedAt: "2026-11-29T12:00:00.000Z", measure: runs7, check });

  it("keeps a merged pull request first read only in part a first reading until it is seen whole", () => {
    // Merged 60 days ago and in this copy long since: the first read got the pull request and stopped.
    const mergedLongAgo = merged(at(-60 * DAY));
    for (const first of [{ failed: { why: "error" as const } }, { failed: { why: "slow_down" as const, until: at(5 * MIN).toISOString() } }, { cut: true as const }]) {
      const task = doneTask();
      const part = run(task, { [KEY]: { pull: mergedLongAgo, ...first } });
      expect(part.rows).toEqual([]);
      expect(part.delivery?.prs[0]).toMatchObject({ state: "merged" });
      expect(part.delivery?.prs[0]?.seenAt).toBeUndefined();
      const rest = run(after(task, part), { [KEY]: { checks: checks("merge", MERGE, "passing"), here: here() } }, { now: at(HOUR + MIN) });
      expect(rest.delivery?.step).toBe("on_for_users");
      expect(rest.rows).toEqual([]);
      expect(rest.moveCheck).toBeNull();
      expect(rest.delivery?.onForUsersObserved).toBe(false);
      expect(rest.delivery?.prs[0]?.seenAt).toBe(at(HOUR + MIN).toISOString());
    }
    // Read whole the first time: the same.
    const whole = run(doneTask(), { [KEY]: { pull: mergedLongAgo, checks: checks("merge", MERGE, "passing"), here: here() } });
    expect(whole.rows).toEqual([]);
    expect(whole.delivery?.onForUsersObserved).toBe(false);
  });

  it("reads an open pull request whose checks failed on its first read as observed once it moves", () => {
    // Its pull was read: open, all the line needs from it. Merging and reaching this copy after that is evidence.
    const task = doneTask();
    const part = run(task, { [KEY]: { pull: pull(), failed: { why: "error" } } }, { now: at(-HOUR) });
    expect(part.delivery?.prs[0]?.seenAt).toBe(at(-HOUR).toISOString());
    const out = run(after(task, part), { [KEY]: { pull: merged(at(-10 * MIN)), checks: checks("merge", MERGE, "passing"), here: here() } });
    expect(out.rows.map((r) => r.moment)).toEqual(["merged", "checks", "in_this_copy", "on_for_users"]);
    expect(out.delivery?.onForUsersObserved).toBe(true);
    expect(out.moveCheck).not.toBeNull();
  });

  it("moves from an open reading through a merged one read in parts, once the rest is read", () => {
    let task = doneTask();
    // Open, its head commit's checks asked to slow down: its pull is all the line needs.
    task = after(task, run(task, { [KEY]: { pull: pull(), failed: { why: "slow_down", until: at(-50 * MIN).toISOString() } } }, { now: at(-HOUR) }));
    // Merged, its merge commit's checks failed: the merge was seen.
    const part = run(task, { [KEY]: { pull: merged(at(-30 * MIN)), failed: { why: "error" } } }, { now: at(-20 * MIN) });
    expect(part.rows.map((r) => r.moment)).toEqual(["merged"]);
    // The rest moved after the open reading too.
    const rest = run(after(task, part), { [KEY]: { checks: checks("merge", MERGE, "passing"), here: here() } });
    expect(rest.rows.map((r) => r.moment)).toEqual(["checks", "in_this_copy", "on_for_users"]);
    expect(rest.delivery?.onForUsersObserved).toBe(true);
    expect(rest.moveCheck).toMatchObject({ at: "2026-12-08T08:00:00.000Z" });
  });

  it("keeps On for users a baseline when a newly linked pull request's first reading comes in parts", () => {
    const merged119 = pull({ state: "merged", merged: true, mergedAt: at(-30 * DAY).toISOString(), mergeCommit: MERGE, headSha: HEAD2 });
    // 118 On for users as a baseline (first read merged and in this copy), or observed (read open first).
    const onAsBaseline = (task: LineTask) => after(task, run(task, { [KEY]: { pull: merged(at(-30 * DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { now: at(-2 * DAY) }));
    const onObserved = (task: LineTask) => {
      const open = after(task, run(task, { [KEY]: { pull: pull() } }, { now: at(-3 * DAY) }));
      return after(open, run(open, { [KEY]: { pull: merged(at(-2 * DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { now: at(-2 * DAY) }));
    };
    for (const resumedAt of [null, T0.toISOString()]) {
      for (const on of [onAsBaseline, onObserved]) {
        const copy = copyOf({ resumedAt });
        const task = { ...on(doneTask()), typedLinks: [PR, PR2] };
        expect(task.delivery?.step).toBe("on_for_users");
        // 119, merged 30 days ago and in this copy since, is linked: its first read stops after the pull request.
        const part = run(task, { [KEY2]: { pull: merged119, failed: { why: "error" } } }, { copy });
        expect(part.delivery?.step).toBe("merged");
        expect(part.rows).toEqual([]);
        const rest = run(after(task, part), { [KEY2]: { checks: checks("merge", MERGE, "passing"), here: here() } }, { copy, now: at(10 * MIN) });
        expect(rest.delivery?.step).toBe("on_for_users");
        expect(rest.rows).toEqual([]);
        expect(rest.moveCheck).toBeNull();
        expect(rest.delivery?.onForUsersObserved).toBe(on === onObserved);
      }
    }
  });

  it("never counts a closed pull request toward On for users being observed", () => {
    // 118 read open, then closed: it plays no part in the step.
    let task = doneTask();
    task = after(task, run(task, { [KEY]: { pull: pull() } }, { now: at(-2 * DAY) }));
    task = after(task, run(task, { [KEY]: { pull: pull({ state: "closed" }) } }, { now: at(-DAY) }));
    expect(task.delivery?.step).toBeNull();
    // A person links 119, merged 30 days ago and in this copy since: its first reading is all that moved the step.
    const linked = { ...task, typedLinks: [PR, PR2] };
    const out = run(linked, { [KEY]: { pull: pull({ state: "closed" }) }, [KEY2]: { pull: pull({ state: "merged", merged: true, mergedAt: at(-30 * DAY).toISOString(), mergeCommit: MERGE, headSha: HEAD2 }), checks: checks("merge", MERGE, "passing"), here: here() } });
    expect(out.delivery?.step).toBe("on_for_users");
    expect(out.rows).toEqual([]);
    expect(out.moveCheck).toBeNull();
    expect(out.delivery?.onForUsersObserved).toBe(false);
    // 118 closing while 119 waits in this copy is evidence that moved the step.
    let both = doneTask([PR, PR2]);
    both = after(both, run(both, { [KEY]: { pull: pull() }, [KEY2]: { pull: merged(at(-30 * DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { now: at(-DAY) }));
    expect(both.delivery?.step).toBe("in_review");
    const closes = run(both, { [KEY]: { pull: pull({ state: "closed" }) } });
    expect(closes.rows.map((r) => r.moment)).toEqual(["closed", "on_for_users"]);
    expect(closes.delivery?.onForUsersObserved).toBe(true);
  });
});

describe("switches", () => {
  const own = (switches: Record<string, "on" | "off">, held: string[] = []) => copyOf({ switches, held });
  const mergedHere = (task: LineTask, copy: LineCopy, now = T0) => {
    const first = after(task, run(task, { [KEY]: { pull: pull() } }, { copy, now }));
    return run(first, { [KEY]: { pull: merged(now), checks: checks("merge", MERGE, "passing"), here: here() } }, { copy, now });
  };

  it("needs every named switch here and on for On for users", () => {
    const task = taskOf({ typedLinks: [PR, SWITCH, { kind: "switch", name: "TEAM_SPACES_ENABLED" }] });
    const off = mergedHere(task, own({ SHARED_NOTEBOOKS_ENABLED: "on", TEAM_SPACES_ENABLED: "off" }));
    expect(off.delivery?.step).toBe("in_this_copy");
    expect(off.delivery?.switches.map((s) => [s.name, s.state])).toEqual([
      ["SHARED_NOTEBOOKS_ENABLED", "on"],
      ["TEAM_SPACES_ENABLED", "off"],
    ]);
    // A name this copy doesn't have blocks it too.
    const missing = mergedHere(task, own({ SHARED_NOTEBOOKS_ENABLED: "on" }));
    expect(missing.delivery?.switches.find((s) => s.name === "TEAM_SPACES_ENABLED")?.state).toBe("not_here");
    expect(missing.delivery?.step).toBe("in_this_copy");
    // Waiting for a switch reads every run, with nothing to ask GitHub.
    expect(missing.nextAt).toBe(at(DELIVERY_CADENCE.everyRunMs).toISOString());
  });

  it("counts a switch link with no name, and none at all, as nothing to wait for", () => {
    const none = mergedHere(taskOf({ typedLinks: [PR, { kind: "switch", none: "Ships to everyone at once" }] }), own({}));
    expect(none.delivery).toMatchObject({ step: "on_for_users", switches: [] });
    expect(none.rows.map((r) => r.moment)).toContain("on_for_users");
  });

  it("says On for some brands when a switch is on here but held back", () => {
    const out = mergedHere(taskOf({ typedLinks: [PR, SWITCH] }), own({ SHARED_NOTEBOOKS_ENABLED: "on" }, ["SHARED_NOTEBOOKS_ENABLED"]));
    expect(out.delivery).toMatchObject({ step: "on_for_users", forSomeBrands: true, switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "on", heldBack: true }] });
    expect(out.rows.find((r) => r.moment === "on_for_users")?.detail).toMatchObject({ switches: ["SHARED_NOTEBOOKS_ENABLED"], forSomeBrands: true });
  });

  it("writes nothing while this read can't say how a named switch stands for the commit this copy counts", () => {
    const onTask = after(taskOf(), mergedHere(taskOf(), own({})));
    const named = { ...onTask, typedLinks: [PR, SWITCH] };
    // An instance on another build than the commit counted: a name the copy doesn't keep can't be read.
    const blind: LineCopy = { ...own({}), switchOf: (name) => (name === "SHARED_NOTEBOOKS_ENABLED" ? null : { state: "not_here", since: null }) };
    const out = run(named, {}, { copy: blind, now: at(HOUR) });
    expect(out).toEqual({ delivery: onTask.delivery, rows: [], nextAt: null, moveCheck: null, unread: true });
    // Another repo's line reads no switch, so it writes as usual.
    expect(run(taskOf({ typedLinks: [OTHER, SWITCH] }), { [OTHER_KEY]: { pull: pull() } }, { copy: blind }).unread).toBeUndefined();
  });

  it("reads no switch for a task with only another repo's pull request", () => {
    const out = run(taskOf({ typedLinks: [OTHER, SWITCH] }), { [OTHER_KEY]: { pull: pull() } }, { copy: own({ SHARED_NOTEBOOKS_ENABLED: "on" }) });
    expect(out.delivery?.switches).toEqual([]);
  });

  it("writes off_for_users when a switch goes off, and on again keeps the first observed start", () => {
    const task = taskOf({ typedLinks: [PR, SWITCH] });
    const on = mergedHere(task, own({ SHARED_NOTEBOOKS_ENABLED: "on" }));
    const onTask = after(task, on);
    const off = run(onTask, {}, { copy: own({ SHARED_NOTEBOOKS_ENABLED: "off" }), now: at(HOUR) });
    expect(off.rows).toEqual([{ moment: "off_for_users", before: "on", after: "off", detail: { pr: null, switches: ["SHARED_NOTEBOOKS_ENABLED"] } }]);
    expect(off.delivery).toMatchObject({ step: "in_this_copy", offForUsersAt: at(HOUR).toISOString(), onForUsersAt: T0.toISOString() });
    const again = run(after(onTask, off), {}, { copy: own({ SHARED_NOTEBOOKS_ENABLED: "on" }), now: at(2 * HOUR) });
    expect(again.rows.map((r) => r.moment)).toEqual(["on_for_users"]);
    expect(again.delivery).toMatchObject({ onForUsersAt: T0.toISOString(), offForUsersAt: null, onForUsersObserved: true });
    expect(again.moveCheck).toBeNull();
  });
});

describe("this copy", () => {
  it("marks code that left this copy, and On for users goes off with it", () => {
    let task = taskOf();
    task = after(task, run(task, { [KEY]: { pull: pull() } }));
    task = after(task, run(task, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here() } }));
    expect(task.delivery?.step).toBe("on_for_users");
    const out = run(task, { [KEY]: { here: notYet(COPY2) } }, { copy: copyOf({ commit: COPY2 }), now: at(HOUR) });
    expect(out.delivery?.prs[0]?.here).toEqual({ state: "left", since: at(HOUR).toISOString(), comparedWith: COPY2 });
    expect(out.delivery?.step).toBe("merged");
    expect(out.rows.map((r) => r.moment)).toEqual(["left_this_copy", "off_for_users"]);
    expect(out.rows[0]).toMatchObject({ before: COPY.slice(0, 12), after: COPY2.slice(0, 12), detail: { commit: COPY2 } });
    // Back again is In this copy once more.
    const back = run(after(task, out), { [KEY]: { here: here(COPY) } }, { now: at(2 * HOUR) });
    expect(back.rows.map((r) => [r.moment, r.before])).toEqual([
      ["in_this_copy", "left"],
      ["on_for_users", "off"],
    ]);
  });

  it("holds the step until a compare with this copy's commit answers: code seen in another commit never makes On for users", () => {
    const runs7: Measure = { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: "uid_nina", setAt: "2026-11-01T00:00:00.000Z" };
    const check: WorkCheck = { kind: "date", at: "2026-12-06T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: "2026-11-29T12:00:00.000Z", which: "first", counted: null };
    let task = taskOf({ typedLinks: [PR, SWITCH], status: "done", closedAt: "2026-11-29T12:00:00.000Z", measure: runs7, check });
    const off = copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "off" } });
    task = after(task, run(task, { [KEY]: { pull: pull() } }, { copy: off, now: at(-DAY) }));
    task = after(task, run(task, { [KEY]: { pull: merged(at(-DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { copy: off, now: at(-DAY) }));
    expect(task.delivery?.step).toBe("in_this_copy");
    // This copy now counts COPY2 and the switch on, and no compare with COPY2 has answered: a read
    // that failed, none this run, or a compare GitHub can't answer.
    const moved = copyOf({ commit: COPY2, switches: { SHARED_NOTEBOOKS_ENABLED: "on" } });
    const waits: Array<Record<string, PrFetch>> = [{ [KEY]: { failed: { why: "error" } } }, {}, { [KEY]: { here: { result: { state: "unknown", why: "commit_not_on_github" }, comparedWith: COPY2 } } }];
    for (const reads of waits) {
      const out = run(task, reads, { copy: moved });
      expect(out.delivery).toMatchObject({ step: "in_this_copy", onForUsersAt: null, onForUsersObserved: false });
      expect(out.rows).toEqual([]);
      expect(out.moveCheck).toBeNull();
    }
    // Not in COPY2: the code left, and it was never On for users.
    const gone = run(task, { [KEY]: { here: notYet(COPY2) } }, { copy: moved });
    expect(gone.delivery?.step).toBe("merged");
    expect(gone.rows.map((r) => r.moment)).toEqual(["left_this_copy"]);
    // In COPY2: On for users, with its row naming COPY2 and the check moved.
    const on = run(task, { [KEY]: { here: here(COPY2) } }, { copy: moved });
    expect(on.delivery?.step).toBe("on_for_users");
    expect(on.rows.map((r) => r.moment)).toEqual(["on_for_users"]);
    expect(on.rows[0]?.detail).toMatchObject({ commit: COPY2 });
    expect(on.moveCheck).toMatchObject({ at: "2026-12-08T08:00:00.000Z" });
  });

  it("keeps On for users while a compare with this copy's new commit hasn't answered, then goes off when the code is seen leaving", () => {
    let task = taskOf();
    task = after(task, run(task, { [KEY]: { pull: pull() } }));
    task = after(task, run(task, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here() } }));
    expect(task.delivery?.step).toBe("on_for_users");
    const rolledBack = copyOf({ commit: COPY2 });
    const waiting = run(task, { [KEY]: { failed: { why: "error" } } }, { copy: rolledBack, now: at(HOUR) });
    expect(waiting.delivery?.step).toBe("on_for_users");
    expect(waiting.rows).toEqual([]);
    const out = run(after(task, waiting), { [KEY]: { here: notYet(COPY2) } }, { copy: rolledBack, now: at(2 * HOUR) });
    expect(out.delivery?.step).toBe("merged");
    expect(out.rows.map((r) => r.moment)).toEqual(["left_this_copy", "off_for_users"]);
  });

  it("says when this copy doesn't know its commit or its own repo, and when GitHub won't compare", () => {
    const first = (copy: LineCopy) => after(taskOf(), run(taskOf(), { [KEY]: { pull: pull() } }, { copy }));
    const unknownCommit = copyOf({ commit: null });
    const noCommit = run(first(unknownCommit), { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing") } }, { copy: unknownCommit });
    expect(noCommit.delivery?.prs[0]?.here).toMatchObject({ state: "unknown", why: "commit_unknown" });
    expect(noCommit.nextAt).toBe(at(DELIVERY_CADENCE.everyThirdRunMs).toISOString());

    const noRepo = copyOf({ ownRepo: null });
    const noOwn = run(first(noRepo), { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing") } }, { copy: noRepo });
    expect(noOwn.delivery?.prs[0]?.here).toMatchObject({ state: "unknown", why: "no_own_repo" });
    expect(noOwn.delivery?.step).toBe("merged");
    expect(noOwn.nextAt).toBe(dailyLook());

    const off = run(first(copyOf()), { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: { result: { state: "unknown", why: "compare_off" }, comparedWith: COPY } } });
    expect(off.delivery?.prs[0]?.here).toEqual({ state: "unknown", since: null, comparedWith: null, why: "compare_off", triedWith: COPY });
    expect(off.delivery?.step).toBe("merged");
    // Tried with this commit: asked again at once with a new commit.
    const offTask = after(first(copyOf()), off);
    expect(compareDue(PR as PrLink, off.delivery!.prs[0]!, copyOf({ commit: COPY2 }), T0, watchOf(offTask))).toEqual({ base: MERGE, head: COPY2 });
  });

  it("asks a compare that can't say for code no compare placed again only for a new commit, or at once for Check now", () => {
    // A private repository's compare is refused every time, and a commit GitHub doesn't have, or an
    // answer it can't give, reads the same way again: asking again for the same commit spends a read
    // for nothing, for every line in its watch. Nothing is placed here, so nothing waits on it.
    const unsaid: Array<[string, NonNullable<PrFetch["here"]>["result"], string]> = [
      ["a refusal", { state: "unknown", why: "compare_off" }, "compare_off"],
      ["a commit GitHub doesn't have", { state: "unknown", why: "commit_not_on_github" }, "commit_not_on_github"],
      ["an answer that couldn't be read", { state: "unknown" }, "compare_unreadable"],
    ];
    for (const [what, result, why] of unsaid) {
      let task = taskOf();
      task = after(task, run(task, { [KEY]: { pull: pull() } }));
      const tried = run(task, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: { result, comparedWith: COPY } } });
      expect(tried.delivery?.prs[0]?.here, what).toEqual({ state: "unknown", since: null, comparedWith: null, why, triedWith: COPY });
      expect(tried.delivery?.step, what).toBe("merged");
      task = after(task, tried);
      const due = (copy: LineCopy, now: Date, checkNow = false) => compareDue(PR as PrLink, task.delivery!.prs[0]!, copy, now, watchOf(task), { checkNow }) !== null;
      expect([due(copyOf(), at(HOUR)), due(copyOf(), at(3 * DAY)), due(copyOf(), at(HOUR), true), due(copyOf({ commit: COPY2 }), at(MIN))], what).toEqual([false, false, true, true]);
      // Nothing to ask GitHub until then: every run within the watch, with no call.
      expect(run(task, {}, { now: at(HOUR) }).delivery?.prs[0]?.here, what).toEqual(tried.delivery?.prs[0]?.here);
    }
  });

  it("asks a compare that couldn't say again after an hour, then once a day, and at once for Check now", () => {
    let task = taskOf();
    task = after(task, run(task, { [KEY]: { pull: pull() } }));
    task = after(task, run(task, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: notYet(COPY) } }));
    // This copy counts COPY2, and GitHub refuses the compare (a 403, such as a secondary rate limit).
    const c2 = copyOf({ commit: COPY2 });
    const refused: PrFetch = { here: { result: { state: "unknown", why: "compare_off" }, comparedWith: COPY2 } };
    const first = run(task, { [KEY]: refused }, { copy: c2, now: at(HOUR) });
    // Where the code was last placed stays apart from the commit the compare couldn't say about.
    expect(first.delivery?.prs[0]?.here).toEqual({ state: "not_yet", since: T0.toISOString(), comparedWith: COPY, why: "compare_off", triedWith: COPY2, retryAt: at(2 * HOUR).toISOString() });
    task = after(task, first);
    const due = (now: Date, checkNow = false) => compareDue(PR as PrLink, task.delivery!.prs[0]!, c2, now, watchOf(task), { checkNow }) !== null;
    expect([due(at(HOUR + 15 * MIN)), due(at(HOUR + 15 * MIN), true), due(at(2 * HOUR))]).toEqual([false, true, true]);
    // Refused again: once a day after that.
    const second = run(task, { [KEY]: refused }, { copy: c2, now: at(2 * HOUR) });
    expect(second.delivery?.prs[0]?.here).toMatchObject({ comparedWith: COPY, triedWith: COPY2, retryAt: at(26 * HOUR).toISOString() });
    task = after(task, second);
    expect([due(at(25 * HOUR)), due(at(26 * HOUR))]).toEqual([false, true]);
    // Answered at last: where the code is, with nothing left of the tries.
    const answered = run(task, { [KEY]: { here: here(COPY2) } }, { copy: c2, now: at(26 * HOUR) });
    expect(answered.delivery?.prs[0]?.here).toEqual({ state: "here", since: at(26 * HOUR).toISOString(), comparedWith: COPY2 });
    expect(answered.rows.map((r) => r.moment)).toEqual(["in_this_copy", "on_for_users"]);
  });
});

describe("rows only from evidence", () => {
  const onLine = (links: TypedLink[] = [PR]) => {
    const task = taskOf({ typedLinks: links });
    const first = after(task, run(task, { [KEY]: { pull: pull() } }));
    return after(first, run(first, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here() } }));
  };

  it("keeps where the code was when this copy's commit is unknown or GitHub can't compare, with no row", () => {
    const task = onLine();
    expect(task.delivery?.step).toBe("on_for_users");
    const unknown = run(task, {}, { copy: copyOf({ commit: null }), now: at(HOUR) });
    expect(unknown.delivery?.prs[0]?.here).toEqual({ state: "here", since: T0.toISOString(), comparedWith: COPY, why: "commit_unknown" });
    expect(unknown.delivery?.step).toBe("on_for_users");
    expect(unknown.rows).toEqual([]);
    const notOnGitHub = run(task, { [KEY]: { here: { result: { state: "unknown", why: "commit_not_on_github" }, comparedWith: COPY2 } } }, { copy: copyOf({ commit: COPY2 }), now: at(HOUR) });
    expect(notOnGitHub.delivery?.prs[0]?.here).toEqual({ state: "here", since: T0.toISOString(), comparedWith: COPY, why: "commit_not_on_github", triedWith: COPY2, retryAt: at(2 * HOUR).toISOString() });
    expect(notOnGitHub.delivery?.step).toBe("on_for_users");
    expect(notOnGitHub.rows).toEqual([]);
    // A known commit again: the next compare says where it is, and the note goes.
    const back = run(after(task, unknown), { [KEY]: { here: here(COPY2) } }, { copy: copyOf({ commit: COPY2 }), now: at(2 * HOUR) });
    expect(back.delivery?.prs[0]?.here).toEqual({ state: "here", since: T0.toISOString(), comparedWith: COPY2 });
    expect(back.rows).toEqual([]);
  });

  it("keeps where the code was when GitHub refuses a compare it made before, so the next commit's compare writes no row for code that never left", () => {
    const task = onLine();
    // A 403 on the compare, such as a secondary rate limit with no retry-after: the code was placed before.
    const refused = run(task, { [KEY]: { here: { result: { state: "unknown", why: "compare_off" }, comparedWith: COPY2 } } }, { copy: copyOf({ commit: COPY2 }), now: at(HOUR) });
    expect(refused.delivery?.prs[0]?.here).toEqual({ state: "here", since: T0.toISOString(), comparedWith: COPY, why: "compare_off", triedWith: COPY2, retryAt: at(2 * HOUR).toISOString() });
    expect(refused.delivery?.step).toBe("on_for_users");
    expect(refused.rows).toEqual([]);
    expect(refused.delivery?.prs[0]?.seenAt).toBe(T0.toISOString());
    // The next commit's compare answers: still here, so no row.
    const COPY3 = "9".repeat(40);
    const next = run(after(task, refused), { [KEY]: { here: here(COPY3) } }, { copy: copyOf({ commit: COPY3 }), now: at(2 * HOUR) });
    expect(next.delivery?.prs[0]?.here).toEqual({ state: "here", since: T0.toISOString(), comparedWith: COPY3 });
    expect(next.delivery?.step).toBe("on_for_users");
    expect(next.rows).toEqual([]);
  });

  it("names the commit a compare last placed the code in when it leaves, never one a compare couldn't say about", () => {
    const COPY3 = "9".repeat(40);
    // In this copy with COPY3; this copy rolls back to COPY2, and that compare can't say.
    const task = onLine();
    const c3 = copyOf({ commit: COPY3 });
    const placed = after(task, run(task, { [KEY]: { here: here(COPY3) } }, { copy: c3, now: at(HOUR) }));
    const unsaid = after(placed, run(placed, { [KEY]: { here: { result: { state: "unknown", why: "commit_not_on_github" }, comparedWith: COPY2 } } }, { copy: copyOf({ commit: COPY2 }), now: at(2 * HOUR) }));
    expect(unsaid.delivery?.prs[0]?.here).toMatchObject({ state: "here", comparedWith: COPY3, triedWith: COPY2 });
    // Then to COPY, which says not yet: the code left COPY3.
    const left = run(unsaid, { [KEY]: { here: notYet(COPY) } }, { now: at(3 * HOUR) });
    expect(left.rows[0]).toMatchObject({ moment: "left_this_copy", before: COPY3.slice(0, 12), after: COPY.slice(0, 12) });
    expect(left.delivery?.prs[0]?.here).toEqual({ state: "left", since: at(3 * HOUR).toISOString(), comparedWith: COPY });
  });

  it("moves the step back for a pull request linked since, with no off_for_users row", () => {
    const task = onLine();
    const more = { ...task, typedLinks: [PR, PR2] };
    const out = run(more, { [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { now: at(HOUR) });
    expect(out.delivery?.step).toBe("in_review");
    expect(out.rows).toEqual([]);
    expect(out.delivery?.offForUsersAt).toBeNull();
    // Both in this copy: On for users again, a row now that it was seen.
    const second = after(more, out);
    const merged2 = run(second, { [KEY2]: { pull: pull({ state: "merged", merged: true, mergedAt: at(2 * HOUR).toISOString(), mergeCommit: MERGE, headSha: HEAD2 }), checks: checks("merge", MERGE, "passing"), here: here() } }, { now: at(2 * HOUR) });
    expect(merged2.delivery?.step).toBe("on_for_users");
    expect(merged2.rows.map((r) => r.moment)).toEqual(["merged", "checks", "in_this_copy", "on_for_users"]);
    // It went on for users before: where the measure looks from stays, and no check moves again.
    expect(merged2.delivery).toMatchObject({ onForUsersAt: T0.toISOString(), onForUsersObserved: true, lastOnAt: at(2 * HOUR).toISOString() });
    expect(merged2.moveCheck).toBeNull();
  });

  it("forgets the step when no pull request is left, so one linked later writes no off_for_users", () => {
    const task = onLine();
    const none = run({ ...task, typedLinks: [] }, {});
    expect(none.delivery).toMatchObject({ prs: [], step: null });
    const relinked = run({ ...task, typedLinks: [PR2], delivery: none.delivery }, { [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { now: at(HOUR) });
    expect(relinked.rows).toEqual([]);
    expect(relinked.delivery?.step).toBe("in_review");
  });

  it("writes off_for_users for a newly named switch only once it had been on", () => {
    const task = onLine([PR]);
    const named = { ...task, typedLinks: [PR, SWITCH] };
    const off = run(named, {}, { copy: copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "off" } }), now: at(HOUR) });
    expect(off.delivery?.step).toBe("in_this_copy");
    expect(off.rows).toEqual([]);
  });
});

describe("after the lane stopped for more than a day", () => {
  const runs7: Measure = { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: "uid_nina", setAt: "2026-11-01T00:00:00.000Z" };
  const check: WorkCheck = { kind: "date", at: "2026-12-06T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: "2026-11-29T12:00:00.000Z", which: "first", counted: null };
  const resumed = copyOf({ resumedAt: T0.toISOString() });
  /** Read open three days ago, before the lane stopped; it merged and rolled out meanwhile. */
  const readBefore = (): LineTask => {
    const task = taskOf({ status: "done", closedAt: "2026-11-29T12:00:00.000Z", measure: runs7, check });
    return after(task, run(task, { [KEY]: { pull: pull() } }, { now: at(-3 * DAY) }));
  };
  const mergedHereNow: PrFetch = { pull: merged(at(-2 * DAY)), checks: checks("merge", MERGE, "passing"), here: here() };

  it("reads a pull request not seen since as a baseline: no rows and no moved check", () => {
    const task = readBefore();
    const out = run(task, { [KEY]: mergedHereNow }, { copy: resumed });
    expect(out.delivery?.step).toBe("on_for_users");
    expect(out.rows).toEqual([]);
    expect(out.moveCheck).toBeNull();
    expect(out.delivery).toMatchObject({ onForUsersObserved: false, prs: [{ seenAt: T0.toISOString() }] });
    // A pull request seen since the lane came back reads as usual.
    const seenSince = after(task, run(task, { [KEY]: { pull: pull() } }, { copy: resumed }));
    const usual = run(seenSince, { [KEY]: mergedHereNow }, { copy: resumed, now: at(10 * MIN) });
    expect(usual.rows.map((r) => r.moment)).toEqual(["merged", "checks", "in_this_copy", "on_for_users"]);
    expect(usual.moveCheck).not.toBeNull();
  });

  it("stays a baseline through a first run back whose read failed or was cut short", () => {
    for (const first of [{ failed: { why: "error" as const } }, { failed: { why: "slow_down" as const, until: at(5 * MIN).toISOString() } }, { cut: true as const }]) {
      const task = readBefore();
      const failedRun = run(task, { [KEY]: first }, { copy: resumed });
      expect(failedRun.rows).toEqual([]);
      // Its due time moved past the lane's return with nothing read: still a baseline next time.
      const out = run(after(task, failedRun), { [KEY]: mergedHereNow }, { copy: resumed, now: at(HOUR + MIN) });
      expect(out.delivery?.step).toBe("on_for_users");
      expect(out.rows).toEqual([]);
      expect(out.moveCheck).toBeNull();
      expect(out.delivery?.onForUsersObserved).toBe(false);
    }
    // A pull request read but whose checks were cut short isn't seen whole either.
    const task = readBefore();
    const part = run(task, { [KEY]: { pull: merged(at(-2 * DAY)), cut: true } }, { copy: resumed });
    expect(part.delivery?.prs[0]?.seenAt).toBe(at(-3 * DAY).toISOString());
    const rest = run(after(task, part), { [KEY]: { checks: checks("merge", MERGE, "passing"), here: here() } }, { copy: resumed, now: at(10 * MIN) });
    expect(rest.rows).toEqual([]);
    expect(rest.delivery?.onForUsersObserved).toBe(false);
  });

  it("writes no row for code that reached this copy during the gap when the first compare back couldn't say, for any reason", () => {
    const COPY3 = "9".repeat(40);
    // Merged and not in this copy (C1) before the gap; C2, rolled out meanwhile, holds it.
    let task = taskOf({ status: "done", closedAt: "2026-11-29T12:00:00.000Z", measure: runs7, check });
    task = after(task, run(task, { [KEY]: { pull: pull() } }, { now: at(-4 * DAY) }));
    task = after(task, run(task, { [KEY]: { pull: merged(at(-4 * DAY)), checks: checks("merge", MERGE, "passing"), here: notYet() } }, { now: at(-3 * DAY) }));
    expect(task.delivery?.step).toBe("merged");
    // C2 isn't on GitHub, or GitHub's answer couldn't be read: where the code is stays not yet, and unsaid.
    const answers = [
      { result: { state: "unknown", why: "commit_not_on_github" }, why: "commit_not_on_github" },
      { result: { state: "unknown" }, why: "compare_unreadable" },
    ] as const;
    for (const [resumedAt, answer] of [T0.toISOString(), null].flatMap((r) => answers.map((a) => [r, a] as const))) {
      const c2 = copyOf({ commit: COPY2, resumedAt });
      const unknown = run(task, { [KEY]: { here: { result: answer.result, comparedWith: COPY2 } } }, { copy: c2 });
      expect(unknown.delivery?.prs[0]?.here).toMatchObject({ state: "not_yet", why: answer.why });
      expect(unknown.delivery?.prs[0]?.seenAt).toBe(at(-3 * DAY).toISOString());
      // Nothing to ask until this copy's commit changes: still not seen whole.
      const waiting = run(after(task, unknown), {}, { copy: c2, now: at(10 * MIN) });
      expect(waiting.delivery?.prs[0]?.seenAt).toBe(at(-3 * DAY).toISOString());
      // C3 compares: here. It may have come with C2, during the gap.
      const back = run(after(task, waiting), { [KEY]: { here: here(COPY3) } }, { copy: copyOf({ commit: COPY3, resumedAt }), now: at(20 * MIN) });
      expect(back.delivery?.step).toBe("on_for_users");
      expect(back.delivery?.prs[0]?.seenAt).toBe(at(20 * MIN).toISOString());
      if (resumedAt) {
        expect(back.rows).toEqual([]);
        expect(back.moveCheck).toBeNull();
        expect(back.delivery?.onForUsersObserved).toBe(false);
      } else {
        // With the lane running all along it came while the lane watched: moves, as usual.
        expect(back.rows.map((r) => r.moment)).toEqual(["in_this_copy", "on_for_users"]);
        expect(back.moveCheck).not.toBeNull();
      }
    }
  });

  it("stays a baseline for a task left for a later run, whatever its due time", () => {
    // Fair shares or the deadline left it: never written, so its line is as before the gap.
    const task = readBefore();
    const out = run(task, { [KEY]: mergedHereNow }, { copy: resumed, now: at(20 * MIN) });
    expect(out.rows).toEqual([]);
    expect(out.delivery?.onForUsersObserved).toBe(false);
  });

  it("sees a line with nothing to ask GitHub whole on its first run back, then writes rows as usual", () => {
    // Merged, in this copy, waiting for a switch: no GitHub call while this copy's commit stays.
    const links = [PR, SWITCH];
    let task = taskOf({ typedLinks: links });
    task = after(task, run(task, { [KEY]: { pull: pull() } }, { now: at(-3 * DAY) }));
    task = after(task, run(task, { [KEY]: { pull: merged(at(-3 * DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { now: at(-3 * DAY) }));
    expect(task.delivery?.step).toBe("in_this_copy");
    const on = copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "on" }, resumedAt: T0.toISOString() });
    const off = copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "off" }, resumedAt: T0.toISOString() });
    // The switch went on during the gap: a baseline.
    const back = run(task, {}, { copy: on });
    expect(back.delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false, prs: [{ seenAt: T0.toISOString(), readAt: at(-3 * DAY).toISOString() }] });
    expect(back.rows).toEqual([]);
    // Seen whole since: the switch going off is a row, and on again is observed.
    const wentOff = run(after(task, back), {}, { copy: off, now: at(HOUR) });
    expect(wentOff.rows.map((r) => r.moment)).toEqual(["off_for_users"]);
    const onAgain = run(after(task, wentOff), {}, { copy: on, now: at(2 * HOUR) });
    expect(onAgain.rows.map((r) => r.moment)).toEqual(["on_for_users"]);
    expect(onAgain.delivery?.onForUsersObserved).toBe(true);
  });

  it("writes no off_for_users for a switch while a pull request isn't seen whole since the gap", () => {
    const links = [PR, PR2, SWITCH];
    const sw = (state: "on" | "off", resumedAt: string | null = null) => copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: state }, resumedAt });
    let task = taskOf({ typedLinks: links });
    const both = (p: PrFetch["pull"]) => ({ [KEY]: { pull: p }, [KEY2]: { pull: p } });
    task = after(task, run(task, both(pull()), { copy: sw("on"), now: at(-3 * DAY) }));
    task = after(task, run(task, { [KEY]: { ...mergedHereNow, pull: merged(at(-3 * DAY)) }, [KEY2]: { ...mergedHereNow, pull: merged(at(-3 * DAY)) } }, { copy: sw("on"), now: at(-3 * DAY) }));
    expect(task.delivery?.step).toBe("on_for_users");
    // Back after the gap with the switch off: this copy's commit changed, so both ask GitHub; one fails.
    const copy2 = copyOf({ commit: COPY2, switches: { SHARED_NOTEBOOKS_ENABLED: "off" }, resumedAt: T0.toISOString() });
    const out = run(task, { [KEY]: { here: here(COPY2) }, [KEY2]: { failed: { why: "error" } } }, { copy: copy2 });
    expect(out.delivery?.step).toBe("in_this_copy");
    expect(out.rows).toEqual([]);
  });

  it("writes no off_for_users for a switch that went off during the gap, though every pull request on the line was unlinked meanwhile", () => {
    const sw = (state: "on" | "off", resumedAt: string | null = null) => copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: state }, resumedAt });
    let task = taskOf({ typedLinks: [PR, SWITCH] });
    task = after(task, run(task, { [KEY]: { pull: pull() } }, { copy: sw("on"), now: at(-3 * DAY) }));
    task = after(task, run(task, { [KEY]: { ...mergedHereNow, pull: merged(at(-3 * DAY)) } }, { copy: sw("on"), now: at(-3 * DAY) }));
    expect(task.delivery?.step).toBe("on_for_users");
    // During the gap 118 was unlinked, 119 linked, and the switch turned off. The first run back:
    const relinked = { ...task, typedLinks: [PR2, SWITCH] };
    const out = run(relinked, { [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { copy: sw("off", T0.toISOString()) });
    expect(out.delivery?.step).toBe("in_review");
    expect(out.rows).toEqual([]);
    expect(out.delivery?.offForUsersAt).toBeNull();
    // The same moves after a line written since the lane came back: the switch going off is a row.
    const usual = run(relinked, { [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { copy: sw("off", at(-4 * DAY).toISOString()) });
    expect(usual.rows.map((r) => r.moment)).toEqual(["off_for_users"]);
    expect(usual.delivery?.offForUsersAt).toBe(T0.toISOString());
  });

  it("keeps On for users a baseline while one pull request isn't seen whole since the gap, though another was", () => {
    const links = [PR, PR2];
    const back = copyOf({ commit: COPY2, resumedAt: T0.toISOString() });
    // Before the gap: 118 open, 119 merged and in this copy.
    let task = taskOf({ typedLinks: links, status: "done", closedAt: "2026-11-29T12:00:00.000Z", measure: runs7, check });
    task = after(task, run(task, { [KEY]: { pull: pull() }, [KEY2]: { pull: merged(at(-4 * DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { now: at(-3 * DAY) }));
    expect(task.delivery?.step).toBe("in_review");
    // 118 merged and rolled out meanwhile. The first run back: 119 is seen whole, 118's read fails or is cut short.
    for (const first of [{ failed: { why: "error" as const } }, { cut: true as const }]) {
      const r1 = run(task, { [KEY]: first, [KEY2]: { here: here(COPY2) } }, { copy: back });
      expect(r1.rows).toEqual([]);
      const r2 = run(after(task, r1), { [KEY]: { ...mergedHereNow, here: here(COPY2) } }, { copy: back, now: at(HOUR + MIN) });
      expect(r2.delivery?.step).toBe("on_for_users");
      expect(r2.rows).toEqual([]);
      expect(r2.moveCheck).toBeNull();
      expect(r2.delivery?.onForUsersObserved).toBe(false);
    }
    // 118 merged and in this copy before the gap, 119 open: 119 merges meanwhile and its first read back fails.
    let other = taskOf({ typedLinks: links, status: "done", closedAt: "2026-11-29T12:00:00.000Z", measure: runs7, check });
    other = after(other, run(other, { [KEY]: { pull: merged(at(-4 * DAY)), checks: checks("merge", MERGE, "passing"), here: here() }, [KEY2]: { pull: pull() } }, { now: at(-3 * DAY) }));
    const same = copyOf({ resumedAt: T0.toISOString() });
    const o1 = run(other, { [KEY2]: { failed: { why: "error" } } }, { copy: same });
    expect(o1.delivery?.prs.find((p) => p.key === KEY)?.seenAt).toBe(T0.toISOString());
    const o2 = run(after(other, o1), { [KEY2]: mergedHereNow }, { copy: same, now: at(HOUR + MIN) });
    expect(o2.delivery?.step).toBe("on_for_users");
    expect(o2.rows).toEqual([]);
    expect(o2.moveCheck).toBeNull();
    expect(o2.delivery?.onForUsersObserved).toBe(false);
  });

  it("compares code last seen here past its watch on the first run back, so a rollback during the gap is read as a baseline, with no row", () => {
    // Merged 88 days ago and in this copy (COPY2), waiting for its switch.
    const off = (commit: string, resumedAt: string | null = null) => copyOf({ commit, switches: { SHARED_NOTEBOOKS_ENABLED: "off" }, resumedAt });
    let task = taskOf({ typedLinks: [PR, SWITCH] });
    task = after(task, run(task, { [KEY]: { pull: merged(at(-88 * DAY)), checks: checks("merge", MERGE, "passing"), here: here(COPY2) } }, { copy: off(COPY2) }));
    task = after(task, run(task, {}, { copy: off(COPY2), now: at(10 * MIN) }));
    expect(task.delivery).toMatchObject({ step: "in_this_copy", prs: [{ seenAt: at(10 * MIN).toISOString() }] });
    // Rolled back to COPY (without #118) during a gap of three days. Past its 90 days, the first run back still compares it.
    const back = at(3 * DAY);
    const resumed = off(COPY, back.toISOString());
    expect(compareDue(PR as PrLink, task.delivery!.prs[0]!, resumed, back, watchOf(task))).toEqual({ base: MERGE, head: COPY });
    // Not yet: the step leaves In this copy, and nothing since the lane came back said where the code was, so no row.
    const r1 = run(task, { [KEY]: { here: notYet(COPY) } }, { copy: resumed, now: back });
    expect(r1.delivery?.step).toBe("merged");
    expect(r1.rows).toEqual([]);
    expect(r1.delivery?.prs[0]).toMatchObject({ here: { state: "left", comparedWith: COPY }, seenAt: back.toISOString() });
  });

  it("reads On for users past its 30 days whole on the first run back after a gap that changed the commit, so a switch going off after writes its row", () => {
    const sw = (state: "on" | "off", commit = COPY, resumedAt: string | null = null) => copyOf({ commit, switches: { SHARED_NOTEBOOKS_ENABLED: state }, resumedAt });
    let task = taskOf({ typedLinks: [PR, SWITCH] });
    task = after(task, run(task, { [KEY]: { pull: pull() } }, { copy: sw("on") }));
    task = after(task, run(task, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here() } }, { copy: sw("on"), now: at(HOUR) }));
    expect(task.delivery?.step).toBe("on_for_users");
    // Forty days on, after a gap in which COPY2 rolled out: past its 30 days, the first run back compares the code with COPY2.
    const back = at(40 * DAY);
    const resumed = sw("on", COPY2, back.toISOString());
    expect(compareDue(PR as PrLink, task.delivery!.prs[0]!, resumed, back, watchOf(task))).toEqual({ base: MERGE, head: COPY2 });
    const r1 = run(task, { [KEY]: { here: here(COPY2) } }, { copy: resumed, now: back });
    expect(r1.rows).toEqual([]);
    expect(r1.delivery?.prs[0]?.seenAt).toBe(back.toISOString());
    // The switch goes off once the lane is back: the On it leaves was read whole since, so its row.
    const r2 = run(after(task, r1), {}, { copy: sw("off", COPY2, back.toISOString()), now: at(40 * DAY + 10 * MIN) });
    expect(r2.delivery?.step).toBe("in_this_copy");
    expect(r2.rows.map((r) => r.moment)).toEqual(["off_for_users"]);
  });
});

describe("pushes", () => {
  it("only add to the counter: never a row", () => {
    let task = taskOf();
    let out = run(task, { [KEY]: { pull: pull(), checks: checks("head", HEAD, "passing") } });
    expect(out.delivery?.prs[0]?.pushes).toEqual({ checked: 1, failing: 0 });
    task = after(task, out);
    out = run(task, { [KEY]: { pull: pull({ headSha: HEAD2 }), checks: checks("head", HEAD2, "failing") } });
    expect(out.delivery?.prs[0]?.pushes).toEqual({ checked: 2, failing: 1 });
    expect(out.rows).toEqual([]);
    task = after(task, out);
    // Unchanged checks keep their counts.
    out = run(task, { [KEY]: { pull: "unchanged", checks: "unchanged" } });
    expect(out.delivery?.prs[0]).toMatchObject({ pushes: { checked: 2, failing: 1 }, checks: { state: "failing", sha: HEAD2 }, title: "Shared notebooks" });
  });
});

describe("reads that fail", () => {
  const failing = (why: "app_missing" | "permission" | "not_installed" | "no_app" | "classic" | "gitlab" | "error" | "slow_down" | "not_found", extra: Partial<NonNullable<PrFetch["failed"]>> = {}) => ({ [KEY]: { failed: { why, ...extra } } });

  it("keeps why, with the account for owners, and waits a day for access", () => {
    for (const why of ["app_missing", "permission", "not_installed", "no_app", "classic", "gitlab"] as const) {
      const out = run(taskOf(), failing(why, { account: "acme" }));
      expect(out.delivery?.prs[0]?.read).toEqual({ ok: false, why, since: T0.toISOString(), account: "acme" });
      expect(out.nextAt).toBe(at(DAY).toISOString());
      expect(out.rows).toEqual([]);
    }
  });

  it("tries a pull request GitHub can't find once a day for 30 days, then stops, its title cleared", () => {
    // A number typed wrong, never read.
    let task = taskOf();
    task = after(task, run(task, failing("not_found")));
    expect(task.delivery?.prs[0]?.read).toEqual({ ok: false, why: "not_found", since: T0.toISOString() });
    const day29 = run(task, failing("not_found"), { now: at(29 * DAY) });
    expect(day29.nextAt).toBe(dailyLook(at(29 * DAY)));
    expect(run(after(task, day29), failing("not_found"), { now: at(30 * DAY) }).nextAt).toBeNull();
    // Read once, then gone (its repository deleted, or made private): its title goes with it, and nothing is left to look at.
    let seen = taskOf();
    seen = after(seen, run(seen, { [KEY]: { pull: pull() } }));
    seen = after(seen, run(seen, failing("not_found"), { now: at(DAY) }));
    expect(seen.delivery?.prs[0]).toMatchObject({ state: "open", title: "Shared notebooks" });
    const gone = run(seen, failing("not_found"), { now: at(31 * DAY) });
    expect(gone.delivery?.prs[0]).toMatchObject({ state: "open", title: null, stamped: null, read: { ok: false, why: "not_found" } });
    expect(gone.nextAt).toBeNull();
    // Found again before then: read as usual.
    expect(run(seen, { [KEY]: { pull: pull() } }, { now: at(5 * DAY) }).nextAt).toBe(at(5 * DAY + DELIVERY_CADENCE.everyRunMs).toISOString());
  });

  it("waits for GitHub's time after slow_down, and an hour after an error", () => {
    const until = at(20 * MIN).toISOString();
    const slow = run(taskOf(), failing("slow_down", { until }));
    expect(slow.delivery?.prs[0]?.read).toEqual({ ok: false, why: "slow_down", since: T0.toISOString(), until });
    expect(slow.nextAt).toBe(until);
    expect(run(taskOf(), failing("error")).nextAt).toBe(at(HOUR).toISOString());
  });

  it("keeps what an earlier read saw, and a merged pull request with nothing left to read stops once its title is cleared", () => {
    let task = taskOf({ typedLinks: [OTHER] });
    task = after(task, run(task, { [OTHER_KEY]: { pull: pull() } }));
    task = after(task, run(task, { [OTHER_KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing") } }));
    const out = run(task, { [OTHER_KEY]: { failed: { why: "permission" } } });
    expect(out.delivery?.prs[0]).toMatchObject({ state: "merged", title: "Shared notebooks", read: { ok: false, why: "permission" } });
    expect(out.nextAt).toBe(dailyLook());
    const cleared = run(after(task, out), { [OTHER_KEY]: { failed: { why: "permission" } } }, { now: at(30 * DAY) });
    expect(cleared.delivery?.prs[0]).toMatchObject({ state: "merged", title: null, stamped: null });
    expect(cleared.nextAt).toBeNull();
  });

  it("clears a finished pull request's title 30 days after access ends, looked at daily with nothing to read", () => {
    let task = taskOf({ typedLinks: [OTHER] });
    task = after(task, run(task, { [OTHER_KEY]: { pull: pull() } }));
    task = after(task, run(task, { [OTHER_KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing") } }));
    // Access still there: nothing changes but the next look.
    const fine = run(task, { [OTHER_KEY]: { reached: { accepted: true } } }, { now: at(DAY) });
    expect(fine.delivery?.prs[0]).toMatchObject({ title: "Shared notebooks", read: { ok: true } });
    expect(fine.nextAt).toBe(dailyLook(at(DAY)));
    // The brand disconnects GitHub: the day it is seen starts the 30 days.
    task = after(task, run(task, { [OTHER_KEY]: { failed: { why: "no_app" } } }, { now: at(2 * DAY) }));
    expect(task.delivery?.prs[0]).toMatchObject({ title: "Shared notebooks", read: { ok: false, why: "no_app", since: at(2 * DAY).toISOString() } });
    const day31 = run(task, { [OTHER_KEY]: { failed: { why: "no_app" } } }, { now: at(31 * DAY) });
    expect(day31.delivery?.prs[0]?.title).toBe("Shared notebooks");
    const day32 = run(after(task, day31), { [OTHER_KEY]: { failed: { why: "no_app" } } }, { now: at(32 * DAY) });
    expect(day32.delivery?.prs[0]).toMatchObject({ key: OTHER_KEY, state: "merged", title: null, stamped: null });
    expect(day32.nextAt).toBeNull();
    // Connected again before then: the wait is over, and the 30 days start afresh next time.
    const back = run(task, { [OTHER_KEY]: { reached: { accepted: null } } }, { now: at(10 * DAY) });
    expect(back.delivery?.prs[0]?.read).toEqual({ ok: true });
    // A permission wait ends only once the connection notes the reads as accepted.
    const perm = after(task, run(task, { [OTHER_KEY]: { failed: { why: "permission" } } }, { now: at(3 * DAY) }));
    expect(run(perm, { [OTHER_KEY]: { reached: { accepted: null } } }, { now: at(4 * DAY) }).delivery?.prs[0]?.read).toMatchObject({ ok: false, why: "permission" });
    expect(run(perm, { [OTHER_KEY]: { reached: { accepted: true } } }, { now: at(4 * DAY) }).delivery?.prs[0]?.read).toEqual({ ok: true });
  });

  it("clears a closed pull request's title at once when the brand that read it left the organisation, then stops", () => {
    let task = taskOf({ typedLinks: [PR2] });
    task = after(task, run(task, { [KEY2]: { pull: pull({ state: "draft" }) } }));
    task = after(task, run(task, { [KEY2]: { pull: pull({ state: "closed" }) } }));
    expect(task.delivery?.prs[0]?.title).toBe("Shared notebooks");
    const out = run(task, { [KEY2]: { failed: { why: "no_app", brandLeft: true } } }, { now: at(DAY) });
    expect(out.delivery?.prs[0]).toMatchObject({ state: "closed", title: null, stamped: null });
    expect(out.nextAt).toBeNull();
  });

  it("clears the title and stamp 30 days after access ends, keeping the number and state", () => {
    let task = taskOf();
    task = after(task, run(task, { [KEY]: { pull: pull() } }));
    task = after(task, run(task, { [KEY]: { failed: { why: "permission" } } }));
    // A change of access reason keeps when access ended.
    const day29 = run(task, { [KEY]: { failed: { why: "not_installed" } } }, { now: at(29 * DAY) });
    expect(day29.delivery?.prs[0]).toMatchObject({ title: "Shared notebooks", read: { why: "not_installed", since: T0.toISOString() } });
    const day30 = run(after(task, day29), { [KEY]: { failed: { why: "not_installed" } } }, { now: at(30 * DAY) });
    expect(day30.delivery?.prs[0]).toMatchObject({ key: KEY, state: "open", title: null, stamped: null });
    // The App not asking for the reads is this copy's, not the brand's: the title stays.
    const app = run(task, { [KEY]: { failed: { why: "app_missing" } } }, { now: at(40 * DAY) });
    expect(app.delivery?.prs[0]?.title).toBe("Shared notebooks");
  });

  it("clears the title at once when the brand that read it left the organisation", () => {
    let task = taskOf();
    task = after(task, run(task, { [KEY]: { pull: pull() } }));
    const out = run(task, { [KEY]: { failed: { why: "no_app", brandLeft: true } } });
    expect(out.delivery?.prs[0]).toMatchObject({ title: null, stamped: null, state: "open" });
  });

  it("slows down after an answer with few requests left", () => {
    const until = at(30 * MIN).toISOString();
    const out = run(taskOf(), { [KEY]: { pull: pull(), slowDownUntil: until } });
    expect(out.delivery?.prs[0]?.read).toEqual({ ok: true });
    expect(out.nextAt).toBe(until);
  });
});

describe("cadence", () => {
  const onLine = () => {
    const task = taskOf();
    const first = after(task, run(task, { [KEY]: { pull: pull() } }));
    return after(first, run(first, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here() } }));
  };

  it("watches from the latest time it went On for users, so an off and on again is watched afresh", () => {
    const task = taskOf({ typedLinks: [PR, SWITCH] });
    const on = copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "on" } });
    let t = after(task, run(task, { [KEY]: { pull: pull() } }, { copy: on }));
    t = after(t, run(t, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here() } }, { copy: on }));
    expect(t.delivery?.step).toBe("on_for_users");
    t = after(t, run(t, {}, { copy: copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "off" } }), now: at(10 * DAY) }));
    const again = run(t, {}, { copy: on, now: at(40 * DAY) });
    expect(again.rows.map((r) => r.moment)).toEqual(["on_for_users"]);
    expect(again.delivery).toMatchObject({ onForUsersAt: T0.toISOString(), lastOnAt: at(40 * DAY).toISOString() });
    expect(again.nextAt).toBe(at(40 * DAY + DELIVERY_CADENCE.everyThirdRunMs).toISOString());
    // The first time it went on still sets where the measure looks from.
    expect(run(after(t, again), {}, { copy: on, now: at(69 * DAY) }).nextAt).toBe(at(69 * DAY + DELIVERY_CADENCE.everyThirdRunMs).toISOString());
  });

  it("watches On for users every 3rd run for 30 days, then only looks at access daily while it keeps a title", () => {
    const task = onLine();
    expect(run(task, {}, { now: at(29 * DAY) }).nextAt).toBe(at(29 * DAY + DELIVERY_CADENCE.everyThirdRunMs).toISOString());
    expect(run(task, {}, { now: at(31 * DAY) }).nextAt).toBe(dailyLook(at(31 * DAY)));
    const untitled: LineTask = { ...task, delivery: { ...task.delivery!, prs: task.delivery!.prs.map((p) => ({ ...p, title: null })) } };
    expect(run(untitled, {}, { now: at(31 * DAY) }).nextAt).toBeNull();
  });

  it("waits for this copy every run for 90 days after the merge, then only looks at access daily", () => {
    const task = taskOf();
    const first = after(task, run(task, { [KEY]: { pull: pull() } }));
    const waiting = after(first, run(first, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: notYet() } }));
    expect(run(waiting, {}, { now: at(89 * DAY) }).nextAt).toBe(at(89 * DAY + DELIVERY_CADENCE.everyRunMs).toISOString());
    expect(run(waiting, {}, { now: at(91 * DAY) }).nextAt).toBe(dailyLook(at(91 * DAY)));
  });

  it("reads merge checks for a day at most, an old merge once", () => {
    const task = taskOf({ typedLinks: [OTHER] });
    const first = after(task, run(task, { [OTHER_KEY]: { pull: pull() } }));
    const running = run(first, { [OTHER_KEY]: { pull: merged(), checks: checks("merge", MERGE, "running") } });
    expect(running.nextAt).not.toBeNull();
    expect(checksDue(running.delivery!.prs[0]!, at(23 * HOUR))).toEqual({ on: "merge", sha: MERGE });
    expect(checksDue(running.delivery!.prs[0]!, at(25 * HOUR))).toBeNull();
    expect(run(after(first, running), {}, { now: at(25 * HOUR) }).nextAt).toBe(dailyLook(at(25 * HOUR)));
    // An old merge read for the first time has its checks read once.
    expect(checksDue({ state: "merged", headSha: HEAD, mergeCommit: MERGE, mergedAt: at(-30 * DAY).toISOString(), checks: null }, T0)).toEqual({ on: "merge", sha: MERGE });
  });

  it("reads an open pull request or a draft on a task Done or Dropped more than 30 days ago once a day", () => {
    const read = (task: LineTask) => after(task, run(task, { [KEY]: { pull: pull() } }, { now: at(-MIN) }));
    const unchanged: Record<string, PrFetch> = { [KEY]: { pull: "unchanged", checks: "unchanged" } };
    const dropped = read(taskOf({ status: "dropped", closedAt: at(-200 * DAY).toISOString() }));
    expect(run(dropped, unchanged).nextAt).toBe(dailyLook());
    const draft = read(taskOf({ status: "done", closedAt: at(-31 * DAY).toISOString() }));
    expect(run(draft, { [KEY]: { pull: pull({ state: "draft" }) } }).nextAt).toBe(dailyLook());
    // Finished within 30 days, or open: every run.
    expect(run(read(taskOf({ status: "done", closedAt: at(-29 * DAY).toISOString() })), unchanged).nextAt).toBe(at(DELIVERY_CADENCE.everyRunMs).toISOString());
    expect(run(read(taskOf()), unchanged).nextAt).toBe(at(DELIVERY_CADENCE.everyRunMs).toISOString());
    // One never read is read at the next run, whatever the task's age.
    expect(run(taskOf({ status: "dropped", closedAt: at(-200 * DAY).toISOString() }), {}).nextAt).toBe(at(DELIVERY_CADENCE.everyRunMs).toISOString());
  });

  it("reads a pull request's pull until it merges, a closed one too, and stops with no pull request", () => {
    const pr = (state: DeliveryPr["state"]) => ({ state, readAt: T0.toISOString(), seenAt: T0.toISOString(), title: "Shared notebooks" });
    expect(pullDue(undefined)).toBe(true);
    expect(pullDue(pr(null))).toBe(true);
    expect(pullDue(pr("draft"))).toBe(true);
    expect(pullDue(pr("merged"))).toBe(false);
    expect(pullDue(pr("closed"))).toBe(true);
    // When: an open one every run, one on a finished task and a closed one once a day on their own,
    // at once for Check now or after the lane came back, and a closed one whenever the step could rise.
    const plan = (over: Partial<PullPlan> = {}): PullPlan => ({ now: at(HOUR), finished: false, open: true, checkNow: false, rises: false, copy: { resumedAt: null }, ...over });
    expect(pullDue(pr("open"), plan())).toBe(true);
    expect(pullDue(pr("open"), plan({ finished: true }))).toBe(false);
    expect(pullDue(pr("closed"), plan())).toBe(false);
    expect(pullDue(pr("closed"), plan({ now: at(DAY) }))).toBe(true);
    expect(pullDue(pr("closed"), plan({ checkNow: true }))).toBe(true);
    expect(pullDue(pr("closed"), plan({ copy: { resumedAt: at(MIN).toISOString() } }))).toBe(true);
    expect(pullDue(pr("closed"), plan({ rises: true }))).toBe(true);
    // A closed one on a line that isn't live (its task finished, its measure read or none, or its
    // title cleared) rests: read only by Check now or when the step could move up past it.
    const rests = plan({ now: at(DAY), open: false, copy: { resumedAt: at(MIN).toISOString() } });
    expect(pullDue(pr("closed"), rests)).toBe(false);
    expect(pullDue({ ...pr("closed"), title: null }, plan({ now: at(DAY) }))).toBe(false);
    expect(pullDue(pr("closed"), { ...rests, checkNow: true })).toBe(true);
    expect(pullDue(pr("closed"), { ...rests, rises: true })).toBe(true);
    expect(pullDue(pr("open"), { ...rests, finished: true })).toBe(true);
    expect(pullDue(pr("draft"), plan({ finished: true, rises: true }))).toBe(false);
    expect(pullDue(pr("merged"), plan({ checkNow: true }))).toBe(false);
    expect(run(taskOf(), {}).nextAt).toBe(at(DELIVERY_CADENCE.everyRunMs).toISOString());
    expect(run(taskOf({ typedLinks: [SWITCH] }), {})).toEqual({ delivery: null, rows: [], nextAt: null, moveCheck: null });
  });
});

describe("what the line watches", () => {
  const PR_KEYS: Record<string, PrLink> = { [KEY]: PR as PrLink, [KEY2]: PR2 as PrLink };
  /** One read as the lane makes it: GitHub is asked for a compare only where compareDue says, from the task as stored. */
  function laneRun(task: LineTask, reads: Record<string, PrFetch>, copy: LineCopy, now: Date): { out: LineOutcome; compared: string[] } {
    const watch = watchOf(task);
    const compared = Object.keys(PR_KEYS).filter((k) => {
      const prev = task.delivery?.prs.find((p) => p.key === k);
      return prev !== undefined && compareDue(PR_KEYS[k]!, prev, copy, now, watch) !== null;
    });
    for (const k of Object.keys(reads)) if (reads[k]!.here && !compared.includes(k) && reads[k]!.pull === undefined) throw new Error(`the lane wouldn't compare ${k}`);
    return { out: run(task, reads, { copy, now }), compared };
  }
  const onAt = (copy: LineCopy, links: TypedLink[] = [PR]): LineTask => {
    const task = taskOf({ typedLinks: links });
    const first = after(task, run(task, { [KEY]: { pull: pull() } }, { copy }));
    const on = after(first, run(first, { [KEY]: { pull: merged(), checks: checks("merge", MERGE, "passing"), here: here(copy.commit!) } }, { copy, now: at(HOUR) }));
    expect(on.delivery?.step).toBe("on_for_users");
    return on;
  };

  it("compares code last seen here with each commit this copy counts past its 90 days, so a follow-up pull request reaches On for users with its row", () => {
    const c1 = copyOf();
    const c2 = copyOf({ commit: COPY2 });
    let t = onAt(c1);
    // Day 100: this copy counts COPY2, and #119 is linked. #118, last seen in COPY, is compared with COPY2 whatever its age.
    t = { ...t, typedLinks: [PR, PR2] };
    let r = laneRun(t, { [KEY]: { here: here(COPY2) }, [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, c2, at(100 * DAY));
    expect(r.compared).toEqual([KEY]);
    expect(r.out.delivery?.step).toBe("in_review");
    t = after(t, r.out);
    // Day 101: #119 merges and is in COPY2. Nothing holds the step: On for users, with its row.
    const merged2 = pull({ state: "merged", merged: true, mergedAt: at(101 * DAY).toISOString(), mergeCommit: "f".repeat(40), headSha: HEAD2 });
    r = laneRun(t, { [KEY2]: { pull: merged2, checks: checks("merge", "f".repeat(40), "passing"), here: here(COPY2) } }, c2, at(101 * DAY));
    expect(r.compared).toEqual([]);
    expect(r.out.delivery?.step).toBe("on_for_users");
    expect(r.out.rows.map((x) => x.moment)).toEqual(["merged", "checks", "in_this_copy", "on_for_users"]);
  });

  it("compares code last seen here past its 90 days on the daily look, so a switch off and on again each write their row", () => {
    const on = (commit: string) => copyOf({ commit, switches: { SHARED_NOTEBOOKS_ENABLED: "on" } });
    const off = copyOf({ commit: COPY2, switches: { SHARED_NOTEBOOKS_ENABLED: "off" } });
    let t = onAt(on(COPY), [PR, SWITCH]);
    // Day 95, the daily look: the switch is off, and this copy runs COPY2, so the look compares the code with it.
    let r = laneRun(t, { [KEY]: { here: here(COPY2) } }, off, at(95 * DAY));
    expect(r.compared).toEqual([KEY]);
    expect(r.out.delivery?.step).toBe("in_this_copy");
    expect(r.out.rows.map((x) => x.moment)).toEqual(["off_for_users"]);
    t = after(t, r.out);
    // Day 96: the switch is on again. Said for COPY2 already: no compare.
    r = laneRun(t, { [KEY]: { reached: { accepted: true } } }, on(COPY2), at(96 * DAY));
    expect(r.compared).toEqual([]);
    expect(r.out.delivery?.step).toBe("on_for_users");
    expect(r.out.rows.map((x) => x.moment)).toEqual(["on_for_users"]);
  });

  it("compares On for users with each commit this copy counts after its 30 day watch too, at its daily look, so a rollback takes it off", () => {
    const t = onAt(copyOf());
    const c2 = copyOf({ commit: COPY2 });
    expect(laneRun(t, {}, c2, at(29 * DAY)).compared).toEqual([KEY]);
    // Day 31, with the same commit: nothing to compare, and the daily look.
    const same = laneRun(t, { [KEY]: { reached: { accepted: true } } }, copyOf(), at(31 * DAY));
    expect(same.compared).toEqual([]);
    expect(same.out.delivery?.step).toBe("on_for_users");
    expect(same.out.nextAt).toBe(dailyLook(at(31 * DAY)));
    // Day 40: this copy counts COPY2, rolled back to a commit without the code. In this copy holds only for the commit this copy runs.
    const r = laneRun(t, { [KEY]: { here: notYet(COPY2) } }, c2, at(40 * DAY));
    expect(r.compared).toEqual([KEY]);
    expect(r.out.delivery?.step).toBe("merged");
    expect(r.out.rows.map((x) => x.moment)).toEqual(["left_this_copy", "off_for_users"]);
    // Asked and not answered (the read failed): read again at the next run, never left saying On for users for COPY2.
    const failed = run(t, { [KEY]: { failed: { why: "error" } } }, { copy: c2, now: at(40 * DAY) });
    expect(failed.delivery?.step).toBe("on_for_users");
    expect(failed.nextAt).toBe(at(40 * DAY + HOUR).toISOString());
    // Code not yet here waits 90 days after the merge, whatever the task's step was.
    const waiting = { ...t.delivery!.prs[0]!, here: { state: "not_yet" as const, since: T0.toISOString(), comparedWith: COPY } };
    expect(compareDue(PR as PrLink, waiting, c2, at(89 * DAY), watchOf(t))).not.toBeNull();
    expect(compareDue(PR as PrLink, waiting, c2, at(91 * DAY), watchOf(t))).toBeNull();
  });

  it("stops comparing past its watch once the task is finished, its measure read or none, and Check now compares it again", () => {
    const c2 = copyOf({ commit: COPY2 });
    const measured = { ...onAt(copyOf()), status: "done" as const, closedAt: at(2 * HOUR).toISOString(), check: null };
    // Within its 30 day watch it is still compared with a new commit.
    expect(laneRun(measured, {}, c2, at(29 * DAY)).compared).toEqual([KEY]);
    // Past it, with nothing left to look at, it rests with the step it last read, looked at once a day with no GitHub call.
    const r = laneRun(measured, { [KEY]: { reached: { accepted: true } } }, c2, at(40 * DAY));
    expect(r.compared).toEqual([]);
    expect(r.out.delivery?.step).toBe("on_for_users");
    expect(r.out.rows).toEqual([]);
    expect(r.out.nextAt).toBe(dailyLook(at(40 * DAY)));
    expect(compareDue(PR as PrLink, measured.delivery!.prs[0]!, c2, at(40 * DAY), watchOf(measured), { checkNow: true })).not.toBeNull();
    // A Done task whose measure's check is still to come is open: compared as before.
    const looking = { ...measured, check: { kind: "date" as const, at: at(60 * DAY).toISOString(), taskId: null, note: "", setBy: "measure", setAt: T0.toISOString(), which: "first" as const, counted: null } };
    expect(laneRun(looking, {}, c2, at(40 * DAY)).compared).toEqual([KEY]);
  });

  it("stops a line past its watch 30 days after access to its pull request ends, its title cleared, whatever commit this copy counts", () => {
    let t = onAt(copyOf());
    const commits = [COPY2, "f".repeat(40), "9".repeat(40), "8".repeat(40), "7".repeat(40)];
    let out: LineOutcome | null = null;
    for (let day = 31; day <= 91; day += 1) {
      const copy = copyOf({ commit: commits[Math.floor((day - 31) / 12)]! });
      out = run(t, { [KEY]: { failed: { why: "not_installed" } } }, { copy, now: at(day * DAY) });
      t = after(t, out);
      if (out.nextAt === null) break;
    }
    expect(t.delivery?.prs[0]).toMatchObject({ title: null, read: { ok: false, why: "not_installed", since: at(31 * DAY).toISOString() } });
    expect(out?.nextAt).toBeNull();
    expect(compareDue(PR as PrLink, t.delivery!.prs[0]!, copyOf({ commit: "6".repeat(40) }), at(92 * DAY), watchOf(t))).toBeNull();
  });
});

describe("a write that lands after another", () => {
  it("fits only the line its reads were planned from, however it was parsed", () => {
    const task = taskOf();
    const planned = run(task, { [KEY]: { pull: pull() } }).delivery;
    expect(readsFit(planned, planned)).toBe(true);
    expect(readsFit(null, undefined)).toBe(true);
    // The same line with a missing field read as null, or keys in another order.
    const reparsed = JSON.parse(JSON.stringify({ ...planned!, offForUsersAt: undefined, step: planned!.step, prs: planned!.prs })) as WorkDelivery;
    expect(readsFit(reparsed, planned)).toBe(true);
    // Check now (or a run) wrote since: the reads are older than the line.
    const moved = run(after(task, { delivery: planned, rows: [], nextAt: null, moveCheck: null }), { [KEY]: { pull: merged() } }, { now: at(2 * MIN) }).delivery;
    expect(readsFit(moved, planned)).toBe(false);
    expect(readsFit(planned, null)).toBe(false);
  });
});

describe("a measure's check", () => {
  const runs7: Measure = { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: "uid_nina", setAt: "2026-11-01T00:00:00.000Z" };
  const checkAt = (iso: string): WorkCheck => ({ kind: "date", at: iso, taskId: null, note: "", setBy: "measure", setAt: "2026-11-29T12:00:00.000Z", which: "first", counted: null });
  const doneTask = (closedAt: Date, check: WorkCheck | null, over: Partial<LineTask> = {}): LineTask =>
    taskOf({ status: "done", closedAt: closedAt.toISOString(), measure: runs7, check, ...over });

  function onAt(task: LineTask, now: Date): LineOutcome {
    const first = after(task, run(task, { [KEY]: { pull: pull() } }, { now: at(-3 * DAY) }));
    return run(first, { [KEY]: { pull: merged(now), checks: checks("merge", MERGE, "passing"), here: here() } }, { now });
  }

  it("moves a check that isn't due to On for users plus its days, at 08:00 brand time, beside the on_for_users row", () => {
    // Done on 29 November: the check was 6 December 08:00 London.
    const task = doneTask(new Date("2026-11-29T12:00:00.000Z"), checkAt("2026-12-06T08:00:00.000Z"));
    const out = onAt(task, T0);
    expect(out.rows.map((r) => r.moment)).toContain("on_for_users");
    expect(out.moveCheck).toMatchObject({ at: "2026-12-08T08:00:00.000Z", setBy: "measure", which: "first", counted: null });
  });

  it("says On for users again with no row and no moved check when a pull request that never merged is reopened and closed again", () => {
    // Done on 29 November with a 7 day measure; 119 closed, 118 merged and in this copy, the switch
    // on: On for users at the first reading, a baseline.
    const copy = copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "on" } });
    const task = doneTask(new Date("2026-11-29T12:00:00.000Z"), checkAt("2026-12-06T08:00:00.000Z"), { typedLinks: [PR2, PR, SWITCH] });
    const first = after(task, run(task, { [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) }, [KEY]: { pull: merged(at(-DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { copy, now: at(-HOUR) }));
    expect(first.delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    // 119 reopened on GitHub: In review, with no row, as users still have 118 and the switch.
    const reopened = after(first, run(first, { [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { copy, now: T0 }));
    expect(reopened.delivery?.step).toBe("in_review");
    // Closed again: On for users as it was, users having had it throughout. No row, no moved check,
    // and where it went on stays.
    const closed = run(reopened, { [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) } }, { copy, now: at(HOUR) });
    expect(closed.delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false, onForUsersAt: at(-HOUR).toISOString(), lastOnAt: at(-HOUR).toISOString() });
    expect(closed.rows.map((r) => r.moment)).toEqual(["closed"]);
    expect(closed.moveCheck).toBeNull();
    // Reopened and merged instead: new code reached users, a move with its row and the check moved.
    const merged119 = pull({ state: "merged", merged: true, mergedAt: at(HOUR - MIN).toISOString(), mergeCommit: MERGE, headSha: HEAD2 });
    const mergedOn = run(reopened, { [KEY2]: { pull: merged119, checks: checks("merge", MERGE, "passing"), here: here() } }, { copy, now: at(HOUR) });
    expect(mergedOn.rows.map((r) => r.moment)).toEqual(["merged", "checks", "in_this_copy", "on_for_users"]);
    expect(mergedOn.moveCheck).toMatchObject({ at: "2026-12-08T08:00:00.000Z" });
    // The switch read off while 119 was open: users lost it, so On for users again is a move.
    const off = after(reopened, run(reopened, { [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { copy: copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "off" } }), now: at(30 * MIN) }));
    const back = run(off, { [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) } }, { copy, now: at(HOUR) });
    expect(back.rows.map((r) => r.moment)).toEqual(["closed", "on_for_users"]);
  });

  it("keeps the same On through a read that couldn't say where the code is for a new commit, and a compare saying not yet ends it", () => {
    // As above: On for users at the first reading (118 here in COPY, the switch on), then 119 reopened.
    const on = (commit: string) => copyOf({ commit, switches: { SHARED_NOTEBOOKS_ENABLED: "on" } });
    const task = doneTask(new Date("2026-11-29T12:00:00.000Z"), checkAt("2026-12-06T08:00:00.000Z"), { typedLinks: [PR2, PR, SWITCH] });
    const first = after(task, run(task, { [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) }, [KEY]: { pull: merged(at(-DAY)), checks: checks("merge", MERGE, "passing"), here: here() } }, { copy: on(COPY), now: at(-HOUR) }));
    const reopened = after(first, run(first, { [KEY2]: { pull: pull({ headSha: HEAD2 }) } }, { copy: on(COPY), now: T0 }));
    expect(reopened.delivery?.step).toBe("in_review");
    // This copy counts COPY2, which still holds 118, and the run can't say where 118's code is for
    // it: cut short, a failed read, slow_down, a compare GitHub refused, couldn't place or couldn't
    // read, or none at all. That shows users nothing: the next compare places it here, and 119
    // closed again is the same On, with no row, no moved check and its start kept.
    const unsaid: Array<[string, PrFetch | undefined]> = [
      ["cut short", { cut: true }],
      ["a failed read", { failed: { why: "error" } }],
      ["slow_down", { failed: { why: "slow_down", until: at(20 * MIN).toISOString() } }],
      ["a refusal", { here: { result: { state: "unknown", why: "compare_off" }, comparedWith: COPY2 } }],
      ["a commit GitHub doesn't have", { here: { result: { state: "unknown", why: "commit_not_on_github" }, comparedWith: COPY2 } }],
      ["an answer that couldn't be read", { here: { result: { state: "unknown" }, comparedWith: COPY2 } }],
      ["no read", undefined],
    ];
    for (const [what, read] of unsaid) {
      const blind = after(reopened, run(reopened, { [KEY2]: { pull: pull({ headSha: HEAD2 }) }, ...(read ? { [KEY]: read } : {}) }, { copy: on(COPY2), now: at(10 * MIN) }));
      const placed = after(blind, run(blind, { [KEY2]: { pull: pull({ headSha: HEAD2 }) }, [KEY]: { here: here(COPY2) } }, { copy: on(COPY2), now: at(20 * MIN) }));
      expect(placed.delivery?.step, what).toBe("in_review");
      const closed = run(placed, { [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) } }, { copy: on(COPY2), now: at(HOUR) });
      expect(closed.delivery, what).toMatchObject({ step: "on_for_users", onForUsersObserved: false, onForUsersAt: at(-HOUR).toISOString(), lastOnAt: at(-HOUR).toISOString() });
      expect(closed.rows.map((r) => r.moment), what).toEqual(["closed"]);
      expect(closed.moveCheck, what).toBeNull();
    }
    // A compare that says COPY2 doesn't hold 118 shows users without it: its return is a move.
    const left = after(reopened, run(reopened, { [KEY2]: { pull: pull({ headSha: HEAD2 }) }, [KEY]: { here: notYet(COPY2) } }, { copy: on(COPY2), now: at(10 * MIN) }));
    expect(left.delivery?.prs.find((p) => p.key === KEY)?.here?.state).toBe("left");
    const back = after(left, run(left, { [KEY2]: { pull: pull({ headSha: HEAD2 }) }, [KEY]: { here: here(COPY2) } }, { copy: on(COPY2), now: at(20 * MIN) }));
    const closed = run(back, { [KEY2]: { pull: pull({ state: "closed", headSha: HEAD2 }) } }, { copy: on(COPY2), now: at(HOUR) });
    expect(closed.rows.map((r) => r.moment)).toEqual(["closed", "on_for_users"]);
  });

  it("reads On for users reached by naming, renaming or unnaming a switch as a baseline: no row and no moved check", () => {
    // Done on 29 November with a 7 day measure, the code here, and a switch named with a typo: not here.
    const typo: TypedLink = { kind: "switch", name: "SHARED_NOTEBOOK_ENABLED" };
    const task = doneTask(new Date("2026-11-29T12:00:00.000Z"), checkAt("2026-12-06T08:00:00.000Z"), { typedLinks: [PR, typo] });
    const copy = copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "on" } });
    const first = after(task, run(task, { [KEY]: { pull: pull() } }, { copy, now: at(-3 * DAY) }));
    const inCopy = after(first, run(first, { [KEY]: { pull: merged(T0), checks: checks("merge", MERGE, "passing"), here: here() } }, { copy, now: T0 }));
    expect(inCopy.delivery?.step).toBe("in_this_copy");
    // Three days on, the person fixes the name: the switch was on all along.
    const fixed = run({ ...inCopy, typedLinks: [PR, SWITCH] }, {}, { copy, now: at(3 * DAY) });
    expect(fixed.delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(fixed.rows).toEqual([]);
    expect(fixed.moveCheck).toBeNull();
    // Taking the name off instead reads the same way.
    const unnamed = run({ ...inCopy, typedLinks: [PR] }, {}, { copy, now: at(3 * DAY) });
    expect(unnamed.delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(unnamed.rows).toEqual([]);
    // The line written with the fixed name then reads a switch going off and on again as moves.
    const offCopy = copyOf({ switches: { SHARED_NOTEBOOKS_ENABLED: "off" } });
    const off = run(after({ ...inCopy, typedLinks: [PR, SWITCH] }, fixed), {}, { copy: offCopy, now: at(4 * DAY) });
    expect(off.rows.map((r) => r.moment)).toEqual(["off_for_users"]);
    const again = run(after(after({ ...inCopy, typedLinks: [PR, SWITCH] }, fixed), off), {}, { copy, now: at(5 * DAY) });
    expect(again.rows.map((r) => r.moment)).toEqual(["on_for_users"]);
    expect(again.delivery?.onForUsersObserved).toBe(true);
  });

  it("never moves a check that is due, one a person set, or Done after On for users", () => {
    expect(onAt(doneTask(new Date("2026-11-20T12:00:00.000Z"), checkAt("2026-11-27T08:00:00.000Z")), T0).moveCheck).toBeNull();
    const person: WorkCheck = { ...checkAt("2026-12-06T08:00:00.000Z"), setBy: "uid_nina", which: null };
    expect(onAt(doneTask(new Date("2026-11-29T12:00:00.000Z"), person), T0).moveCheck).toBeNull();
    // Done after the code went On for users: it keeps Done's start.
    expect(movedCheck(doneTask(at(HOUR), checkAt("2026-12-08T08:00:00.000Z")), T0.toISOString(), "Europe/London", at(HOUR))).toBeNull();
    // An open task has no check to move.
    expect(movedCheck(taskOf({ check: checkAt("2026-12-08T08:00:00.000Z"), measure: runs7 }), T0.toISOString(), "Europe/London", T0)).toBeNull();
  });
});

describe("words", () => {
  it("names each rung, and none for no step", () => {
    expect(stepWords("in_review")).toBe("In review");
    expect(stepWords("on_for_users")).toBe("On for users");
    expect(stepWords(null)).toBeNull();
  });
});

describe("what the store keeps", () => {
  it("is always a line the schema reads", () => {
    const d: WorkDelivery | null = run(taskOf({ typedLinks: [PR, PR2, OTHER, SWITCH] }), { [KEY]: { pull: pull() }, [KEY2]: { failed: { why: "permission", account: "acme" } }, [OTHER_KEY]: { pull: merged() } }).delivery;
    expect(DeliverySchema.parse(d)).toEqual(d);
  });
});
