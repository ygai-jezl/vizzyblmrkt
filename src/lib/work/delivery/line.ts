import type { NewDeliveryRow } from "@/lib/tenant";
import type { ChecksEtags, ChecksReading, CompareHere, PullReading } from "@/lib/integrations/githubDelivery";
import { checkForDonePart, partOf } from "../schedule";
import {
  isClosedStatus,
  SET_BY_MEASURE,
  typedLinkKey,
  type DeliveryChecks,
  type DeliveryDetail,
  type DeliveryHere,
  type DeliveryPr,
  type DeliveryReadWhy,
  type DeliveryStep,
  type DeliverySwitch,
  type TypedLink,
  type WorkCheck,
  type WorkDelivery,
  type WorkTask,
  workTaskOpen,
} from "../types";

/**
 * Work's delivery line (ADR-0038), worked out from what one lane run (or one Check now) read. Pure:
 * no clock, no network and no store. The lane (lane.ts) reads GitHub and this copy, and
 * recordWorkDelivery writes what nextDelivery returns, in one transaction on the freshest task,
 * only while that task's line is still the one the reads were planned from (readsFit): reads older
 * than a line another write moved since would take it back, and write a move a second time.
 *
 * - Rungs: Building (a draft), In review (open), Merged, In this copy (this copy's commit has the
 *   merge commit, own repo only) and On for users (every pull request in this copy and every switch
 *   the task names on here). Planned and Measured come from Work's own rows. A pull request from
 *   another repo stops at Merged. Switches are read only once a pull request in this copy's own
 *   repo was read through the brand's own App, never from a link's name alone, and only for the
 *   commit this copy counts: an instance of another build can't say about a name the copy doesn't
 *   keep yet, and its read writes nothing and reads nothing on GitHub (switchesUnread), so the lane
 *   reads the task again at its next run. The copy keeps names for lines that follow their switches
 *   (followsSwitches: the task open, or a merge within its watch); a finished line past its watch
 *   reads them as the copy has them, live once no such line asks.
 * - Several pull requests: the task's step is the least advanced open or merged one; a closed one is
 *   left out of the step, and one never read keeps the task short of In this copy. GitHub lets a
 *   closed pull request be reopened, so its pull is read until it merges: once a day on its own while
 *   the line is live (its task open and its title kept), and in any run where the task's step could
 *   move up past it (pullDue), and one not seen closed this run holds the step where it was (capOf),
 *   so the step never moves up past a pull request open, or a draft, again.
 * - In this copy is about the commit this copy runs as counted, never another: code last seen here
 *   in an earlier commit (this copy counted a new one, or a read with no copy document compared with
 *   the build's), or through a reading that can't say, holds the step where it was, or at Merged,
 *   until a compare with this copy's commit answers. It never moves the task into In this copy or On
 *   for users, so an on_for_users row always names a commit a compare said holds every pull request.
 *   Code last seen here waits on that compare whatever the pull request's age while the line is
 *   live (its task open and its title kept), so a hold always ends, and a live line resting at In
 *   this copy or On for users is never left there for a commit no compare placed the code in. Past
 *   its watch, a line that isn't live (its task Done with its measure read or none, or Dropped, or
 *   its title cleared) rests with the step it last read, until Check now or a new link reads it.
 * - Evidence, one rule: a move is evidence only from a base, a reading seen whole since the lane
 *   last came back. The lane comes back (resumedAt) with any read whose copy can't show the lane ran
 *   within the last day (copy.ts laneStopped): its first run after it stopped for more than a day
 *   (the switch off, or a rollback), a run or Check now with no copy document (never written, or
 *   lost), and Check now or a run that couldn't record the copy while the document is more than a
 *   day old (Check now that read it just before the first run back recorded it, too). A run whose
 *   copy write answered with an error reads the document again, as the write left it or found it,
 *   so it never reads a count its own record moved on from, and a read that can't read the document
 *   at all reads no task (lane.ts), as no run recorded the copy it would read. A read the lane
 *   comes back with is resumedAt itself, so it moves from no base, and it reads this copy as that
 *   return counts it: the build's commit and switches as they are, never the document's count from
 *   before the gap. One that no run records (Check now, or a run that couldn't record the copy:
 *   LineCopy.unrecorded) is no base either: it sets no seenAt, so a move is evidence only from what
 *   the run that records the return, or a read after it, saw whole. Check now just after that run
 *   started, on an instance of another build than the run's, comes later than the return the run
 *   records, and never counts this copy as the run does.
 *   Seen whole (seenAt): GitHub answered all the line needs, or there was nothing to ask, and where
 *   the code is was said for the commit this copy runs. One not merged (open, a draft, or closed)
 *   needs only its pull, read that run; a merged one its merge commit's checks while due and a compare with that
 *   commit that said here or not yet. Code last compared with another commit isn't seen whole, even
 *   when nothing asks for the new commit's compare (code not here, past the line's watch), so a
 *   gap's rollout or rollback is never read as a base that way. Code last seen here on a live line
 *   is compared with each commit, so after a gap it is seen whole again and its moves write rows.
 *   - A pull request's rows need its own reading to be a base: until it is seen whole (for the
 *     first time, or for the first time since the gap) its readings write none, however many runs
 *     that takes (a read that failed, was cut short or was left, or a compare that couldn't say,
 *     for any reason).
 *   - On for users is observed (its row, a moved check) only when every linked pull request was a
 *     base before this run, and the task names the switches the line was last written with.
 *     Otherwise it is a baseline, kept as not observed, so turning the switch on never floods the
 *     Log, and fixing, renaming or taking off a switch link is never read as the switch going on.
 *     A return to On for users while users kept it (onKept: the step left only for a pull request
 *     that isn't merged, reopened or linked since, and no read since showed a switch not on, code
 *     a compare said isn't here, or a pull request merged since) is the same On: no row, no moved
 *     check, and where it went on stays. A read that can't say where the code is for the commit
 *     this copy counts shows nothing either way.
 *   - Off for users needs the On it leaves read whole since the lane came back: every linked pull
 *     request the line held a base, and the line written since then (a pull request on it, linked
 *     or not, a base), so its switch readings are too.
 * - Rows: one per move (merged, closed, the merge commit's checks settling, in or out of this copy,
 *   on or off for users), never one per push: pushes only add to a counter. Off for users needs
 *   evidence: a switch seen going off (or gone, once the build this copy counts no longer lists
 *   it), or the code seen leaving this copy. A reading that can't say (this copy's commit unknown,
 *   a compare GitHub can't answer, refuses or whose answer couldn't be read) keeps where a compare
 *   last placed the code and that compare's commit (comparedWith), with why, until a compare
 *   answers, so a refusal stops at Merged only for code no compare placed, and a left_this_copy row
 *   names the commit the code was placed in. A compare that couldn't say keeps its own commit apart
 *   (triedWith). For code a compare placed (whose hold it ends) it is asked again an hour on, then
 *   once a day while it can't say for that commit; for code no compare placed, only with a new
 *   commit, as GitHub answers a private repository or a commit it doesn't have the same way every
 *   time; and at once by Check now. A compare due that wasn't read (the read failed, was cut short or was
 *   left) keeps where the code was too, compared with the commit it was. A closed pull request
 *   reopened moves the step back and writes no row; a merge read straight from a closed reading is
 *   a move.
 * - What the line watches (watchOf), planned from the task as stored by the lane and the line alike:
 *   open pull requests every run (once a day on a task Done or Dropped more than 30 days ago, so
 *   one left open on a finished task doesn't spend its organisation's reads), a closed one once a
 *   day on its own and at once after the lane came back while the line is live (on one that isn't,
 *   it rests as the line does), and for Check now and in a run where the task's step could move up
 *   past it (it holds the step until read, and the task is due at once when this run's reads would
 *   move the step, so the next run reads it ahead of the tasks this run read or its organisation's
 *   share left), each whatever else on the task is read, a merged one's merge commit checks until they settle, and where its code is (a compare
 *   once for each commit this copy counts) for 90 days after the merge, or for 30 days from the
 *   latest time the task went On for users for code here on a task On for users (read every third
 *   run), and for code last seen here whatever its age while the line is live (past its watch, at
 *   the daily look). A pull request GitHub can't find is tried once a day for 30 days, then left
 *   until Check now or a new link reads it.
 * - A measure's check that isn't due moves to look from On for users, once, in the same write as the
 *   on_for_users row, and only ever later.
 * - A pull request's title (and its stamp) is cleared 30 days after access to it ends or GitHub
 *   stops finding it, or at once when the brand that read it no longer works under the task's
 *   organisation. A line with nothing more to read on GitHub still looks at access once a day while
 *   it keeps a title, with no GitHub call unless the line is live and this copy counted a commit its
 *   code last seen here wasn't compared with.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How often the line reads, by where it is. */
export const DELIVERY_CADENCE = {
  /** Due at the lane's next run (about every 10 minutes): open pull requests and their checks. */
  everyRunMs: MINUTE,
  /** An open pull request or a draft on a task Done or Dropped longer ago than this is read once a day. */
  finishedOpenMs: 30 * DAY,
  /** A closed pull request is read this often on its own while it keeps its title, as GitHub lets it be reopened. */
  closedMs: DAY,
  /** About every 3rd run: watching a line that is On for users. */
  everyThirdRunMs: 25 * MINUTE,
  /** A merged pull request's merge commit checks are read until they settle, at most this long. */
  mergeChecksMs: DAY,
  /** Own repo: waiting for this copy, or for a switch, at most this long after the merge (code last seen here on a live line is compared with each new commit whatever its age). */
  waitHereMs: 90 * DAY,
  /** On for users: watched for a switch going off or the code leaving, this long, with a compare for each new commit. */
  onWatchMs: 30 * DAY,
  /** A read GitHub or the brand won't allow is tried again after this. */
  accessRetryMs: DAY,
  /** A read that failed for another reason is tried again after this. */
  errorRetryMs: HOUR,
  /** A title is kept this long after access to its pull request ends. */
  titleKeepMs: 30 * DAY,
} as const;

/** Reads that fail because of access, whose titles are cleared once access has been gone 30 days. */
const ACCESS_ENDED: ReadonlySet<DeliveryReadWhy> = new Set(["no_app", "classic", "not_installed", "permission"]);
/** A pull request GitHub can't find (a number typed wrong, or a repository gone or out of reach): tried daily, and left 30 days on. */
const GONE: DeliveryReadWhy = "not_found";
/** Access failures YouGrow can see have ended from what it keeps, with no GitHub call. */
const ENDS_WITHOUT_GITHUB: ReadonlySet<DeliveryReadWhy> = new Set(["no_app", "classic", "not_installed"]);
/** Reads that fail because of access or setup, tried again after a day. */
const DAILY_RETRY: ReadonlySet<DeliveryReadWhy> = new Set(["no_app", "classic", "gitlab", "app_missing", "permission", "not_installed", "not_found"]);
const STEP_ORDER: readonly DeliveryStep[] = ["building", "in_review", "merged", "in_this_copy", "on_for_users"];
/** A rung's place on the line: -1 for none. */
const rankOf = (step: DeliveryStep | null): number => (step === null ? -1 : STEP_ORDER.indexOf(step));

/** Each rung's words. */
export const DELIVERY_STEP_WORDS: Record<DeliveryStep, string> = {
  building: "Building",
  in_review: "In review",
  merged: "Merged",
  in_this_copy: "In this copy",
  on_for_users: "On for users",
};

/** A rung's words, or null for none. */
export function stepWords(step: DeliveryStep | null): string | null {
  return step ? DELIVERY_STEP_WORDS[step] : null;
}

/** This copy as one run reads it. */
export interface LineCopy {
  /** The commit this copy runs, as counted (two readings), or null when it doesn't know. */
  commit: string | null;
  /** Its own GitHub repo as owner/name, lower cased, or null when it can't say. */
  ownRepo: string | null;
  /**
   * A switch as this copy reads it for the commit it counts: on or off only for a name its build
   * lists, or null when this read can't say (a name the copy doesn't keep yet, read on an instance
   * of another build).
   */
  switchOf(name: string): { state: "on" | "off" | "not_here"; since: string | null } | null;
  /** On here, but its feature is kept for some brands. */
  heldBack(name: string): boolean;
  /**
   * When the lane last came back (lane.ts lineCopyOf): its first run after it stopped for more than
   * a day or lost its copy document, or this read when the copy can't show the lane ran within the
   * day. A pull request not seen whole since reads as a baseline. Null reads every reading seen whole
   * as a base; every copy document the lane writes sets it.
   */
  resumedAt: string | null;
  /**
   * This read is a return to the lane that no run recorded (lane.ts lineCopyOf: Check now, or a run
   * that couldn't record this copy, while its document can't show the lane ran within the day). It
   * moves from no base and is none: it sets no seenAt, so a move is evidence only from what the run
   * that records the return, or a read after it, saw whole, however much later this read was.
   */
  unrecorded?: true;
}

/**
 * What one run read for one pull request. A pull request with none wasn't read this run, and keeps
 * what it had. A read may give part of its answer and fail on the rest (the pull request read, its
 * checks asked to slow down): its parts are kept and `failed` says why the rest failed.
 */
export interface PrFetch {
  failed?: { why: DeliveryReadWhy; until?: string | null; account?: string | null; brandLeft?: boolean };
  pull?: { value: PullReading; etag: string | null } | "unchanged";
  checks?: { on: "head" | "merge"; sha: string; value: ChecksReading; etags: ChecksEtags } | "unchanged";
  here?: { result: CompareHere; comparedWith: string };
  /** An answer that went through with few requests left: no read before this time. */
  slowDownUntil?: string | null;
  /**
   * Nothing to read on GitHub, and access looked fine from what YouGrow keeps (the brand's App
   * connection lists the repo; `accepted` is the connection's note on the installation's reads).
   */
  reached?: { accepted: boolean | null };
  /**
   * The run's own deadline stopped the read part way, which is no failure of GitHub's: what was read
   * is kept, and the lane reads the task again on its next run.
   */
  cut?: true;
}

export type LineTask = Pick<WorkTask, "ref" | "typedLinks" | "status" | "closedAt" | "check" | "measure" | "delivery">;

export interface LineInput {
  task: LineTask;
  /** By pull request key (typedLinkKey). */
  reads: ReadonlyMap<string, PrFetch>;
  copy: LineCopy;
  /** The task's brand's time zone, for a moved check. */
  timeZone: string;
  now: Date;
}

export interface LineOutcome {
  delivery: WorkDelivery | null;
  rows: NewDeliveryRow[];
  /** When the lane reads the task next; null stops it. */
  nextAt: string | null;
  /** A measure's check that isn't due, moved to look from On for users; written with the on_for_users row. */
  moveCheck: WorkCheck | null;
  /**
   * This read can't say how a switch the task names stands for the commit this copy counts: nothing
   * is written, and the lane reads the task again at its next run.
   */
  unread?: true;
}

type PrLink = Extract<TypedLink, { kind: "pull_request" }>;

const prLinksOf = (links: readonly TypedLink[]): PrLink[] => links.filter((l): l is PrLink => l.kind === "pull_request");

/** Whether a pull request link is in this copy's own repo: GitHub only, ignoring case. */
export function isOwnPr(link: Pick<PrLink, "provider" | "repo">, copy: Pick<LineCopy, "ownRepo">): boolean {
  return link.provider === "github" && copy.ownRepo !== null && link.repo.trim().toLowerCase() === copy.ownRepo;
}

const shortSha = (sha: string | null | undefined): string => (sha ? sha.slice(0, 12) : "unknown");
const later = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a > b ? a : b);
const iso = (ms: number): string => new Date(ms).toISOString();
const settles = (state: DeliveryChecks["state"]): boolean => state === "passing" || state === "failing";

function blank(key: string, at: string): DeliveryPr {
  return {
    key,
    read: { ok: true },
    title: null,
    state: null,
    base: null,
    headSha: null,
    mergeCommit: null,
    mergedAt: null,
    checks: null,
    pushes: { checked: 0, failing: 0 },
    stamped: null,
    here: null,
    etag: {},
    readAt: at,
  };
}

const detailOf = (link: PrLink): NonNullable<DeliveryDetail["pr"]> => ({ provider: link.provider, repo: link.repo, number: link.number });

/** A pull request's rung from what the line holds: null before its first read, and once closed. */
export function prStepOf(pr: Pick<DeliveryPr, "state" | "here">): DeliveryStep | null {
  switch (pr.state) {
    case "draft":
      return "building";
    case "open":
      return "in_review";
    case "merged":
      return pr.here?.state === "here" ? "in_this_copy" : "merged";
    default:
      return null;
  }
}

/** What decides whether a pull request's pull is read this run, from its task as stored (pullPlanOf). */
export interface PullPlan {
  now: Date;
  /** The task was Done or Dropped more than 30 days ago. */
  finished: boolean;
  /** The task is open (workTaskOpen): a closed pull request is read on its own day only on a live line. */
  open: boolean;
  /** Check now reads every pull request that isn't merged. */
  checkNow: boolean;
  /** The task's step could move up this run (stepCouldRise), so a closed pull request is read. */
  rises: boolean;
  copy: Pick<LineCopy, "resumedAt">;
}

/**
 * Whether the pull request's pull is read: until it merges, a closed one too, as GitHub lets it be
 * reopened. With no plan, whether the line needs it at all. With one, when: a new pull request, or
 * an open one or a draft on a task not finished, every time; one on a finished task, and a closed
 * one on a live line (its task open and its title kept), once a day on its own (its last answer a
 * day old), whenever it wasn't seen whole since the lane last came back, and at once by Check now;
 * and a closed one whenever the task's step could move up past it, as one not seen closed in a run
 * holds the step. So a task that replaced one pull request with another, or waits for a switch
 * beside a closed one, spends no read on it between those, and a closed one on a line that isn't
 * live (its task Done with its measure read or none, or Dropped, or its title cleared) is read only
 * by Check now or when the step could move up past it: it rests, as the line does, and its reads
 * never grow with every task the organisation finished. A pull request whose pull isn't read is
 * never seen whole that run (seenWhole).
 */
export function pullDue(prev: Pick<DeliveryPr, "state" | "readAt" | "seenAt" | "title"> | null | undefined, plan?: PullPlan): boolean {
  if (!prev || prev.state === null) return true;
  if (prev.state === "merged") return false;
  if (!plan || ((prev.state === "open" || prev.state === "draft") && !plan.finished)) return true;
  if (prev.state === "closed" && !live(prev, plan)) return plan.checkNow || plan.rises;
  const dayOld = plan.now.getTime() - Date.parse(prev.readAt) >= DELIVERY_CADENCE.closedMs;
  return plan.checkNow || dayOld || !isBase(prev, plan.copy) || (prev.state === "closed" && plan.rises);
}

/** The pull plan of a task as stored, for a run on this copy (or Check now). */
export function pullPlanOf(task: Pick<LineTask, "typedLinks" | "delivery" | "status" | "closedAt" | "check">, copy: LineCopy, now: Date, checkNow: boolean): PullPlan {
  return { now, finished: finishedAt(task, now), open: workTaskOpen(task), checkNow, rises: stepCouldRise(task, copy), copy };
}

/** A task Done or Dropped more than 30 days ago: a pull request left open on it is read once a day. */
function finishedAt(task: Pick<LineTask, "status" | "closedAt">, now: Date): boolean {
  const closedAt = task.closedAt ? Date.parse(task.closedAt) : NaN;
  return isClosedStatus(task.status) && Number.isFinite(closedAt) && now.getTime() - closedAt > DELIVERY_CADENCE.finishedOpenMs;
}

/**
 * Whether the task's step could move up this run from what the line holds: the step its stored
 * readings and this copy's switches give is above the step it holds. A closed pull request holds the
 * step where it was until a run sees it closed, so such a run reads it.
 */
export function stepCouldRise(task: Pick<LineTask, "typedLinks" | "delivery">, copy: LineCopy): boolean {
  const d = task.delivery ?? null;
  if (!d) return false;
  const links = prLinksOf(task.typedLinks);
  return rankOf(freeStepOf(links, d.prs, switchesOf(task, links, d.prs, copy)).step) > rankOf(d.step);
}

/**
 * Whose checks to read, from what the pull request is now: the head commit's while it is open, the
 * merge commit's once merged, until they settle and at most a day after the merge (an old merge
 * read for the first time is read once), and none once closed.
 */
export function checksDue(
  pr: Pick<DeliveryPr, "state" | "headSha" | "mergeCommit" | "mergedAt" | "checks">,
  now: Date,
): { on: "head" | "merge"; sha: string } | null {
  if ((pr.state === "open" || pr.state === "draft") && pr.headSha) return { on: "head", sha: pr.headSha };
  if (pr.state !== "merged" || !pr.mergeCommit) return null;
  const c = pr.checks;
  const same = c?.on === "merge" && c.sha === pr.mergeCommit;
  if (!same) return { on: "merge", sha: pr.mergeCommit };
  if (c.settledAt) return null;
  const mergedAt = pr.mergedAt ? Date.parse(pr.mergedAt) : NaN;
  return Number.isFinite(mergedAt) && now.getTime() - mergedAt < DELIVERY_CADENCE.mergeChecksMs ? { on: "merge", sha: pr.mergeCommit } : null;
}

/**
 * The highest rung a pull request's reading lets the task's step move up to this run, or undefined
 * when it holds nothing; the step was `was`, and `at` is this run. One rule: a reading that can't
 * say where the pull request is caps the step at the highest rung it may still be on.
 * - A closed pull request not seen closed this run: GitHub lets it be reopened, as a draft too, so
 *   the step doesn't move up at all: it stays where it was.
 * - Code last seen here in another commit than the one this copy runs, or through a reading that
 *   can't say: the pull request is merged, so the step may reach Merged, or stay where it was above
 *   that, never move into In this copy or On for users.
 */
function capOf(pr: Pick<DeliveryPr, "here" | "state">, whole: boolean, copy: Pick<LineCopy, "commit">, was: DeliveryStep | null): DeliveryStep | null | undefined {
  if (pr.state === "closed" && !whole) return was;
  if (pr.here?.state === "here" && (pr.here.why !== undefined || pr.here.comparedWith !== copy.commit)) return rankOf(was) > rankOf("merged") ? was : "merged";
  return undefined;
}

/** The switches the task names as this copy reads them, once a pull request in this copy's own repo was read through the brand's own App. */
function switchesOf(task: Pick<LineTask, "typedLinks">, links: readonly PrLink[], prs: readonly DeliveryPr[], copy: LineCopy): DeliverySwitch[] {
  // A name alone never shows how this copy's switches stand.
  const own = links.some((l) => isOwnPr(l, copy) && (prs.find((p) => p.key === typedLinkKey(l))?.state ?? null) !== null);
  if (!own) return [];
  return namedSwitches(task).flatMap((name) => {
    const s = copy.switchOf(name);
    return s ? [{ name, state: s.state, heldBack: s.state === "on" && copy.heldBack(name), since: s.since }] : [];
  });
}

/** Whether two lists of switch readings name the same switches, in any order. */
function sameNames(was: readonly Pick<DeliverySwitch, "name">[], now: readonly string[]): boolean {
  const a = new Set(was.map((s) => s.name));
  return a.size === new Set(now).size && now.every((n) => a.has(n));
}

/** The switch names a task gives, once each. */
const namedSwitches = (task: Pick<LineTask, "typedLinks">): string[] => [...new Set(task.typedLinks.flatMap((l) => (l.kind === "switch" && l.name ? [l.name] : [])))];

/** The task's step from its pull requests' readings and the switches, before any hold, with its open or merged pull requests. */
function freeStepOf(links: readonly PrLink[], prs: readonly DeliveryPr[], switches: readonly DeliverySwitch[]): { step: DeliveryStep | null; live: Array<DeliveryPr | undefined> } {
  // The least advanced open or merged pull request; one never read keeps it short of In this copy.
  const live = links.map((l) => prs.find((p) => p.key === typedLinkKey(l))).filter((p) => p?.state !== "closed");
  const known = live.filter((p): p is DeliveryPr => p !== undefined && p.state !== null);
  let step: DeliveryStep | null = known.length ? known.map(prStepOf).reduce<DeliveryStep | null>((a, s) => (a === null || (s !== null && STEP_ORDER.indexOf(s) < STEP_ORDER.indexOf(a)) ? s : a), null) : null;
  if (step === "in_this_copy" && known.length !== live.length) step = "merged";
  if (step === "in_this_copy" && switches.every((s) => s.state === "on")) step = "on_for_users";
  return { step, live };
}

/**
 * What the line watches, from a task's line: its step, the latest time it went On for users, and
 * whether the task is open (workTaskOpen: not Done or Dropped, or Done with its measure's check to
 * come). A run's reads are planned from the task as stored, by the lane and the line alike.
 */
export interface LineWatch {
  step: DeliveryStep | null;
  lastOnAt: string | null;
  open: boolean;
}

/** The watch of the task's line as stored. */
export function watchOf(task: Pick<LineTask, "delivery" | "status" | "check">): LineWatch {
  const d = task.delivery ?? null;
  return { step: d?.step ?? null, lastOnAt: d?.lastOnAt ?? d?.onForUsersAt ?? null, open: workTaskOpen(task) };
}

/**
 * Whether the line follows the switches its task names, so this copy keeps them for it (lane.ts asks
 * this copy about them, each name 30 days from the last time one did): while its task is open
 * (workTaskOpen), or a merged pull request in this copy's own repo is within its watch (inWatch). A
 * finished line past its watch reads them as this copy has them, live from a build of the commit it
 * counts once no line that follows them asks, so names that only resting lines give leave this copy
 * after 30 days and make room for new ones.
 */
export function followsSwitches(task: Pick<LineTask, "typedLinks" | "delivery" | "status" | "check">, copy: Pick<LineCopy, "ownRepo">, now: Date): boolean {
  const watch = watchOf(task);
  if (watch.open) return true;
  return prLinksOf(task.typedLinks).some((l) => {
    const pr = task.delivery?.prs.find((p) => p.key === typedLinkKey(l));
    return pr?.state === "merged" && isOwnPr(l, copy) && inWatch(pr, watch, now);
  });
}

/**
 * Whether this read can't say how a switch the task names stands for the commit this copy counts, on
 * a task in this copy's own repo: the line writes nothing (nextDelivery), and the lane reads nothing
 * on GitHub for it, so no switch reading, step or row comes from another build's switches and no
 * read is spent on a write that can't land. The task stays due, and the next run reads it.
 */
export function switchesUnread(task: Pick<LineTask, "typedLinks">, copy: LineCopy): boolean {
  return prLinksOf(task.typedLinks).some((l) => isOwnPr(l, copy)) && namedSwitches(task).some((n) => copy.switchOf(n) === null);
}

/**
 * Whether a line past its watch is still live, so code last seen here is compared with each commit
 * this copy counts: its task is open, and it keeps the pull request's title (access to it hasn't
 * been gone 30 days). A finished task's line, or one that can't be read any more, rests with the
 * step it last read, until Check now or a new link reads it.
 */
const live = (pr: Pick<DeliveryPr, "title">, watch: Pick<LineWatch, "open">): boolean => watch.open && pr.title !== null;

/**
 * Whether a merged pull request is within its watch: code here on a task On for users for 30 days
 * from the latest time it went on, anything else (waiting for this copy or a switch) for 90 days
 * after the merge.
 */
function inWatch(pr: Pick<DeliveryPr, "mergedAt" | "here">, watch: LineWatch, now: Date): boolean {
  const t = now.getTime();
  if (watch.step === "on_for_users" && pr.here?.state === "here") {
    const on = watch.lastOnAt ? Date.parse(watch.lastOnAt) : NaN;
    return Number.isFinite(on) && t - on < DELIVERY_CADENCE.onWatchMs;
  }
  const mergedAt = pr.mergedAt ? Date.parse(pr.mergedAt) : NaN;
  return !(Number.isFinite(mergedAt) && t - mergedAt > DELIVERY_CADENCE.waitHereMs);
}

/**
 * Whether to compare a merged pull request in this copy's own repo with this copy's commit: until a
 * compare said where its code is for each commit this copy counts, while the line watches it
 * (inWatch), and past that for code last seen here while the line is live (its task open and its
 * title kept). In this copy and On for users hold only for the commit this copy runs, so code last
 * seen here on a live line always waits on that compare: a hold always ends, a live line past its
 * watch never says In this copy for a commit no compare placed the code in, and after a gap it is
 * seen whole again. Code not here past its watch waits no longer, nor does a finished line, nor one
 * that can't be read any more. A compare that couldn't say for this commit (a merge commit or commit
 * GitHub doesn't know, a refusal, an answer that couldn't be read) is asked again once its wait is
 * over (hereAfter), and for code no compare placed only with a new commit. Check now asks either at
 * once.
 */
export function compareDue(
  link: Pick<PrLink, "provider" | "repo">,
  pr: Pick<DeliveryPr, "state" | "mergeCommit" | "mergedAt" | "here" | "title">,
  copy: Pick<LineCopy, "commit" | "ownRepo">,
  now: Date,
  watch: LineWatch,
  opts: { checkNow?: boolean } = {},
): { base: string; head: string } | null {
  if (pr.state !== "merged" || !pr.mergeCommit || !copy.commit || !isOwnPr(link, copy)) return null;
  const h = pr.here;
  // Said for this commit already.
  if (h && !h.why && h.comparedWith === copy.commit) return null;
  // Tried with this commit and it couldn't say: not again until its wait is over (none for code no
  // compare placed: only a new commit asks), unless Check now asks.
  if (h?.why && h.triedWith === copy.commit && !opts.checkNow && (h.retryAt === undefined || h.retryAt > now.toISOString())) return null;
  if (!inWatch(pr, watch, now) && (h?.state !== "here" || (!opts.checkNow && !live(pr, watch)))) return null;
  return { base: pr.mergeCommit, head: copy.commit };
}

/** JSON with sorted keys, leaving out undefined and null: the same line reads the same however it was parsed. */
function sameJson(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): string => {
    if (v === undefined || v === null) return "null";
    if (typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(norm).join(",")}]`;
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined && o[k] !== null)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${norm(o[k])}`)
      .join(",")}}`;
  };
  return norm(a) === norm(b);
}

/**
 * Whether reads planned from one line may be written on the task's line as it is when the write
 * lands: only while no other write moved it since (Check now's, another run's, or this write's own
 * first try before a retry after contention). Reads older than the line would take it back, a
 * merged pull request read as open again, and the next read would write the same move a second
 * time, so they write nothing and the line is read again on its own time.
 */
export function readsFit(current: WorkDelivery | null | undefined, planned: WorkDelivery | null | undefined): boolean {
  return sameJson(current ?? null, planned ?? null);
}

/** The read after a failure: since when this kind of failure has lasted, until when for slow_down, and the account. */
function failedRead(prev: DeliveryPr["read"] | undefined, f: NonNullable<PrFetch["failed"]>, at: string): DeliveryPr["read"] {
  const was = prev && !prev.ok ? prev : null;
  const sameKind = was !== null && (was.why === f.why || (ACCESS_ENDED.has(was.why) && ACCESS_ENDED.has(f.why)));
  return {
    ok: false,
    why: f.why,
    since: sameKind ? was!.since : at,
    ...(f.why === "slow_down" && f.until ? { until: f.until } : {}),
    ...(f.account ? { account: f.account.slice(0, 100) } : {}),
  };
}

/**
 * Where the code is after this run's compare (or without one): null for another repo's pull request.
 * A reading that can't say (this copy's commit unknown, or a compare GitHub couldn't answer, for any
 * reason) is no evidence: the code stays where a compare last placed it, with that compare's commit
 * (comparedWith), always with why it can't be read now, so it isn't seen whole until a compare
 * answers. A compare that couldn't say keeps its own commit apart (triedWith). For code a compare
 * placed it is asked again an hour on, then once a day, while it can't say for that commit; for code
 * no compare placed, only with a new commit (Check now asks either at once). A refusal (compare_off)
 * is one more: a repository GitHub never compared reads unknown and stops at Merged, asked once a
 * commit, as a private repository refuses every time, while code a compare placed stays where it
 * was and is asked again, as a 403 may be a rate limit as well.
 */
function hereAfter(link: PrLink, pr: DeliveryPr, fetched: PrFetch["here"], copy: LineCopy, at: string): DeliveryHere | null {
  if (pr.state !== "merged") return null;
  if (link.provider !== "github") return null;
  if (copy.ownRepo === null) return { state: "unknown", since: null, comparedWith: null, why: "no_own_repo" };
  if (!isOwnPr(link, copy)) return null;
  const prev = pr.here;
  // Where a compare last placed the code, kept through a reading that can't say.
  const placed = prev?.state === "here" || prev?.state === "left" || prev?.state === "not_yet" ? prev : null;
  const kept = (why: NonNullable<DeliveryHere["why"]>, tried: Pick<DeliveryHere, "triedWith" | "retryAt"> = {}): DeliveryHere => ({
    state: placed?.state ?? "unknown",
    since: placed?.since ?? null,
    comparedWith: placed?.comparedWith ?? null,
    why,
    ...tried,
  });
  if (fetched) {
    const r = fetched.result;
    if (r.state === "here") return { state: "here", since: prev?.state === "here" ? prev.since : at, comparedWith: fetched.comparedWith };
    if (r.state === "not_yet") {
      if (prev?.state === "here" || prev?.state === "left") return { state: "left", since: prev.state === "left" ? prev.since : at, comparedWith: fetched.comparedWith };
      return { state: "not_yet", since: prev?.state === "not_yet" ? prev.since : at, comparedWith: fetched.comparedWith };
    }
    // A compare GitHub answered without saying where the code is: why (a refusal too), or its answer
    // couldn't be read. For code a compare placed, whose hold it ends, it is tried again an hour on,
    // then once a day while it can't say for that commit. For code no compare placed, only with a new
    // commit, or by Check now: nothing waits on it, and GitHub answers a private repository, a commit
    // it doesn't have or an answer it couldn't give the same way again, for every line in the watch.
    const why = ("why" in r ? r.why : undefined) ?? "compare_unreadable";
    if (!placed) return kept(why, { triedWith: fetched.comparedWith });
    const wait = prev?.why !== undefined && prev.triedWith === fetched.comparedWith ? DELIVERY_CADENCE.accessRetryMs : DELIVERY_CADENCE.errorRetryMs;
    return kept(why, { triedWith: fetched.comparedWith, retryAt: iso(Date.parse(at) + wait) });
  }
  if (!copy.commit) return kept("commit_unknown");
  return prev ?? null;
}

/**
 * Whether a pull request's stored reading is a base: one seen whole since the lane last came back
 * (any time, when it never stopped). Only a move from a base is evidence. None before its first
 * read, none until it is seen whole, and none for one last seen whole before the gap.
 */
function isBase(prev: Pick<DeliveryPr, "seenAt"> | undefined, copy: Pick<LineCopy, "resumedAt">): boolean {
  if (prev?.seenAt === undefined) return false;
  return copy.resumedAt === null || prev.seenAt >= copy.resumedAt;
}

/**
 * Whether where a pull request's code is was said for the commit this copy runs: always for one
 * that isn't merged or is in another repo, and for a merged one in this copy's own repo only once
 * a compare with that commit said here or not yet. Code last compared with another commit (past
 * the line's watch nothing asks a new commit's compare of code not here), or through a reading
 * that can't say, wasn't.
 */
function codeSaid(link: PrLink, pr: DeliveryPr, copy: LineCopy): boolean {
  if (pr.here?.why) return false;
  if (pr.state !== "merged" || !isOwnPr(link, copy)) return true;
  return pr.here !== null && pr.here.comparedWith === copy.commit;
}

/**
 * Whether this run saw the pull request whole: GitHub answered all the line needs from it, or
 * there was nothing to ask, and where its code is was said for the commit this copy runs
 * (codeSaid). One not merged (open, a draft, or closed and maybe reopened) needs its pull read this
 * run, whenever that is due (pullDue), as an open one's head commit's checks only add to the push
 * counter. A merged one needs its merge commit's checks while they are due and a compare with this
 * copy's commit that answered: one that couldn't say (this copy's commit unknown, a commit GitHub
 * doesn't have, a compare GitHub won't make, an answer that couldn't be read) keeps where the code
 * was with why, which is no evidence of where it is, and none at all leaves where it was in another
 * commit unsaid.
 */
function seenWhole(link: PrLink, pr: DeliveryPr, fetched: PrFetch | undefined, asked: boolean, copy: LineCopy): boolean {
  if (!codeSaid(link, pr, copy)) return false;
  if (pr.state !== "merged") return fetched?.pull !== undefined;
  if (!asked) return true;
  if (!fetched) return false;
  const got = fetched.pull !== undefined || fetched.checks !== undefined || fetched.here !== undefined;
  return got && !fetched.failed && !fetched.cut;
}

/** Whether a pull request needs anything from GitHub this run, from what the line holds: the lane's own test. */
function asksGitHub(link: PrLink, prev: DeliveryPr | undefined, copy: LineCopy, now: Date, watch: LineWatch): boolean {
  return !prev || pullDue(prev) || checksDue(prev, now) !== null || compareDue(link, prev, copy, now, watch) !== null;
}

/**
 * One pull request after this run, with the rows its moves write, whether it was read from a base,
 * and whether this run saw it whole (seenWhole), which sets its seenAt unless the read is a return
 * no run recorded (LineCopy.unrecorded).
 */
function nextPr(link: PrLink, prev: DeliveryPr | undefined, fetched: PrFetch | undefined, input: LineInput, planned: LineWatch): { pr: DeliveryPr; rows: NewDeliveryRow[]; base: boolean; whole: boolean } {
  const at = input.now.toISOString();
  const key = typedLinkKey(link);
  // Rows only for a move from a base: none until it is seen whole, for the first time or the first time since the gap.
  const base = isBase(prev, input.copy);
  const asked = asksGitHub(link, prev, input.copy, input.now, planned);
  let pr: DeliveryPr = prev ? { ...prev, pushes: { ...prev.pushes }, etag: { ...prev.etag } } : blank(key, at);
  const rows: NewDeliveryRow[] = [];
  if (!fetched) {
    // Not read this run: only what this copy says moves (where the code is when this copy's commit is unknown).
    const here = hereAfter(link, pr, undefined, input.copy, at);
    const next = here === pr.here ? pr : { ...pr, here };
    const whole = seenWhole(link, next, undefined, asked, input.copy);
    if (whole && !input.copy.unrecorded) next.seenAt = at;
    return { pr: next, rows, base, whole };
  }
  // Access is back, as far as YouGrow can tell without GitHub: the wait it named is over.
  if (fetched.reached && !pr.read.ok && (ENDS_WITHOUT_GITHUB.has(pr.read.why) || (pr.read.why === "permission" && fetched.reached.accepted === true))) {
    pr.read = { ok: true };
  }
  const got = fetched.pull !== undefined || fetched.checks !== undefined || fetched.here !== undefined;
  if (got) pr.read = { ok: true };

  if (fetched.pull && fetched.pull !== "unchanged") {
    const v = fetched.pull.value;
    pr = {
      ...pr,
      title: v.title,
      state: v.state,
      base: v.base,
      headSha: v.headSha,
      mergeCommit: v.mergeCommit,
      mergedAt: v.mergedAt,
      stamped: v.stampedRefs.includes(input.task.ref),
      etag: { ...pr.etag, ...(fetched.pull.etag ? { pr: fetched.pull.etag } : {}) },
    };
    if (!fetched.pull.etag) delete pr.etag.pr;
  }

  if (fetched.checks && fetched.checks !== "unchanged") {
    const c = fetched.checks;
    const was = pr.checks;
    const same = was?.on === c.on && was.sha === c.sha;
    const settledNow = settles(c.value.state);
    const settledAt = settledNow ? (same && was.settledAt ? was.settledAt : at) : null;
    pr.checks = { on: c.on, sha: c.sha, state: c.value.state, passed: c.value.passed, failed: c.value.failed, running: c.value.running, total: c.value.total, at, settledAt };
    pr.etag = { ...pr.etag, runs: c.etags.runs ?? undefined, suites: c.etags.suites ?? undefined, status: c.etags.status ?? undefined };
    for (const k of ["runs", "suites", "status"] as const) if (pr.etag[k] === undefined) delete pr.etag[k];
    const newlySettled = settledNow && !(same && was.settledAt);
    // A push's checks only add to the counter: never a row.
    if (c.on === "head" && newlySettled) pr.pushes = { checked: pr.pushes.checked + 1, failing: pr.pushes.failing + (c.value.state === "failing" ? 1 : 0) };
    if (c.on === "merge" && newlySettled && base) {
      rows.push({ moment: "checks", before: null, after: c.value.state, detail: { pr: detailOf(link), sha: c.sha, passed: c.value.passed, failed: c.value.failed } });
    }
  } else if (fetched.checks === "unchanged" && pr.checks) {
    pr.checks = { ...pr.checks, at };
  }

  pr.here = hereAfter(link, pr, fetched.here, input.copy, at);
  if (got) pr.readAt = at;
  const whole = seenWhole(link, pr, fetched, asked, input.copy);
  if (whole && !input.copy.unrecorded) pr.seenAt = at;

  if (fetched.failed) {
    pr.read = failedRead(prev?.read, fetched.failed, at);
    const gone = pr.read.ok === false && (ACCESS_ENDED.has(pr.read.why) || pr.read.why === GONE) && input.now.getTime() - Date.parse(pr.read.since) >= DELIVERY_CADENCE.titleKeepMs;
    if (fetched.failed.brandLeft || gone) pr = { ...pr, title: null, stamped: null };
  }

  if (base && prev) {
    if (prev.state !== "merged" && pr.state === "merged") {
      rows.unshift({
        moment: "merged",
        before: prev.state,
        after: "merged",
        detail: { pr: detailOf(link), ...(pr.mergeCommit ? { sha: pr.mergeCommit } : {}), ...(pr.mergedAt ? { githubAt: pr.mergedAt } : {}) },
      });
    }
    if (prev.state !== "closed" && pr.state === "closed") rows.push({ moment: "closed", before: prev.state, after: "closed", detail: { pr: detailOf(link) } });
    const wasHere = prev.here?.state === "here";
    const isHere = pr.here?.state === "here";
    if (!wasHere && isHere) {
      rows.push({ moment: "in_this_copy", before: prev.here?.state ?? null, after: shortSha(pr.here!.comparedWith), detail: { pr: detailOf(link), ...(pr.here!.comparedWith ? { commit: pr.here!.comparedWith } : {}) } });
    }
    if (wasHere && pr.here?.state === "left") {
      rows.push({
        moment: "left_this_copy",
        before: shortSha(prev.here!.comparedWith),
        after: shortSha(pr.here.comparedWith),
        detail: { pr: detailOf(link), ...(pr.here.comparedWith ? { commit: pr.here.comparedWith } : {}) },
      });
    }
  }
  return { pr, rows, base, whole };
}

/**
 * When a pull request would be read next from where it is, as if its last read worked; null when
 * there is nothing more to read. `finished` says the task was Done or Dropped more than 30 days ago:
 * an open pull request or a draft left on it is read once a day.
 */
function wantedNextAt(link: PrLink, pr: DeliveryPr | undefined, watch: LineWatch, copy: LineCopy, now: Date, finished: boolean, holding: boolean): string | null {
  const t = now.getTime();
  if (!pr || pr.state === null) return iso(t + DELIVERY_CADENCE.everyRunMs);
  // Its own daily read (pullDue): a day after its last answer (never later than a day from now), or at the next run when that is over.
  const daily = iso(Math.max(Math.min(Date.parse(pr.readAt), t) + DELIVERY_CADENCE.closedMs, t + DELIVERY_CADENCE.everyRunMs));
  if (pr.state === "open" || pr.state === "draft") return finished ? daily : iso(t + DELIVERY_CADENCE.everyRunMs);
  // Closed: once a day on its own while the line is live (its task open and its title kept), as
  // GitHub lets it be reopened, and due at once while it holds the task's step, so the next run reads
  // it (stepCouldRise) ahead of every task that run's due list holds from this run, those its
  // organisation's share left too. On a line that isn't live it rests, read only when the step
  // could move up past it or by Check now.
  if (pr.state === "closed") return pr.title === null ? null : holding ? iso(t) : live(pr, watch) ? daily : null;
  // Merged: its merge commit's checks until they settle, then only this copy's own repo goes on.
  if (checksDue(pr, now)) return iso(t + DELIVERY_CADENCE.everyRunMs);
  if (!isOwnPr(link, copy)) return null;
  if (inWatch(pr, watch, now)) {
    // On for users every 3rd run, watched from the latest time it went on, so a switch going off
    // after an off and on is seen. Waiting for this copy or a switch: every run, with no GitHub call
    // until this copy's commit changes; a copy that doesn't know its commit every 3rd run.
    const slow = watch.step === "on_for_users" || pr.here?.why === "commit_unknown";
    return iso(t + (slow ? DELIVERY_CADENCE.everyThirdRunMs : DELIVERY_CADENCE.everyRunMs));
  }
  // Past its watch, code last seen here on a live line waits on a compare with each commit this
  // copy counts: the next run while one is due, or when a compare that couldn't say is asked again.
  // A commit counted later is compared at the line's daily look.
  if (compareDue(link, pr, copy, now, watch)) return iso(t + DELIVERY_CADENCE.everyRunMs);
  const h = pr.here;
  if (h?.state === "here" && live(pr, watch) && h.why && h.triedWith === copy.commit && h.retryAt) return h.retryAt;
  return null;
}

/** When one pull request is read next, or null to stop: a failed read waits as its reason says, while there is still something to read. */
function prNextAt(link: PrLink, pr: DeliveryPr | undefined, watch: LineWatch, copy: LineCopy, now: Date, finished: boolean, holding: boolean): string | null {
  const wanted = wantedNextAt(link, pr, watch, copy, now, finished, holding);
  if (wanted === null || !pr || pr.read.ok) return wanted;
  const t = now.getTime();
  // Not found for 30 days: left, with its title cleared, until Check now or a new link reads it.
  if (pr.read.why === GONE && t - Date.parse(pr.read.since) >= DELIVERY_CADENCE.titleKeepMs) return null;
  if (pr.read.why === "slow_down") return later(wanted, pr.read.until ?? iso(t + DELIVERY_CADENCE.errorRetryMs));
  if (DAILY_RETRY.has(pr.read.why)) return later(wanted, iso(t + DELIVERY_CADENCE.accessRetryMs));
  return later(wanted, iso(t + DELIVERY_CADENCE.errorRetryMs));
}

/**
 * A measure's check that isn't due yet, moved to look from On for users: the measure's days from
 * that day, at 08:00 brand time, and only ever later than it was. None for a check that is due, one
 * a person set, a task not Done, or Done after On for users (it keeps Done's start).
 */
export function movedCheck(task: Pick<WorkTask, "status" | "closedAt" | "check" | "measure">, onForUsersAt: string, timeZone: string, now: Date): WorkCheck | null {
  const c = task.check;
  if (task.status !== "done" || !task.closedAt || !c || c.setBy !== SET_BY_MEASURE || !c.which || c.at === null) return null;
  if (Date.parse(c.at) <= now.getTime()) return null;
  if (onForUsersAt <= task.closedAt) return null;
  const moved = checkForDonePart(c.which, partOf(task.measure, c.which), onForUsersAt, timeZone, now);
  if (!moved || moved.at === null || moved.at <= c.at) return null;
  return moved;
}

/**
 * The task's delivery line after this run: each pull request's reading, the switch readings, the
 * step, the rows for every move, when to read it next, and a check to move.
 */
export function nextDelivery(input: LineInput): LineOutcome {
  const { task, copy, now } = input;
  const at = now.toISOString();
  const current = task.delivery ?? null;
  const links = prLinksOf(task.typedLinks);
  // No pull request left: no step either, so one linked later starts from where it is.
  if (!links.length) return { delivery: current ? { ...current, prs: [], switches: [], step: null, forSomeBrands: false } : null, rows: [], nextAt: null, moveCheck: null };
  // A switch this read can't say about for the commit this copy counts, on a task in its own repo:
  // nothing is written, so no step, row or switch reading comes from another build's switches.
  if (switchesUnread(task, copy)) return { delivery: current, rows: [], nextAt: null, moveCheck: null, unread: true };

  const rows: NewDeliveryRow[] = [];
  const prs: DeliveryPr[] = [];
  // The pull requests this run saw whole, by key.
  const whole = new Set<string>();
  // What the reads were planned from: the task's line as stored.
  const planned = watchOf(task);
  // Every linked pull request was a base: the line this run moves from was read whole since the lane came back.
  let everyBase = true;
  // A linked pull request the stored line holds that isn't a base.
  let heldNotBase = false;
  for (const link of links) {
    const key = typedLinkKey(link);
    if (prs.some((p) => p.key === key)) continue;
    const prev = current?.prs.find((p) => p.key === key);
    const fetched = input.reads.get(key);
    const n = nextPr(link, prev, fetched, input, planned);
    if (n.whole) whole.add(key);
    if (!n.base) {
      everyBase = false;
      if (prev) heldNotBase = true;
    }
    rows.push(...n.rows);
    if (prev || fetched) prs.push(n.pr);
  }
  // Code seen leaving this copy: a left_this_copy row, written only from a base.
  const codeLeft = rows.some((r) => r.moment === "left_this_copy");

  // This copy's own repo counts only once the brand read the pull request through its own App (a
  // token for a repo its install lists): a name alone never shows how this copy's switches stand.
  const switches = switchesOf(task, links, prs, copy);

  // The task's step: the least advanced open or merged pull request; one never read keeps it short of In this copy.
  const free = freeStepOf(links, prs, switches);
  const { live } = free;
  let step = free.step;
  // A reading that can't say where a pull request is caps the step at the highest rung it may still
  // be on (capOf). Code is in this copy only where a compare with the commit this copy runs said so:
  // code last seen here for another commit, or through a reading that can't say, holds the step
  // where it was (or at Merged) until a compare answers, never a move into In this copy or On for
  // users, and it waits on that compare whatever the pull request's age (compareDue). A closed pull
  // request not seen closed this run holds the step where it was: it may be open, or a draft, again.
  const was = current?.step ?? null;
  const cap = prs.reduce<DeliveryStep | null | undefined>((a, p) => {
    const c = capOf(p, whole.has(p.key), copy, was);
    return c === undefined || (a !== undefined && rankOf(a) <= rankOf(c)) ? a : c;
  }, undefined);
  const held = cap !== undefined && rankOf(step) > rankOf(cap);
  if (held) step = cap;

  const wasOn = current?.step === "on_for_users";
  const isOn = step === "on_for_users";
  let onForUsersAt = current?.onForUsersAt ?? null;
  let onForUsersObserved = current?.onForUsersObserved ?? false;
  let offForUsersAt = current?.offForUsersAt ?? null;
  let lastOnAt = current?.lastOnAt ?? onForUsersAt;
  const forSomeBrands = isOn && switches.some((s) => s.heldBack);
  const names = switches.map((s) => s.name);
  // Users without the On the line last said, as this read finds them: a switch the task names not on
  // (or the names changed), code of a merged pull request a compare said isn't here, or a pull
  // request merged since the last read (code users didn't have). A read that can't say where the
  // code is (none for the commit this copy counts, or one that failed, was cut short, refused or
  // couldn't be read) shows nothing: it keeps where a compare placed the code, and capOf already
  // holds the step below In this copy until a compare with this copy's commit answers. A step that
  // left On for users only for a pull request that isn't merged (reopened on GitHub, or linked
  // since) keeps it (onKept), and its return is the same On: no row, no moved check, its start kept.
  const usersWithout =
    !sameNames(current?.switches ?? [], names) ||
    switches.some((s) => s.state !== "on") ||
    links.some((l) => {
      const p = prs.find((x) => x.key === typedLinkKey(l));
      if (p?.state !== "merged") return false;
      const before = current?.prs.find((x) => x.key === p.key);
      return before?.state !== "merged" || (isOwnPr(l, copy) && p.here?.state !== "here");
    });
  const resumed = isOn && !wasOn && current?.onKept === true && !usersWithout;
  const onKept = isOn || ((wasOn || current?.onKept === true) && !usersWithout);
  let moveCheck: WorkCheck | null = null;
  if (resumed) {
    // The same On for users: nothing reached users that they didn't have.
    offForUsersAt = null;
  } else if (isOn && !wasOn) {
    // Observed only when every linked pull request was a base and the task names the switches the
    // line was written with: otherwise a first reading, a reading of the gap, or a person's edit to
    // the switch links (a name fixed, renamed or taken off) may be all that moved the step, and it
    // stays a baseline, as a pull request linked since keeps it.
    const observed = everyBase && sameNames(current?.switches ?? [], names);
    lastOnAt = at;
    if (!onForUsersObserved) {
      onForUsersAt = at;
      onForUsersObserved = observed;
      if (observed) moveCheck = movedCheck(task, at, input.timeZone, now);
    }
    offForUsersAt = null;
    if (observed) {
      const single = live.length === 1 ? links.find((l) => typedLinkKey(l) === live[0]!.key) : undefined;
      rows.push({
        moment: "on_for_users",
        before: "off",
        after: "on",
        detail: { pr: single ? detailOf(single) : null, ...(names.length ? { switches: names } : {}), ...(copy.commit ? { commit: copy.commit } : {}), forSomeBrands },
      });
    }
  } else if (wasOn && !isOn) {
    // Off for users only on evidence: a switch it had on is now off (or gone), or its code left this
    // copy. A pull request linked since, or a reading that can't say, moves the step and writes no row.
    // The On it leaves must be read whole since the lane came back: every linked pull request the
    // line held a base, and the line written since then (a pull request on it, linked or not, a
    // base), so its switch readings are too.
    const switchWentOff = (current?.switches ?? []).some((was) => was.state === "on" && switches.some((s) => s.name === was.name && s.state !== "on"));
    const onSeen = !heldNotBase && (current?.prs ?? []).some((p) => isBase(p, copy));
    if ((switchWentOff || codeLeft) && onSeen) {
      offForUsersAt = at;
      rows.push({ moment: "off_for_users", before: "on", after: "off", detail: { pr: null, ...(names.length ? { switches: names } : {}) } });
    }
  }

  const delivery: WorkDelivery = { prs, switches, onForUsersAt, onForUsersObserved, offForUsersAt, forSomeBrands, step, lastOnAt, ...(onKept ? { onKept } : {}) };
  // What the next run watches: this run's line.
  const watch: LineWatch = { step, lastOnAt, open: workTaskOpen(task) };
  // A task Done or Dropped more than 30 days ago: an open pull request or a draft left on it is read once a day.
  const finished = finishedAt(task, now);
  let nextAt: string | null = null;
  for (const link of links) {
    const pr = prs.find((p) => p.key === typedLinkKey(link));
    // A closed pull request not seen closed this run that held the step is read at the next run.
    let n = prNextAt(link, pr, watch, copy, now, finished, held && pr?.state === "closed" && !whole.has(pr.key));
    const slow = input.reads.get(typedLinkKey(link))?.slowDownUntil ?? null;
    if (n !== null && slow !== null) n = later(n, slow);
    if (n !== null && (nextAt === null || n < nextAt)) nextAt = n;
  }
  // Nothing more to read, but a title is kept: access is looked at once a day, with no GitHub
  // call, so the title is cleared 30 days after access ends. The line stops once none is kept.
  if (nextAt === null && prs.some((p) => p.title !== null)) nextAt = iso(now.getTime() + DELIVERY_CADENCE.accessRetryMs);
  return { delivery, rows, nextAt, moveCheck };
}
