import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CompareHere, PullReading } from "@/lib/integrations/githubDelivery";
import type { DeliveryCopy } from "@/lib/types/deliveryCopy";
import { typedLinkKey, type DeliveryPr, type DeliveryStep, type Measure, type TypedLink, type WorkCheck, type WorkDelivery } from "../types";
import { BASELINE_GAP_MS, observeCopy, type BuildFacts } from "./copy";
import { lineCopyOf } from "./lane";
import { checksDue, compareDue, nextDelivery, pullDue, pullPlanOf, readsFit, watchOf, type LineCopy, type LineOutcome, type LineTask, type PrFetch } from "./line";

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
 * Truth: the line never says In this copy or On for users for code not in the commit this copy runs,
 *     while it is live: past its watch, a line whose task is finished (Done with its measure read or
 *     none) or whose title was cleared rests with the step it last read, and a closed pull request
 *     reopened on GitHub shows at its own read, within a day, the step kept meanwhile but never moved
 *     up past it (ADR-0038, Gaps we accept).
 *
 * The world runs through the pure layer, as the lane would: observeCopy records this copy on a lane
 * run with the switches the due task names (or doesn't, for a run whose copy write failed), its
 * transaction applied at once, lineCopyOf turns it into the line's view (from no
 * document at all when it was lost; a read whose copy read fails reads nothing), readsFor below asks GitHub what planTask and
 * readFromGitHub would (with a failure at a chosen call), and nextDelivery works out the line,
 * written back as recordWorkDelivery would: on the task as it is when the write lands.
 *
 * The oracle keeps its own marks, never the line's:
 * - Its own count of this copy: the commit and each switch a lane run records, counted on a second
 *   reading, at once when the lane comes back or for a switch read for the first time; a switch's
 *   value is on, off or not here (the run's build doesn't list it), so a build that adds or drops
 *   one moves it on two readings too; a switch read first is kept only from a build of the commit
 *   counted with it; a switch the document doesn't keep reads live from a build of the counted
 *   commit, and can't be read from any other (the line writes nothing then); and a read with no
 *   document, or one during a gap (the lane comes back with it, and its return counts the build at
 *   once), reads the build as it is. The line must read this copy as that count says, and
 *   the step the world says, the truth of every row and where an Off for users is asked for all
 *   come from it, never from lineCopyOf.
 * - A world change is a gap change when the next lane run that records this copy came more than
 *   BASELINE_GAP_MS after the last one, on the oracle's own clock: every change since that last
 *   run, and every change made during the gap, which starts as soon as an event comes later than
 *   that. It taints what it touched on the line: a pull request's state (merged,
 *   closed), its merge checks, or where its code is (a rollout or rollback that brings it in or
 *   takes it out), all three for a pull request linked, and the task for a switch, a switch named
 *   or no longer named, a link, a hold for some brands or the task leaving or reaching Done. A read
 *   after the lane came back that sees a pull request whole (all the line needs: the pull of one not
 *   merged, a merged one's due checks and a compare that said where its code is) clears its taints, and one
 *   that answers only some parts (its pull, its checks, a compare that said) clears those parts'.
 *   Where a merged pull request's code is clears only for a compare with the commit the oracle
 *   counts (the build's, for a read with no document), and the task's only for a read of the
 *   switches as the oracle counts them. Whether a compare said where the code is is the oracle's
 *   own mark, never the line's note of why it couldn't, and it holds only for the commit it compared
 *   with: a merged pull request whose last compare that said was with another commit than the one
 *   the read runs (code not here past the line's watch, where it asks nothing) isn't seen whole,
 *   whatever the line asks. Any row about a tainted part of a pull request, any On or
 *   Off for users row, a moved check or On for users kept as observed while the task or a linked
 *   pull request holds a taint, fails (a). A pull request the line drops (no longer linked) starts
 *   again when linked again.
 * - A pull request is clean once a read after the lane last came back saw it whole. Every row, On
 *   for users kept as observed and a moved check must come from clean pull requests: (c) before any
 *   gap, (a) after one. A move the line makes on a clean pull request (merged, closed, merge checks
 *   settling, in or out of this copy), Off for users on evidence while every linked pull request is
 *   clean, or On for users while they are and the task names the switches the line was last written
 *   with (a switch link named, fixed or taken off is a person's edit, never a move: no row, no moved
 *   check), must write its row, and On for users observed for the first time must move
 *   the measure's check to the day it went on plus the measure's 30 days, 08:00 London, worked out
 *   here and not by the line, unless the task isn't Done, the check is a person's, due already or
 *   later than that: (b), or (c) in a sequence with no gap. A read with no copy document at all
 *   (the document was lost and no run has recorded the copy since) can't tell a gap from none, so it is held to (a) and (c) but no row is asked of it; a copy that starts
 *   afresh after its document was lost can't either, so the lane comes back with it and nothing
 *   read before is clean. An Off for users asked for is one the oracle saw: its count reading a
 *   switch named then and now as no longer on, or a compare from the world saying not yet for code
 *   the line held here, never the line's own switch list.
 * - Its own clocks for what the line asks and when, never compareDue's, checksDue's, watchOf's or
 *   the line's constants: a read that met no fault compares a merged pull request with the commit
 *   the oracle counts unless a compare with it said already, or one with it couldn't say and its
 *   wait (an hour, then a day while it can't say for that commit, for code a compare that said
 *   placed; for code none placed, until a new commit counts) isn't over, which Check now doesn't
 *   wait for, and only while where its code is, is watched (90 days after the merge, or 30
 *   days from the latest time the task went On for users for code here, and past that, for code
 *   the last compare that said placed here, while the task is open and the line keeps its title, or
 *   for Check now); asked when not due fails too. Such a read reads the pull of one not merged, never
 *   by pullDue: when the line never had one, every run while open or a draft on a task not finished
 *   30 days ago, and otherwise at once for Check now, when not read whole since the lane came back
 *   (Check now's read in the gap never counts, though it comes after the start of the run it
 *   overlaps: no run recorded the return it read), and a day after GitHub last answered its pull. Such a read has a merged pull request's merge checks as the world has them at its first
 *   merged reading and within the day of the merge. Every write's next read comes within a minute
 *   for an open pull request or a draft after a read that met no fault (a day on a task Done more
 *   than 30 days ago, or after a fault), and within a day for a closed one or a merged one still
 *   watched, while the line keeps its title: a line that stops never reads what it owes.
 * - Holds, from the world alone: the step never moves up past a pull request the line holds closed
 *   that this read didn't read while GitHub has it open or a draft again, and a read that met no
 *   fault after another with nothing changed between them (the world, this copy as counted) gives
 *   the world's step, but for what ADR-0038 accepts (a pull request left for its own day that moved
 *   on GitHub, slow_down, a compare with this commit that couldn't say, a merge past its watch whose
 *   code no compare with this commit placed).
 * - Its own record of the switch names this copy keeps (recorded through observeCopy itself): those
 *   a due task whose pull request the line has read, and whose line follows its switches (its task
 *   open, or a merge within its watch), asked about within 30 days. And the two readings rule from what each lane run read,
 *   never from the count, both ways: a value this copy keeps changes exactly on two readings in a row of it (on
 *   leaves once two in a row aren't on, the latest counting), on only on a reading of the commit it
 *   counts, and a first reading counts on only where the build of that commit lists the switch.
 *   The commit likewise, from the builds the lane runs read alone: the commit this copy counts
 *   changes exactly when two lane runs in a row read the same new one.
 *   The line says On for users only for a commit whose build lists every switch the task names.
 * - Its own record of what the line holds, from what GitHub answered and never the line's fields:
 *   the state each pull request's pulls read and whether its merge checks were read settled. A
 *   move on it read against a whole reading (merged, closed, the merge checks settling, and in or
 *   out of this copy from where the last compare that said put the code) must write its row.
 * - Its own record of the same On (ADR-0038 decision 7), never the line's onKept: since the last
 *   write that said On for users, whether a read showed users without it (this copy as the oracle
 *   counts it reading a switch the task names not on, a compare saying not yet, a linked pull
 *   request read merged that the line didn't hold merged, or the switch links changed). A read that
 *   couldn't say (a compare that failed, was cut short, refused or couldn't be read, or none for
 *   the commit this copy counts) shows nothing. A return to On for users with nothing shown is the
 *   same On: no row, no moved check, and where it went on stays, so a baseline On stays one; one
 *   after something was shown is a new On, and its row is asked as (b) or (c) asks. The latest
 *   time the line went On for users, which the 30 day watch counts from, follows the same marks.
 * - Its own gist of a line for readsFit: a lane run's write that lands after Check now, or its own
 *   first try, moved the gist fails, and one that only a person's edit to the task came before must
 *   land. A transaction run again leaves the line its first try wrote, whole, by its own canonical
 *   text of the line, and writes no row a second time.
 * - Also checked: every row matches a move the line made, once, and the world's truth; merged,
 *   closed and merge checks rows come once a pull request, as the world makes each move once. A
 *   pull request's row holds what the world holds, and an in or out of this copy row names the
 *   commit the oracle counts and moves from where the last compare that said put the code (one
 *   that couldn't say in between moves nothing), so a left_this_copy row's before names the commit
 *   that compare was made with. An on_for_users row names that commit, which
 *   holds every linked pull request not closed, each merged, and whose build lists every switch
 *   the task names; every such switch reads on in the count, and was on at one of this copy's last
 *   two readings (or now, for one read live), and its for some brands is the world's. The step
 *   never moves into In this copy or On for users for code the counted commit doesn't hold, or a
 *   switch it counts off, and a read of its own that met no fault leaves it there only for code
 *   that commit holds and switches it counts on: a step kept where it was waits on its compare
 *   whatever its age, so the hold ends at the next read that meets no fault, unless a compare with
 *   that very commit couldn't say or a pull request waits out GitHub's slow_down. An
 *   off_for_users row that no code leaving explains needs a switch the line had on to have been off
 *   in the world since the line was last written (turned off, or the build deployed, or one an
 *   instance still serving the lane runs, doesn't list it), unless that
 *   write had no copy document (ADR-0038 accepts the count catching up after one). A moved check comes only with an on_for_users row and only
 *   the first time On for users is observed; a read that saw every pull request whole gives the
 *   step the world says; and the model's gap and seen whole agree with the copy's resumed, the
 *   line's resumedAt and its seenAt.
 *
 * What is covered (each setup below, then every sequence of events up to its depth, 4 to 6):
 * - World changes: #118 or #119 merges (merge checks passing or still running), closes, its merge
 *   checks settle, a rollout of a new commit holding every merged pull request (up to C3), a
 *   rollback to the previous commit (a setup may start with commits of its own), S1 or S2 turned
 *   on or off, #119 (or #118 where the setup says) linked or unlinked, a link going to the end of
 *   the task's links so the read order follows, and where the setup says: S2 named or no longer
 *   named, a pull request back to draft and ready again, a closed one reopened on GitHub, S1 held
 *   back for some brands or no longer,
 *   and the task leaving Done (Work clears its measure's check) and reaching it again (Work sets the
 *   check from that day). Setups also start from a measure's check due within hours, one a person
 *   set, and one later than On for users plus its days. Adjacent world changes that commute are
 *   taken in one order only.
 * - Past the line's watch (ADR-0038 decision 3): a merge 88 days old that a gap or the sequence
 *   takes past 90 days (unlinked and linked again, so its first merged reading is past its watch),
 *   an open pull request on a task a month makes finished, and a month passing with the lane running throughout (this copy recorded,
 *   the task not read, as for a brand suspended meanwhile), which takes On for users past its 30
 *   days. A merged pull request whose code isn't here then asks no compare for a new commit, while
 *   code last seen here is compared with each commit whatever its age. A closed pull request on a
 *   task Done with nothing left to measure, which may be reopened on GitHub, rests with its line.
 * - Builds whose apphosting.yaml lists different switches: a rollout that adds S2 (a feature's
 *   switch arriving with its code), a rollback that drops it, and a lane run or Check now served by
 *   an instance still on the build before the last rollout or rollback, as during any rollout, also
 *   Check now just as a lane run starts with one of them on that instance and the other on the
 *   build deployed (Check now's read in a gap is a return no run records, so it is no base); S2
 *   named on the task while this copy reads a build other than the commit it counts (a rollout's
 *   first reading, or that instance).
 * - Time with the lane running and the task not read: an hour, so a compare's wait to be asked
 *   again ends, and, where the watch setups say, a month in which the task isn't due, so this copy
 *   lets its switch names go after 30 days and counts them afresh when a task asks again.
 * - Lane events: a run that reads everything; one where GitHub answers 304 for what didn't change;
 *   a run where one pull request's read stops at its first call, at its checks or at its compare (a
 *   5xx error, slow_down, which holds the next reads, the run's deadline, which cuts the pull
 *   requests read after it, no access, or a 404 for the pull request); one whose answer came with
 *   few requests left, which holds the reads after it; one where every read fails at its token, or
 *   the installation refuses them all; a run that leaves the task (fair shares or the deadline) but
 *   records this copy; a run whose copy write fails; a run whose copy write went through but
 *   answered with an error and whose second read of the document failed, so it reads no task
 *   (the lane's catch reads the document again, and one it reads is the same as a run); Check now (no copy
 *   write, refused while GitHub asked to slow down), whose read stops at a 5xx, slow_down, its own 8
 *   second deadline or a compare 5xx where the setup says; Check now just as a lane run starts,
 *   reading this copy before the run records it and writing first, so the run reads the line it
 *   wrote; where the setup says, a lane run whose write comes after Check now's, with a change on
 *   GitHub (or none) between their reads, landing only as readsFit says (the lane's own test), and
 *   a lane run whose write went through but answered with an error, so its transaction runs again
 *   on the line it wrote; where the setup says, a person's edit to the task (a link, a switch named,
 *   its Done) between a lane run's reads and its write; in the walks, a run whose copy read and write
 *   both fail and Check now whose copy read fails, each reading nothing; this copy's document lost (deleted, unreadable or another backend), so
 *   the next run starts afresh (once a sequence, never last); and a gap of three days with no lane
 *   run, or, where the setup says, a pause just under BASELINE_GAP_MS that a run soon after keeps
 *   within the day and the events after it may take over (one or two a sequence, never last). A
 *   lost document, and Check now with none, come before any gap too: they can't tell a gap from none
 *   either way. A fault no read reaches is the same as a full run and is pruned. Every
 *   sequence ends in a read. Reads that write the same line as another are taken once: a run whose
 *   copy write fails reads as Check now does, so it comes only where Check now is refused; Check
 *   now overlapping a run, and a run whose record went through but reads no task, only where
 *   the run's record changes this copy; and as the last read, no 304 run or that run, and with
 *   one pull request linked a 5xx standing for slow_down, the deadline, no access and a 404 at the
 *   same call. The walks take every event.
 * - A compare GitHub can't answer: the commit not on GitHub, a body it couldn't read, or a private
 *   repository it won't compare, also between two rollbacks in a row to commits without the code,
 *   twice for one commit so its wait to be asked again is a day, and on a line On for users read
 *   first as a baseline and then left only for #119 linked open, while a rollout that holds #118
 *   too waits on its compare. Its setups are kept apart, and every failure names the kinds of read
 *   that came before it in its sequence.
 * - A seeded random walk then runs 11,200 longer sequences (20 events) over every fault and event
 *   above in every setup, the compare setups too (drafts, reopened pull requests, holds, the task's
 *   Done, racing writes, transactions run again, edits between a run's reads and its write and hours
 *   with the lane running included, a month in the
 *   watch setups and a run on the build before in the switch list setups), the pause just under
 *   BASELINE_GAP_MS, faults on Check now and on a run whose copy write fails, and Check now
 *   whose copy read fails, taking a kind of event first so faults don't crowd out the rest.
 * - Every case above that the assertions ask about is counted, and the last test fails for any the
 *   run never reached, so no case is skipped without notice.
 * Pure results (observeCopy's record, lineCopyOf) are kept for siblings that ask the same, so the
 * run stays under a minute.
 */

const T0 = Date.parse("2026-12-01T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/**
 * The oracle's own reading of ADR-0038's clocks, never the line's constants: a switch name no task
 * asked about for 30 days leaves this copy; where a merged pull request's code is, is watched 90 days
 * after the merge, or 30 days from the latest time the task went On for users for code here (and
 * past that, for code last placed here, while the task is open and the line keeps its title); merge
 * checks are read for a day; a compare that couldn't say is asked again an hour on, then once a day
 * for the same commit.
 */
const NAME_KEEP_MS = 30 * DAY;
const WATCH_MS = 90 * DAY;
const ON_WATCH_MS = 30 * DAY;
const MERGE_CHECKS_MS = DAY;
const FINISHED_MS = 30 * DAY;
const RUN_MS = 10 * MIN;
const CHANGE_MS = MIN;
const GAP_MS = 3 * DAY;
/** A pause just short of BASELINE_GAP_MS: no gap when the lane's next run comes soon enough, one when the events after it take it over. */
const SHORT_MS = BASELINE_GAP_MS - 15 * MIN;
const SLOW_MS = 15 * MIN;
/** How long after a lane run starts an overlapping Check now reads this copy, before the run records it. */
const OVERLAP_MS = 5_000;
/** A month with the lane running throughout: past the line's 30 day watch of an On for users line. */
const MONTH_MS = 31 * DAY;
/** How often the oracle records this copy through that month: the lane runs every 10 minutes, and nothing changes. */
const MONTH_STEP_MS = 20 * 60 * MIN;
const TZ = "Europe/London";

const ISO = new Map<number, string>();
/** An instant as ISO text, kept: the run asks for the same few thousand instants millions of times. */
function iso(ms: number): string {
  let s = ISO.get(ms);
  if (s === undefined) {
    if (ISO.size > 200_000) ISO.clear();
    s = new Date(ms).toISOString();
    ISO.set(ms, s);
  }
  return s;
}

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

const MEASURE_DAYS = 30;
const MEASURE: Measure = { kind: "runs_better", what: "crashes", look: { days: MEASURE_DAYS }, setBy: "uid_acme", setAt: "2026-11-01T00:00:00.000Z" };
const CHECK: WorkCheck = { kind: "date", at: iso(T0 + 20 * DAY), taskId: null, note: "", setBy: "measure", setAt: iso(T0 - 2 * DAY), which: "first", counted: null };
/** A measure's check due within hours: a pause or a gap passes it, and a check that is due stays. */
const CHECK_SOON: WorkCheck = { ...CHECK, at: iso(T0 + 6 * 60 * MIN) };
/** A check a person set: the line never moves it. */
const CHECK_PERSON: WorkCheck = { kind: "date", at: iso(T0 + 20 * DAY), taskId: null, note: "", setBy: "uid_acme", setAt: iso(T0 - DAY), which: null, counted: null };
/** A measure's check later than On for users plus its days: it only ever moves later, so it stays. */
const CHECK_LATE: WorkCheck = { ...CHECK, at: iso(T0 + 60 * DAY) };

/**
 * Where the measure's check moves when On for users is first observed at `now`: that day in London
 * plus the measure's days, at 08:00 London. Every sequence runs in December, when London keeps UTC,
 * so the day and the hour are UTC's.
 */
function wantedCheckAt(now: number): string {
  const d = new Date(now);
  return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + MEASURE_DAYS, 8));
}

/** The measure's check Work sets on Done: that day plus the measure's days, 08:00 London. */
const checkOnDone = (at: number): WorkCheck => ({ ...CHECK, at: wantedCheckAt(at), setAt: iso(at) });

/**
 * Where the measure's check must move when On for users is first observed now, from the task as
 * given: null when it stays (the task not Done, a person's check, one due already, or one later
 * than the day it went on plus the measure's days).
 */
function expectedMove(task: LineTask, now: number): string | null {
  const c = task.check;
  if (task.status !== "done" || !task.closedAt || !c || c.setBy !== "measure" || c.which !== "first" || c.at === null) return null;
  if (Date.parse(c.at) <= now || iso(now) <= task.closedAt) return null;
  const want = wantedCheckAt(now);
  return want > c.at ? want : null;
}

// ---------------------------------------------------------------- the world

interface PrWorld {
  state: "open" | "draft" | "merged" | "closed";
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
  /** The switches each commit's build lists in its apphosting.yaml (1 for S1, 2 for S2), by commit, built or not yet. */
  lists: readonly number[];
  /** The build deployed before the last rollout or rollback: an instance still on it may run the lane. */
  before: number | null;
  /** The switches kept for some brands, read live as switchHeldBack does. */
  held: Readonly<Record<string, boolean>>;
  /** The task: Done since closedAt, or back in progress. */
  status: "done" | "in_progress";
  closedAt: number | null;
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
  /** The task may leave Done and reach it again. */
  status?: true;
  /** Which switches may be held back for some brands, or no longer. */
  holdable?: readonly string[];
  /** An open pull request may go back to draft, and a draft be ready for review again. */
  drafts?: true;
  /** A lane run's write may land after Check now's, with a change on GitHub between their reads. */
  races?: true;
  /** A month may pass with the lane running throughout (once a sequence), so the line's watch ends. */
  months?: true;
  /** A lane run may be served by an instance still on the build before the last rollout or rollback. */
  blips?: true;
  /** A closed pull request may be reopened on GitHub. */
  reopens?: true;
  /** An hour may pass with the lane running and the task not read: a compare's wait to be asked again ends. */
  hours?: true;
  /** A person may edit the task (a link, a switch named, its Done) between a lane run's reads and its write. */
  edits?: true;
}

type Stage = "first" | "checks" | "compare";
/**
 * A 5xx, slow_down, the run's deadline, no access (a refusal before any GitHub call), a 404 for the
 * pull request (first call only), an answer with few requests left (the pull request read whole,
 * the reads after it held), or (compare only) a compare GitHub can't answer: the commit not on
 * GitHub, a body it couldn't read, or a private repository it won't compare.
 */
type Kind = "error" | "slow" | "cut" | "access" | "gone" | "low" | "unknown" | "unreadable" | "off";
interface Fault {
  /** One pull request, or every one (a token for the repo that failed). */
  pr: number | "all";
  stage: Stage;
  kind: Kind;
}

type GitHubEv =
  | { t: "merge"; pr: number; checks: "running" | "passing" }
  | { t: "close"; pr: number }
  | { t: "settle"; pr: number }
  | { t: "draft"; pr: number }
  | { t: "ready"; pr: number }
  | { t: "reopenPr"; pr: number };

type Ev =
  | GitHubEv
  | { t: "deploy" }
  | { t: "rollback" }
  | { t: "toggle"; sw: string }
  | { t: "link"; pr: number }
  | { t: "unlink"; pr: number }
  | { t: "name"; sw: string }
  | { t: "unname"; sw: string }
  | { t: "hold"; sw: string }
  | { t: "reopen" }
  | { t: "done" }
  | { t: "gap"; short?: true }
  | { t: "month"; idle?: true }
  | { t: "hour" }
  | { t: "copyGone" }
  | { t: "run"; fault: Fault | null; etags?: true }
  | { t: "blip" }
  | { t: "left" }
  | { t: "copyFail"; fault?: Fault }
  | { t: "unsure" }
  | { t: "lost" }
  | { t: "checkNow"; lost?: true; fault?: Fault; before?: true }
  | { t: "overlap"; before?: "now" | "run" }
  | { t: "race"; x: GitHubEv | null }
  | { t: "edit"; x: WorldEv }
  | { t: "retry" };

const WORLD_KINDS = ["merge", "close", "settle", "draft", "ready", "reopenPr", "deploy", "rollback", "toggle", "link", "unlink", "name", "unname", "hold", "reopen", "done"] as const;
type WorldEv = Extract<Ev, { t: (typeof WORLD_KINDS)[number] }>;
const isWorld = (e: Ev): e is WorldEv => (WORLD_KINDS as readonly string[]).includes(e.t);
const GITHUB_KINDS: ReadonlySet<string> = new Set(["merge", "close", "settle", "draft", "ready", "reopenPr"]);

const KIND_WORDS: Record<Kind, string> = {
  error: "5xx",
  slow: "slow_down",
  cut: "deadline cut",
  access: "no access",
  gone: "404",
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
    case "draft":
      return `#${NUMS[e.pr]} back to draft`;
    case "ready":
      return `#${NUMS[e.pr]} ready for review`;
    case "reopenPr":
      return `#${NUMS[e.pr]} reopened on GitHub`;
    case "deploy":
      return `rollout ${COMMIT_NAMES[w.deployed]} to ${COMMIT_NAMES[w.commits.length]}${listWords(w, w.deployed, w.commits.length)}`;
    case "rollback":
      return `rollback ${COMMIT_NAMES[w.deployed]} to ${COMMIT_NAMES[w.deployed - 1]}${listWords(w, w.deployed, w.deployed - 1)}`;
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
    case "hold":
      return `${SW_SHORT[e.sw]} ${w.held[e.sw] ? "no longer held back" : "held back for some brands"}`;
    case "reopen":
      return "the task leaves Done (Work clears its measure's check)";
    case "done":
      return "the task is Done again (Work sets its measure's check from today)";
    case "gap":
      return e.short ? `pause (no lane run for ${SHORT_WORDS}, just under BASELINE_GAP_MS)` : "gap (no lane run for 3 days)";
    case "month":
      return e.idle
        ? "a month passes, the lane running throughout and the task not due (this copy recorded without its switch names, which leave it after 30 days)"
        : "a month passes, the lane running throughout (this copy recorded, the task not read)";
    case "hour":
      return "an hour passes, the lane running throughout (this copy recorded, the task not read)";
    case "copyGone":
      return "this copy's document lost (the next run starts afresh)";
    case "blip":
      return `lane run served by an instance still on ${COMMIT_NAMES[w.before ?? 0]} (the build before the last rollout or rollback)`;
    case "run":
      if (e.etags) return "lane run, GitHub answers 304 for what didn't change";
      return `lane run${faultWords(e.fault)}`;
    case "left":
      return "lane run that leaves the task";
    case "copyFail":
      return `lane run whose copy write fails${faultWords(e.fault ?? null)}`;
    case "unsure":
      return "lane run whose copy write went through but answered with an error, and whose second read of this copy failed (it reads no task)";
    case "lost":
      return "lane run whose copy read and write both fail (it reads no task)";
    case "checkNow":
      return `${e.lost ? "Check now whose copy read fails (it reads nothing)" : "Check now"}${e.before ? ` served by an instance still on ${COMMIT_NAMES[w.before ?? 0]}` : ""}${faultWords(e.fault ?? null)}`;
    case "overlap":
      return `Check now as a lane run starts${e.before === "now" ? `, Check now served by an instance still on ${COMMIT_NAMES[w.before ?? 0]}` : e.before === "run" ? `, the run on an instance still on ${COMMIT_NAMES[w.before ?? 0]}` : ""}`;
    case "race":
      return `a lane run's write lands after Check now's${e.x ? `, ${label(e.x, w)} between their reads` : ""}`;
    case "edit":
      return `lane run, ${label(e.x, w)} between its reads and its write (the line unchanged, so the write lands)`;
    case "retry":
      return "lane run whose write went through but answered with an error, so its transaction runs again on the line it wrote";
  }
}

const bitOf = (n: string) => (n === S1 ? 1 : 2);
/** Whether a build lists the switch in its apphosting.yaml: otherwise it reads not_here. */
const listedIn = (w: World, build: number, n: string) => (w.lists[build]! & bitOf(n)) !== 0;
/** A switch as a build reads it. */
const readIn = (w: World, build: number, n: string): "on" | "off" | "not_here" => (!listedIn(w, build, n) ? "not_here" : w.sw[n] === true ? "on" : "off");
function listWords(w: World, from: number, to: number): string {
  const words = [S1, S2].flatMap((n) => (listedIn(w, from, n) === listedIn(w, to, n) ? [] : [`${listedIn(w, to, n) ? "adds" : "drops"} ${SW_SHORT[n]}`]));
  return words.length ? ` (its build ${words.join(" and ")})` : "";
}

const SHORT_WORDS = `${Math.floor(SHORT_MS / (60 * MIN))} h ${Math.round((SHORT_MS % (60 * MIN)) / MIN)} min`;

function faultWords(f: Fault | null): string {
  if (!f) return "";
  if (f.pr === "all") return `, every read fails at its token (${KIND_WORDS[f.kind]})`;
  if (f.kind === "low") return `, #${NUMS[f.pr]} answers with few requests left (the reads after it wait)`;
  return `, #${NUMS[f.pr]} read stops at its ${f.stage === "first" ? "first call" : f.stage} (${KIND_WORDS[f.kind]})`;
}

function applyWorld(w: World, e: WorldEv, at: number): World {
  const pr = (i: number, f: (p: PrWorld) => PrWorld) => w.prs.map((p, k) => (k === i ? f(p) : p));
  switch (e.t) {
    case "merge":
      return { ...w, prs: pr(e.pr, () => ({ state: "merged", mergedAt: at, checks: e.checks })) };
    case "close":
      return { ...w, prs: pr(e.pr, (p) => ({ ...p, state: "closed" })) };
    case "settle":
      return { ...w, prs: pr(e.pr, (p) => ({ ...p, checks: "passing" })) };
    case "draft":
      return { ...w, prs: pr(e.pr, (p) => ({ ...p, state: "draft" })) };
    case "ready":
    case "reopenPr":
      return { ...w, prs: pr(e.pr, (p) => ({ ...p, state: "open" })) };
    case "deploy":
      return { ...w, commits: [...w.commits, w.prs.flatMap((p, i) => (p.state === "merged" ? [i] : []))], deployed: w.commits.length, before: w.deployed };
    case "rollback":
      return { ...w, deployed: w.deployed - 1, before: w.deployed };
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
    case "hold":
      return { ...w, held: { ...w.held, [e.sw]: !w.held[e.sw] } };
    case "reopen":
      return { ...w, status: "in_progress", closedAt: null };
    case "done":
      return { ...w, status: "done", closedAt: at };
  }
}

function worldEvents(w: World, fam: Family): WorldEv[] {
  const out: WorldEv[] = [];
  for (let i = 0; i < fam.prs; i += 1) {
    const p = w.prs[i]!;
    if (p.state === "open") out.push({ t: "merge", pr: i, checks: "passing" }, { t: "merge", pr: i, checks: "running" }, { t: "close", pr: i }, ...(fam.drafts ? [{ t: "draft" as const, pr: i }] : []));
    if (p.state === "draft") out.push({ t: "ready", pr: i }, { t: "close", pr: i });
    if (p.state === "merged" && p.checks === "running") out.push({ t: "settle", pr: i });
    if (p.state === "closed" && fam.reopens) out.push({ t: "reopenPr", pr: i });
  }
  for (const i of fam.linkable) out.push(w.order.includes(i) ? { t: "unlink", pr: i } : { t: "link", pr: i });
  if (w.commits.length < COMMITS.length) out.push({ t: "deploy" });
  if (w.deployed > 0) out.push({ t: "rollback" });
  for (const sw of fam.switches) out.push({ t: "toggle", sw });
  for (const sw of fam.nameable ?? []) out.push(w.named.includes(sw) ? { t: "unname", sw } : { t: "name", sw });
  for (const sw of fam.holdable ?? []) out.push({ t: "hold", sw });
  if (fam.status) out.push(w.status === "done" ? { t: "reopen" } : { t: "done" });
  return out;
}

/** What a pull request's row reports: its state (merged, closed), its merge checks, or where its code is. */
type Aspect = "state" | "checks" | "here";
const ASPECT_OF: Record<string, Aspect> = { merged: "state", closed: "state", checks: "checks", in_this_copy: "here", left_this_copy: "here" };

/** What one world change does to the line: the pull requests (linked, or still held) and their aspects it touches, and the task (a switch, a link, a hold or Done). */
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
  // A build that adds or drops a switch the task names changes the task's switches, as a toggle does.
  const relists = (to: number) => w.named.some((n) => listedIn(w, w.deployed, n) !== listedIn(w, to, n));
  const moves = (to: readonly number[]) => (i: number) => w.prs[i]!.state === "merged" && w.commits[w.deployed]!.includes(i) !== to.includes(i);
  switch (e.t) {
    case "merge":
      return { kind: e.t, prs: onLine(e.pr) ? [e.pr] : [], aspects: ["state", "checks"], task: false };
    case "close":
    case "draft":
    case "ready":
    case "reopenPr":
      return { kind: e.t, prs: onLine(e.pr) ? [e.pr] : [], aspects: ["state"], task: false };
    case "settle":
      return { kind: e.t, prs: onLine(e.pr) ? [e.pr] : [], aspects: ["checks"], task: false };
    case "link":
      return { kind: e.t, prs: [e.pr], aspects: ["state", "checks", "here"], task: true };
    case "unlink":
    case "name":
    case "unname":
    case "toggle":
    case "hold":
    case "reopen":
    case "done":
      return { kind: e.t, prs: [], aspects: [], task: true };
    case "deploy":
      return { kind: e.t, prs: [0, 1].filter(onLine).filter(moves(w.prs.flatMap((p, i) => (p.state === "merged" ? [i] : [])))), aspects: ["here"], task: relists(w.commits.length) };
    case "rollback":
      return { kind: e.t, prs: [0, 1].filter(onLine).filter(moves(w.commits[w.deployed - 1]!)), aspects: ["here"], task: relists(w.deployed - 1) };
  }
}

/**
 * Whether a world change may reach users of the task's feature, generously: a linked pull request
 * merging, a merged one linked or unlinked, a switch named, no longer named or held, a switch the
 * task names turned on or off, and a rollout or rollback that brings a linked merged pull request's
 * code in or takes it out, or adds or drops a switch the task names. A draft, a close, a reopen, a
 * settle and the task's Done reach no user.
 */
function reachesUsers(e: WorldEv, w: World, held: readonly string[]): boolean {
  switch (e.t) {
    case "merge":
      return w.order.includes(e.pr);
    case "link":
    case "unlink":
      return w.prs[e.pr]!.state === "merged";
    case "name":
    case "unname":
    case "hold":
      return true;
    case "toggle":
      return w.named.includes(e.sw);
    case "deploy":
    case "rollback": {
      const t = touches(e, w, held);
      return t.prs.length > 0 || t.task;
    }
    default:
      return false;
  }
}

/** Whether users served by an instance still on `build` lack what the deployed build gives them: a linked merged pull request's code, or a switch the task names. */
function buildDiffers(w: World, build: number): boolean {
  return w.order.some((i) => w.prs[i]!.state === "merged" && w.commits[build]!.includes(i) !== w.commits[w.deployed]!.includes(i)) || w.named.some((n) => readIn(w, build, n) !== readIn(w, w.deployed, n));
}

const RANK: Record<WorldEv["t"], number> = { merge: 0, close: 1, settle: 2, draft: 3, ready: 4, reopenPr: 15, deploy: 5, rollback: 6, toggle: 7, link: 8, unlink: 9, name: 10, unname: 11, hold: 12, reopen: 13, done: 14 };
const rankOf = (e: WorldEv) => RANK[e.t] * 10 + ("pr" in e ? e.pr : "sw" in e ? (e.sw === S1 ? 0 : 1) : 0);
/** Links share one quantity: the order of the task's links decides the read order. */
const quantity = (e: WorldEv): string =>
  e.t === "link" || e.t === "unlink"
    ? "links"
    : e.t === "name" || e.t === "unname"
      ? `named:${e.sw}`
      : e.t === "hold"
        ? `held:${e.sw}`
        : e.t === "reopen" || e.t === "done"
          ? "status"
          : "pr" in e
            ? `pr${e.pr}`
            : e.t === "toggle"
              ? e.sw
              : "commit";
/** Two adjacent world changes give the same world in either order. */
function commute(a: WorldEv, b: WorldEv): boolean {
  if (quantity(a) === quantity(b)) return false;
  if ((a.t === "deploy" && b.t === "merge") || (b.t === "deploy" && a.t === "merge")) return false;
  return true;
}

const FACTS = new Map<number, BuildFacts>();
/** A build's values: its commit, and the switches its apphosting.yaml lists. */
function factsOf(w: World, build = w.deployed): BuildFacts {
  const mask = w.lists[build]!;
  let f = FACTS.get(build * 4 + mask);
  if (!f) {
    f = { commit: COMMITS[build]!, repo: "acme/yougrow", branch: "main", from: "file", switches: new Set([S1, S2].filter((n) => (mask & bitOf(n)) !== 0)) };
    FACTS.set(build * 4 + mask, f);
  }
  return f;
}
const envOf = (w: World) => (name: string) => (name in w.sw ? (w.sw[name] ? "true" : "false") : undefined);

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

const EMPTY_PR = { state: null, headSha: null, mergeCommit: null, mergedAt: null, checks: null, here: null, title: null } as const;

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
  /** The commit (by index) the last compare that said where the code is was made with, or null. */
  saidWith: Array<number | null>;
  /** What this read's compare said, from the world, by pull request: null when none answered. */
  said: Array<"here" | "not_yet" | null>;
  /** The commit (by index) the last compare that said was made with, kept through compares that couldn't say. */
  lastSaidWith: Array<number | null>;
  /** The commit (by index) the last compare GitHub answered was made with, whether it said or not. */
  compared: Array<number | null>;
  /** Left unread while GitHub's slow_down lasts, by pull request. */
  waited: boolean[];
  /** A compare was asked this read, whatever it answered, by pull request. */
  askedCompare: boolean[];
  /** The commit (by index) of this read's compare that GitHub answered without saying, or null. */
  unsaidWith: Array<number | null>;
  /** Not merged, and its pull not read this run (pullDue): a closed one between its daily reads, or one left open on a finished task. */
  deferred: boolean[];
  /** The fault (or 304s) reached a read: otherwise the same as a full run. */
  hit: boolean;
}

/**
 * One task's reads, as planTask and readFromGitHub make them: a pull request waiting out GitHub's
 * slow_down isn't read; one with nothing to ask is worked out from the line (its access looked at
 * while it keeps a title), and is whole only when where its code is was said for the commit this
 * read runs; the rest read the pull request while it is new, open or a draft, its
 * checks while due, and the compare when this copy's commit changed, in the order the task links
 * them. A fault stops one pull request's read at the call it names (every one's, for a token that
 * failed); slow_down, or an answer with few requests left, holds the installation's later reads,
 * and the deadline cuts them. `whole` is what the read saw whole: all the line needs (an open
 * pull request's or a draft's pull, a merged one's due checks and compare), with where its code is
 * said. A compare GitHub can't answer didn't say where the code is, so it isn't, nor is a read with
 * nothing to ask after one, until a compare answers: the oracle's own `unsaid` mark keeps that. The
 * line asks such a compare again once its wait is over, and Check now asks it at once.
 */
function readsFor(
  task: LineTask,
  w: World,
  linked: number[],
  copy: LineCopy,
  now: number,
  fault: Fault | null,
  unsaid: readonly boolean[],
  saidWith: ReadonlyArray<number | null>,
  etags: boolean,
  lastSaidWith: ReadonlyArray<number | null> = [null, null],
  compared: ReadonlyArray<number | null> = [null, null],
  checkNow = false,
  unplanned: readonly number[] = [],
): Reads {
  const nowIso = iso(now);
  const nowDate = new Date(now);
  const reads = new Map<string, PrFetch>();
  // What the line watches, and when it reads each pull, as planTask reads them from the task as stored.
  const watch = watchOf(task);
  const pulls = pullPlanOf(task, copy, nowDate, checkNow);
  const whole: boolean[] = [false, false];
  const saw: Aspect[][] = [[], []];
  const saidNow: Reads["said"] = [null, null];
  const unsaidNext = [...unsaid];
  const saidWithNext = [...saidWith];
  const lastSaidWithNext = [...lastSaidWith];
  const comparedNext = [...compared];
  const waited = [false, false];
  const askedCompare = [false, false];
  const unsaidWith: Array<number | null> = [null, null];
  const deferredOf = [false, false];
  let hits = 0;
  let notModified = false;
  // What one pull request's read leaves for the ones read after it: GitHub's slow_down (and whether an answer with few requests left set it), or the deadline.
  const after: { slow: string | null; low: boolean; cut: boolean } = { slow: null, low: false, cut: false };
  for (const i of linked) {
    const link = PRS[i]!;
    const key = KEYS[i]!;
    const prev = task.delivery?.prs.find((p) => p.key === key);
    const needPull = pullDue(prev, pulls);
    const needChecks = prev?.state === "merged" && checksDue(prev, nowDate) !== null;
    const planned = prev?.state === "merged" ? compareDue(link, prev, copy, nowDate, watch, { checkNow }) : null;
    const needCompare = planned !== null;
    const asks = needPull || needChecks || needCompare;
    // One not merged whose pull isn't read this run (a closed one between its daily reads, or one
    // left open on a finished task) isn't seen whole: it may have moved on GitHub.
    const deferred = prev !== undefined && prev.state !== null && prev.state !== "merged" && !needPull;
    if (deferred) reach("a pull request not merged left unread between its own reads");
    deferredOf[i] = deferred;
    // Where its code is was said for the commit this read runs: the oracle's own mark, never the
    // line's. A merged pull request with no compare for that commit (past the line's watch, its
    // code last compared with another) hasn't said, whatever the line asks.
    const said = !unsaid[i] && (prev?.state !== "merged" || saidWith[i] === COMMITS.indexOf(copy.commit ?? ""));
    const p = w.prs[i]!;
    if (!needCompare && !unsaid[i] && !said && p.state === "merged" && p.mergedAt !== null && now - p.mergedAt > WATCH_MS) reach("a merged pull request asked no compare for a new commit (past the line's watch)");
    if (unplanned.includes(i)) {
      // Linked after the reads were planned: not read this run, so whole only with nothing to ask.
      whole[i] = !asks && !deferred && said;
      continue;
    }
    if (prev && !prev.read.ok && prev.read.why === "slow_down" && prev.read.until && prev.read.until > nowIso) {
      // Left unread while GitHub's slow_down lasts.
      whole[i] = !asks && !deferred && said;
      waited[i] = true;
      continue;
    }
    if (!asks) {
      if (prev && prev.title !== null) reads.set(key, { reached: { accepted: true } });
      whole[i] = !deferred && said;
      continue;
    }
    if (after.slow !== null && after.slow > nowIso) {
      reads.set(key, { failed: { why: "slow_down", until: after.slow } });
      if (after.low) hits += 1;
      waited[i] = true;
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
      if (f!.kind === "gone") return { ...out, failed: { why: "not_found" } };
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
    let pr: Pick<DeliveryPr, "state" | "headSha" | "mergeCommit" | "mergedAt" | "checks" | "here" | "title"> = prev ?? EMPTY_PR;
    if (needPull) {
      const v = pullOf(w, i);
      if (etags && prev?.etag.pr && prev.state === v.state && prev.headSha === v.headSha && prev.mergeCommit === v.mergeCommit) {
        out.pull = "unchanged";
        notModified = true;
      } else {
        out.pull = { value: v, etag: `W/"p${i}"` };
        pr = { ...pr, state: v.state, headSha: v.headSha, mergeCommit: v.mergeCommit, mergedAt: v.mergedAt, title: v.title };
      }
      saw[i]!.push("state");
    }
    const target = checksDue(pr, nowDate);
    if (target) {
      if (f?.stage === "checks") {
        reads.set(key, stop(out));
        // An open pull request's (or a draft's) pull is all the line needs: its head commit's checks only count pushes.
        whole[i] = pr.state === "open" || pr.state === "draft";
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
    // Planned from what the line holds, or from the pull just read.
    const cmp = needPull ? compareDue(link, { ...pr, here: prev?.here ?? null }, copy, nowDate, watch, { checkNow }) : planned;
    // Said for the pull request as this read finds it: one first read merged (linked past its watch,
    // or merged while it was closed or open) has no compare that said for this commit until one does.
    const saidAsRead = !unsaid[i] && (pr.state !== "merged" || saidWith[i] === COMMITS.indexOf(copy.commit ?? ""));
    if (!cmp && pr.state === "merged" && prev?.state !== "merged" && !saidAsRead) reach("a pull request first read merged with no compare asked (past the line's watch)");
    let unknown = !cmp && pr.state === "merged" && !saidAsRead;
    if (cmp) {
      askedCompare[i] = true;
      const answer = f?.stage === "compare" ? UNSAID_ANSWER[f.kind] : undefined;
      if (answer) {
        hits += 1;
        unknown = true;
        unsaidNext[i] = true;
        saidWithNext[i] = null;
        comparedNext[i] = COMMITS.indexOf(cmp.head);
        unsaidWith[i] = COMMITS.indexOf(cmp.head);
        out.here = { result: answer, comparedWith: cmp.head };
      } else if (f?.stage === "compare") {
        reads.set(key, stop(out));
        continue;
      } else {
        saidNow[i] = commitHas(w, cmp.head, i) ? "here" : "not_yet";
        out.here = { result: { state: saidNow[i]! }, comparedWith: cmp.head };
        unsaidNext[i] = false;
        saidWithNext[i] = COMMITS.indexOf(cmp.head);
        lastSaidWithNext[i] = COMMITS.indexOf(cmp.head);
        comparedNext[i] = COMMITS.indexOf(cmp.head);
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
  return { reads, whole, saw, unsaid: unsaidNext, saidWith: saidWithNext, said: saidNow, lastSaidWith: lastSaidWithNext, compared: comparedNext, waited, askedCompare, unsaidWith, deferred: deferredOf, hit };
}

// ---------------------------------------------------------------- this copy, as the oracle counts it

/**
 * The oracle's own count of this copy, as lane runs record it: a new commit or switch value (on,
 * off, or not here for a name the run's build doesn't list) counts on its second reading, at once
 * when the lane comes back (or the document starts afresh), and a switch read for the first time
 * counts at once, but only from a build of the commit counted with it: one first read from another
 * build isn't kept until a run of that commit reads it. A switch counts on only on a reading of the
 * commit counted with it, and on leaves once two readings in a row aren't on.
 */
type SwValue = "on" | "off" | "not_here";
interface Count {
  commit: number;
  pending: number | null;
  sw: Readonly<Record<string, { v: SwValue; pending: SwValue | null }>>;
}

function countNext(c: Count | null, resumed: boolean, w: World, names: readonly string[], build: number): Count {
  const d = build;
  const fresh = c === null || resumed;
  const commit = fresh || d === c.commit || c.pending === d ? d : c.commit;
  const sw: Record<string, { v: SwValue; pending: SwValue | null }> = {};
  for (const n of names) {
    const v = readIn(w, d, n);
    const p = c?.sw[n];
    if (!p && !fresh && commit !== d) continue;
    const counts = !p || fresh || p.v === v || (p.pending !== null && (p.v === "on" ? v !== "on" && p.pending !== "on" : p.pending === v && (v !== "on" || commit === d)));
    sw[n] = counts ? { v, pending: null } : p.pending === v ? p : { v: p.v, pending: v };
  }
  return { commit, pending: commit === d ? null : d, sw };
}

/**
 * How the line should read this copy: the counted commit and switches, a switch the document doesn't
 * keep live from a build of the counted commit (from any other, it can't say: null), and the build
 * as it is for no document or a read during a gap.
 */
interface View {
  commit: string;
  sw: (name: string) => SwValue | null;
  /** Read live: the document doesn't keep it, or there is none. */
  live: (name: string) => boolean;
}

/** This copy as a read sees it, as one string: its commit and both switches. */
const viewKeyOf = (v: View): string => `${v.commit}|${String(v.sw(S1))}|${String(v.sw(S2))}`;

function viewOf(w: World, cnt: Count | null, blind: boolean, build = w.deployed): View {
  const live = (n: string) => readIn(w, build, n);
  if (blind || !cnt) return { commit: COMMITS[build]!, sw: live, live: () => true };
  const ofCommit = build === cnt.commit;
  return { commit: COMMITS[cnt.commit]!, sw: (n) => cnt.sw[n]?.v ?? (ofCommit ? live(n) : null), live: (n) => !cnt.sw[n] && ofCommit };
}

const NO_DOC = {};
const COPY_STEPS = new WeakMap<object, Map<number, DeliveryCopy>>();
const LINE_COPIES = new WeakMap<object, Map<number, LineCopy>>();
/** Two switches as bits: 1 for S1, 2 for S2. */
const bits = (f: (n: string) => boolean) => (f(S1) ? 1 : 0) + (f(S2) ? 2 : 0);

function kept<T>(store: WeakMap<object, Map<number, T>>, doc: DeliveryCopy | null, key: number, make: () => T): T {
  let m = store.get(doc ?? NO_DOC);
  if (!m) {
    m = new Map();
    store.set(doc ?? NO_DOC, m);
  } else if (m.size > 50_000) m.clear();
  let v = m.get(key);
  if (v === undefined) {
    v = make();
    m.set(key, v);
  }
  return v;
}

/**
 * observeCopy's record of this copy, as a lane run on `build` makes it with the switch names its due
 * tasks ask about (`asked`): which names it keeps, read or not here, is observeCopy's own, and its
 * write is applied at once, as the transaction would. Kept for siblings that ask the same.
 */
function copyRecordOf(doc: DeliveryCopy | null, w: World, asked: readonly string[], at: number, build: number): DeliveryCopy {
  const key = ((at * 4 + build) * 4 + w.lists[build]!) * 16 + bits((n) => asked.includes(n)) * 4 + bits((n) => w.sw[n] === true);
  return kept(COPY_STEPS, doc, key, () => {
    const out: { copy?: DeliveryCopy | null } = {};
    void observeCopy(new Date(at), {
      facts: factsOf(w, build),
      id: "local",
      readEnv: envOf(w),
      switchNames: asked,
      appReads: true,
      write: (_id, plan) => {
        out.copy = plan(doc);
        return Promise.resolve(out.copy);
      },
    }).catch(() => undefined);
    if (!out.copy) throw new Error("observeCopy wrote no copy");
    return out.copy;
  });
}

/** lineCopyOf for one read, with the world's switches and holds as the lane reads them live. Pure, so kept likewise. */
function lineCopyFor(doc: DeliveryCopy | null, w: World, at: number, build = w.deployed): LineCopy {
  const key = ((at * 4 + build) * 4 + w.lists[build]!) * 16 + bits((n) => w.sw[n] === true) * 4 + bits((n) => w.held[n] === true);
  return kept(LINE_COPIES, doc, key, () => lineCopyOf(doc, factsOf(w, build), new Date(at), envOf(w), (n) => w.held[n] === true));
}

// ---------------------------------------------------------------- the run

/** One event of a sequence, worded only when a failure is reported: an event and the world it came in, or its words. */
interface TraceEntry {
  label: string | { e: Ev; w: World };
  world: boolean;
  gap: boolean;
}

interface State {
  now: number;
  world: World;
  copy: DeliveryCopy | null;
  /** The oracle's own count of this copy: null while there is no document. */
  cnt: Count | null;
  task: LineTask;
  /** What the world changes since the last lane run that recorded this copy touched. */
  sinceRun: readonly Touch[];
  /** The trace index just after that run. */
  runIdx: number;
  /** When a lane run last recorded this copy: a gap is the next one coming more than BASELINE_GAP_MS later. */
  recordAt: number;
  /** The world's switches at the last two lane runs that recorded this copy, latest last. */
  recSw: ReadonlyArray<Readonly<Record<string, boolean>>>;
  /** How the last lane run that recorded this copy read each name it kept: on, off, or not here. */
  lastRead: Readonly<Record<string, SwValue>>;
  /** Each switch was off in the world at some time since the line was last written. */
  swOff: Readonly<Record<string, boolean>>;
  /** The line was last written by a read with no copy document. */
  prevBlind: boolean;
  /** How the line read each switch the task named when it was last written, as the oracle counts it. */
  viewP: Readonly<Record<string, SwValue | null>>;
  /**
   * The switch names the line read when it was last written: the task's, once a linked pull request
   * was read, else none. A person's edit to them moves the step with no move in the world.
   */
  namedAt: readonly string[];
  /** The latest time the line went On for users, by the oracle's own record of its steps. */
  onAt: number | null;
  /**
   * Since the last write that said On for users, by the oracle's own marks and never the line's:
   * whether a read showed users without it (`seen`: this copy, as the oracle counts it, reading a
   * switch the task names not on, a compare saying not yet, a linked pull request read merged that
   * the line didn't hold merged, or the switch links changed), and whether anything reached users in
   * the world at all (`moved`: a change to the code or switches users run, a lane return, a read with
   * no copy document). Null before the line first said On for users. A return to On for users with
   * nothing seen is the same On (ADR-0038 decision 7, onKept): no row, no moved check, its start kept.
   * `unsure`: a read since couldn't say where a linked merged pull request's code is for the commit
   * this copy counts (for the cases it reaches).
   */
  onRec: { seen: boolean; moved: boolean; unsure: boolean } | null;
  /** The state the line holds for each pull request, by the oracle's own record of the pulls read: null before its first. */
  heldState: ReadonlyArray<PrWorld["state"] | null>;
  /** The line holds each merged pull request's merge checks settled, by the oracle's own record of the checks read. */
  heldSettled: readonly boolean[];
  /** The build (by index) the last lane run that recorded this copy read: the commit's two readings rule, from the readings alone. */
  lastBuild: number | null;
  /** A pause just under BASELINE_GAP_MS came and no gap since: the lane is still running. */
  pausedUnder: boolean;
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
  /** The commit (by index) each pull request's last compare that said was made with. */
  saidWith: ReadonlyArray<number | null>;
  /** Where each pull request's last compare that said put its code: a compare that couldn't say leaves it. */
  lastSaid: ReadonlyArray<"here" | "not_yet" | null>;
  /** The commit (by index) of each pull request's last compare that said: a compare that couldn't say leaves it. */
  lastSaidWith: ReadonlyArray<number | null>;
  /** The commit (by index) of each pull request's last compare GitHub answered, whether it said or not. */
  compared: ReadonlyArray<number | null>;
  /** The commit (by index) of each pull request's last compare that couldn't say, until one says: the oracle's own. */
  tried: ReadonlyArray<number | null>;
  /** When that compare is asked again, by the oracle's own clock: an hour on, then a day on for the same commit, for code a compare that said placed; never for that commit (Infinity) for code none placed. */
  retryAt: ReadonlyArray<number | null>;
  /** That compare couldn't say twice in a row for the same commit, so its wait is a day. */
  twice: readonly boolean[];
  /** When GitHub last answered each pull request's pull (a 304 too), by the oracle's own record: its daily read is a day from then. */
  lastPull: ReadonlyArray<number | null>;
  /** The world and this copy as counted at the last write, when its read met no fault and waited out no slow_down: a hold ends at the next such read with neither changed. */
  settled: { world: World; view: string } | null;
  /** When a lane run last recorded a switch name a task asked about: this copy keeps it 30 days from then. */
  askedAt: Readonly<Record<string, number>>;
  /** Names this copy no longer keeps because no task asked about them for 30 days. */
  aged: readonly string[];
  /** Hours passed with the lane running. */
  hours: number;
  /** The merged, closed and merge checks rows written so far, by moment and pull request: each world move makes one. */
  ledger: readonly string[];
  gaps: number;
  /** Months passed with the lane running. */
  months: number;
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

function initial(world: World, check: WorkCheck | null): State {
  return {
    now: T0,
    world,
    copy: null,
    cnt: null,
    task: { ref: 12, typedLinks: [], status: "done", closedAt: iso(T0 - 2 * DAY), check, measure: MEASURE, delivery: null },
    sinceRun: [],
    runIdx: 0,
    recordAt: T0,
    recSw: [],
    lastRead: {},
    swOff: { [S1]: readIn(world, world.deployed, S1) !== "on", [S2]: readIn(world, world.deployed, S2) !== "on" },
    prevBlind: false,
    viewP: {},
    namedAt: [],
    onAt: null,
    onRec: null,
    heldState: [null, null],
    heldSettled: [false, false],
    lastBuild: null,
    pausedUnder: false,
    phase: "normal",
    epoch: 0,
    prTaint: [[], []],
    taskTaint: [],
    lastClean: [null, null],
    unsaid: [false, false],
    saidWith: [null, null],
    lastSaid: [null, null],
    lastSaidWith: [null, null],
    compared: [null, null],
    tried: [null, null],
    retryAt: [null, null],
    twice: [false, false],
    lastPull: [null, null],
    settled: null,
    askedAt: {},
    aged: [],
    hours: 0,
    ledger: [],
    gaps: 0,
    months: 0,
    everGap: false,
    docLost: false,
    tags: [],
    trace: [],
    last: null,
  };
}

/** The task as a read gives it to the line: its links, and Work's own status and closedAt, from the world. */
const taskOf = (s: State, fam: Family): LineTask => ({
  ...s.task,
  typedLinks: linksOf(s.world, fam),
  status: s.world.status,
  closedAt: s.world.closedAt === null ? null : iso(s.world.closedAt),
});

const STEP_ORDER: readonly DeliveryStep[] = ["building", "in_review", "merged", "in_this_copy", "on_for_users"];
const stepRank = (x: DeliveryStep | null) => (x === null ? -1 : STEP_ORDER.indexOf(x));

/** The step the world says, from a read that saw every linked pull request whole, with this copy as the oracle counts it. */
function truthStep(w: World, linked: number[], view: View): DeliveryStep | null {
  const live = linked.filter((i) => w.prs[i]!.state !== "closed");
  if (!live.length) return null;
  const steps = live.map((i): DeliveryStep => {
    const p = w.prs[i]!.state;
    return p === "draft" ? "building" : p === "open" ? "in_review" : commitHas(w, view.commit, i) ? "in_this_copy" : "merged";
  });
  let step = steps.reduce((a, s) => (STEP_ORDER.indexOf(s) < STEP_ORDER.indexOf(a) ? s : a));
  if (step === "in_this_copy" && w.named.every((n) => view.sw(n) === "on")) step = "on_for_users";
  return step;
}

const PR_MOMENTS = new Set(["merged", "closed", "checks", "in_this_copy", "left_this_copy"]);
/** Rows the world's move makes once a pull request: it merges, closes and its merge checks settle once. */
const ONCE_MOMENTS = new Set(["merged", "closed", "checks"]);

/** The moves the line made on one pull request this read, as rows would name them. */
function prMoves(prev: DeliveryPr, next: DeliveryPr): string[] {
  const out: string[] = [];
  // A closed reading too: reopened on GitHub and merged since.
  if (prev.state !== null && prev.state !== "merged" && next.state === "merged") out.push("merged");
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
  /** How the line should read this copy, as the oracle counts it. */
  view: View;
  /** The world's switches at the readings that count reflects, latest last. */
  recSw: State["recSw"];
  out: LineOutcome;
  whole: boolean[];
  phase: State["phase"];
  now: number;
  /** The read had no copy document at all: it can't tell a gap from none, so no row is asked of it. */
  blind: boolean;
  /** What this read's compares said, from the world. */
  said: Reads["said"];
  /** The world the reads came from: the world itself, or an earlier one for a write that waited. */
  readWorld: World;
  /** A read of its own that met no fault: every pull request it planned was asked and answered. */
  full: boolean;
  /** Check now's read: a compare's wait doesn't hold it. */
  checkNow: boolean;
  /** What the read left: pull requests unread for GitHub's slow_down, the oracle's unsaid mark, the commit of each one's last compare, the compares it asked, pulls left for their own read, and the parts GitHub answered. */
  after: Pick<Reads, "waited" | "unsaid" | "compared" | "askedCompare" | "deferred" | "saw">;
  /** This read showed users without the On the line last said, by the oracle's own marks (seenWithout). */
  seenNow: boolean;
  /** The state and merge checks the line holds after this read, by the oracle's own record. */
  held: { state: ReadonlyArray<PrWorld["state"] | null>; settled: readonly boolean[] };
}

/** The state and merge checks the line holds after a read, by the oracle's own record of what GitHub answered: never the line's fields. */
function heldAfter(s: State, linked: readonly number[], readWorld: World, saw: ReadonlyArray<readonly Aspect[]>): ReadCtx["held"] {
  const state = [0, 1].map((i) => (!linked.includes(i) ? null : saw[i]!.includes("state") ? readWorld.prs[i]!.state : s.heldState[i]!));
  const settled = [0, 1].map((i) => (!linked.includes(i) ? false : state[i] === "merged" && saw[i]!.includes("checks") ? readWorld.prs[i]!.checks === "passing" : s.heldSettled[i]!));
  return { state, settled };
}

/**
 * Whether a write's reads showed users without the On the line last said, by the oracle's own marks
 * (ADR-0038 decision 7): the switch names the line reads changed since its last write, this copy as
 * the oracle counts it reads a switch the task names not on, a compare said not yet, or a linked
 * pull request was read merged that the line didn't hold merged. A read that couldn't say (a
 * compare GitHub couldn't answer, refused or that failed, or none for the commit this copy counts)
 * shows nothing.
 */
function seenWithout(s: State, linked: readonly number[], view: View, held: ReadCtx["held"], said: Reads["said"]): boolean {
  const names = linked.some((i) => held.state[i] !== null) ? s.world.named : [];
  if (names.length !== s.namedAt.length || !names.every((n) => s.namedAt.includes(n))) return true;
  if (names.some((n) => view.sw(n) !== "on")) return true;
  return linked.some((i) => said[i] === "not_yet" || (held.state[i] === "merged" && s.heldState[i] !== "merged"));
}

/**
 * What the run reached, by the case it claims to cover: the last test fails for any never reached,
 * so no case is skipped without notice.
 */
const COVERS = [
  "(a) a read while a gap change isn't read back whole",
  "(a) Check now before the lane's first run back",
  "(a) a run whose copy write fails, during a gap",
  "(a) Check now overlapping the lane's first run back, reading this copy before the run records it",
  "(a) a run whose copy write went through but answered with an error, at the lane's return",
  "(b) a row asked of a pull request's move",
  "(b) an on_for_users row asked",
  "(b) a measure check move asked",
  "(b) an off_for_users row asked for a switch",
  "(b) an off_for_users row asked for code leaving",
  "(c) a row asked of a pull request's move",
  "(c) an on_for_users row asked",
  "(c) a measure check move asked",
  "(c) an off_for_users row asked for a switch",
  "(c) an off_for_users row asked for code leaving",
  "On for users first observed with no check move asked (not Done, due, a person's, or later)",
  "a row asked after a pause just under BASELINE_GAP_MS",
  "a pause just under BASELINE_GAP_MS taken over by the events after it",
  "a fault reaching Check now's read",
  "a fault reaching the read of a run whose copy write fails",
  "a read with no copy document before any gap",
  "this copy's document lost before any gap",
  "a switch read live, before this copy keeps it",
  "a draft on the line",
  "the task read while it isn't Done",
  "a lane run's write coming after Check now's, with a change between their reads",
  "truth: an on_for_users row held to the world",
  "truth: an on_for_users row for some brands",
  "truth: an off_for_users row held to the switches",
  "truth: the step moving into In this copy or On for users",
  "a read after a month with the lane running",
  "a merged pull request asked no compare for a new commit (past the line's watch)",
  "a lane run on an instance still on the build before",
  "a switch the task names that the build doesn't list",
  "truth: a step kept at In this copy or On for users after a read that met no fault",
  "a closed pull request reopened on GitHub",
  "a compare that couldn't say asked again for the same commit once its wait is over",
  "a compare that couldn't say left until its wait is over",
  "code last placed here compared with a new commit past the line's watch",
  "a switch name aged out of this copy, no task asking about it for 30 days",
  "a switch name asked again after it aged out of this copy",
  "a finished line past its watch asking this copy about no switch name",
  "On for users said again with users keeping it throughout, the same On",
  "a switch read for the first time from a build of a commit this copy doesn't count",
  "a task edited between a lane run's reads and its write",
  "a lane run's transaction run again on the line it wrote",
  "a read after an hour with the lane running",
  "merge checks seen settling within the day of the merge",
  "Check now served by an instance still on the build before",
  "a write left for the next run while this read can't say how a switch the task names stands",
  "On for users reached by an edit to the task's switch links",
  "code last placed here left uncompared with a new commit past the watch of a line that isn't live",
  "a line past its watch that isn't live, resting with the step it last read",
  "a pull request not merged left unread between its own reads",
  "a step kept while a pull request the line holds closed is left unread between its own reads",
  "a pull request the line holds closed, open again on GitHub and unread, while the others would move the step up",
  "a closed pull request read on its own day",
  "a closed pull request resting on a line that isn't live",
  "a pull request left open on a task finished more than 30 days ago",
  "a pull request first read merged with no compare asked (past the line's watch)",
  "a switch this copy keeps changing on two readings in a row",
  "a switch this copy keeps held on one reading that differs",
  "a hold asked to end at the second read in a row that met no fault",
  "a return to On for users after a read that couldn't say, nothing seen since it last said On",
  "a return to On for users after a read showed users without it, its row asked",
  "a row asked of a move by the oracle's own record of what the line holds",
  "the commit this copy counts changing on two readings in a row",
  "the commit this copy counts held on one reading that differs",
  "a transaction run again after its first try wrote",
  "a compare that couldn't say twice for one commit left until its day is over",
  "a compare that couldn't say twice for one commit asked again once its day is over",
  "a compare that couldn't say for code no compare placed left until a new commit counts",
  "a read whole that the lane comes back with and no run records, left no base",
  "Check now overlapping a lane run, one of them served by an instance still on the build before",
  "(a) Check now overlapping the lane's first run back on another build than the run's",
] as const;
type Cover = (typeof COVERS)[number];
const cover = new Map<Cover, number>();
const reach = (k: Cover) => cover.set(k, (cover.get(k) ?? 0) + 1);

const commitName = (sha: string | null) => (sha === null ? "no commit" : (COMMIT_NAMES[COMMITS.indexOf(sha)] ?? sha.slice(0, 7)));
/** A row's short commit (its first 12 characters) by name. */
const shortName = (short: string | null) => (short === null ? "none" : (COMMIT_NAMES[COMMITS.findIndex((c) => c.startsWith(short))] ?? short));

function checkRead(s: State, r: ReadCtx): Problem[] {
  const { task, linked, copy, view, recSw, out, whole, phase, now, blind, said, readWorld, full, checkNow, after, seenNow, held } = r;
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
  // A return to On for users with no read since the line last said it showing users without it is
  // the same On (ADR-0038 decision 7): no row, no moved check, and where it went on stays, by the
  // oracle's own marks (seenWithout) and never the line's onKept. A read that couldn't say shows
  // nothing: one row per move the world made for users, and a baseline On stays one.
  const intoOn = stepWas !== "on_for_users" && stepNow === "on_for_users";
  const newOn = s.onRec === null || s.onRec.seen || seenNow;
  const resumed = intoOn && !newOn;
  if (resumed) {
    reach("On for users said again with users keeping it throughout, the same On");
    if (s.onRec!.unsure) reach("a return to On for users after a read that couldn't say, nothing seen since it last said On");
    const where = `step ${stepWas} to ${stepNow}${out.moveCheck ? `, check moved to ${out.moveCheck.at}` : ""}${newlyObserved ? ", kept as observed" : ""}`;
    if (onRows.length || out.moveCheck || newlyObserved) fail("same On", s.onRec!.moved ? "On for users written again as a move though no read since the line last said it showed users without it" : "On for users written again as a move though nothing reached users since the line last said it", where);
    if ((nextD?.onForUsersAt ?? null) !== (prevD?.onForUsersAt ?? null) || (nextD?.lastOnAt ?? null) !== (prevD?.lastOnAt ?? null)) fail("same On", "where On for users went on moved, though no read since the line last said it showed users without it", `${prevD?.lastOnAt ?? "none"} to ${nextD?.lastOnAt ?? "none"}`);
  } else if (intoOn && s.onRec !== null) reach("a return to On for users after a read showed users without it, its row asked");
  /** The task names the switches the line was last written with: no switch link was added, fixed or taken off since. */
  const sameNamed = s.namedAt.length === s.world.named.length && s.world.named.every((n) => s.namedAt.includes(n));
  /**
   * Where a merged pull request's code is, as the line watches it from the task as stored, by the
   * oracle's own clocks: within its watch (90 days after the merge, or 30 days from the latest time
   * the task went On for users for code here), and past it for code last placed here only while the
   * line is live (the task open: not Done, or Done with its measure's check to come; and its title
   * kept), or for Check now. A line past its watch that isn't live rests with the step it last read.
   */
  const taskOpen = s.world.status !== "done" || task.check?.setBy === "measure";
  const watchOfPr = (i: number, mergedAt: number): { inWatch: boolean; watched: boolean } => {
    const placedHere = s.lastSaid[i] === "here";
    const inWatch = placedHere && stepWas === "on_for_users" ? s.onAt !== null && now - s.onAt < ON_WATCH_MS : now - mergedAt <= WATCH_MS;
    const title = prOf(prevD, i)?.title ?? null;
    return { inWatch, watched: inWatch || (placedHere && (checkNow || (taskOpen && title !== null))) };
  };
  /** Read whole since the lane last came back, before this read: the oracle's base. */
  const clean = (i: number) => i >= 0 && s.lastClean[i] === s.epoch && prOf(prevD, i) !== undefined;
  if (linked.some((i) => s.world.prs[i]!.state === "draft")) reach("a draft on the line");
  if (linked.some((i) => s.world.prs[i]!.state === "open" && prOf(prevD, i)?.state === "closed")) reach("a closed pull request reopened on GitHub");
  if (s.world.status !== "done") reach("the task read while it isn't Done");
  if (s.months > 0) reach("a read after a month with the lane running");
  if (s.hours > 0) reach("a read after an hour with the lane running");

  // The line reads this copy as the oracle counts it.
  if (copy.commit !== view.commit) fail("model", "this copy's commit differs from the oracle's own count", `line ${commitName(copy.commit)}, oracle ${commitName(view.commit)}`);
  for (const n of s.world.named) {
    const got = copy.switchOf(n)?.state ?? null;
    if (got !== view.sw(n)) fail("model", "a switch reads differently from the oracle's own count", `${SW_SHORT[n]}: line ${got}, oracle ${view.sw(n)}`);
    if (!blind && view.live(n)) reach("a switch read live, before this copy keeps it");
    if (view.sw(n) === "not_here") reach("a switch the task names that the build doesn't list");
  }

  // (a) Nothing a gap change did writes a row or moves the check.
  if (onTaints.length) reach("(a) a read while a gap change isn't read back whole");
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

  // A row, On for users observed or a moved check comes only from a state read whole since the lane
  // last came back: (c) with no gap at all, and (a) once a gap has been.
  const baseTag = s.everGap ? "a" : "c";
  for (const x of out.rows) {
    if (!PR_MOMENTS.has(x.moment)) continue;
    const i = idxOf(x.detail.pr?.number);
    if (!clean(i)) fail(baseTag, `${x.moment} row from a pull request not read whole since the lane came back`, `#${NUMS[i] ?? "?"}`);
  }
  if ((onRows.length || out.moveCheck || newlyObserved) && !linked.every(clean)) fail(baseTag, "On for users observed though a linked pull request wasn't read whole since the lane came back", `step ${stepWas} to ${stepNow}${out.moveCheck ? ", check moved" : ""}`);
  // A switch link named, fixed or taken off is a person's edit to the task, not a move in the world.
  if (!sameNamed && stepWas !== "on_for_users" && stepNow === "on_for_users") reach("On for users reached by an edit to the task's switch links");
  if ((onRows.length || out.moveCheck || newlyObserved) && !sameNamed) fail("consistency", "On for users observed though the task's switch links changed since the line was last written", `named ${s.world.named.map((n) => SW_SHORT[n]).join(", ") || "none"}, written with ${s.namedAt.map((n) => SW_SHORT[n]).join(", ") || "none"}`);
  if (offRows.length) {
    const held = linked.filter((i) => prOf(prevD, i) !== undefined);
    if (!held.every(clean) || !(prevD?.prs ?? []).some((p) => clean(KEYS.indexOf(p.key)))) fail(baseTag, "off_for_users row though the On it leaves wasn't read whole since the lane came back", `step ${stepWas} to ${stepNow}`);
  }

  // Every row matches a move the line made, once, and what the world holds.
  const seen = new Set<string>();
  for (const x of out.rows) {
    const id = `${x.moment}:${x.detail.pr?.number ?? "-"}`;
    if (seen.has(id)) fail("consistency", `${x.moment} row twice in one read`);
    seen.add(id);
    if (ONCE_MOMENTS.has(x.moment) && s.ledger.includes(id)) fail("consistency", `${x.moment} row a second time for one move the world made once`, `#${x.detail.pr?.number ?? "?"}`);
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
      if ((x.moment === "in_this_copy" || x.moment === "left_this_copy") && commit !== view.commit) fail("truth", `${x.moment} row naming a commit other than the one this copy runs, as counted`, `#${NUMS[i]} names ${commitName(commit)}, this copy counts ${commitName(view.commit)}`);
      // A move into or out of this copy is one from where the last compare that said put the code: a compare that couldn't say in between moves nothing.
      if (x.moment === "in_this_copy" && s.lastSaid[i] === "here") fail("consistency", "in_this_copy row for code the last compare that said put here", `#${NUMS[i]}`);
      if (x.moment === "left_this_copy" && s.lastSaid[i] !== "here") fail("consistency", "left_this_copy row for code the last compare that said didn't put here", `#${NUMS[i]}`);
      // Its before names the commit that compare was made with, never one a compare couldn't say about.
      if (x.moment === "left_this_copy") {
        const k = s.lastSaidWith[i] ?? null;
        const placed = k === null ? null : COMMITS[k]!.slice(0, 12);
        if (x.before !== placed) fail("consistency", "left_this_copy row whose before names a commit no compare placed the code in", `#${NUMS[i]} before ${shortName(x.before)}, last placed here with ${k === null ? "none" : COMMIT_NAMES[k]}`);
      }
    }
  }
  if (onRows.length && !(stepWas !== "on_for_users" && stepNow === "on_for_users")) fail("consistency", "on_for_users row without the step moving to On for users");
  if (onRows.length && !nextD?.onForUsersObserved) fail("consistency", "on_for_users row with On for users kept as not observed");
  if (offRows.length && !(stepWas === "on_for_users" && stepNow !== "on_for_users")) fail("consistency", "off_for_users row without the step leaving On for users");
  if (out.moveCheck) {
    if (!onRows.length) fail("consistency", "measure check moved without an on_for_users row");
    if (prevD?.onForUsersObserved) fail("consistency", "measure check moved again after On for users was first observed", `to ${out.moveCheck.at}`);
    const want = expectedMove(task, now);
    if (want === null) fail("truth", "measure check moved though it stays (the task not Done, a person's check, one due, or one later than On for users plus its days)", `to ${out.moveCheck.at}`);
    else if (out.moveCheck.at !== want || out.moveCheck.setBy !== "measure" || out.moveCheck.which !== "first" || out.moveCheck.kind !== "date") fail("truth", "measure check moved somewhere other than On for users plus its days, 08:00 London", `wanted ${want}, got ${out.moveCheck.at}`);
  }

  // On and Off for users rows hold what the world held, allowing for this copy counting a value on
  // two readings: an On names the commit this copy counts, which holds every linked pull request
  // not closed, merged, and every switch the task names reads on in the count and was on at one of
  // this copy's last two readings (or now, for a switch read live). An Off that no code leaving
  // explains needs a switch the line had on to have been off in the world since the line was last
  // written (the read before it had a copy document: one without reads switches uncounted, a gap
  // ADR-0038 accepts).
  const heldNow = s.world.named.some((n) => s.world.held[n] === true);
  for (const x of onRows) {
    reach("truth: an on_for_users row held to the world");
    const commit = typeof x.detail.commit === "string" ? x.detail.commit : null;
    const missing = linked.filter((i) => s.world.prs[i]!.state !== "closed" && !(s.world.prs[i]!.state === "merged" && commit !== null && commitHas(s.world, commit, i)));
    if (missing.length) fail("truth", "on_for_users row though a linked pull request isn't in the commit it names", `${missing.map((i) => `#${NUMS[i]}`).join(", ")} not in ${commitName(commit)}, this copy runs ${COMMIT_NAMES[s.world.deployed]}`);
    if (commit !== view.commit) fail("truth", "on_for_users row naming a commit other than the one this copy runs, as counted", `names ${commitName(commit)}, this copy counts ${commitName(view.commit)}`);
    const offSw = s.world.named.filter((n) => view.sw(n) !== "on" || !(view.live(n) ? s.world.sw[n] === true : recSw.some((sw) => sw[n] === true)));
    if (offSw.length) fail("truth", "on_for_users row though a switch the task names was off at this copy's last two readings", offSw.map((n) => SW_SHORT[n]).join(", "));
    const k = commit === null ? -1 : COMMITS.indexOf(commit);
    const unlisted = s.world.named.filter((n) => k < 0 || !listedIn(s.world, k, n));
    if (unlisted.length) fail("truth", "on_for_users row naming a commit whose build doesn't list a switch the task names", `${unlisted.map((n) => SW_SHORT[n]).join(", ")} not in ${commitName(commit)}'s apphosting.yaml`);
    if (heldNow) reach("truth: an on_for_users row for some brands");
    if (x.detail.forSomeBrands !== heldNow) fail("truth", "on_for_users row whose for some brands isn't the world's", `row ${String(x.detail.forSomeBrands)}, world ${heldNow}`);
  }
  if (nextD && nextD.forSomeBrands !== (stepNow === "on_for_users" && heldNow)) fail("truth", "the line's for some brands isn't the world's", `line ${nextD.forSomeBrands}, step ${stepNow}, held ${heldNow}`);
  if (offRows.length && !s.prevBlind && !rowsOf("left_this_copy").length) {
    reach("truth: an off_for_users row held to the switches");
    const went = (prevD?.switches ?? []).filter((w) => w.state === "on" && (nextD?.switches ?? []).some((x) => x.name === w.name && x.state !== "on")).map((w) => w.name);
    if (!went.some((n) => s.swOff[n])) fail("truth", "off_for_users row though no code left and no switch it had on was off since the line was last written", went.length ? `${went.map((n) => SW_SHORT[n]).join(", ")} on in the world throughout` : "no switch went off");
  }

  // On for users only for a commit whose build lists every switch the task names: a switch a build
  // doesn't list is on for no one that commit serves, however this copy came to read it.
  if (stepNow === "on_for_users") {
    const k = COMMITS.indexOf(view.commit);
    const unlisted = s.world.named.filter((n) => k < 0 || !listedIn(s.world, k, n));
    if (unlisted.length) fail("truth", "the line says On for users for a commit whose build doesn't list a switch the task names", `${unlisted.map((n) => SW_SHORT[n]).join(", ")} not in ${commitName(view.commit)}'s apphosting.yaml, step ${stepWas} to ${stepNow}`);
  }

  // The step never moves into In this copy or On for users for code the counted commit doesn't
  // hold, or a switch the count reads off (holding where it was is allowed).
  if ((stepNow === "in_this_copy" || stepNow === "on_for_users") && stepRank(stepNow) > stepRank(stepWas)) {
    reach("truth: the step moving into In this copy or On for users");
    const missing = linked.filter((i) => s.world.prs[i]!.state !== "closed" && !(s.world.prs[i]!.state === "merged" && commitHas(s.world, view.commit, i)));
    if (missing.length) fail("truth", `the step moved into ${stepNow} though a linked pull request isn't in the commit this copy runs`, `${missing.map((i) => `#${NUMS[i]}`).join(", ")} not in ${commitName(view.commit)}, step ${stepWas} to ${stepNow}`);
    const offSw = stepNow === "on_for_users" ? s.world.named.filter((n) => view.sw(n) !== "on") : [];
    if (offSw.length) fail("truth", "the step moved into On for users though a switch the task names reads off", offSw.map((n) => SW_SHORT[n]).join(", "));
  }

  // In this copy and On for users are about the commit this copy runs, as counted: a read of its own
  // that met no fault leaves the step there only for code that commit holds (a hold always ends once
  // its compare is asked), unless a compare with that very commit couldn't say or a pull request
  // waits out GitHub's slow_down. A step kept where it was waits on that compare, whatever its age.
  if (full && (stepNow === "in_this_copy" || stepNow === "on_for_users") && copy.commit === view.commit) {
    const counted = COMMITS.indexOf(view.commit);
    const stale = linked.filter((i) => {
      const p = readWorld.prs[i]!;
      if (p.state === "closed") return false;
      if (p.state === "merged" && commitHas(readWorld, view.commit, i)) return false;
      if (after.deferred[i]) {
        // ADR-0038's Gaps we accept: a closed pull request reopened on GitHub shows at its own read, within a day.
        reach("a step kept while a pull request the line holds closed is left unread between its own reads");
        return false;
      }
      if (p.state === "merged" && p.mergedAt !== null && s.lastSaid[i] === "here" && !watchOfPr(i, p.mergedAt).watched) {
        // ADR-0038's Gaps we accept: a finished line, or one that can't be read any more, past its watch.
        reach("a line past its watch that isn't live, resting with the step it last read");
        return false;
      }
      return !after.waited[i] && !(after.unsaid[i] && after.compared[i] === counted);
    });
    if (stale.length) {
      reach("truth: a step kept at In this copy or On for users after a read that met no fault");
      fail("truth", `the step kept at ${stepNow} for code the commit this copy runs doesn't hold, after a read that met no fault`, `${stale.map((i) => `#${NUMS[i]} ${readWorld.prs[i]!.state}`).join(", ")}, this copy counts ${commitName(view.commit)}, step ${stepWas} to ${stepNow}`);
    } else if (stepWas === stepNow) reach("truth: a step kept at In this copy or On for users after a read that met no fault");
    const off = stepNow === "on_for_users" ? s.world.named.filter((n) => view.sw(n) !== "on") : [];
    if (off.length) fail("truth", "the step kept at On for users though a switch the task names reads off, after a read that met no fault", off.map((n) => SW_SHORT[n]).join(", "));
  }

  // GitHub lets a closed pull request be reopened: one the line holds closed that this read didn't
  // read never lets the step move up past it (ADR-0038, Gaps we accept), whatever left it unread
  // (its own day not come, or a read that failed). Held only to the world it may be open in, and
  // reached where the others alone would move the step up past where it was.
  for (const i of linked) {
    if (prOf(prevD, i)?.state !== "closed" || after.saw[i]!.includes("state")) continue;
    const p = readWorld.prs[i]!.state;
    if (p !== "open" && p !== "draft") continue;
    if (stepRank(truthStep(readWorld, linked.filter((j) => j !== i), view)) > stepRank(stepWas)) reach("a pull request the line holds closed, open again on GitHub and unread, while the others would move the step up");
    const rung: DeliveryStep = p === "draft" ? "building" : "in_review";
    if (stepRank(stepNow) > stepRank(stepWas) && stepRank(stepNow) > stepRank(rung)) fail("truth", "the step moved up past a pull request reopened on GitHub that this read didn't read", `#${NUMS[i]} ${p} on GitHub, the line holds it closed, step ${stepWas} to ${stepNow}`);
  }

  // When a pull request that isn't merged is read, by the oracle's own clocks and never pullDue's: a
  // read that met no fault reads its pull when the line never had one, every run while it is open or
  // a draft on a task not finished 30 days ago, and otherwise (closed, or left open on a finished
  // task) at once for Check now, whenever it wasn't read whole since the lane came back, and once a
  // day from GitHub's last answer to its pull, but a closed one on a line that isn't live (the task
  // Done with nothing left to measure, or its title cleared) only for Check now. Reading it more
  // often is allowed: the step may move up past a closed one only once it is read.
  if (full) {
    const finished = s.world.status === "done" && s.world.closedAt !== null && now - s.world.closedAt > FINISHED_MS;
    for (const i of linked) {
      const prev = prOf(prevD, i);
      if (!prev || prev.state === "merged" || after.waited[i]) continue;
      const last = s.lastPull[i] ?? null;
      const dayOld = last === null || now - last >= DAY;
      const rests = prev.state === "closed" && !(taskOpen && prev.title !== null);
      if (rests) reach("a closed pull request resting on a line that isn't live");
      const why =
        prev.state === null
          ? "never read"
          : (prev.state === "open" || prev.state === "draft") && !finished
            ? `${prev.state} on a task not finished`
            : checkNow
              ? "Check now"
              : rests
                ? null
                : !clean(i)
                  ? "not read whole since the lane came back"
                  : dayOld
                    ? "its last answer a day old"
                    : null;
      const pulled = after.saw[i]!.includes("state");
      if ((prev.state === "open" || prev.state === "draft") && finished) reach("a pull request left open on a task finished more than 30 days ago");
      if (why === "its last answer a day old" && prev.state === "closed" && pulled) reach("a closed pull request read on its own day");
      if (why !== null && !pulled) fail("pull", "a pull request that isn't merged left unread when the oracle's own rule says its pull is due", `#${NUMS[i]} ${prev.state}, ${why}, last answered ${last === null ? "never" : `${Math.round((now - last) / MIN)} min ago`}`);
    }
  }

  // A hold always ends: a read that met no fault, after one that met none with nothing changed
  // between them (the world, and this copy as counted), gives the step the world says. Allowed
  // otherwise only where ADR-0038 accepts it: a pull request left unread on its own day that moved on
  // GitHub, one waiting out slow_down, a compare with this commit that couldn't say and waits, and a
  // merge past its watch whose code no compare with this commit placed.
  if (full && s.settled && s.settled.world === s.world && s.settled.view === viewKeyOf(view)) {
    const counted = COMMITS.indexOf(view.commit);
    const rests = linked.filter((i) => {
      const p = readWorld.prs[i]!;
      if (after.waited[i]) return true;
      if (after.deferred[i] && prOf(prevD, i)?.state !== p.state) return true;
      if (after.unsaid[i] && after.compared[i] === counted) return true;
      return p.state === "merged" && p.mergedAt !== null && s.saidWith[i] !== counted && !watchOfPr(i, p.mergedAt).watched;
    });
    if (!rests.length) {
      reach("a hold asked to end at the second read in a row that met no fault");
      const want = truthStep(readWorld, linked, view);
      if (stepNow !== want) fail("settle", "the step isn't the world's after two reads in a row that met no fault, with nothing changed between them", `line ${stepWas} to ${stepNow}, world ${want}`);
    }
  }

  // A read that saw every linked pull request whole gives the step the world it read says.
  if (linked.every((i) => whole[i])) {
    const want = truthStep(readWorld, linked, view);
    if (stepNow !== want) fail("state", "step differs from the world after a whole read", `line ${stepNow}, world ${want}`);
  }

  // (b), or (c) with no gap at all: a move read against a state read whole since the lane came back writes its row.
  if (phase === "normal" && !blind) {
    const tag = s.everGap ? "b" : "c";
    for (const i of linked) {
      const prev = prOf(prevD, i);
      const next = prOf(nextD, i);
      if (!prev || !next || !clean(i)) continue;
      for (const m of prMoves(prev, next)) {
        reach(`(${tag}) a row asked of a pull request's move`);
        if (s.pausedUnder) reach("a row asked after a pause just under BASELINE_GAP_MS");
        if (!rowsOf(m, i).length) fail(tag, `no ${m} row for a move read against a whole reading`, `#${NUMS[i]}`);
      }
      // The same moves by the oracle's own record of what the line holds, never the line's fields: the
      // state its pulls read, its merge checks read settled, and where the last compare that said put
      // its code. A part a gap change still holds is (a)'s.
      const wants: string[] = [];
      const was = s.heldState[i] ?? null;
      const is = held.state[i] ?? null;
      if (was !== null && was !== "merged" && is === "merged") wants.push("merged");
      if (was !== null && was !== "closed" && is === "closed") wants.push("closed");
      if (!s.heldSettled[i] && held.settled[i]) wants.push("checks");
      if (said[i] === "here" && s.lastSaid[i] !== "here") wants.push("in_this_copy");
      if (said[i] === "not_yet" && s.lastSaid[i] === "here") wants.push("left_this_copy");
      for (const m of wants) {
        if (ofAspect(s.prTaint[i]!, ASPECT_OF[m]!).length) continue;
        reach("a row asked of a move by the oracle's own record of what the line holds");
        if (!rowsOf(m, i).length) fail(tag, `no ${m} row for a move the oracle saw against a whole reading`, `#${NUMS[i]}, the line held ${was ?? "nothing"}${m === "in_this_copy" || m === "left_this_copy" ? `, last placed ${s.lastSaid[i] ?? "nowhere"}, now said ${said[i]}` : ""}`);
      }
    }
    if (linked.length && linked.every(clean)) {
      if (stepWas !== "on_for_users" && stepNow === "on_for_users" && sameNamed && !resumed) {
        reach(`(${tag}) an on_for_users row asked`);
        if (s.pausedUnder) reach("a row asked after a pause just under BASELINE_GAP_MS");
        if (!onRows.length) fail(tag, "no on_for_users row for a move read against a whole reading", `step ${stepWas} to ${stepNow}`);
        else if (!prevD?.onForUsersObserved) {
          const want = expectedMove(task, now);
          reach(want ? `(${tag}) a measure check move asked` : "On for users first observed with no check move asked (not Done, due, a person's, or later)");
          if ((out.moveCheck?.at ?? null) !== want) fail(tag, want ? "measure check not moved for On for users first observed against a whole reading" : "measure check moved for On for users though it stays", `wanted ${want ?? "none"}, got ${out.moveCheck?.at ?? "none"}`);
        }
      }
      if (stepWas === "on_for_users") {
        // Seen going off by the oracle, never from the line's own output: the count reads a switch
        // the task named then and names now as no longer on, or a compare says not yet for code the
        // line held here.
        const switchOff = s.world.named.some((n) => s.viewP[n] === "on" && view.sw(n) !== "on");
        const codeLeft = linked.some((i) => s.lastSaid[i] === "here" && said[i] === "not_yet");
        if (switchOff) reach(`(${tag}) an off_for_users row asked for a switch`);
        if (codeLeft) reach(`(${tag}) an off_for_users row asked for code leaving`);
        if ((switchOff || codeLeft) && !offRows.length) fail(tag, "no off_for_users row for a switch or code seen going off", `step ${stepWas} to ${stepNow}${switchOff ? ", a switch read off" : ""}${codeLeft ? ", code said not yet" : ""}`);
      }
    }
  }

  // A compare, by the oracle's own rule and never compareDue's: a read that met no fault compares a
  // merged pull request with the commit this copy counts unless a compare with that commit said
  // already, or one with it couldn't say and its wait (an hour, then a day) isn't over, which Check
  // now doesn't wait for; and only while where its code is, is watched (watchOfPr): within the line's
  // watch, or past it for code the last compare that said placed here while the line is live.
  if (full) {
    const counted = COMMITS.indexOf(view.commit);
    for (const i of linked) {
      const p = readWorld.prs[i]!;
      if (p.state !== "merged" || p.mergedAt === null || after.waited[i] || after.deferred[i]) continue;
      const saidAlready = s.saidWith[i] === counted;
      const waits = s.tried[i] === counted && s.retryAt[i] !== null && s.retryAt[i]! > now && !checkNow;
      const { inWatch, watched } = watchOfPr(i, p.mergedAt);
      const due = !saidAlready && !waits && watched;
      if (!saidAlready && !waits && !watched && s.lastSaid[i] === "here") reach("code last placed here left uncompared with a new commit past the watch of a line that isn't live");
      if (due && s.tried[i] === counted) reach(s.twice[i] ? "a compare that couldn't say twice for one commit asked again once its day is over" : "a compare that couldn't say asked again for the same commit once its wait is over");
      if (!saidAlready && waits && watched) reach(s.twice[i] ? "a compare that couldn't say twice for one commit left until its day is over" : "a compare that couldn't say left until its wait is over");
      if (due && s.lastSaid[i] === "here" && !inWatch) reach("code last placed here compared with a new commit past the line's watch");
      if (!saidAlready && waits && watched && s.retryAt[i] === Infinity) reach("a compare that couldn't say for code no compare placed left until a new commit counts");
      const again = s.retryAt[i] === Infinity ? "with a new commit" : iso(s.retryAt[i]!);
      const where = `#${NUMS[i]}, this copy counts ${commitName(view.commit)}, last said with ${s.saidWith[i] === null ? "none" : COMMIT_NAMES[s.saidWith[i]!]}, last couldn't say with ${s.tried[i] === null ? "none" : `${COMMIT_NAMES[s.tried[i]!]} (asked again ${again})`}, merged ${Math.round((now - p.mergedAt) / DAY)} days ago${s.lastSaid[i] === "here" ? ", code last placed here" : ""}`;
      if (due && !after.askedCompare[i]) fail("compare", "a compare due by the oracle's own rule wasn't asked, after a read that met no fault", where);
      if (!due && after.askedCompare[i]) fail("compare", "a compare asked that the oracle's own rule says isn't due", where);
    }
  }

  // Merge checks, by the oracle's own clock and never checksDue's: a read that met no fault reads a
  // merged pull request's merge commit checks when it first reads it merged, and again until they
  // settle within a day of the merge, so a settle within that day is always seen.
  if (full) {
    for (const i of linked) {
      const p = readWorld.prs[i]!;
      const next = prOf(nextD, i);
      if (p.state !== "merged" || p.mergedAt === null || !next || after.waited[i] || after.deferred[i]) continue;
      const firstMerged = prOf(prevD, i)?.state !== "merged";
      if (!firstMerged && now - p.mergedAt >= MERGE_CHECKS_MS) continue;
      const c = next.checks;
      const ok = c?.on === "merge" && c.sha === MERGES[i] && Boolean(c.settledAt) === (p.checks === "passing");
      const was = prOf(prevD, i)?.checks;
      if (!firstMerged && p.checks === "passing" && was?.on === "merge" && !was.settledAt) reach("merge checks seen settling within the day of the merge");
      if (!ok) fail("checks", "merge checks not read as the world has them, within the day of the merge or at its first merged reading", `#${NUMS[i]} world ${p.checks}, line ${c ? `${c.on} ${c.state}${c.settledAt ? " settled" : ""}` : "none"}, merged ${Math.round((now - p.mergedAt) / MIN)} min ago`);
    }
  }

  // The line keeps reading what it watches, by the oracle's own clocks: an open pull request or a
  // draft every run (once a day on a task Done more than 30 days ago, or after a read that failed),
  // a closed one daily while the line is live (the task open and its title kept), and a merged one
  // daily at least while where its code is, is watched (its merge checks fall within that). A line
  // that stops, or waits longer, never reads what it still owes.
  {
    const finished = s.world.status === "done" && s.world.closedAt !== null && now - s.world.closedAt > FINISHED_MS;
    let bound: number | null = null;
    for (const i of linked) {
      const next = prOf(nextD, i);
      if (!next || next.title === null) continue;
      let b: number | null = null;
      if (next.state === "open" || next.state === "draft") b = full && !finished && !after.waited[i] ? MIN : DAY;
      else if (next.state === "closed") b = taskOpen ? DAY : null;
      else if (next.state === "merged" && next.mergedAt) {
        const placed = said[i] ?? s.lastSaid[i];
        if (placed === "here" || now - Date.parse(next.mergedAt) <= WATCH_MS) b = DAY;
      }
      if (b !== null) bound = bound === null ? b : Math.min(bound, b);
    }
    if (bound !== null && (out.nextAt === null || out.nextAt > iso(now + bound))) {
      fail("watch", "the line stops reading, or waits longer than it may, what it still watches", `next read ${out.nextAt ?? "never"}, at most ${bound === MIN ? "a minute" : "a day"} on`);
    }
  }

  // The model reads seen whole as the line does, and a read the lane comes back with that no run
  // records (with no copy document, or in a gap) as no base: it sets no seenAt, by the oracle's own
  // phase and never the line's.
  const unrecorded = blind || phase === "inGap";
  for (const i of linked) {
    const next = prOf(nextD, i);
    if (unrecorded && whole[i]) reach("a read whole that the lane comes back with and no run records, left no base");
    if (next && (next.seenAt === iso(now)) !== (whole[i] && !unrecorded)) fail("model", "seen whole differs from the line's seenAt", `#${NUMS[i]} whole ${whole[i]}${unrecorded ? ", a return no run records" : ""}, seenAt ${next.seenAt ?? "none"}`);
  }
  return problems;
}

interface Outcome {
  next: State;
  problems: Problem[];
}

const COMPARE_TAGS: Partial<Record<Kind, string>> = { unknown: "a commit not on GitHub", unreadable: "a compare body unreadable", off: "a compare refused" };
const TAG_OVERLAP = "Check now overlapping a lane run";
const TAG_UNSURE = "a copy write that answered with an error";
const TAG_RACE = "a lane run's write after Check now's";
const TAG_BLIP = "a lane run on an instance still on the build before";
const TAG_IDLE = "a month the task wasn't due";
const TAG_BLIP_NOW = "Check now served by an instance still on the build before";
const TAG_EDIT = "a person's edit between a lane run's reads and its write";
const TAG_RETRY = "a lane run's transaction run again";

/**
 * The oracle's own gist of a line, never readsFit's: its step, On for users, and each pull request's
 * state, merge checks, where its code is and when it was read and seen whole. A write that changed
 * the gist moved the line.
 */
function gist(d: WorkDelivery | null | undefined): string {
  if (!d) return "none";
  const prs = d.prs.map((p) => [p.key, p.state, p.checks?.state ?? null, p.checks?.settledAt ?? null, p.here?.state ?? null, p.here?.comparedWith ?? null, p.here?.why ?? null, p.readAt, p.seenAt ?? null].join("|"));
  return [d.step, d.onForUsersAt, String(d.onForUsersObserved), d.offForUsersAt, d.lastOnAt ?? null, ...prs].join("/");
}

/** A line as text with its keys sorted, leaving out undefined: the oracle's own, never readsFit's sameJson. */
function canon(v: unknown): string {
  if (v === undefined) return "undefined";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
    .join(",")}}`;
}

/**
 * The lane didn't run for more than BASELINE_GAP_MS: every change since its last run that recorded
 * this copy is a gap change, and nothing read before is clean.
 */
function enterGap(s: State): State {
  let t: { pr: ReadonlyArray<readonly string[]>; task: readonly string[] } = { pr: s.prTaint, task: s.taskTaint };
  for (const c of s.sinceRun) t = taint(t.pr, t.task, c);
  const trace = s.trace.map((x, idx) => (idx >= s.runIdx && x.world ? { ...x, gap: true } : x));
  return { ...s, phase: "inGap", epoch: s.epoch + 1, prTaint: t.pr, taskTaint: t.task, everGap: true, pausedUnder: false, trace, onRec: movedForUsers(s.onRec) };
}

/** The same On's record once something may have reached users: what no read showed is still unseen. */
const movedForUsers = (r: State["onRec"]): State["onRec"] => (r === null || r.moved ? r : { ...r, moved: true });

/** When an event happens: a world change a minute on, a pause its length, a read the run's 10 minutes. */
function timeOf(s: State, e: Ev): number {
  if (isWorld(e)) return s.now + CHANGE_MS;
  if (e.t === "gap") return s.now + (e.short ? SHORT_MS : GAP_MS);
  if (e.t === "copyGone") return s.now;
  // A month's first lane run comes as any run does.
  return s.now + RUN_MS;
}

const traced = (s: State, text: TraceEntry["label"]): State => ({ ...s, trace: [...s.trace, { label: text, world: false, gap: false }] });

/** Check now is refused, with no GitHub call, while GitHub has asked to slow down for one of the task's pull requests. */
const refused = (s: State, at: number) => s.task.delivery?.prs.some((p) => !p.read.ok && p.read.why === "slow_down" && p.read.until !== undefined && p.read.until > iso(at)) === true;

/** A world change: a gap change when the lane is stopped. Work's own change to the measure's check comes with the task's Done. */
function worldChange(s: State, e: WorldEv, at: number): State {
  const inGap = s.phase === "inGap";
  const touch = touches(e, s.world, (s.task.delivery?.prs ?? []).map((p) => p.key));
  const t = inGap ? taint(s.prTaint, s.taskTaint, touch) : { pr: s.prTaint, task: s.taskTaint };
  const world = applyWorld(s.world, e, at);
  const swOff = { ...s.swOff };
  // A switch is off in the world once it is turned off, or the build now deployed doesn't list it.
  for (const n of [S1, S2]) if (readIn(world, world.deployed, n) !== "on") swOff[n] = true;
  const check = e.t === "reopen" ? (s.task.check?.setBy === "measure" ? null : s.task.check) : e.t === "done" ? checkOnDone(at) : s.task.check;
  return {
    ...s,
    now: at,
    world,
    swOff,
    task: check === s.task.check ? s.task : { ...s.task, check },
    sinceRun: [...s.sinceRun, touch],
    prTaint: t.pr,
    taskTaint: t.task,
    // A pull request reopened on GitHub may close again: a move the world makes once more.
    ledger: e.t === "reopenPr" ? s.ledger.filter((x) => x !== `closed:${NUMS[e.pr]}`) : s.ledger,
    onRec: reachesUsers(e, s.world, (s.task.delivery?.prs ?? []).map((p) => p.key)) ? movedForUsers(s.onRec) : s.onRec,
    trace: [...s.trace, { label: { e, w: s.world }, world: true, gap: inGap }],
    last: e,
  };
}

/**
 * A lane run records this copy, as observeCopy does: the switches the task names and those the
 * document keeps. The lane is back: its run is the oracle's new mark for a gap, and the oracle
 * counts the copy itself.
 */
function recordRun(s: State, at: number, problems: Problem[], build = s.world.deployed, due = true): State {
  // The names the run's due tasks ask about: the task's, while it is due, links a pull request (all
  // in this copy's own repo) the line has read, and its line follows its switches: the task open
  // (not Done, or Done with its measure's check to come), or a merged pull request the line holds
  // within its watch (90 days from the merge, or 30 days from the latest time the task went On for
  // users for code last placed here), on the oracle's own clocks. By the oracle's own record, this
  // copy keeps a name 30 days from the last run a task asked about it, listed by the build or not.
  // What the line holds, by the oracle's own record of the pulls it read, never the line's fields.
  const d = s.task.delivery ?? null;
  const read = s.world.order.some((i) => s.heldState[i] !== null);
  const open = s.world.status !== "done" || s.task.check?.setBy === "measure";
  const watched = s.world.order.some((i) => {
    const mergedAt = s.world.prs[i]!.mergedAt;
    if (s.heldState[i] !== "merged" || mergedAt === null) return false;
    if (d?.step === "on_for_users" && s.lastSaid[i] === "here") return s.onAt !== null && at - s.onAt < ON_WATCH_MS;
    return at - mergedAt <= WATCH_MS;
  });
  if (due && read && !open && !watched && s.world.named.length) reach("a finished line past its watch asking this copy about no switch name");
  const asked = due && read && (open || watched) ? s.world.named : [];
  const askedAt: Record<string, number> = {};
  for (const [n, t] of Object.entries(s.askedAt)) if (at - t <= NAME_KEEP_MS) askedAt[n] = t;
  for (const n of asked) askedAt[n] = at;
  const resumed = !s.copy || s.phase === "inGap";
  // A name first read from a build of a commit this copy doesn't count isn't kept: that build says
  // nothing of the counted commit's switches, so it waits for a run of that commit.
  const cnt = countNext(s.cnt, resumed, s.world, Object.keys(askedAt), build);
  for (const n of Object.keys(askedAt)) {
    if (cnt.sw[n]) continue;
    reach("a switch read for the first time from a build of a commit this copy doesn't count");
    delete askedAt[n];
  }
  const names = Object.keys(askedAt).sort();
  const gone = Object.keys(s.askedAt).filter((n) => !(n in askedAt));
  if (gone.length) reach("a switch name aged out of this copy, no task asking about it for 30 days");
  if (asked.some((n) => s.aged.includes(n))) reach("a switch name asked again after it aged out of this copy");
  const copy = copyRecordOf(s.copy, s.world, asked, at, build);
  const keeps = Object.keys(copy.switches).sort();
  if (keeps.join() !== names.join()) problems.push({ assertion: "model", what: "this copy keeps other switch names than those a task asked about within 30 days", detail: `keeps ${keeps.map((n) => SW_SHORT[n] ?? n).join(", ") || "none"}, asked within 30 days ${names.map((n) => SW_SHORT[n] ?? n).join(", ") || "none"}` });
  const resumedHere = copy.resumedAt === iso(at);
  if (s.copy && resumedHere !== (s.phase === "inGap")) problems.push({ assertion: "model", what: "this copy's resumed differs from the model's gap", detail: `resumedAt ${copy.resumedAt}` });
  // The two readings rule from what the lane read, never from the count: with no gap, a value this
  // copy keeps changes only on two readings in a row of it (on leaves once two in a row aren't on,
  // the latest counting), and on only on a reading of the commit this copy counts. A first reading
  // counts at once, but on only where the build of the commit this copy counts lists the switch.
  if (s.copy && !resumed) {
    const value = (on: boolean | null | undefined): SwValue => (on === null || on === undefined ? "not_here" : on ? "on" : "off");
    const reading = (n: string) => readIn(s.world, build, n);
    for (const n of names) {
      const was = s.copy.switches[n];
      const now = value(copy.switches[n]?.on);
      const cur = reading(n);
      const withCommit = copy.commit === COMMITS[build];
      if (!was) {
        const counted = COMMITS.indexOf(copy.commit ?? "");
        if (now === "on" && !withCommit && (counted < 0 || !listedIn(s.world, counted, n))) {
          problems.push({ assertion: "switch", what: "a switch first read on counts on for a commit whose build doesn't list it", detail: `${SW_SHORT[n]} read on in ${COMMIT_NAMES[build]}, this copy counts ${commitName(copy.commit)}` });
        }
        // A first reading is its own baseline: kept as read.
        if (now !== cur) problems.push({ assertion: "switch", what: "a switch first kept with a value other than its reading", detail: `${SW_SHORT[n]} kept ${now}, read ${cur} in ${COMMIT_NAMES[build]}` });
        continue;
      }
      // Both ways, from the readings alone: a value this copy keeps changes exactly when two readings
      // in a row say so (on leaves once two in a row aren't on, the latest counting; on comes only on
      // a reading of the commit counted with it), and then to this reading.
      const before = value(was.on);
      const prev = s.lastRead[n];
      const counts = before !== cur && (before === "on" ? cur !== "on" && prev !== undefined && prev !== "on" : cur === prev && (cur !== "on" || withCommit));
      const want = counts ? cur : before;
      if (counts) reach("a switch this copy keeps changing on two readings in a row");
      else if (before !== cur) reach("a switch this copy keeps held on one reading that differs");
      if (now !== want) problems.push({ assertion: "switch", what: counts ? "a switch this copy keeps didn't change on two readings in a row of it" : "a switch this copy keeps changed without two readings in a row of it", detail: `${SW_SHORT[n]} ${before} to ${now}, read ${prev ?? "never"} then ${cur} in ${COMMIT_NAMES[build]}, this copy counts ${commitName(copy.commit)}` });
    }
    // The commit too, from the builds the lane read alone and never from the count: the commit this
    // copy counts changes exactly when two lane runs in a row read the same new one.
    const before = COMMITS.indexOf(s.copy.commit ?? "");
    const counts = build !== before && s.lastBuild === build;
    const want = counts ? build : before;
    if (counts) reach("the commit this copy counts changing on two readings in a row");
    else if (build !== before) reach("the commit this copy counts held on one reading that differs");
    if (copy.commit !== COMMITS[want]) problems.push({ assertion: "commit", what: counts ? "the commit this copy counts didn't change on two readings in a row of it" : "the commit this copy counts changed without two readings in a row of it", detail: `${commitName(s.copy.commit)} to ${commitName(copy.commit)}, read ${s.lastBuild === null ? "never" : COMMIT_NAMES[s.lastBuild]} then ${COMMIT_NAMES[build]}` });
  }
  // A copy that starts afresh can't tell a gap from none: the lane comes back with it.
  const afresh = !s.copy && s.docLost;
  return {
    ...s,
    copy,
    askedAt,
    aged: [...s.aged.filter((n) => !asked.includes(n)), ...gone],
    cnt,
    phase: "normal",
    sinceRun: [],
    runIdx: s.trace.length,
    recordAt: at,
    recSw: [...s.recSw.slice(-1), { [S1]: readIn(s.world, build, S1) === "on", [S2]: readIn(s.world, build, S2) === "on" }],
    lastRead: Object.fromEntries(names.map((n) => [n, readIn(s.world, build, n)])),
    lastBuild: build,
    // No state read before a copy that starts afresh counts for (b).
    epoch: afresh ? s.epoch + 1 : s.epoch,
    onRec: afresh ? movedForUsers(s.onRec) : s.onRec,
  };
}

/** What one read knows of this copy. */
interface ReadCopy {
  copy: LineCopy;
  /** How the line should read it. */
  view: View;
  /** The world's switches at the readings that view reflects. */
  recSw: State["recSw"];
  /** This copy as the oracle counts it once this read's run recorded it: where the code is, and the task, are read back only against it. */
  counted: View;
  blind: boolean;
}

/** The read a state's copy gives with no record of its own: its document (or none), as the oracle counts it. */
function copyRead(s: State, at: number, doc: DeliveryCopy | null, problems: Problem[], build = s.world.deployed): ReadCopy {
  const blind = doc === null;
  const copy = lineCopyFor(doc, s.world, at, build);
  // A read that records no copy but has its document moves from the copy's resumedAt while the lane runs, and from now in a gap.
  if (!blind && (copy.resumedAt === iso(at)) !== (s.phase === "inGap")) problems.push({ assertion: "model", what: "the line's resumedAt differs from the model's gap", detail: `resumedAt ${copy.resumedAt}` });
  // During a gap the read is the lane coming back, so it reads the build as the lane's return counts it.
  const view = viewOf(s.world, s.cnt, blind || s.phase === "inGap", build);
  return { copy, view, recSw: s.recSw, counted: view, blind };
}

/** A run that has just recorded this copy reads it as recorded. */
function recordedRead(s: State, at: number, build = s.world.deployed): ReadCopy {
  const view = viewOf(s.world, s.cnt, false, build);
  return { copy: lineCopyFor(s.copy, s.world, at, build), view, recSw: s.recSw, counted: view, blind: false };
}

/**
 * One task's reads and the write that lands, as recordWorkDelivery makes it on the task as it is
 * then (its links, switches and Done now); `given` reads made earlier, from GitHub as it was then,
 * for a write that waited. The read's
 * checks, then the oracle's marks: what it saw whole after the lane came back is no longer a gap
 * change, and is clean.
 */
function readWrite(
  s: State,
  rc: ReadCopy,
  now: number,
  fam: Family,
  problems: Problem[],
  opts: { fault?: Fault | null; etags?: boolean; checkNow?: true; given?: { reads: Reads; world: World } } = {},
): State | null {
  // What it saw whole is read back once the lane is back: a read after the lane came back. Check now
  // during the gap never is, though it comes after the start of the lane run it overlaps: no run
  // recorded the return it read, and the instance serving it may count this copy otherwise.
  const readsBack = s.phase === "normal";
  // The task as the write finds it: a person may have edited it since the reads were planned.
  const linked = linkedOf(s.world, fam);
  const task = taskOf(s, fam);
  const r = opts.given?.reads ?? readsFor(task, s.world, linked, rc.copy, now, opts.fault ?? null, s.unsaid, s.saidWith, opts.etags === true, s.lastSaidWith, s.compared, opts.checkNow === true);
  if (!opts.given && (opts.fault || opts.etags) && !r.hit) return null;
  const out = nextDelivery({ task, reads: r.reads, copy: rc.copy, timeZone: TZ, now: new Date(now) });
  // A switch this read can't say about for the commit this copy counts, on a task linking a pull
  // request: the line writes nothing, and the task is read again at the next run.
  const unread = linked.length > 0 && s.world.named.some((n) => rc.view.sw(n) === null);
  if ((out.unread === true) !== unread) problems.push({ assertion: "model", what: unread ? "a write though this read can't say how a switch the task names stands" : "no write though this read can say how every switch the task names stands", detail: "" });
  if (out.unread) {
    reach("a write left for the next run while this read can't say how a switch the task names stands");
    return s;
  }
  // GitHub as the reads found it, and the task as the write finds it.
  const readWorld = opts.given ? { ...s.world, prs: opts.given.world.prs } : s.world;
  const held = heldAfter(s, linked, readWorld, r.saw);
  const seenNow = seenWithout(s, linked, rc.view, held, r.said);
  problems.push(
    ...checkRead(s, {
      task,
      linked,
      copy: rc.copy,
      view: rc.view,
      recSw: rc.recSw,
      out,
      whole: r.whole,
      phase: s.phase,
      now,
      blind: rc.blind,
      said: r.said,
      readWorld,
      full: !opts.given && !opts.fault,
      checkNow: opts.checkNow === true,
      after: r,
      seenNow,
      held,
    }),
  );

  const prTaint = [...s.prTaint];
  const lastClean = [...s.lastClean];
  const unsaid = [...r.unsaid];
  const saidWith = [...r.saidWith];
  const lastSaidWith = [...r.lastSaidWith];
  const compared = [...r.compared];
  const lastSaid = s.lastSaid.map((x, i) => (linked.includes(i) ? (r.said[i] ?? x) : null));
  const tried = [...s.tried];
  const retryAt = [...s.retryAt];
  const twice = [...s.twice];
  const lastPull = [...s.lastPull];
  const countedAt = COMMITS.indexOf(rc.counted.commit);
  for (let i = 0; i < 2; i += 1) {
    if (!linked.includes(i)) {
      // The write drops it from the line: linking it again starts a new line for it.
      lastClean[i] = null;
      prTaint[i] = [];
      unsaid[i] = false;
      saidWith[i] = null;
      lastSaidWith[i] = null;
      compared[i] = null;
      tried[i] = null;
      retryAt[i] = null;
      twice[i] = false;
      lastPull[i] = null;
      continue;
    }
    if (r.saw[i]!.includes("state")) lastPull[i] = now;
    // A compare that couldn't say is asked again an hour on, then a day on while it can't say for
    // that commit, for code the last compare that said placed (by the oracle's own record); for code
    // none placed, only once a new commit counts. One that says ends the wait.
    const k = r.unsaidWith[i] ?? null;
    if (k !== null) {
      twice[i] = tried[i] === k;
      retryAt[i] = s.lastSaid[i] === null ? Infinity : now + (twice[i] ? DAY : HOUR);
      tried[i] = k;
    } else if (r.said[i] !== null) {
      tried[i] = null;
      retryAt[i] = null;
      twice[i] = false;
    }
    if (!readsBack) continue;
    // Where a merged pull request's code is reads back only against the commit the oracle counts.
    const hereSeen = s.world.prs[i]!.state !== "merged" || saidWith[i] === countedAt;
    if (r.whole[i]) {
      lastClean[i] = s.epoch;
      prTaint[i] = hereSeen ? [] : ofAspect(prTaint[i]!, "here");
    } else {
      // A part GitHub answered after the lane came back is no longer a gap change: what it does next is a move of its own.
      prTaint[i] = prTaint[i]!.filter((x) => !r.saw[i]!.some((a) => x.startsWith(`${a}:`) && (a !== "here" || hereSeen)));
    }
  }
  // The task's gap changes read back once a read after the lane came back reads the switches as the oracle counts them.
  const taskTaint = readsBack && s.world.named.every((n) => rc.view.sw(n) === rc.counted.sw(n)) ? [] : s.taskTaint;
  const ledger = out.rows.filter((x) => ONCE_MOMENTS.has(x.moment)).reduce((acc, x) => plus(acc, `${x.moment}:${x.detail.pr?.number ?? "-"}`), s.ledger);
  // What the next read's Off for users is held to: the switches off since this write, and how the line read them now.
  const swOff = { [S1]: readIn(s.world, s.world.deployed, S1) !== "on", [S2]: readIn(s.world, s.world.deployed, S2) !== "on" };
  const viewP = Object.fromEntries(s.world.named.map((n) => [n, rc.view.sw(n)]));
  // The switch names this write read: the task's, once the line holds a linked pull request read (the oracle's own record).
  const namedAt = linked.some((i) => held.state[i] !== null) ? s.world.named : [];
  // The same On's record: a write that says On for users starts it again; any other adds what it
  // showed (seen), whether it read with no copy document (moved), and whether it couldn't say where
  // a linked merged pull request's code is for the commit this copy counts (unsure).
  const stepNow = out.delivery?.step ?? null;
  const stepWas = task.delivery?.step ?? null;
  const unsureNow = linked.some((i) => held.state[i] === "merged" && (r.unsaid[i] || r.saidWith[i] !== countedAt));
  const onRec: State["onRec"] =
    stepNow === "on_for_users"
      ? { seen: false, moved: false, unsure: false }
      : s.onRec === null
        ? null
        : { seen: s.onRec.seen || seenNow, moved: s.onRec.moved || seenNow || rc.blind, unsure: s.onRec.unsure || unsureNow };
  const newOn = s.onRec === null || s.onRec.seen || seenNow;
  return {
    ...s,
    task: { ...s.task, delivery: out.delivery, ...(out.moveCheck ? { check: out.moveCheck } : {}) },
    prTaint,
    taskTaint,
    lastClean,
    unsaid,
    saidWith,
    lastSaid,
    lastSaidWith,
    compared,
    tried,
    retryAt,
    twice,
    lastPull,
    // A read that waited out slow_down read nothing of that pull request, so a hold its own read makes
    // (the step held below a closed pull request until the next run reads it) may come only after it.
    settled: !opts.given && !opts.fault && !r.waited.some(Boolean) ? { world: s.world, view: viewKeyOf(rc.view) } : null,
    ledger,
    swOff,
    prevBlind: rc.blind,
    viewP,
    namedAt,
    // The latest time the line went On for users, by the oracle's own marks: the same On keeps it.
    onAt: stepNow === "on_for_users" && stepWas !== "on_for_users" && newOn ? now : s.onAt,
    onRec,
    heldState: held.state,
    heldSettled: held.settled,
  };
}

/** One event. Null prunes it: a fault no read reaches (the same as a full run), or Check now refused. */
function step(s0: State, e: Ev, fam: Family): Outcome | null {
  const at = timeOf(s0, e);
  // An overlapping Check now reads 5 seconds after the run starts: an instant the day ends between them is left out.
  if (e.t === "overlap" && s0.phase === "normal" && at - s0.recordAt <= BASELINE_GAP_MS && at + OVERLAP_MS - s0.recordAt > BASELINE_GAP_MS) return null;
  // The oracle's own clock, never the copy's: a gap is the lane's next run that records this copy
  // coming more than BASELINE_GAP_MS after its last one. Once that time has passed, it will.
  const crosses = s0.phase === "normal" && at - s0.recordAt > BASELINE_GAP_MS;
  if (crosses && s0.pausedUnder && !(e.t === "gap" && !e.short)) reach("a pause just under BASELINE_GAP_MS taken over by the events after it");
  const s = crosses ? enterGap(s0) : s0;
  if (isWorld(e)) return { next: worldChange(s, e, at), problems: [] };
  if (e.t === "gap") {
    return { next: { ...traced(s, { e, w: s.world }), now: at, gaps: s.gaps + 1, pausedUnder: s.phase === "normal" && e.short === true, last: e }, problems: [] };
  }
  if (e.t === "month") {
    // The lane runs all month and records this copy each time (taken here every 20 hours, the same
    // reading), nothing changes in the world, and the task isn't read: its line ends the month past
    // its 30 day watch of On for users, and a merge 90 days old leaves its watch too. Idle, the task
    // isn't due either, so no run asks about its switch names and this copy lets them go.
    const problems: Problem[] = [];
    let st = traced({ ...s, last: e, ...(e.idle ? { tags: plus(s.tags, TAG_IDLE) } : {}) }, { e, w: s.world });
    const end = s.now + MONTH_MS;
    for (let t = at; t < end; t += MONTH_STEP_MS) st = recordRun(st, t, problems, st.world.deployed, !e.idle);
    st = recordRun(st, end, problems, st.world.deployed, !e.idle);
    return { next: { ...st, now: end, pausedUnder: false, months: s.months + 1 }, problems };
  }
  if (e.t === "hour") {
    // An hour of lane runs, every 10 minutes, recording this copy; the task isn't read (its brand
    // suspended meanwhile, or the run's shares full), so a compare's wait to be asked again ends.
    const problems: Problem[] = [];
    let st = traced({ ...s, last: e }, { e, w: s.world });
    const end = s.now + HOUR;
    for (let t = at; t <= end; t += RUN_MS) st = recordRun(st, t, problems);
    return { next: { ...st, now: end, pausedUnder: false, hours: s.hours + 1 }, problems };
  }
  if (e.t === "copyGone") {
    if (!s.everGap) reach("this copy's document lost before any gap");
    // The names it kept go with it: a run starts it afresh with those its due tasks ask about.
    return { next: { ...traced(s, { e, w: s.world }), copy: null, cnt: null, askedAt: {}, aged: [], docLost: true, tags: plus(s.tags, "this copy's document lost"), last: e }, problems: [] };
  }
  const problems: Problem[] = [];

  if (e.t === "overlap") {
    // Check now reads this copy just after a lane run starts, before the run records it, and writes
    // first; the run then records this copy and reads the line Check now wrote. Mid rollout, one of
    // them may be served by an instance still on the build before (before).
    const tC = at + OVERLAP_MS;
    let st: State = { ...s, tags: plus(s.tags, TAG_OVERLAP), last: e };
    if (refused(st, tC)) return null;
    const before = st.world.before;
    const nowBuild = e.before === "now" ? before! : st.world.deployed;
    const runBuild = e.before === "run" ? before! : st.world.deployed;
    // An instance still on the build before serves users too: a switch its build doesn't have on is
    // off for them, since the line was last written, as its read's write finds it.
    const onBefore = (x: State, tag: string): State => {
      const swOff = Object.fromEntries([S1, S2].map((n) => [n, x.swOff[n] === true || readIn(x.world, before!, n) !== "on"]));
      return { ...x, tags: plus(x.tags, tag), swOff, onRec: buildDiffers(x.world, before!) ? movedForUsers(x.onRec) : x.onRec };
    };
    if (e.before) {
      reach("Check now overlapping a lane run, one of them served by an instance still on the build before");
      if (st.phase === "inGap") reach("(a) Check now overlapping the lane's first run back on another build than the run's");
    }
    if (st.phase === "inGap") reach("(a) Check now overlapping the lane's first run back, reading this copy before the run records it");
    if (e.before === "now") st = onBefore(st, TAG_BLIP_NOW);
    const on = (build: number) => (build === st.world.deployed ? "" : ` on an instance still on ${COMMIT_NAMES[build]}`);
    st = traced(st, `Check now as a lane run starts${on(nowBuild)}: it reads this copy before the run records it, and writes first`);
    const afterC = readWrite(st, copyRead(st, tC, st.copy, problems, nowBuild), tC, fam, problems, { checkNow: true })!;
    // A copy started afresh comes back with the run too, at its start: Check now's read, later, still read a return no run recorded.
    const afterB = e.before === "run" ? onBefore(afterC, TAG_BLIP) : afterC;
    const rec = recordRun(traced(afterB, `that lane run${on(runBuild)} records this copy and reads the line Check now wrote`), at, problems, runBuild);
    const next = readWrite(rec, recordedRead(rec, at, runBuild), at, fam, problems)!;
    return { next: { ...next, now: tC }, problems };
  }

  if (e.t === "race") {
    // A lane run records this copy and reads GitHub, planned from the line as it is; a change may
    // come on GitHub; Check now reads the copy the run recorded, planned from the same line, and
    // writes first; then the run's write lands, with what it read, on the line Check now wrote.
    const tC = at + 2 * CHANGE_MS;
    const rec = recordRun(traced({ ...s, tags: plus(s.tags, TAG_RACE) }, "lane run records this copy and reads GitHub (its write waits)"), at, problems);
    const rcR = recordedRead(rec, at);
    const linked = linkedOf(rec.world, fam);
    const readsR = readsFor(taskOf(rec, fam), rec.world, linked, rcR.copy, at, null, rec.unsaid, rec.saidWith, false, rec.lastSaidWith, rec.compared);
    const worldR = rec.world;
    let st = e.x ? worldChange(rec, e.x, at + CHANGE_MS) : rec;
    if (refused(st, tC)) return null;
    if (e.x) reach("a lane run's write coming after Check now's, with a change between their reads");
    st = traced(st, "Check now reads this copy and GitHub, and writes first");
    const afterC = readWrite(st, recordedRead(st, tC), tC, fam, problems, { checkNow: true })!;
    // As recordWorkDelivery's plan in the lane: reads land only on the line they were planned from.
    const fits = readsFit(afterC.task.delivery, rec.task.delivery);
    if (fits && gist(afterC.task.delivery) !== gist(rec.task.delivery)) problems.push({ assertion: "consistency", what: "a lane run's write lands after Check now moved the line since its reads", detail: "" });
    const next = fits
      ? readWrite(traced(afterC, "the lane run's write lands, with what it read before"), rcR, at, fam, problems, { given: { reads: readsR, world: worldR } })!
      : traced(afterC, "the lane run's write finds the line moved since its reads, and writes nothing");
    return { next: { ...next, now: tC, last: e }, problems };
  }

  if (e.t === "edit") {
    // A lane run records this copy and reads GitHub, planned from the task as listed; a person edits
    // the task before the write (a link, a switch named, its Done), so the transaction runs on the
    // edited task. No write moved its line, so the reads fit and the write lands, on the task's
    // links, switches and Done as they are then.
    const rec = recordRun(traced({ ...s, now: at, tags: plus(s.tags, TAG_EDIT) }, "lane run records this copy and reads GitHub (its write waits)"), at, problems);
    const rcR = recordedRead(rec, at);
    const st = worldChange(rec, e.x, at + CHANGE_MS);
    // The reads the lane planned from the task as listed; a pull request linked since has none. The
    // edit changes the task, not GitHub, nor the line the reads were planned from.
    const planned = linkedOf(rec.world, fam);
    const now2 = linkedOf(st.world, fam);
    const readsR = readsFor(taskOf(st, fam), st.world, now2, rcR.copy, at, null, rec.unsaid, rec.saidWith, false, rec.lastSaidWith, rec.compared, false, now2.filter((i) => !planned.includes(i)));
    reach("a task edited between a lane run's reads and its write");
    if (!readsFit(st.task.delivery, rec.task.delivery)) {
      problems.push({ assertion: "consistency", what: "a lane run's write dropped though only a person's edit came since its reads", detail: label(e.x, rec.world) });
      return { next: { ...st, last: e }, problems };
    }
    const next = readWrite(traced(st, "the lane run's write lands on the edited task, with what it read before"), rcR, at, fam, problems, { given: { reads: readsR, world: rec.world } })!;
    return { next: { ...next, last: e }, problems };
  }

  if (e.t === "retry") {
    // A lane run writes its line, but the write answers with an error and the transaction runs
    // again, on the line it wrote, with the same reads: planned from the line before, they no longer
    // fit, so it writes nothing. One that wrote would write each move a second time.
    let st: State = { ...s, now: at, last: e, tags: plus(s.tags, TAG_RETRY), trace: [...s.trace, { label: { e, w: s.world }, world: false, gap: false }] };
    st = recordRun(st, at, problems);
    const rc = recordedRead(st, at);
    const readsR = readsFor(taskOf(st, fam), st.world, linkedOf(st.world, fam), rc.copy, at, null, st.unsaid, st.saidWith, false, st.lastSaidWith, st.compared);
    const first = readWrite(st, rc, at, fam, problems)!;
    reach("a lane run's transaction run again on the line it wrote");
    const fits = readsFit(first.task.delivery, st.task.delivery);
    if (fits && gist(first.task.delivery) !== gist(st.task.delivery)) problems.push({ assertion: "consistency", what: "a transaction run again lands its reads on the line its own first try moved", detail: "" });
    // Whatever readsFit says, by the oracle's own canonical text of the whole line: a transaction run
    // again leaves the line its first try wrote and writes no row a second time.
    const wrote = canon(first.task.delivery) !== canon(st.task.delivery);
    if (wrote) reach("a transaction run again after its first try wrote");
    if (!fits) return { next: first, problems };
    const again = nextDelivery({ task: taskOf(first, fam), reads: readsR.reads, copy: rc.copy, timeZone: TZ, now: new Date(at) });
    if (wrote && (again.rows.length || canon(again.delivery) !== canon(first.task.delivery))) problems.push({ assertion: "consistency", what: "a transaction run again changes the line its first try wrote", detail: `${again.rows.length} rows a second time` });
    const next = readWrite(traced(first, "its transaction runs again, and the reads land a second time"), rc, at, fam, problems, { given: { reads: readsR, world: st.world } })!;
    return { next, problems };
  }

  // One read: a lane run (which records this copy first, unless its copy write fails), Check now,
  // or a run with no copy document at all.
  const readFailed = e.t === "lost" || (e.t === "checkNow" && e.lost === true);
  let st: State = { ...s, now: at, last: e, trace: [...s.trace, { label: { e, w: s.world }, world: false, gap: false }] };
  if (e.t === "checkNow" && refused(st, at)) return null;
  let rc: ReadCopy;
  if (e.t === "run" || e.t === "left") {
    st = recordRun(st, at, problems);
    rc = recordedRead(st, at);
  } else if (e.t === "blip") {
    // A lane run on an instance still on the build before the last rollout or rollback: it records
    // and reads this copy with that build's commit and switch list.
    const build = st.world.before!;
    reach("a lane run on an instance still on the build before");
    // That instance serves users too: a switch its build doesn't have on is off for them, since the line was last written.
    const swOff = Object.fromEntries([S1, S2].map((n) => [n, st.swOff[n] === true || readIn(st.world, build, n) !== "on"]));
    st = recordRun({ ...st, tags: plus(st.tags, TAG_BLIP), swOff, onRec: buildDiffers(st.world, build) ? movedForUsers(st.onRec) : st.onRec }, at, problems, build);
    rc = recordedRead(st, at, build);
  } else if (e.t === "unsure") {
    // Its copy write went through but answered with an error, and the lane's catch read the
    // document again and failed: the document holds what the run recorded, and the run reads no
    // task, as no run recorded a copy it could read.
    const before = st;
    st = recordRun({ ...st, tags: plus(st.tags, TAG_UNSURE) }, at, problems);
    if (before.phase === "inGap") reach("(a) a run whose copy write went through but answered with an error, at the lane's return");
    return { next: st, problems };
  } else if (e.t === "checkNow" && e.before) {
    // Check now served by an instance still on the build before: it reads this copy's document, and
    // a switch the document doesn't keep from that build's list and values.
    const build = st.world.before!;
    reach("Check now served by an instance still on the build before");
    const swOff = Object.fromEntries([S1, S2].map((n) => [n, st.swOff[n] === true || readIn(st.world, build, n) !== "on"]));
    st = { ...st, tags: plus(st.tags, TAG_BLIP_NOW), swOff, onRec: buildDiffers(st.world, build) ? movedForUsers(st.onRec) : st.onRec };
    rc = copyRead(st, at, st.copy, problems, build);
  } else {
    // A copy read that fails reads nothing: the lane's run (its copy write failing too) reads no
    // task, and Check now answers with the line as it is.
    if (readFailed) return { next: { ...st, tags: plus(st.tags, "a copy read that failed") }, problems };
    rc = copyRead(st, at, st.copy, problems);
  }
  if (e.t === "left") return { next: st, problems };

  const fault = e.t === "run" ? e.fault : e.t === "checkNow" || e.t === "copyFail" ? (e.fault ?? null) : null;
  const next = readWrite(st, rc, at, fam, problems, { fault, etags: e.t === "run" && e.etags === true, ...(e.t === "checkNow" ? { checkNow: true as const } : {}) });
  if (!next) return null;
  if (fault && e.t === "checkNow") reach("a fault reaching Check now's read");
  if (fault && e.t === "copyFail") reach("a fault reaching the read of a run whose copy write fails");
  if (rc.blind && !s.everGap) reach("a read with no copy document before any gap");
  if (e.t === "checkNow" && st.phase === "inGap") reach("(a) Check now before the lane's first run back");
  if (e.t === "copyFail" && st.phase === "inGap") reach("(a) a run whose copy write fails, during a gap");
  return { next: fault && COMPARE_TAGS[fault.kind] ? { ...next, tags: plus(next.tags, COMPARE_TAGS[fault.kind]!) } : next, problems };
}

// ---------------------------------------------------------------- the setups

interface Setup {
  name: string;
  family: Family;
  world: World;
  /** The task's check to start from: the measure's, 20 days on, unless the setup says. */
  check?: WorkCheck | null;
  events: Ev[];
  depth: number;
  maxGaps: number;
  faults: ReadonlyArray<Omit<Fault, "pr">>;
  /** Faults for Check now: none unless the setup says. */
  nowFaults?: ReadonlyArray<Omit<Fault, "pr">>;
  /** A pause just under BASELINE_GAP_MS beside the gap of 3 days. */
  short?: true;
  /**
   * The walks' extra events: faults for a run whose copy write fails too, and Check now whose copy
   * read fails (the same read as a run whose copy read and write fail, but refused during slow_down).
   */
  walk?: true;
}

const RUN: Ev = { t: "run", fault: null };
const PER_PR_FAULTS: ReadonlyArray<Omit<Fault, "pr">> = [
  ...(["first", "checks", "compare"] as const).flatMap((stage) => (["error", "slow", "cut"] as const).map((kind) => ({ stage, kind }))),
  { stage: "first", kind: "access" },
  { stage: "first", kind: "gone" },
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
/** Check now's own 8 second deadline, a 5xx and slow_down, for Check now and a run whose copy write fails. */
const NOW_FAULTS: ReadonlyArray<Omit<Fault, "pr">> = [
  { stage: "first", kind: "error" },
  { stage: "first", kind: "slow" },
  { stage: "checks", kind: "cut" },
  { stage: "compare", kind: "error" },
  { stage: "compare", kind: "cut" },
];
const ONE_FAULT: ReadonlyArray<Omit<Fault, "pr">> = [{ stage: "first", kind: "error" }];
/** A token that failed for the repo, or an installation that refused the reads: every pull request's read fails at its first call. */
const TOKEN_FAULTS: readonly Fault[] = [
  { pr: "all", stage: "first", kind: "error" },
  { pr: "all", stage: "first", kind: "access" },
];
const open = (): PrWorld => ({ state: "open", mergedAt: null, checks: "passing" });
const mergedBefore = (): PrWorld => ({ state: "merged", mergedAt: T0 - 5 * DAY, checks: "passing" });
const one = (switches: string[], linkable: number[] = [], nameable?: string[]): Family => ({ prs: 1, switches, linkable, ...(nameable ? { nameable } : {}) });
const two = (switches: string[], linkable: number[] = [1]): Family => ({ prs: 2, switches, linkable });
/** The task names every switch in `sw` unless `named` says otherwise; `order` is the link order, linked ones in index order by default. */
const world = (prs: PrWorld[], linked: boolean[], sw: Record<string, boolean>, commits: number[][] = [[]], opts: { named?: string[]; order?: number[]; lists?: number[] } = {}): World => ({
  prs: [...prs, open()].slice(0, 2),
  order: opts.order ?? [0, 1].filter((i) => linked[i] === true),
  sw,
  named: opts.named ?? Object.keys(sw),
  commits,
  deployed: commits.length - 1,
  lists: opts.lists ?? [3, 3, 3],
  before: null,
  held: {},
  status: "done",
  closedAt: T0 - 2 * DAY,
});
/** #118 merged and in this copy, S1 off: On for users comes when S1 is turned on and counted. */
const IN_COPY_S1_OFF = (): World => world([mergedBefore()], [true], { [S1]: false }, [[0]]);

const SETUPS: Setup[] = [
  { name: "#118 open, S1 off", family: one([S1]), world: world([open()], [true], { [S1]: false }), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS, short: true },
  { name: "#118 open, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 merged, not in this copy, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS, nowFaults: NOW_FAULTS },
  { name: "#118 merged, merge checks running, S1 on", family: one([S1]), world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "running" }, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS, nowFaults: NOW_FAULTS },
  { name: "#118 in this copy, S1 off", family: one([S1]), world: world([open()], [true], { [S1]: false }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS, short: true },
  { name: "#118 On for users observed, S1 on", family: { ...one([S1], [0]), edits: true }, world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 2, faults: SOME_FAULTS, short: true },
  { name: "#118 On for users as a baseline, S1 on", family: one([S1], [0]), world: world([mergedBefore()], [true], { [S1]: true }, [[0]]), events: [RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS, nowFaults: NOW_FAULTS, short: true },
  { name: "nothing linked, #118 merged in this copy, S1 on", family: one([S1], [0]), world: world([mergedBefore()], [false], { [S1]: true }, [[0]]), events: [RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 open, no switch", family: one([]), world: world([open()], [true], {}), events: [RUN], depth: 5, maxGaps: 2, faults: PER_PR_FAULTS },
  { name: "#118 in this copy, S1 on, S2 off", family: one([S1, S2]), world: world([mergedBefore()], [true], { [S1]: true, [S2]: false }, [[0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 On for users observed, S1 and S2 on", family: one([S1, S2]), world: world([open()], [true], { [S1]: true, [S2]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  // A switch named on the task, or no longer named, during the gap or after it.
  { name: "#118 in this copy, S1 on, S2 off and named, S2 may be unnamed", family: { ...one([S1, S2], [], [S2]), edits: true }, world: world([mergedBefore()], [true], { [S1]: true, [S2]: false }, [[0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 On for users observed, S1 and S2 on, S2 not named, S2 may be named", family: one([S1, S2], [], [S2]), world: world([open()], [true], { [S1]: true, [S2]: true }, [[]], { named: [S1] }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 and #119 open, S1 on", family: { ...two([S1], [0, 1]), edits: true }, world: world([open(), open()], [true, true], { [S1]: true }), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 in this copy, #119 open, S1 on", family: two([S1]), world: world([mergedBefore(), open()], [true, true], { [S1]: true }, [[0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  // #119 linked first, so its slow_down or deadline holds #118's read.
  { name: "#119 open linked first, #118 in this copy, S1 on", family: two([S1], [0, 1]), world: world([mergedBefore(), open()], [true, true], { [S1]: true }, [[0]], { order: [1, 0] }), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: SOME_FAULTS, nowFaults: NOW_FAULTS },
  { name: "#118 and #119 On for users observed, S1 on", family: two([S1]), world: world([mergedBefore(), open()], [true, true], { [S1]: true }, [[0]]), events: [RUN, { t: "merge", pr: 1, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS, short: true },
  { name: "#118 On for users observed, #119 merged in this copy and not linked, S1 on", family: two([S1]), world: world([open(), mergedBefore()], [true, false], { [S1]: true }, [[1]]), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 On for users as a baseline, #119 merged in this copy and not linked, S1 on", family: two([S1]), world: world([mergedBefore(), mergedBefore()], [true, false], { [S1]: true }, [[0, 1]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 open, #119 merged not in this copy, no switch", family: two([], [0, 1]), world: world([open(), mergedBefore()], [true, true], {}), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  // #118 unlinked and #119 linked during a gap: the line was written before it, though no pull request it holds is linked.
  { name: "#118 On for users observed and unlinkable, #119 merged in this copy and not linked, S1 on", family: two([S1], [0, 1]), world: world([open(), mergedBefore()], [true, false], { [S1]: true }, [[1]]), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT },
  // Rollbacks that take #119 out during a gap and #118 out after it: code seen leaving while another pull request is still a baseline.
  { name: "#118 and #119 in this copy (C3), C2 holds #118 only, C1 neither, no switch", family: two([], []), world: world([mergedBefore(), mergedBefore()], [true, true], {}, [[], [0], [0, 1]]), events: [RUN, RUN], depth: 6, maxGaps: 1, faults: [{ stage: "compare", kind: "error" }] },
  // A rollback during a gap that takes the code out, read back by the lane's first run, Check now overlapping it, or a run whose record went through but reads no task.
  { name: "#118 On for users as a baseline in C2, C1 without it, S1 on", family: one([S1]), world: world([mergedBefore()], [true], { [S1]: true }, [[], [0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  // The task leaves Done and reaches it again; measures' checks the line never moves.
  { name: "#118 in this copy, S1 off, the task may leave Done and reach it again", family: { ...one([S1]), status: true, edits: true }, world: IN_COPY_S1_OFF(), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 in this copy, S1 off, the measure's check due within hours", family: one([S1]), world: IN_COPY_S1_OFF(), check: CHECK_SOON, events: [RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT, short: true },
  { name: "#118 in this copy, S1 off, a check a person set", family: one([S1]), world: IN_COPY_S1_OFF(), check: CHECK_PERSON, events: [RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 in this copy, S1 off, the measure's check later than On for users plus its days", family: one([S1]), world: IN_COPY_S1_OFF(), check: CHECK_LATE, events: [RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT },
  // S1 held back for some brands, or no longer.
  { name: "#118 in this copy, S1 off, S1 may be held back", family: { ...one([S1]), holdable: [S1] }, world: IN_COPY_S1_OFF(), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT },
  // A pull request back to draft, and ready for review again; one closed, and reopened on GitHub.
  { name: "#118 open, may go back to draft or be reopened once closed, S1 on", family: { ...one([S1]), drafts: true, reopens: true }, world: world([open()], [true], { [S1]: true }), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: SOME_FAULTS },
  { name: "#118 in this copy, #119 open and may be reopened once closed, S1 on", family: { ...two([S1], []), reopens: true }, world: world([mergedBefore(), open()], [true, true], { [S1]: true }, [[0]]), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 closed and may be reopened, #119 merged not in this copy, no switch", family: { ...two([], []), reopens: true }, world: world([{ state: "closed", mergedAt: null, checks: "passing" }, mergedBefore()], [true, true], {}), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  // #119 closed beside #118 still open: #119 reopened (or back to draft) while #118 merges, so the step could move up past it.
  { name: "#118 open, #119 closed and may be reopened, S1 on", family: { ...two([S1], []), reopens: true, drafts: true }, world: world([open(), open()], [true, true], { [S1]: true }), events: [RUN, { t: "close", pr: 1 }, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  // A lane run's write landing after Check now's, with a change on GitHub between their reads.
  { name: "#118 open, S1 on, a run's write may land after Check now's", family: { ...one([S1]), races: true }, world: world([open()], [true], { [S1]: true }), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 merged, merge checks running, S1 on, a run's write may land after Check now's", family: { ...one([S1]), races: true }, world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "running" }, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
];

/** Compares GitHub can't answer: kept apart, and each failure names the kinds that came before it. */
const UNSAID_SETUPS: Setup[] = [
  { name: "#118 merged, not in this copy, S1 on", family: { ...one([S1]), hours: true }, world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, RUN, RUN], depth: 6, maxGaps: 1, faults: UNSAID_FAULTS },
  { name: "#118 On for users observed, S1 on", family: { ...one([S1]), hours: true }, world: world([open()], [true], { [S1]: true }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 6, maxGaps: 1, faults: UNSAID_FAULTS },
  { name: "#118 open, S1 on", family: { ...one([S1]), hours: true }, world: world([open()], [true], { [S1]: true }), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: UNSAID_FAULTS },
  { name: "#118 in this copy (C2), C1 without it, S1 on", family: { ...one([S1]), hours: true }, world: world([mergedBefore()], [true], { [S1]: true }, [[], [0]]), events: [RUN, RUN], depth: 6, maxGaps: 1, faults: UNSAID_FAULTS },
  // Two rollbacks in a row to commits without the code: a compare with the first that couldn't say, then one with the second that does.
  {
    name: "#118 in this copy (C3), rolling back to C2 without it (counted once), C1 without it either, S1 on",
    family: { ...one([S1]), hours: true },
    world: world([mergedBefore()], [true], { [S1]: true }, [[], [], [0]]),
    events: [RUN, RUN, { t: "rollback" }, RUN],
    depth: 5,
    maxGaps: 1,
    faults: UNSAID_FAULTS.filter((f) => f.kind !== "error"),
  },
  // On for users first read as a baseline, then left only for #119 linked open, while C2 (which holds #118 too) rolls out: a compare with C2 that can't say shows users nothing.
  {
    name: "#118 On for users as a baseline (C1), #119 open and linked since, C2 (holding #118) just rolled out, S1 on",
    family: { ...two([S1], [1]), hours: true },
    world: world([mergedBefore(), open()], [true, false], { [S1]: true }, [[0]]),
    events: [RUN, { t: "link", pr: 1 }, RUN, { t: "deploy" }, RUN],
    depth: 4,
    maxGaps: 1,
    faults: UNSAID_FAULTS,
  },
];

/**
 * Past the line's watch (ADR-0038 decision 3): a merge 90 days old, and On for users 30 days from
 * the latest time it went on, ask no compare for a new commit unless the code was last seen here. No
 * other setup lives long enough to reach either.
 */
const MERGED_88_DAYS = (): PrWorld => ({ state: "merged", mergedAt: T0 - 88 * DAY, checks: "passing" });
const ON_THEN_MONTH: Ev[] = [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN, { t: "month" }];
/**
 * Builds whose apphosting.yaml lists different switches: a rollout that adds S2 (a feature's switch
 * arriving with its code) or a rollback that drops it, and a lane run on an instance still on the
 * build before, as during any rollout.
 */
const LIST_SETUPS: Setup[] = [
  { name: "#118 in this copy (C1, its build lists S1 only), S1 and S2 on and named, C2 adds S2", family: { ...one([S1, S2]), blips: true }, world: world([mergedBefore()], [true], { [S1]: true, [S2]: true }, [[0]], { lists: [1, 3, 3] }), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 On for users in C2 (its build lists S1 and S2), C1 lists S1 only, S1 and S2 on and named", family: { ...one([S1, S2]), blips: true }, world: world([mergedBefore()], [true], { [S1]: true, [S2]: true }, [[0], [0]], { lists: [1, 3, 3] }), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  // A name first asked while this copy reads a build other than the commit it counts: the run on an instance still on the build before, or a rollout's first reading.
  {
    name: "#118 in this copy (C1, its build lists S1 only), rolled back from C2 (S1 and S2), S1 off, S2 on and may be named",
    family: { ...one([S1], [], [S2]), blips: true },
    world: world([mergedBefore()], [true], { [S1]: false, [S2]: true }, [[0], [0]], { lists: [1, 3, 3], named: [S1] }),
    events: [RUN, RUN, { t: "rollback" }, RUN, RUN],
    depth: 4,
    maxGaps: 1,
    faults: ONE_FAULT,
  },
  {
    name: "#118 On for users in C1 (its build lists S1 only), rolled back from C2 (S1 and S2), S1 and S2 on, S2 may be named",
    family: { ...one([S1], [], [S2]), blips: true },
    world: world([mergedBefore()], [true], { [S1]: true, [S2]: true }, [[0], [0]], { lists: [1, 3, 3], named: [S1] }),
    events: [RUN, RUN, { t: "rollback" }, RUN, RUN],
    depth: 3,
    maxGaps: 1,
    faults: ONE_FAULT,
  },
  {
    name: "#118 in this copy (C1, its build lists S1 only), S1 off, S2 on and may be named, C2 (adds S2) just rolled out",
    family: one([S1], [], [S2]),
    world: world([mergedBefore()], [true], { [S1]: false, [S2]: true }, [[0]], { lists: [1, 3, 3], named: [S1] }),
    events: [RUN, RUN, { t: "deploy" }],
    depth: 5,
    maxGaps: 1,
    faults: ONE_FAULT,
  },
];

const WATCH_SETUPS: Setup[] = [
  { name: "#118 in this copy (C2), C1 without it, S1 off and may be unnamed, merged 88 days ago", family: one([S1], [], [S1]), world: world([MERGED_88_DAYS()], [true], { [S1]: false }, [[], [0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 in this copy (C2), C1 without it, S1 off, merged 88 days ago, #119 may be linked", family: two([S1]), world: world([MERGED_88_DAYS(), open()], [true, false], { [S1]: false }, [[], [0]]), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  // Unlinked and linked again once a gap takes the merge past 90 days: a first reading of a merge past its watch.
  { name: "#118 in this copy (C2), C1 without it, S1 off, merged 88 days ago, #118 may be unlinked and linked again", family: one([S1], [0]), world: world([MERGED_88_DAYS()], [true], { [S1]: false }, [[], [0]]), events: [RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT },
  // An open pull request on a task Done 2 days ago: a month makes the task finished, and its pull is read once a day.
  { name: "#118 open on a task Done 2 days ago, may be closed and reopened, S1 off, a month may pass", family: { ...one([S1]), months: true, reopens: true }, world: world([open()], [true], { [S1]: false }), events: [RUN, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 On for users observed, S1 on, S2 off and may be named, a month may pass", family: { ...one([S1], [], [S2]), months: true }, world: world([open()], [true], { [S1]: true, [S2]: false }, [[]], { named: [S1] }), events: [RUN, { t: "merge", pr: 0, checks: "passing" }, { t: "deploy" }, RUN, RUN], depth: 5, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 On for users observed (C2, C1 without it) a month ago, S1 on, S2 off and may be named", family: one([S1], [], [S2]), world: world([open()], [true], { [S1]: true, [S2]: false }, [[]], { named: [S1] }), events: ON_THEN_MONTH, depth: 5, maxGaps: 1, faults: ONE_FAULT },
  { name: "#118 On for users observed (C2) a month ago, rolled back to C1 without it during a gap, the lane back, S1 on, S2 off and may be named", family: one([S1], [], [S2]), world: world([open()], [true], { [S1]: true, [S2]: false }, [[]], { named: [S1] }), events: [...ON_THEN_MONTH, { t: "gap" }, { t: "rollback" }, RUN], depth: 4, maxGaps: 1, faults: ONE_FAULT },
  // A finished line past its watch rests: the task Done with no measure's check to come, unless it is reopened.
  { name: "#118 On for users observed (C2, C1 without it) a month ago, its task Done with nothing left to measure, S1 on", family: { ...one([S1]), status: true }, world: world([open()], [true], { [S1]: true }, [[]]), check: null, events: ON_THEN_MONTH, depth: 5, maxGaps: 1, faults: ONE_FAULT },
  // A closed pull request on a finished line rests with it: read only by Check now or when the step could move up past it, unless the task is reopened.
  {
    name: "#118 On for users as a baseline, #119 closed, its task Done with nothing left to measure, #119 may be reopened on GitHub, S1 on",
    family: { ...two([S1], []), status: true, reopens: true, hours: true },
    world: world([mergedBefore(), { state: "closed", mergedAt: null, checks: "passing" }], [true, true], { [S1]: true }, [[0]]),
    check: null,
    events: [RUN],
    depth: 4,
    maxGaps: 1,
    faults: ONE_FAULT,
  },
];

// ---------------------------------------------------------------- enumeration

const WALKS = 11_200;
const WALK_LENGTH = 20;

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
  return s.trace.slice(setupLen).map((x) => {
    const words = typeof x.label === "string" ? x.label : label(x.label.e, x.label.w);
    return x.world ? `${words}${x.gap ? " [during the gap]" : " [lane running]"}` : words;
  });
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

/** A person's edits to the task itself, which may come between a lane run's reads and its write. */
const EDIT_KINDS: ReadonlySet<string> = new Set(["link", "unlink", "name", "unname", "reopen", "done"]);

/** The changes on GitHub a racing write may have between its reads and Check now's: none, or one to a linked pull request. */
function githubEvents(s: State, fam: Family): Array<GitHubEv | null> {
  const linked = linkedOf(s.world, fam);
  return [null, ...worldEvents(s.world, fam).filter((x): x is GitHubEv => GITHUB_KINDS.has(x.t) && "pr" in x && linked.includes(x.pr))];
}

/**
 * Whether a lane run's record would change this copy as the line reads it: the lane comes back (or
 * the document starts afresh), or a commit or switch value differs from the count. Otherwise Check
 * now overlapping the run is Check now then the run, and a run whose record went through but reads
 * no document is one whose copy read and write fail, so both are left out.
 */
function recordMoves(s: State): boolean {
  if (!s.copy || !s.cnt || s.phase === "inGap" || s.now + RUN_MS - s.recordAt > BASELINE_GAP_MS) return true;
  if (s.cnt.commit !== s.world.deployed) return true;
  return [...new Set([...s.world.named, ...Object.keys(s.cnt.sw)])].some((n) => !s.cnt!.sw[n] || s.cnt!.sw[n]!.v !== readIn(s.world, s.world.deployed, n));
}

/**
 * A fault as the last read, with one pull request linked: stopping its read at a call with a 5xx,
 * slow_down, the deadline, a refusal or a 404 writes the same line (only why it failed and when it
 * is read next differ), so the enumeration takes the 5xx for them all.
 */
const LEAF_FAULT: Partial<Record<Kind, Kind>> = { slow: "error", cut: "error", access: "error", gone: "error" };
function leafFaults(faults: ReadonlyArray<Omit<Fault, "pr">>): Array<Omit<Fault, "pr">> {
  const out: Array<Omit<Fault, "pr">> = [];
  for (const f of faults) {
    const kind = LEAF_FAULT[f.kind] ?? f.kind;
    if (!out.some((g) => g.stage === f.stage && g.kind === kind)) out.push({ stage: f.stage, kind });
  }
  return out;
}

function eventsFor(s: State, setup: Setup, left: number): Ev[] {
  const fam = setup.family;
  const out: Ev[] = [];
  const linked = linkedOf(s.world, fam);
  // A copy read that fails reads nothing, so only the walks take it. A run whose copy write fails
  // reads as Check now does, so the enumeration takes it only where Check now is refused (the walks
  // take both). As the last read, a run GitHub answers with 304s writes what a full run does and a
  // run whose record went through but reads no task only records this copy: only what they leave
  // for a later read differs, so the enumeration takes them only before one.
  const leaf = left === 1 && !setup.walk;
  const reads: Ev[] = [RUN, { t: "checkNow" }];
  if (!leaf) reads.push({ t: "run", fault: null, etags: true });
  if (setup.walk || refused(s, s.now + RUN_MS)) reads.push({ t: "copyFail" });
  if (recordMoves(s)) reads.push({ t: "overlap" }, ...(leaf ? [] : [{ t: "unsure" as const }]));
  if (setup.walk) reads.push({ t: "checkNow", lost: true }, { t: "lost" });
  if (fam.races) {
    for (const x of githubEvents(s, fam)) reads.push({ t: "race", x });
    reads.push({ t: "retry" });
  }
  if (fam.edits) for (const x of worldEvents(s.world, fam)) if (EDIT_KINDS.has(x.t)) reads.push({ t: "edit", x });
  if (fam.blips && s.world.before !== null && s.world.before !== s.world.deployed) reads.push({ t: "blip" }, { t: "checkNow", before: true }, { t: "overlap", before: "now" }, { t: "overlap", before: "run" });
  const faults = leaf && linked.length === 1 ? leafFaults(setup.faults) : setup.faults;
  const nowFaults = leaf && linked.length === 1 ? leafFaults(setup.nowFaults ?? []) : (setup.nowFaults ?? []);
  for (const i of linked) for (const f of faults) reads.push({ t: "run", fault: { pr: i, ...f } });
  for (const i of linked) for (const f of nowFaults) reads.push({ t: "checkNow", fault: { pr: i, ...f } }, ...(setup.walk ? [{ t: "copyFail" as const, fault: { pr: i, ...f } }] : []));
  if (linked.length > 1) for (const f of TOKEN_FAULTS) reads.push({ t: "run", fault: f });
  if (left > 1) {
    const last = s.last && isWorld(s.last) ? s.last : null;
    for (const e of worldEvents(s.world, fam)) if (!last || !commute(last, e) || rankOf(e) >= rankOf(last)) out.push(e);
    // A gap of 3 days, or a pause just under BASELINE_GAP_MS that the events after it may take over.
    if (s.gaps < setup.maxGaps && s.last?.t !== "gap") out.push({ t: "gap" }, ...(setup.short ? [{ t: "gap" as const, short: true as const }] : []));
    if (!s.docLost && s.copy) out.push({ t: "copyGone" });
    if (fam.months && s.months < 1 && s.last?.t !== "gap") out.push({ t: "month" }, { t: "month", idle: true });
    if (fam.hours && s.hours < (setup.walk ? 3 : 1)) out.push({ t: "hour" });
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
  let s = initial(setup.world, setup.check === undefined ? CHECK : setup.check);
  for (const e of setup.events) {
    const o = step(s, e, setup.family);
    if (!o) throw new Error(`setup ${setup.name}: ${e.t} pruned`);
    if (o.problems.length) record(setup, o.next, 0, o.problems);
    s = o.next;
  }
  return s;
}

/** A seeded walk over every event of every setup, for sequences longer than the enumeration reaches. */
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
  const family: Family = { ...setup.family, status: true, holdable: setup.family.switches, drafts: true, reopens: true, races: true, hours: true, edits: true, ...(LIST_SETUPS.includes(setup) ? { blips: true as const } : {}), ...(WATCH_SETUPS.includes(setup) ? { months: true as const } : {}) };
  const roomy: Setup = { ...setup, family, maxGaps: 2, faults: ALL_FAULTS, nowFaults: ALL_FAULTS, short: true, walk: true };
  for (let n = length; n > 0; n -= 1) {
    // A kind of event first (a world change, a gap, a read, a read that fails...), then one of that kind, so faults don't crowd out the rest.
    const kinds = new Map<string, Ev[]>();
    for (const e of eventsFor(s, roomy, n)) {
      const k = isWorld(e) ? "world" : `${e.t}${"fault" in e && e.fault ? ":fault" : ""}`;
      kinds.set(k, [...(kinds.get(k) ?? []), e]);
    }
    const groups = [...kinds.values()];
    for (let tries = 0; tries < 8; tries += 1) {
      const group = groups[Math.floor(rand() * groups.length)]!;
      const o = step(s, group[Math.floor(rand() * group.length)]!, family);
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
  const reached = COVERS.map((k) => `  ${k}: ${cover.get(k) ?? 0}`).join("\n");
  console.log(`gap baseline invariant: ${list.length} distinct failures over ${sequences} sequences\ncases reached:\n${reached}${list.length ? `\n\n${report(list)}` : ""}`);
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

  for (const setup of LIST_SETUPS) {
    it(`holds through builds that list different switches, from: ${setup.name}`, () => {
      met = new Map();
      const s = warm(setup);
      explore(s, setup, s.trace.length, setup.depth);
      expect(metList()).toEqual([]);
    }, 120_000);
  }

  for (const setup of WATCH_SETUPS) {
    it(`holds past the line's watch, from: ${setup.name}`, () => {
      met = new Map();
      const s = warm(setup);
      explore(s, setup, s.trace.length, setup.depth);
      expect(metList()).toEqual([]);
    }, 120_000);
  }

  it("holds over longer seeded walks", () => {
    met = new Map();
    const all = [...SETUPS, ...UNSAID_SETUPS, ...WATCH_SETUPS, ...LIST_SETUPS];
    for (let n = 0; n < WALKS; n += 1) walk(all[n % all.length]!, n + 1, WALK_LENGTH);
    expect(metList()).toEqual([]);
  }, 120_000);

  it("reaches every case it claims", () => {
    expect(COVERS.filter((k) => !cover.get(k))).toEqual([]);
  });
});
