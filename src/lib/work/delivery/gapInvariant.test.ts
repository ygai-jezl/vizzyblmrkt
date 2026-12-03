import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CompareHere, PullReading } from "@/lib/integrations/githubDelivery";
import type { DeliveryCopy } from "@/lib/types/deliveryCopy";
import { typedLinkKey, type DeliveryPr, type DeliveryStep, type Measure, type TypedLink, type WorkCheck, type WorkDelivery } from "../types";
import { BASELINE_GAP_MS, nextCopy, type BuildFacts } from "./copy";
import { lineCopyOf } from "./lane";
import { checksDue, compareDue, nextDelivery, pullDue, type LineCopy, type LineOutcome, type LineTask, type PrFetch } from "./line";

/**
 * The gap baseline invariant of Work's delivery line (ADR-0038), checked over every short sequence
 * of events in a small made-up world: Acme's own repo acme/yougrow, pull requests #118 and #119,
 * the switches SHARED_NOTEBOOKS_ENABLED (S1) and TEAM_SPACES_ENABLED (S2), and this copy's commits
 * C1, C2 and C3. No real repos, people or switches.
 *
 * (a) A change made while the lane wasn't running for more than BASELINE_GAP_MS writes no delivery
 *     row and moves no measure check, however many runs it takes to read it whole.
 * (b) A change made after the lane is back, read against a state read whole after it came back,
 *     writes its row, and On for users moves the check.
 * (c) With no gap at all, every move read against a state read whole writes its row, and a row,
 *     On for users kept as observed or a moved check comes only from a state read whole: never from
 *     a first reading, or one read only in part.
 *
 * The world runs through the pure layer, as the lane would: nextCopy records this copy on a lane
 * run (or doesn't, for a run whose copy write failed), lineCopyOf turns it into the line's view
 * (from no document at all when the copy read failed too), readsFor below asks GitHub what planTask
 * and readFromGitHub would (with a failure at a chosen call), and nextDelivery works out the line,
 * written back as recordWorkDelivery would.
 *
 * The oracle keeps its own marks, never the line's:
 * - A world change is a gap change when the next lane run that records this copy came more than
 *   BASELINE_GAP_MS after the last one: every change since that last run, and every change made
 *   during the gap. It taints what it touched on the line: a pull request's state (merged,
 *   closed), its merge checks, or where its code is (a rollout or rollback that brings it in or
 *   takes it out), all three for a pull request linked, and the task for a switch, a switch named
 *   or no longer named, or a link. A read after the lane came back that sees a pull request whole
 *   (all the line needs: an open one's pull, a merged one's due checks and a compare that said where
 *   its code is) clears its taints, and one that answers only some parts (its pull, its checks, a
 *   compare that said) clears those parts'; any read after it clears the task's. Whether a compare
 *   said where the code is is the oracle's own mark, never the line's note of why it couldn't. Any
 *   row about a tainted part of a pull request, any On or Off for users row, a moved check or On for
 *   users kept as observed while the task or a linked pull request holds a taint, fails (a). A pull
 *   request the line drops (no longer linked) starts again when linked again.
 * - A pull request is clean once a read after the lane last came back saw it whole. A move the line
 *   makes on a clean pull request (merged, closed, merge checks settling, in or out of this copy),
 *   or On or Off for users on evidence while every linked pull request is clean, must write its
 *   row, and On for users observed for the first time must move the measure's check to the day it
 *   went on plus the measure's 30 days, 08:00 London, worked out here and not by the line: (b), or
 *   (c) in a sequence with no gap. A read with no copy document at all (its copy read failed, or
 *   the document was lost and no run has recorded the copy since) can't tell a gap from none, so it
 *   is held to (a) and (c) but no row is asked of it; a copy that starts afresh after its document
 *   was lost can't either, so the lane comes back with it and nothing read before is clean.
 * - Also checked: every row matches a move the line made, once, and the world's truth; a moved
 *   check comes only with an on_for_users row and only the first time On for users is observed;
 *   a read that saw every pull request whole gives the step the world says; and the model's gap and
 *   seen whole agree with the copy's resumed and the line's seenAt.
 *
 * What is covered (each setup below, then every sequence of events up to its depth, 4 to 6):
 * - World changes: #118 or #119 merges (merge checks passing or still running), closes, its merge
 *   checks settle, a rollout of a new commit holding every merged pull request (up to C3), a
 *   rollback to the previous commit (a setup may start with commits of its own), S1 or S2 turned
 *   on or off, #119 (or #118 where the setup says) linked or unlinked, a link going to the end of
 *   the task's links so the read order follows, and S2 named or no longer named where the setup
 *   says. Adjacent world changes that commute are taken in one order only.
 * - Lane events: a run that reads everything; one where GitHub answers 304 for what didn't change;
 *   a run where one pull request's read stops at its first call, at its checks or at its compare (a
 *   5xx error, slow_down, which holds the next reads, the run's deadline, which cuts the pull
 *   requests read after it, or no access); one whose answer came with few requests left, which
 *   holds the reads after it; one where every read fails at its token; a run that leaves the task
 *   (fair shares or the deadline) but records this copy; a run whose copy write fails; Check now
 *   (no copy write, refused while GitHub asked to slow down); and a gap of three days with no lane
 *   run (one or two a sequence, never last). Once there was a gap: a run whose copy read and write
 *   both fail, Check now whose copy read fails (both read no copy document at all), and this copy's
 *   document lost (deleted, unreadable or another backend), so the next run starts afresh (once a
 *   sequence, never last); before a gap they read as with none. A fault no read reaches is the same
 *   as a full run and is pruned. Every sequence ends in a read.
 * - A compare GitHub can't answer: the commit not on GitHub, a body it couldn't read, or a private
 *   repository it won't compare. Its setups are kept apart, and every failure names the kinds of
 *   read that came before it in its sequence.
 * - A seeded random walk then runs 12,000 longer sequences (12 events) over every fault.
 * About 3.6 million sequences in all, in about 25 seconds.
 */

const T0 = Date.parse("2026-12-01T12:00:00.000Z");
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const RUN_MS = 10 * MIN;
const CHANGE_MS = MIN;
const GAP_MS = 3 * DAY;
const SLOW_MS = 15 * MIN;
const TZ = "Europe/London";
const iso = (ms: number) => new Date(ms).toISOString();

const S1 = "SHARED_NOTEBOOKS_ENABLED";
const S2 = "TEAM_SPACES_ENABLED";
const SW_SHORT: Record<string, string> = { [S1]: "S1", [S2]: "S2" };
type PrLink = Extract<TypedLink, { kind: "pull_request" }>;
const PRS: PrLink[] = [
  { kind: "pull_request", provider: "github", repo: "acme/yougrow", number: 118 },
  { kind: "pull_request", provider: "github", repo: "acme/yougrow", number: 119 },
];
const KEYS = PRS.map(typedLinkKey);
const NUMS = PRS.map((p) => p.number);
const HEADS = ["b".repeat(40), "e".repeat(40)];
const MERGES = ["a".repeat(40), "f".repeat(40)];
const COMMITS = ["c".repeat(40), "d".repeat(40), "9".repeat(40)];
const COMMIT_NAMES = ["C1", "C2", "C3"];
const BUILD_SWITCHES: ReadonlySet<string> = new Set([S1, S2]);

const MEASURE_DAYS = 30;
const MEASURE: Measure = { kind: "runs_better", what: "crashes", look: { days: MEASURE_DAYS }, setBy: "uid_acme", setAt: "2026-11-01T00:00:00.000Z" };
const CHECK: WorkCheck = { kind: "date", at: iso(T0 + 20 * DAY), taskId: null, note: "", setBy: "measure", setAt: iso(T0 - 2 * DAY), which: "first", counted: null };

/**
 * Where the measure's check moves when On for users is first observed at `now`: that day in London
 * plus the measure's days, at 08:00 London. Every sequence runs in December, when London keeps UTC,
 * so the day and the hour are UTC's.
 */
function wantedCheckAt(now: number): string {
  const d = new Date(now);
  return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + MEASURE_DAYS, 8));
}

// ---------------------------------------------------------------- the world

interface PrWorld {
  state: "open" | "merged" | "closed";
  mergedAt: number | null;
  checks: "running" | "passing";
}

interface World {
  prs: readonly PrWorld[];
  /** The linked pull requests (by index), in the order the task links them. */
  order: readonly number[];
  sw: Readonly<Record<string, boolean>>;
  /** The switches the task names. */
  named: readonly string[];
  /** The pull requests (by index) each built commit holds. */
  commits: ReadonlyArray<readonly number[]>;
  deployed: number;
}

interface Family {
  /** How many pull requests the world has (#118, then #119). */
  prs: 1 | 2;
  /** The switches turned on or off during the sequence. */
  switches: readonly string[];
  /** Which pull requests a person may link or unlink during the sequence. */
  linkable: readonly number[];
  /** Which switches a person may name on the task, or stop naming, during the sequence. */
  nameable?: readonly string[];
}

type Stage = "first" | "checks" | "compare";
/**
 * A 5xx, slow_down, the run's deadline, no access (a refusal before any GitHub call), an answer
 * with few requests left (the pull request read whole, the reads after it held), or (compare only)
 * a compare GitHub can't answer: the commit not on GitHub, a body it couldn't read, or a private
 * repository it won't compare.
 */
type Kind = "error" | "slow" | "cut" | "access" | "low" | "unknown" | "unreadable" | "off";
interface Fault {
  /** One pull request, or every one (a token for the repo that failed). */
  pr: number | "all";
  stage: Stage;
  kind: Kind;
}

type Ev =
  | { t: "merge"; pr: number; checks: "running" | "passing" }
  | { t: "close"; pr: number }
  | { t: "settle"; pr: number }
  | { t: "deploy" }
  | { t: "rollback" }
  | { t: "toggle"; sw: string }
  | { t: "link"; pr: number }
  | { t: "unlink"; pr: number }
  | { t: "name"; sw: string }
  | { t: "unname"; sw: string }
  | { t: "gap" }
  | { t: "copyGone" }
  | { t: "run"; fault: Fault | null; etags?: true }
  | { t: "left" }
  | { t: "copyFail" }
  | { t: "lost" }
  | { t: "checkNow"; lost?: true };

const WORLD_KINDS = ["merge", "close", "settle", "deploy", "rollback", "toggle", "link", "unlink", "name", "unname"] as const;
type WorldEv = Extract<Ev, { t: (typeof WORLD_KINDS)[number] }>;
const isWorld = (e: Ev): e is WorldEv => (WORLD_KINDS as readonly string[]).includes(e.t);

const KIND_WORDS: Record<Kind, string> = {
  error: "5xx",
  slow: "slow_down",
  cut: "deadline cut",
  access: "no access",
  low: "few requests left",
  unknown: "commit not on GitHub",
  unreadable: "compare body unreadable",
  off: "compare refused, private repository",
};

function label(e: Ev, w: World): string {
  switch (e.t) {
    case "merge":
      return `#${NUMS[e.pr]} merges${e.checks === "running" ? " (merge checks running)" : ""}`;
    case "close":
      return `#${NUMS[e.pr]} closes`;
    case "settle":
      return `#${NUMS[e.pr]} merge checks pass`;
    case "deploy":
      return `rollout ${COMMIT_NAMES[w.deployed]} to ${COMMIT_NAMES[w.commits.length]}`;
    case "rollback":
      return `rollback ${COMMIT_NAMES[w.deployed]} to ${COMMIT_NAMES[w.deployed - 1]}`;
    case "toggle":
      return `${SW_SHORT[e.sw]} ${w.sw[e.sw] ? "off" : "on"}`;
    case "link":
      return `#${NUMS[e.pr]} linked`;
    case "unlink":
      return `#${NUMS[e.pr]} unlinked`;
    case "name":
      return `${SW_SHORT[e.sw]} named on the task`;
    case "unname":
      return `${SW_SHORT[e.sw]} no longer named on the task`;
    case "gap":
      return "gap (no lane run for 3 days)";
    case "copyGone":
      return "this copy's document lost (the next run starts afresh)";
    case "run":
      if (e.etags) return "lane run, GitHub answers 304 for what didn't change";
      if (!e.fault) return "lane run";
      if (e.fault.pr === "all") return `lane run, every read fails at its token (${KIND_WORDS[e.fault.kind]})`;
      if (e.fault.kind === "low") return `lane run, #${NUMS[e.fault.pr]} answers with few requests left (the reads after it wait)`;
      return `lane run, #${NUMS[e.fault.pr]} read stops at its ${e.fault.stage === "first" ? "first call" : e.fault.stage} (${KIND_WORDS[e.fault.kind]})`;
    case "left":
      return "lane run that leaves the task";
    case "copyFail":
      return "lane run whose copy write fails";
    case "lost":
      return "lane run whose copy read and write both fail";
    case "checkNow":
      return e.lost ? "Check now whose copy read fails" : "Check now";
  }
}

function applyWorld(w: World, e: WorldEv, at: number): World {
  switch (e.t) {
    case "merge":
      return { ...w, prs: w.prs.map((p, i) => (i === e.pr ? { state: "merged", mergedAt: at, checks: e.checks } : p)) };
    case "close":
      return { ...w, prs: w.prs.map((p, i) => (i === e.pr ? { ...p, state: "closed" } : p)) };
    case "settle":
      return { ...w, prs: w.prs.map((p, i) => (i === e.pr ? { ...p, checks: "passing" } : p)) };
    case "deploy":
      return { ...w, commits: [...w.commits, w.prs.flatMap((p, i) => (p.state === "merged" ? [i] : []))], deployed: w.commits.length };
    case "rollback":
      return { ...w, deployed: w.deployed - 1 };
    case "toggle":
      return { ...w, sw: { ...w.sw, [e.sw]: !w.sw[e.sw] } };
    case "link":
      return { ...w, order: [...w.order, e.pr] };
    case "unlink":
      return { ...w, order: w.order.filter((i) => i !== e.pr) };
    case "name":
      return { ...w, named: [...w.named, e.sw] };
    case "unname":
      return { ...w, named: w.named.filter((n) => n !== e.sw) };
  }
}

function worldEvents(w: World, fam: Family): WorldEv[] {
  const out: WorldEv[] = [];
  for (let i = 0; i < fam.prs; i += 1) {
    const p = w.prs[i]!;
    if (p.state === "open") out.push({ t: "merge", pr: i, checks: "passing" }, { t: "merge", pr: i, checks: "running" }, { t: "close", pr: i });
    if (p.state === "merged" && p.checks === "running") out.push({ t: "settle", pr: i });
  }
  for (const i of fam.linkable) out.push(w.order.includes(i) ? { t: "unlink", pr: i } : { t: "link", pr: i });
  if (w.commits.length < COMMITS.length) out.push({ t: "deploy" });
  if (w.deployed > 0) out.push({ t: "rollback" });
  for (const sw of fam.switches) out.push({ t: "toggle", sw });
  for (const sw of fam.nameable ?? []) out.push(w.named.includes(sw) ? { t: "unname", sw } : { t: "name", sw });
  return out;
}

/** What a pull request's row reports: its state (merged, closed), its merge checks, or where its code is. */
type Aspect = "state" | "checks" | "here";
const ASPECT_OF: Record<string, Aspect> = { merged: "state", closed: "state", checks: "checks", in_this_copy: "here", left_this_copy: "here" };

/** What one world change does to the line: the pull requests (linked, or still held) and their aspects it touches, and the task (a switch or a link). */
interface Touch {
  kind: WorldEv["t"];
  prs: number[];
  aspects: Aspect[];
  task: boolean;
}

/**
 * A rollout or rollback touches where the code is for each merged pull request it brings in or
 * takes out; a link all of the one linked; a change to an unlinked pull request the line no longer
 * holds, nothing.
 */
function touches(e: WorldEv, w: World, held: readonly string[]): Touch {
  const onLine = (i: number) => w.order.includes(i) || held.includes(KEYS[i]!);
  const moves = (to: readonly number[]) => (i: number) => w.prs[i]!.state === "merged" && w.commits[w.deployed]!.includes(i) !== to.includes(i);
  switch (e.t) {
    case "merge":
      return { kind: e.t, prs: onLine(e.pr) ? [e.pr] : [], aspects: ["state", "checks"], task: false };
    case "close":
      return { kind: e.t, prs: onLine(e.pr) ? [e.pr] : [], aspects: ["state"], task: false };
    case "settle":
      return { kind: e.t, prs: onLine(e.pr) ? [e.pr] : [], aspects: ["checks"], task: false };
    case "link":
      return { kind: e.t, prs: [e.pr], aspects: ["state", "checks", "here"], task: true };
    case "unlink":
    case "name":
    case "unname":
    case "toggle":
      return { kind: e.t, prs: [], aspects: [], task: true };
    case "deploy":
      return { kind: e.t, prs: [0, 1].filter(onLine).filter(moves(w.prs.flatMap((p, i) => (p.state === "merged" ? [i] : [])))), aspects: ["here"], task: false };
    case "rollback":
      return { kind: e.t, prs: [0, 1].filter(onLine).filter(moves(w.commits[w.deployed - 1]!)), aspects: ["here"], task: false };
  }
}

const RANK: Record<WorldEv["t"], number> = { merge: 0, close: 1, settle: 2, deploy: 3, rollback: 4, toggle: 5, link: 6, unlink: 7, name: 8, unname: 9 };
const rankOf = (e: WorldEv) => RANK[e.t] * 10 + ("pr" in e ? e.pr : "sw" in e ? (e.sw === S1 ? 0 : 1) : 0);
/** Links share one quantity: the order of the task's links decides the read order. */
const quantity = (e: WorldEv): string =>
  e.t === "link" || e.t === "unlink" ? "links" : e.t === "name" || e.t === "unname" ? `named:${e.sw}` : "pr" in e ? `pr${e.pr}` : e.t === "toggle" ? e.sw : "commit";
/** Two adjacent world changes give the same world in either order. */
function commute(a: WorldEv, b: WorldEv): boolean {
  if (quantity(a) === quantity(b)) return false;
  if ((a.t === "deploy" && b.t === "merge") || (b.t === "deploy" && a.t === "merge")) return false;
  return true;
}

const factsOf = (w: World): BuildFacts => ({ commit: COMMITS[w.deployed]!, repo: "acme/yougrow", branch: "main", from: "file", switches: BUILD_SWITCHES });
const envOf = (w: World) => (name: string) => (name in w.sw ? (w.sw[name] ? "true" : "false") : undefined);
const NO_HOLD = () => false;

function commitHas(w: World, sha: string, i: number): boolean {
  const k = COMMITS.indexOf(sha);
  return k >= 0 && k < w.commits.length && w.commits[k]!.includes(i);
}

function pullOf(w: World, i: number): PullReading {
  const p = w.prs[i]!;
  const merged = p.state === "merged";
  return {
    state: p.state,
    merged,
    mergedAt: merged ? iso(p.mergedAt!) : null,
    mergeCommit: merged ? MERGES[i]! : null,
    headSha: HEADS[i]!,
    base: "main",
    repoPrivate: false,
    title: "Shared notebooks",
    stampedRefs: [12],
  };
}

function checksOf(state: "running" | "passing") {
  return state === "passing" ? { state, passed: 3, failed: 0, running: 0, total: 3, waiting: false } : { state, passed: 0, failed: 0, running: 2, total: 2, waiting: false };
}

const linkedOf = (w: World, fam: Family) => w.order.filter((i) => i < fam.prs);
const linksOf = (w: World, fam: Family): TypedLink[] => [...linkedOf(w, fam).map((i) => PRS[i]!), ...w.named.map((name): TypedLink => ({ kind: "switch", name }))];

const EMPTY_PR = { state: null, headSha: null, mergeCommit: null, mergedAt: null, checks: null, here: null } as const;

const UNSAID_ANSWER: Partial<Record<Kind, CompareHere>> = {
  unknown: { state: "unknown", why: "commit_not_on_github" },
  unreadable: { state: "unknown" },
  off: { state: "unknown", why: "compare_off" },
};

interface Reads {
  reads: Map<string, PrFetch>;
  /** What the read saw whole, by pull request. */
  whole: boolean[];
  /** The parts GitHub answered, by pull request: its pull (state), its checks, a compare that said where the code is (here). */
  saw: Aspect[][];
  /** The oracle's own mark: the last compare didn't say where the code is. */
  unsaid: boolean[];
  /** The fault (or 304s) reached a read: otherwise the same as a full run. */
  hit: boolean;
}

/**
 * One task's reads, as planTask and readFromGitHub make them: a pull request waiting out GitHub's
 * slow_down isn't read; one with nothing to ask is worked out from the line (its access looked at
 * while it keeps a title); the rest read the pull request while it is new or open, its checks while
 * due, and the compare when this copy's commit changed, in the order the task links them. A fault
 * stops one pull request's read at the call it names (every one's, for a token that failed);
 * slow_down, or an answer with few requests left, holds the installation's later reads, and the
 * deadline cuts them. `whole` is what the read saw whole: all the line needs (an open pull request's
 * pull, a merged one's due checks and compare), with where its code is said. A compare GitHub can't
 * answer didn't say where the code is, so it isn't, nor is a read with nothing to ask after one,
 * until a compare answers: the oracle's own `unsaid` mark keeps that.
 */
function readsFor(task: LineTask, w: World, linked: number[], copy: LineCopy, now: number, fault: Fault | null, unsaid: readonly boolean[], etags: boolean): Reads {
  const nowIso = iso(now);
  const nowDate = new Date(now);
  const reads = new Map<string, PrFetch>();
  const whole: boolean[] = [false, false];
  const saw: Aspect[][] = [[], []];
  const unsaidNext = [...unsaid];
  let hits = 0;
  let notModified = false;
  // What one pull request's read leaves for the ones read after it: GitHub's slow_down (and whether an answer with few requests left set it), or the deadline.
  const after: { slow: string | null; low: boolean; cut: boolean } = { slow: null, low: false, cut: false };
  for (const i of linked) {
    const link = PRS[i]!;
    const key = KEYS[i]!;
    const prev = task.delivery?.prs.find((p) => p.key === key);
    const needPull = pullDue(prev);
    const needChecks = !needPull && prev !== undefined && checksDue(prev, nowDate) !== null;
    const needCompare = !needPull && prev !== undefined && compareDue(link, prev, copy, nowDate) !== null;
    const asks = needPull || needChecks || needCompare;
    const said = !unsaid[i];
    if (prev && !prev.read.ok && prev.read.why === "slow_down" && prev.read.until && prev.read.until > nowIso) {
      // Left unread while GitHub's slow_down lasts.
      whole[i] = !asks && said;
      continue;
    }
    if (!asks) {
      if (prev && prev.title !== null) reads.set(key, { reached: { accepted: true } });
      whole[i] = said;
      continue;
    }
    if (after.slow !== null && after.slow > nowIso) {
      reads.set(key, { failed: { why: "slow_down", until: after.slow } });
      if (after.low) hits += 1;
      continue;
    }
    if (after.cut) {
      reads.set(key, { cut: true });
      continue;
    }
    const f = fault && (fault.pr === i || fault.pr === "all") ? fault : null;
    const stop = (out: PrFetch): PrFetch => {
      hits += 1;
      if (f!.kind === "error") return { ...out, failed: { why: "error" } };
      if (f!.kind === "access") return { ...out, failed: { why: "permission" } };
      if (f!.kind === "slow") {
        after.slow = iso(now + SLOW_MS);
        return { ...out, failed: { why: "slow_down", until: after.slow } };
      }
      after.cut = true;
      return { ...out, cut: true };
    };
    if (f?.stage === "first" && f.kind !== "low") {
      reads.set(key, stop({}));
      continue;
    }
    const out: PrFetch = {};
    let pr: Pick<DeliveryPr, "state" | "headSha" | "mergeCommit" | "mergedAt" | "checks" | "here"> = prev ?? EMPTY_PR;
    if (needPull) {
      const v = pullOf(w, i);
      if (etags && prev?.etag.pr && prev.state === v.state && prev.headSha === v.headSha && prev.mergeCommit === v.mergeCommit) {
        out.pull = "unchanged";
        notModified = true;
      } else {
        out.pull = { value: v, etag: `W/"p${i}"` };
        pr = { ...pr, state: v.state, headSha: v.headSha, mergeCommit: v.mergeCommit, mergedAt: v.mergedAt };
      }
      saw[i]!.push("state");
    }
    const target = checksDue(pr, nowDate);
    if (target) {
      if (f?.stage === "checks") {
        reads.set(key, stop(out));
        // An open pull request's pull is all the line needs: its head commit's checks only count pushes.
        whole[i] = pr.state === "open";
        continue;
      }
      const state = target.on === "head" ? "passing" : w.prs[i]!.checks;
      const same = prev?.checks?.on === target.on && prev.checks.sha === target.sha;
      if (etags && same && prev!.checks!.state === state) {
        out.checks = "unchanged";
        notModified = true;
      } else {
        out.checks = { on: target.on, sha: target.sha, value: checksOf(state), etags: { runs: 'W/"r"', suites: 'W/"s"', status: null } };
      }
      saw[i]!.push("checks");
    }
    const cmp = compareDue(link, { ...pr, here: prev?.here ?? null }, copy, nowDate);
    let unknown = !cmp && pr.state === "merged" && !said;
    if (cmp) {
      const answer = f?.stage === "compare" ? UNSAID_ANSWER[f.kind] : undefined;
      if (answer) {
        hits += 1;
        unknown = true;
        unsaidNext[i] = true;
        out.here = { result: answer, comparedWith: cmp.head };
      } else if (f?.stage === "compare") {
        reads.set(key, stop(out));
        continue;
      } else {
        out.here = { result: { state: commitHas(w, cmp.head, i) ? "here" : "not_yet" }, comparedWith: cmp.head };
        unsaidNext[i] = false;
        saw[i]!.push("here");
      }
    }
    if (f?.kind === "low") {
      // Answered with few requests left: this read is whole, and the installation's later reads wait.
      after.slow = iso(now + SLOW_MS);
      after.low = true;
      out.slowDownUntil = after.slow;
    }
    reads.set(key, out);
    whole[i] = !unknown;
  }
  // A token that failed for every pull request is the same as one pull request's 5xx unless it reached two.
  const hit = etags ? notModified : fault?.pr === "all" ? hits >= 2 : hits > 0;
  return { reads, whole, saw, unsaid: unsaidNext, hit };
}

// ---------------------------------------------------------------- the run

interface TraceEntry {
  label: string;
  world: boolean;
  gap: boolean;
}

interface State {
  now: number;
  world: World;
  copy: DeliveryCopy | null;
  task: LineTask;
  /** What the world changes since the last lane run that recorded this copy touched. */
  sinceRun: readonly Touch[];
  /** The trace index just after that run. */
  runIdx: number;
  /** inGap from a gap until the first lane run that records this copy (the lane is back). */
  phase: "normal" | "inGap";
  epoch: number;
  /** The kinds of gap change each pull request, and the task, still holds: none once absorbed. */
  prTaint: ReadonlyArray<readonly string[]>;
  taskTaint: readonly string[];
  /** The epoch in which each pull request was last read whole after the lane came back. */
  lastClean: ReadonlyArray<number | null>;
  /** The oracle's own mark: each pull request's last compare didn't say where its code is. */
  unsaid: readonly boolean[];
  gaps: number;
  everGap: boolean;
  /** This copy's document was lost once already. */
  docLost: boolean;
  /** The kinds of read in the sequence so far that its failures name. */
  tags: readonly string[];
  trace: readonly TraceEntry[];
  last: Ev | null;
}

interface Problem {
  assertion: string;
  what: string;
  detail: string;
}

const plus = (kinds: readonly string[], k: string) => (kinds.includes(k) ? kinds : [...kinds, k].sort());
/** Taints are "aspect:kind" for a pull request, and the change's kind for the task. */
function taint(pr: ReadonlyArray<readonly string[]>, task: readonly string[], t: Touch): { pr: Array<readonly string[]>; task: readonly string[] } {
  return { pr: pr.map((x, i) => (t.prs.includes(i) ? t.aspects.reduce((acc, a) => plus(acc, `${a}:${t.kind}`), x) : x)), task: t.task ? plus(task, t.kind) : task };
}
const kindsOf = (taints: readonly string[]) => [...new Set(taints.map((x) => x.split(":").pop()!))].sort();
const ofAspect = (taints: readonly string[], a: Aspect) => taints.filter((x) => x.startsWith(`${a}:`));

function initial(world: World): State {
  return {
    now: T0,
    world,
    copy: null,
    task: { ref: 12, typedLinks: [], status: "done", closedAt: iso(T0 - 2 * DAY), check: CHECK, measure: MEASURE, delivery: null },
    sinceRun: [],
    runIdx: 0,
    phase: "normal",
    epoch: 0,
    prTaint: [[], []],
    taskTaint: [],
    lastClean: [null, null],
    unsaid: [false, false],
    gaps: 0,
    everGap: false,
    docLost: false,
    tags: [],
    trace: [],
    last: null,
  };
}

const STEP_ORDER: readonly DeliveryStep[] = ["building", "in_review", "merged", "in_this_copy", "on_for_users"];

/** The step the world says, from a read that saw every linked pull request whole. */
function truthStep(w: World, linked: number[], copy: LineCopy): DeliveryStep | null {
  const live = linked.filter((i) => w.prs[i]!.state !== "closed");
  if (!live.length) return null;
  const steps = live.map((i): DeliveryStep => (w.prs[i]!.state === "open" ? "in_review" : copy.commit && commitHas(w, copy.commit, i) ? "in_this_copy" : "merged"));
  let step = steps.reduce((a, s) => (STEP_ORDER.indexOf(s) < STEP_ORDER.indexOf(a) ? s : a));
  if (step === "in_this_copy" && w.named.every((n) => copy.switchOf(n).state === "on")) step = "on_for_users";
  return step;
}

const PR_MOMENTS = new Set(["merged", "closed", "checks", "in_this_copy", "left_this_copy"]);

/** The moves the line made on one pull request this read, as rows would name them. */
function prMoves(prev: DeliveryPr, next: DeliveryPr): string[] {
  const out: string[] = [];
  if ((prev.state === "open" || prev.state === "draft") && next.state === "merged") out.push("merged");
  if (prev.state !== null && prev.state !== "closed" && next.state === "closed") out.push("closed");
  const c = next.checks;
  if (c?.on === "merge" && c.settledAt && !(prev.checks?.on === "merge" && prev.checks.sha === c.sha && prev.checks.settledAt)) out.push("checks");
  if (prev.here?.state !== "here" && next.here?.state === "here") out.push("in_this_copy");
  if (prev.here?.state === "here" && next.here?.state === "left") out.push("left_this_copy");
  return out;
}

interface ReadCtx {
  task: LineTask;
  linked: number[];
  copy: LineCopy;
  out: LineOutcome;
  whole: boolean[];
  phase: State["phase"];
  now: number;
  /** The read had no copy document at all: it can't tell a gap from none, so no row is asked of it. */
  blind: boolean;
}

function checkRead(s: State, r: ReadCtx): Problem[] {
  const { task, linked, copy, out, whole, phase, now, blind } = r;
  const problems: Problem[] = [];
  const fail = (assertion: string, what: string, detail = "") => problems.push({ assertion, what, detail });
  const prevD: WorkDelivery | null = task.delivery ?? null;
  const nextD = out.delivery;
  const prOf = (d: WorkDelivery | null, i: number) => (i < 0 ? undefined : d?.prs.find((p) => p.key === KEYS[i]));
  const idxOf = (n: number | undefined) => (n === undefined ? -1 : NUMS.indexOf(n));
  const rowsOf = (m: string, i?: number) => out.rows.filter((x) => x.moment === m && (i === undefined || x.detail.pr?.number === NUMS[i]));
  const stepWas = prevD?.step ?? null;
  const stepNow = nextD?.step ?? null;
  const by = (taints: readonly string[]) => `gap changes: ${kindsOf(taints).join(", ")}`;
  const onTaints = [...s.taskTaint, ...linked.flatMap((i) => s.prTaint[i]!)];
  const onRows = rowsOf("on_for_users");
  const offRows = rowsOf("off_for_users");
  const newlyObserved = !prevD?.onForUsersObserved && nextD?.onForUsersObserved === true;
  /** Read whole since the lane last came back, before this read: the oracle's base. */
  const clean = (i: number) => i >= 0 && s.lastClean[i] === s.epoch && prOf(prevD, i) !== undefined;

  // (a) Nothing a gap change did writes a row or moves the check.
  for (const x of out.rows) {
    if (PR_MOMENTS.has(x.moment)) {
      const i = idxOf(x.detail.pr?.number);
      const held = i >= 0 ? ofAspect(s.prTaint[i]!, ASPECT_OF[x.moment]!) : [];
      if (held.length) fail("a", `${x.moment} row for a pull request changed during the gap`, `#${NUMS[i]} ${JSON.stringify({ before: x.before, after: x.after })}, ${by(held)}`);
    } else if (onTaints.length) {
      fail("a", `${x.moment} row while the task holds a change made during the gap`, `step ${stepWas} to ${stepNow}, ${by(onTaints)}`);
    }
  }
  if (out.moveCheck && onTaints.length) fail("a", "measure check moved while the task holds a change made during the gap", `to ${out.moveCheck.at}, ${by(onTaints)}`);
  if (newlyObserved && onTaints.length) fail("a", "On for users kept as observed while the task holds a change made during the gap", by(onTaints));

  // (c) With no gap at all, a row, On for users observed or a moved check comes only from a state read whole.
  if (!s.everGap) {
    for (const x of out.rows) {
      if (!PR_MOMENTS.has(x.moment)) continue;
      const i = idxOf(x.detail.pr?.number);
      if (!clean(i)) fail("c", `${x.moment} row from a pull request not yet read whole`, `#${NUMS[i] ?? "?"}`);
    }
    if ((onRows.length || out.moveCheck || newlyObserved) && !linked.every(clean)) fail("c", "On for users observed though a linked pull request wasn't read whole before", `step ${stepWas} to ${stepNow}${out.moveCheck ? ", check moved" : ""}`);
    if (offRows.length) {
      const held = linked.filter((i) => prOf(prevD, i) !== undefined);
      if (!held.every(clean) || !(prevD?.prs ?? []).some((p) => clean(KEYS.indexOf(p.key)))) fail("c", "off_for_users row though the On it leaves wasn't read whole", `step ${stepWas} to ${stepNow}`);
    }
  }

  // Every row matches a move the line made, once, and what the world holds.
  const seen = new Set<string>();
  for (const x of out.rows) {
    const id = `${x.moment}:${x.detail.pr?.number ?? "-"}`;
    if (seen.has(id)) fail("consistency", `${x.moment} row twice in one read`);
    seen.add(id);
    if (PR_MOMENTS.has(x.moment)) {
      const i = idxOf(x.detail.pr?.number);
      const prev = prOf(prevD, i);
      const next = prOf(nextD, i);
      if (!prev || !next || !prMoves(prev, next).includes(x.moment)) {
        fail("consistency", `${x.moment} row without its move on the line`);
        continue;
      }
      const p = s.world.prs[i]!;
      const commit = typeof x.detail.commit === "string" ? x.detail.commit : null;
      const truth =
        x.moment === "merged" ? p.state === "merged" : x.moment === "closed" ? p.state === "closed" : x.moment === "checks" ? p.state === "merged" && p.checks === "passing" : x.moment === "in_this_copy" ? commit !== null && commitHas(s.world, commit, i) : commit !== null && !commitHas(s.world, commit, i);
      if (!truth) fail("truth", `${x.moment} row the world doesn't hold`, `#${NUMS[i]}`);
    }
  }
  if (onRows.length && !(stepWas !== "on_for_users" && stepNow === "on_for_users")) fail("consistency", "on_for_users row without the step moving to On for users");
  if (onRows.length && !nextD?.onForUsersObserved) fail("consistency", "on_for_users row with On for users kept as not observed");
  if (offRows.length && !(stepWas === "on_for_users" && stepNow !== "on_for_users")) fail("consistency", "off_for_users row without the step leaving On for users");
  if (out.moveCheck) {
    if (!onRows.length) fail("consistency", "measure check moved without an on_for_users row");
    if (prevD?.onForUsersObserved) fail("consistency", "measure check moved again after On for users was first observed", `to ${out.moveCheck.at}`);
    const want = wantedCheckAt(now);
    if (out.moveCheck.at !== want || out.moveCheck.setBy !== "measure" || out.moveCheck.which !== "first" || out.moveCheck.kind !== "date") fail("truth", "measure check moved somewhere other than On for users plus its days, 08:00 London", `wanted ${want}, got ${out.moveCheck.at}`);
  }

  // A read that saw every linked pull request whole gives the step the world says.
  if (linked.every((i) => whole[i])) {
    const want = truthStep(s.world, linked, copy);
    if (stepNow !== want) fail("state", "step differs from the world after a whole read", `line ${stepNow}, world ${want}`);
  }

  // (b), or (c) with no gap at all: a move read against a state read whole since the lane came back writes its row.
  if (phase === "normal" && !blind) {
    const tag = s.everGap ? "b" : "c";
    for (const i of linked) {
      const prev = prOf(prevD, i);
      const next = prOf(nextD, i);
      if (!prev || !next || !clean(i)) continue;
      for (const m of prMoves(prev, next)) if (!rowsOf(m, i).length) fail(tag, `no ${m} row for a move read against a whole reading`, `#${NUMS[i]}`);
    }
    if (linked.length && linked.every(clean)) {
      if (stepWas !== "on_for_users" && stepNow === "on_for_users") {
        if (!onRows.length) fail(tag, "no on_for_users row for a move read against a whole reading", `step ${stepWas} to ${stepNow}`);
        else if (!prevD?.onForUsersObserved && out.moveCheck?.at !== wantedCheckAt(now)) fail(tag, "measure check not moved for On for users first observed against a whole reading", `wanted ${wantedCheckAt(now)}, got ${out.moveCheck?.at ?? "none"}`);
      }
      if (stepWas === "on_for_users" && stepNow !== "on_for_users") {
        const switchOff = (prevD?.switches ?? []).some((w) => w.state === "on" && (nextD?.switches ?? []).some((x) => x.name === w.name && x.state !== "on"));
        const codeLeft = linked.some((i) => prOf(prevD, i)?.here?.state === "here" && prOf(nextD, i)?.here?.state === "left");
        if ((switchOff || codeLeft) && !offRows.length) fail(tag, "no off_for_users row for a switch or code seen going off", `step ${stepWas} to ${stepNow}`);
      }
    }
  }

  // The model reads seen whole as the line does.
  for (const i of linked) {
    const next = prOf(nextD, i);
    if (next && (next.seenAt === iso(now)) !== whole[i]) fail("model", "seen whole differs from the line's seenAt", `#${NUMS[i]} whole ${whole[i]}, seenAt ${next.seenAt ?? "none"}`);
  }
  return problems;
}

interface Outcome {
  next: State;
  problems: Problem[];
}

const COMPARE_TAGS: Partial<Record<Kind, string>> = { unknown: "a commit not on GitHub", unreadable: "a compare body unreadable", off: "a compare refused" };

/** One event. Null prunes it: a fault no read reaches (the same as a full run), or Check now refused. */
function step(s: State, e: Ev, fam: Family): Outcome | null {
  if (isWorld(e)) {
    const at = s.now + CHANGE_MS;
    const inGap = s.phase === "inGap";
    const touch = touches(e, s.world, (s.task.delivery?.prs ?? []).map((p) => p.key));
    const t = inGap ? taint(s.prTaint, s.taskTaint, touch) : { pr: s.prTaint, task: s.taskTaint };
    return {
      next: { ...s, now: at, world: applyWorld(s.world, e, at), sinceRun: [...s.sinceRun, touch], prTaint: t.pr, taskTaint: t.task, trace: [...s.trace, { label: label(e, s.world), world: true, gap: inGap }], last: e },
      problems: [],
    };
  }
  if (e.t === "gap") {
    let t: { pr: ReadonlyArray<readonly string[]>; task: readonly string[] } = { pr: s.prTaint, task: s.taskTaint };
    for (const c of s.sinceRun) t = taint(t.pr, t.task, c);
    const trace = s.trace.map((x, idx) => (idx >= s.runIdx && x.world ? { ...x, gap: true } : x));
    return {
      next: { ...s, now: s.now + GAP_MS, phase: "inGap", epoch: s.epoch + 1, prTaint: t.pr, taskTaint: t.task, gaps: s.gaps + 1, everGap: true, trace: [...trace, { label: label(e, s.world), world: false, gap: false }], last: e },
      problems: [],
    };
  }
  if (e.t === "copyGone") {
    return { next: { ...s, copy: null, docLost: true, tags: plus(s.tags, "this copy's document lost"), trace: [...s.trace, { label: label(e, s.world), world: false, gap: false }], last: e }, problems: [] };
  }

  const now = s.now + RUN_MS;
  const nowDate = new Date(now);
  const facts = factsOf(s.world);
  const readEnv = envOf(s.world);
  const problems: Problem[] = [];
  let copyDoc = s.copy;
  let phase = s.phase;
  let sinceRun = s.sinceRun;
  let runIdx = s.runIdx;
  let tags = s.tags;
  let epoch = s.epoch;
  let copy: LineCopy;
  // A copy read that failed reads no document at all, as the lane's and Check now's catch do.
  const readFailed = e.t === "lost" || (e.t === "checkNow" && e.lost === true);
  // So does any read that records no copy while the document is lost: either way the line has no
  // document, so it can't tell a gap from none.
  const blind = readFailed || ((e.t === "copyFail" || e.t === "checkNow") && s.copy === null);
  if (e.t === "run" || e.t === "left") {
    const c = nextCopy(s.copy, { commit: facts.commit, repo: facts.repo, branch: facts.branch, from: facts.from, switches: Object.fromEntries([S1, S2].map((n) => [n, s.world.sw[n] ?? false])), appReads: true }, nowDate);
    if (s.copy && c.resumed !== (s.phase === "inGap")) problems.push({ assertion: "model", what: "this copy's resumed differs from the model's gap", detail: `resumed ${c.resumed}` });
    // A copy that starts afresh can't tell a gap from none: the lane comes back with it, so no state read before counts for (b).
    if (!s.copy && s.docLost) epoch += 1;
    copyDoc = c.copy;
    phase = "normal";
    sinceRun = [];
    runIdx = s.trace.length + 1;
    copy = lineCopyOf(copyDoc, facts, nowDate, readEnv, NO_HOLD);
  } else {
    if (e.t === "checkNow" && s.task.delivery?.prs.some((p) => !p.read.ok && p.read.why === "slow_down" && p.read.until !== undefined && p.read.until > iso(now))) return null;
    copy = lineCopyOf(readFailed ? null : s.copy, facts, nowDate, readEnv, NO_HOLD);
    if (readFailed) tags = plus(tags, "a copy read that failed");
  }
  const base: State = { ...s, now, copy: copyDoc, phase, sinceRun, runIdx, tags, epoch, trace: [...s.trace, { label: label(e, s.world), world: false, gap: false }], last: e };
  if (e.t === "left") return { next: base, problems };

  const linked = linkedOf(s.world, fam);
  const task: LineTask = { ...s.task, typedLinks: linksOf(s.world, fam) };
  const fault = e.t === "run" ? e.fault : null;
  const r = readsFor(task, s.world, linked, copy, now, fault, s.unsaid, e.t === "run" && e.etags === true);
  if ((fault || (e.t === "run" && e.etags)) && !r.hit) return null;
  if (fault && COMPARE_TAGS[fault.kind]) tags = plus(tags, COMPARE_TAGS[fault.kind]!);
  const out = nextDelivery({ task, reads: r.reads, copy, timeZone: TZ, now: nowDate });
  problems.push(...checkRead({ ...s, epoch }, { task, linked, copy, out, whole: r.whole, phase, now, blind }));

  // What the read saw whole after the lane came back is no longer a gap change, and is clean.
  const prTaint = [...s.prTaint];
  const lastClean = [...s.lastClean];
  const unsaid = [...r.unsaid];
  let taskTaint = s.taskTaint;
  for (let i = 0; i < 2; i += 1) {
    if (!linked.includes(i)) {
      // The write drops it from the line: linking it again starts a new line for it.
      lastClean[i] = null;
      prTaint[i] = [];
      unsaid[i] = false;
    } else if (phase === "normal" && r.whole[i]) {
      prTaint[i] = [];
      lastClean[i] = epoch;
    } else if (phase === "normal") {
      // A part GitHub answered after the lane came back is no longer a gap change: what it does next is a move of its own.
      prTaint[i] = prTaint[i]!.filter((x) => !r.saw[i]!.some((a) => x.startsWith(`${a}:`)));
    }
  }
  if (phase === "normal") taskTaint = [];
  return { next: { ...base, tags, task: { ...s.task, delivery: out.delivery, ...(out.moveCheck ? { check: out.moveCheck } : {}) }, prTaint, taskTaint, lastClean, unsaid }, problems };
}

// ---------------------------------------------------------------- the setups

interface Setup {
  name: string;
  family: Family;
  world: World;
  events: Ev[];
  depth: number;
  maxGaps: number;
  faults: ReadonlyArray<Omit<Fault, "pr">>;
}

const RUN: Ev = { t: "run", fault: null };
const PER_PR_FAULTS: ReadonlyArray<Omit<Fault, "pr">> = [
  ...(["first", "checks", "compare"] as const).flatMap((stage) => (["error", "slow", "cut"] as const).map((kind) => ({ stage, kind }))),
  { stage: "first", kind: "access" },
  { stage: "first", kind: "low" },
];
const UNSAID_FAULTS: ReadonlyArray<Omit<Fault, "pr">> = [
  { stage: "compare", kind: "unknown" },
  { stage: "compare", kind: "unreadable" },
  { stage: "compare", kind: "off" },
  { stage: "compare", kind: "error" },
];
const ALL_FAULTS: ReadonlyArray<Omit<Fault, "pr">> = [...PER_PR_FAULTS, ...UNSAID_FAULTS.filter((f) => f.kind !== "error")];
const SOME_FAULTS: ReadonlyArray<Omit<Fault, "pr">> = [
  { stage: "first", kind: "error" },
  { stage: "first", kind: "slow" },
  { stage: "first", kind: "low" },
  { stage: "checks", kind: "cut" },
  { stage: "compare", kind: "error" },
  { stage: "compare", kind: "cut" },
];
/** A token that failed for the repo: every pull request's read fails at its first call. */
const TOKEN_FAULT: Fault = { pr: "all", stage: "first", kind: "error" };
const open = (): PrWorld => ({ state: "open", mergedAt: null, checks: "passing" });
const mergedBefore = (): PrWorld => ({ state: "merged", mergedAt: T0 - 5 * DAY, checks: "passing" });
const one = (switches: string[], linkable: number[] = [], nameable?: string[]): Family => ({ prs: 1, switches, linkable, ...(nameable ? { nameable } : {}) });
const two = (switches: string[], linkable: number[] = [1]): Family => ({ prs: 2, switches, linkable });
/** The task names every switch in `sw` unless `named` says otherwise; `order` is the link order, linked ones in index order by default. */
const world = (prs: PrWorld[], linked: boolean[], sw: Record<string, boolean>, commits: number[][] = [[]], opts: { named?: string[]; order?: number[] } = {}): World => ({
  prs: [...prs, open()].slice(0, 2),
  order: opts.order ?? [0, 1].filter((i) => linked[i] === true),
  sw,
  named: opts.named ?? Object.keys(sw),
  commits,
  deployed: commits.length - 1,
});

const SETUPS: Setup[] = [
  { name: "#118 open, S1 off", family: one([S1]), world: world([open()], [true], { [S1]: false }), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 open, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 merged, not in this copy, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 merged, merge checks running, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "running" }, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 in this copy, S1 off", family: one([S1]), world: world([open()], [true], { [S1]: false }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 On for users observed, S1 on", family: one([S1], [0]), world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 2, faults: SOME_FAULTS },
  { name: "#118 On for users as a baseline, S1 on", family: one([S1], [0]), world: world([mergedBefore()], [true], { [S1]: true }, [[0]]), events: [RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "nothing linked, #118 merged in this copy, S1 on", family: one([S1], [0]), world: world([mergedBefore()], [false], { [S1]: true }, [[0]]), events: [RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 open, no switch", family: one([]), world: world([open()], [true], {}), events: [RUN], depth: 5, maxGaps: 2, faults: PER_PR_FAULTS },
  { name: "#118 in this copy, S1 on, S2 off", family: one([S1, S2]), world: world([mergedBefore()], [true], { [S1]: true, [S2]: false }, [[0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 On for users observed, S1 and S2 on", family: one([S1, S2]), world: world([open()], [true], { [S1]: true, [S2]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  // A switch named on the task, or no longer named, during the gap or after it.
  { name: "#118 in this copy, S1 on, S2 off and named, S2 may be unnamed", family: one([S1, S2], [], [S2]), world: world([mergedBefore()], [true], { [S1]: true, [S2]: false }, [[0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 On for users observed, S1 and S2 on, S2 not named, S2 may be named", family: one([S1, S2], [], [S2]), world: world([open()], [true], { [S1]: true, [S2]: true }, [[]], { named: [S1] }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 and #119 open, S1 on", family: two([S1], [0, 1]), world: world([open(), open()], [true, true], { [S1]: true }), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 in this copy, #119 open, S1 on", family: two([S1]), world: world([mergedBefore(), open()], [true, true], { [S1]: true }, [[0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  // #119 linked first, so its slow_down or deadline holds #118's read.
  { name: "#119 open linked first, #118 in this copy, S1 on", family: two([S1], [0, 1]), world: world([mergedBefore(), open()], [true, true], { [S1]: true }, [[0]], { order: [1, 0] }), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 and #119 On for users observed, S1 on", family: two([S1]), world: world([mergedBefore(), open()], [true, true], { [S1]: true }, [[0]]), events: [RUN, { t: "merge", pr: 1, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 On for users observed, #119 merged in this copy and not linked, S1 on", family: two([S1]), world: world([open(), mergedBefore()], [true, false], { [S1]: true }, [[1]]), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 On for users as a baseline, #119 merged in this copy and not linked, S1 on", family: two([S1]), world: world([mergedBefore(), mergedBefore()], [true, false], { [S1]: true }, [[0, 1]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 open, #119 merged not in this copy, no switch", family: two([], [0, 1]), world: world([open(), mergedBefore()], [true, true], {}), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  // #118 unlinked and #119 linked during a gap: the line was written before it, though no pull request it holds is linked.
  { name: "#118 On for users observed and unlinkable, #119 merged in this copy and not linked, S1 on", family: two([S1], [0, 1]), world: world([open(), mergedBefore()], [true, false], { [S1]: true }, [[1]]), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: [{ stage: "first", kind: "error" }] },
  // Rollbacks that take #119 out during a gap and #118 out after it: code seen leaving while another pull request is still a baseline.
  { name: "#118 and #119 in this copy (C3), C2 holds #118 only, C1 neither, no switch", family: two([], []), world: world([mergedBefore(), mergedBefore()], [true, true], {}, [[], [0], [0, 1]]), events: [RUN, RUN], depth: 6, maxGaps: 1, faults: [{ stage: "compare", kind: "error" }] },
];

/** Compares GitHub can't answer: kept apart, and each failure names the kinds that came before it. */
const UNSAID_SETUPS: Setup[] = [
  { name: "#118 merged, not in this copy, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, RUN, RUN], depth: 6, maxGaps: 1, faults: UNSAID_FAULTS },
  { name: "#118 On for users observed, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 6, maxGaps: 1, faults: UNSAID_FAULTS },
  { name: "#118 open, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: UNSAID_FAULTS },
  { name: "#118 in this copy (C2), C1 without it, S1 on", family: one([S1]), world: world([mergedBefore()], [true], { [S1]: true }, [[], [0]]), events: [RUN, RUN], depth: 6, maxGaps: 1, faults: UNSAID_FAULTS },
];

// ---------------------------------------------------------------- enumeration

const WALKS = 12_000;
const WALK_LENGTH = 12;

interface Found {
  assertion: string;
  what: string;
  /** The kinds of read in its sequence that a failure names: the fewest that bring it about are reported. */
  tags: readonly string[];
  detail: string;
  setup: string;
  sequence: string[];
  length: number;
  count: number;
}

const found = new Map<string, Found>();
/** The failures the running test met, by assertion, kinds of read and words. */
let met = new Map<string, Pick<Found, "assertion" | "what" | "tags">>();
let sequences = 0;

function render(s: State, setupLen: number): string[] {
  return s.trace.slice(setupLen).map((x) => (x.world ? `${x.label}${x.gap ? " [during the gap]" : " [lane running]"}` : x.label));
}

const keyOf = (f: Pick<Found, "assertion" | "what" | "tags">) => `${f.assertion}|${f.tags.join("+")}|${f.what}`;

function record(setup: Setup, s: State, setupLen: number, problems: Problem[]) {
  for (const p of problems) {
    const f = { assertion: p.assertion, what: p.what, tags: s.tags };
    const key = keyOf(f);
    met.set(key, f);
    const len = s.trace.length - setupLen;
    const was = found.get(key);
    if (was) {
      was.count += 1;
      if (len >= was.length) continue;
    }
    found.set(key, { ...f, detail: p.detail, setup: setup.name, sequence: render(s, setupLen), length: len, count: was ? was.count : 1 });
  }
}

/** Failures whose kinds of read hold no smaller set that brings about the same failure. */
function fewest<T extends Pick<Found, "assertion" | "what" | "tags">>(list: readonly T[]): T[] {
  const within = (a: readonly string[], b: readonly string[]) => a.length < b.length && a.every((t) => b.includes(t));
  return list.filter((f) => !list.some((g) => g.assertion === f.assertion && g.what === f.what && within(g.tags, f.tags)));
}

const nameOf = (f: Pick<Found, "assertion" | "what" | "tags">) => `(${f.assertion}) ${f.tags.length ? `after ${f.tags.join(" and ")}: ` : ""}${f.what}`;

function eventsFor(s: State, setup: Setup, left: number): Ev[] {
  const fam = setup.family;
  const out: Ev[] = [];
  const reads: Ev[] = [RUN, { t: "run", fault: null, etags: true }, { t: "copyFail" }, { t: "checkNow" }];
  // A lost copy document, or a copy read that failed, matters only once there was a gap: before one, the line reads as with no gap.
  if (s.everGap) reads.push({ t: "lost" }, { t: "checkNow", lost: true });
  const linked = linkedOf(s.world, fam);
  for (const i of linked) for (const f of setup.faults) reads.push({ t: "run", fault: { pr: i, ...f } });
  if (linked.length > 1) reads.push({ t: "run", fault: TOKEN_FAULT });
  if (left > 1) {
    const last = s.last && isWorld(s.last) ? s.last : null;
    for (const e of worldEvents(s.world, fam)) if (!last || !commute(last, e) || rankOf(e) >= rankOf(last)) out.push(e);
    if (s.gaps < setup.maxGaps && s.last?.t !== "gap") out.push({ t: "gap" });
    if (s.everGap && !s.docLost && s.copy) out.push({ t: "copyGone" });
    out.push({ t: "left" });
  }
  return [...out, ...reads];
}

function explore(s: State, setup: Setup, setupLen: number, left: number) {
  for (const e of eventsFor(s, setup, left)) {
    const o = step(s, e, setup.family);
    if (!o) continue;
    sequences += 1;
    if (o.problems.length) record(setup, o.next, setupLen, o.problems);
    if (left > 1) explore(o.next, setup, setupLen, left - 1);
  }
}

function warm(setup: Setup): State {
  let s = initial(setup.world);
  for (const e of setup.events) {
    const o = step(s, e, setup.family);
    if (!o) throw new Error(`setup ${setup.name}: ${e.t} pruned`);
    if (o.problems.length) record(setup, o.next, 0, o.problems);
    s = o.next;
  }
  return s;
}

/** A seeded walk over the same alphabet, for sequences longer than the enumeration reaches. */
function walk(setup: Setup, seed: number, length: number) {
  let x = seed >>> 0;
  const rand = () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let s = warm(setup);
  const setupLen = s.trace.length;
  const roomy: Setup = { ...setup, maxGaps: 2, faults: ALL_FAULTS };
  for (let n = length; n > 0; n -= 1) {
    const options = eventsFor(s, roomy, n);
    for (let tries = 0; tries < 8; tries += 1) {
      const o = step(s, options[Math.floor(rand() * options.length)]!, setup.family);
      if (!o) continue;
      sequences += 1;
      if (o.problems.length) record(roomy, o.next, setupLen, o.problems);
      s = o.next;
      break;
    }
  }
}

function report(list: readonly Found[]): string {
  return [...list]
    .sort((a, b) => a.assertion.localeCompare(b.assertion) || a.tags.length - b.tags.length || a.length - b.length)
    .map((f) => [`${nameOf(f)}${f.detail ? `: ${f.detail}` : ""} [${f.count} sequences]`, `  setup: ${f.setup}`, ...f.sequence.map((l, i) => `  ${i + 1}. ${l}`)].join("\n"))
    .join("\n\n");
}

const metList = () => fewest([...met.values()]).map(nameOf);

beforeAll(() => {
  vi.stubEnv("LOOPS_SOURCE_REPO", "");
  expect(GAP_MS).toBeGreaterThan(BASELINE_GAP_MS);
});
afterAll(() => {
  vi.unstubAllEnvs();
  const list = fewest([...found.values()]);
  console.log(`gap baseline invariant: ${list.length} distinct failures over ${sequences} sequences${list.length ? `\n\n${report(list)}` : ""}`);
});

describe("the gap baseline invariant over every short sequence", () => {
  it("works out the moved check by itself: London keeps UTC in December", () => {
    expect(wantedCheckAt(Date.parse("2026-12-01T12:10:00.000Z"))).toBe("2026-12-31T08:00:00.000Z");
    expect(wantedCheckAt(Date.parse("2026-12-07T23:59:00.000Z"))).toBe("2027-01-06T08:00:00.000Z");
    expect(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, timeZoneName: "short" }).format(new Date(T0 + 7 * DAY))).toContain("GMT");
  });

  for (const setup of SETUPS) {
    it(`holds from: ${setup.name}`, () => {
      met = new Map();
      const s = warm(setup);
      explore(s, setup, s.trace.length, setup.depth);
      expect(metList()).toEqual([]);
    }, 120_000);
  }

  for (const setup of UNSAID_SETUPS) {
    it(`holds through compares GitHub can't answer, from: ${setup.name}`, () => {
      met = new Map();
      const s = warm(setup);
      explore(s, setup, s.trace.length, setup.depth);
      expect(metList()).toEqual([]);
    }, 120_000);
  }

  it("holds over longer seeded walks", () => {
    met = new Map();
    for (let n = 0; n < WALKS; n += 1) walk(SETUPS[n % SETUPS.length]!, n + 1, WALK_LENGTH);
    expect(metList()).toEqual([]);
  }, 120_000);
});
