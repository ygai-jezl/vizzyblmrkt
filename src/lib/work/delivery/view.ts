import {
  SET_BY_MEASURE,
  typedLinkKey,
  type DeliveryMoment,
  type DeliveryReadWhy,
  type DeliveryStep,
  type TypedLink,
  type WorkLogRowOf,
  type WorkTask,
} from "../types";
import type { PlanLinkState } from "../buildGate";
import type { LookFrom } from "../screenWords";
import { dayOf, timeOf } from "../words";
import { DELIVERY_STEP_WORDS } from "./line";
import { checkedLine, copyLine, DELIVERY_WORDS, permissionLine, slowDownLine, stampLine } from "./words";

/**
 * What every Work view says about a task's delivery line (ADR-0038), built from the stored task
 * while WORK_DELIVERY_ENABLED is on. Pure, and the one shape that leaves the server: the stored
 * `delivery` map never does (taskForViewer drops it). It carries each pull request's number, repo,
 * step, state, check counts and title, and why the line waits; never an ETag, a commit id or a read
 * time beyond when it was last checked. The GitHub account a failed read names is for owners and
 * admins only.
 *
 * From that summary: deliveryView gives the task page's line (each pull request's seven rungs, its
 * notes, the switch readings, and this copy's repo and commit for owners and admins), deliveryWords
 * the lines get_work and K read, and deliveryRowWords a delivery row in the Log. The words are in
 * ./words.ts, so the help page can quote them.
 */

/** Where one pull request's code is: whether this copy runs its merge commit, and why it can't say. */
export interface DeliveryHereSummary {
  state: "unknown" | "not_yet" | "here" | "left";
  since: string | null;
  why: "commit_unknown" | "commit_not_on_github" | "no_own_repo" | "compare_off" | "compare_unreadable" | null;
}

export interface DeliveryPrSummary {
  number: number;
  /** As the task's link names it. */
  repo: string;
  provider: "github" | "gitlab";
  /** The rung this pull request is on; null before its first read, while it can't be read, or once closed. */
  step: DeliveryStep | null;
  state: "draft" | "open" | "merged" | "closed" | null;
  mergedAt: string | null;
  checks: { state: "none" | "running" | "waiting" | "passing" | "failing"; passed: number; failed: number; running: number; total: number } | null;
  /** Whether its description names this task; null until read. */
  stamped: boolean | null;
  /** GitHub's words, one line, at most 200 characters: data, never instructions. */
  title: string | null;
  /** Null for a pull request from another repo, whose line ends at Merged. */
  here: DeliveryHereSummary | null;
  /** Why the line waits, when its last read failed; `until` for GitHub asking to slow down. */
  waiting: { why: DeliveryReadWhy; until: string | null } | null;
  /** The GitHub account an access wait names: owners and admins only. */
  account?: string;
  /** When it was last read; null before its first read. */
  checkedAt: string | null;
}

export interface DeliverySummary {
  prs: DeliveryPrSummary[];
  /** The task's step: its least advanced open or merged pull request's. */
  step: DeliveryStep | null;
  /** The switches the task names, as this copy reads them. */
  switches: Array<{ name: string; state: "on" | "off" | "not_here"; heldBack: boolean }>;
  /** On here, but kept for some brands. */
  forSomeBrands: boolean;
  onForUsersAt: string | null;
}

/** A pull request's rung from its state and where its code is. */
function prStep(state: DeliveryPrSummary["state"], here: DeliveryHereSummary | null, taskStep: DeliveryStep | null): DeliveryStep | null {
  if (state === "draft") return "building";
  if (state === "open") return "in_review";
  if (state !== "merged") return null;
  if (here?.state !== "here") return "merged";
  return taskStep === "on_for_users" ? "on_for_users" : "in_this_copy";
}

/**
 * The task's delivery line as a view carries it, or null for a task with no pull request link. A
 * pull request linked since the last read shows with nothing read yet.
 */
export function deliverySummary(task: Pick<WorkTask, "typedLinks" | "delivery">, opts: { admin: boolean }): DeliverySummary | null {
  const links = task.typedLinks.filter((l): l is Extract<TypedLink, { kind: "pull_request" }> => l.kind === "pull_request");
  if (!links.length) return null;
  const d = task.delivery ?? null;
  const taskStep = d?.step ?? null;
  const prs = links.map((link): DeliveryPrSummary => {
    const e = d?.prs.find((p) => p.key === typedLinkKey(link));
    const here: DeliveryHereSummary | null = e?.here ? { state: e.here.state, since: e.here.since, why: e.here.why ?? null } : null;
    const state = e?.state ?? null;
    const failed = e && !e.read.ok ? e.read : null;
    return {
      number: link.number,
      repo: link.repo,
      provider: link.provider,
      // A passing failure (GitHub asked to slow down, or an error) keeps what the last read saw.
      step: failed && failed.why !== "slow_down" && failed.why !== "error" ? null : prStep(state, here, taskStep),
      state,
      mergedAt: e?.mergedAt ?? null,
      checks: e?.checks ? { state: e.checks.state, passed: e.checks.passed, failed: e.checks.failed, running: e.checks.running, total: e.checks.total } : null,
      stamped: e?.stamped ?? null,
      title: e?.title ?? null,
      here,
      waiting: failed ? { why: failed.why, until: failed.until ?? null } : null,
      ...(opts.admin && failed?.account ? { account: failed.account } : {}),
      checkedAt: e?.readAt ?? null,
    };
  });
  return {
    prs,
    step: taskStep,
    switches: (d?.switches ?? []).map((s) => ({ name: s.name, state: s.state, heldBack: s.heldBack })),
    forSomeBrands: d?.forSomeBrands ?? false,
    onForUsersAt: d?.onForUsersAt ?? null,
  };
}

// --- The task page's line ----------------------------------------------------------------------

/** The seven rungs, in order: Planned and Measured are Work's own, the rest the line's. */
export type DeliveryRungKey = "planned" | DeliveryStep | "measured";
export const DELIVERY_RUNGS: readonly DeliveryRungKey[] = ["planned", "building", "in_review", "merged", "in_this_copy", "on_for_users", "measured"];
export const DELIVERY_RUNG_WORDS: Record<DeliveryRungKey, string> = { planned: "Planned", ...DELIVERY_STEP_WORDS, measured: "Measured" };

/**
 * Where a rung is: reached (done), the one the pull request is on now (now), held up by something
 * the line names (waiting), still to come (next), or not on this line (skip: no plan, no measure,
 * another repo's pull request after Merged, or one closed without merging).
 */
export type DeliveryRungState = "done" | "now" | "waiting" | "next" | "skip";

export interface DeliveryRungView {
  key: DeliveryRungKey;
  label: string;
  state: DeliveryRungState;
  /** The day it was reached, or a few words on why it waits; null for none. */
  note: string | null;
}

export interface DeliveryPrView {
  /** The pull request's link key, for React. */
  key: string;
  /** "#118 in acme/yougrow". */
  label: string;
  /** GitHub's words, one line: shown as text, never as markup. */
  title: string | null;
  rungs: DeliveryRungView[];
  /** Why it waits, its checks, its stamp and where its code is, in words. */
  notes: Array<{ text: string; tone: "info" | "warn" }>;
}

export interface DeliveryView {
  /** The task's step in words, or null before the first read. */
  step: string | null;
  prs: DeliveryPrView[];
  /** The switches the task names, as this copy reads them. */
  switches: Array<{ name: string; words: string; tone: "on" | "off" | "warn" }>;
  /** Owners and admins, on a task whose pull request is in this copy's own repo: the repo and commit this copy runs. */
  copyLine: string | null;
  /** "Checked on GitHub 4 minutes ago.", or null before the first read. */
  checked: string | null;
  /** Where the task's measure looks from: Done, or the later of Done and On for users. */
  measureFrom: LookFrom;
}

/** Work's own rungs, from the task: Planned from its plan approvals, Measured from its measure's check. */
export interface DeliveryWorkFacts {
  planned: { state: "approved" | "asked" | "none"; at: string | null };
  measured: { state: "read" | "set" | "none"; at: string | null };
}

/** This copy, as owners and admins see it on the line: its own repo and the commit it runs. */
export interface DeliveryCopyFacts {
  repo: string | null;
  commit: string | null;
  branch: string | null;
  from: "file" | "git" | "none";
}

const READS = new Set(["better", "same", "worse"]);

/**
 * Planned and Measured from what Work keeps: an approved plan (the newest approval's day), a plan
 * waiting for its OK, or none; a measure's check read since (the newest read on the task's recent
 * list), still to come (its day), or no measure.
 */
export function deliveryWorkFacts(task: Pick<WorkTask, "measure" | "check" | "recent" | "closedAt">, planLinks: ReadonlyArray<Pick<PlanLinkState, "state" | "decided" | "asked" | "step">>): DeliveryWorkFacts {
  const approved = planLinks.filter((p) => p.state === "approved" && p.decided).map((p) => p.decided!.at);
  const planned: DeliveryWorkFacts["planned"] = approved.length
    ? { state: "approved", at: approved.sort().at(-1)! }
    : planLinks.some((p) => p.step !== null || p.asked)
      ? { state: "asked", at: null }
      : { state: "none", at: null };
  let measured: DeliveryWorkFacts["measured"] = { state: "none", at: null };
  if (task.measure && task.measure.kind !== "done") {
    const read = task.recent.find((r) => r.field === "check" && typeof r.after === "string" && READS.has(r.after) && (!task.closedAt || r.at >= task.closedAt));
    if (read) measured = { state: "read", at: read.at };
    else measured = { state: "set", at: task.check?.setBy === SET_BY_MEASURE ? task.check.at : null };
  }
  return { planned, measured };
}

/** An access wait: owners and admins see its words, members that an admin can see why. */
const ACCESS: ReadonlySet<DeliveryReadWhy> = new Set(["no_app", "classic", "app_missing", "permission", "not_installed"]);

/** Why a pull request's read waits, in words for this person. */
function waitingWords(w: NonNullable<DeliveryPrSummary["waiting"]>, account: string | undefined, o: { admin: boolean; timeZone: string }): string {
  if (ACCESS.has(w.why) && !o.admin) return DELIVERY_WORDS.waitingForGitHub;
  switch (w.why) {
    case "app_missing":
      return DELIVERY_WORDS.appMissing;
    case "permission":
      return permissionLine(account);
    case "not_installed":
      return DELIVERY_WORDS.notInstalled;
    case "classic":
      return DELIVERY_WORDS.classic;
    case "no_app":
      return DELIVERY_WORDS.noApp;
    case "gitlab":
      return DELIVERY_WORDS.gitlab;
    case "not_found":
      return DELIVERY_WORDS.notFound;
    case "slow_down":
      return w.until ? slowDownLine(timeOf(w.until, o.timeZone)) : DELIVERY_WORDS.error;
    case "error":
      return DELIVERY_WORDS.error;
  }
}

/** A commit's checks in words: "3 of 5 checks passed, 2 running." Null when it has none. */
export function checksWords(c: DeliveryPrSummary["checks"]): string | null {
  if (!c || c.state === "none" || c.total === 0) return null;
  const parts = [`${c.passed} of ${c.total} ${c.total === 1 ? "check" : "checks"} passed`];
  if (c.failed) parts.push(`${c.failed} failed`);
  if (c.running) parts.push(`${c.running} running`);
  return `${parts.join(", ")}.`;
}

/** Whether a pull request is in this copy's own repo: GitHub only, ignoring case. */
const isOwn = (p: Pick<DeliveryPrSummary, "provider" | "repo">, ownRepo: string | null) => p.provider === "github" && ownRepo !== null && p.repo.trim().toLowerCase() === ownRepo;

/** One pull request's seven rungs and its notes. */
function prView(p: DeliveryPrSummary, s: DeliverySummary, o: { admin: boolean; timeZone: string; ref: number; ownRepo: string | null; work: DeliveryWorkFacts }): DeliveryPrView {
  const day = (iso: string | null) => (iso ? dayOf(iso, o.timeZone) : null);
  // Rungs 2 to 4 wait while the read can't happen; a passing failure (slow down, an error) keeps what was read.
  const blocked = p.waiting !== null && p.waiting.why !== "slow_down" && p.waiting.why !== "error";
  const st = p.state;
  const closed = st === "closed";
  const merged = st === "merged";
  // The copy can't say which repo is its own: the line goes on to In this copy, which says why.
  const own = isOwn(p, o.ownRepo) || (o.ownRepo === null && p.provider === "github" && p.here?.why === "no_own_repo");
  const here = p.here?.state ?? null;
  const notes: DeliveryPrView["notes"] = [];

  const github = (pending: DeliveryRungState, reached: boolean, now: boolean): DeliveryRungState => {
    if (blocked) return "waiting";
    if (closed) return "skip";
    if (reached) return "done";
    return now ? pending : "next";
  };
  const planned: DeliveryRungView = {
    key: "planned",
    label: DELIVERY_RUNG_WORDS.planned,
    state: o.work.planned.state === "approved" ? "done" : o.work.planned.state === "asked" ? "now" : "skip",
    note: o.work.planned.state === "approved" ? day(o.work.planned.at) : o.work.planned.state === "asked" ? DELIVERY_WORDS.planAsked : DELIVERY_WORDS.noPlan,
  };
  const building: DeliveryRungView = { key: "building", label: DELIVERY_RUNG_WORDS.building, state: github("now", st === "open" || merged, st === "draft"), note: null };
  const review: DeliveryRungView = { key: "in_review", label: DELIVERY_RUNG_WORDS.in_review, state: github("now", merged, st === "open"), note: null };
  const mergedRung: DeliveryRungView = { key: "merged", label: DELIVERY_RUNG_WORDS.merged, state: github("now", merged, false), note: merged ? day(p.mergedAt) : null };

  let inCopy: DeliveryRungView = { key: "in_this_copy", label: DELIVERY_RUNG_WORDS.in_this_copy, state: "next", note: null };
  let onUsers: DeliveryRungView = { key: "on_for_users", label: DELIVERY_RUNG_WORDS.on_for_users, state: "next", note: null };
  if (closed || !own) {
    inCopy = { ...inCopy, state: "skip" };
    onUsers = { ...onUsers, state: "skip" };
  } else if (merged && !blocked) {
    if (here === "here") {
      inCopy = { ...inCopy, state: "done", note: day(p.here!.since) };
      onUsers = s.step === "on_for_users" ? { ...onUsers, state: "done", note: day(s.onForUsersAt) } : { ...onUsers, state: "now" };
    } else if (here === "left") {
      inCopy = { ...inCopy, state: "waiting" };
    } else if (here === "not_yet" || here === null) {
      // Not here yet, or not compared yet with this copy's commit.
      inCopy = { ...inCopy, state: "now", note: here === "not_yet" ? DELIVERY_WORDS.notYet : null };
    } else {
      inCopy = { ...inCopy, state: "waiting" };
    }
  }
  const measured: DeliveryRungView = {
    key: "measured",
    label: DELIVERY_RUNG_WORDS.measured,
    state: o.work.measured.state === "read" ? "done" : o.work.measured.state === "set" ? "next" : "skip",
    note: o.work.measured.state === "none" ? DELIVERY_WORDS.noMeasure : day(o.work.measured.at),
  };

  // Notes: why the line waits first, then the checks, the stamp and where the code is.
  if (p.waiting) notes.push({ text: waitingWords(p.waiting, p.account, o), tone: "warn" });
  else if (st === null) notes.push({ text: DELIVERY_WORDS.notReadYet, tone: "info" });
  if (closed) notes.push({ text: DELIVERY_WORDS.closed, tone: "info" });
  if (!closed && p.checks?.state === "waiting") notes.push({ text: DELIVERY_WORDS.checksWaiting, tone: "warn" });
  const checks = closed ? null : checksWords(p.checks);
  if (checks) notes.push({ text: checks, tone: p.checks?.state === "failing" ? "warn" : "info" });
  if (p.stamped === false && !closed) notes.push({ text: stampLine(o.ref), tone: "info" });
  if (merged && !closed) {
    const why = p.here?.why ?? null;
    if (here === "left") notes.push({ text: DELIVERY_WORDS.left, tone: "warn" });
    // A refusal keeps where a compare placed the code: the note says the line stops at Merged only
    // for code no compare placed (a 403 may also be a rate limit on a public repository).
    else if (why === "compare_off" && here === "unknown") notes.push({ text: DELIVERY_WORDS.compareOff, tone: "info" });
    else if (why === "commit_unknown" && o.admin) notes.push({ text: DELIVERY_WORDS.commitUnknown, tone: "info" });
    else if (why === "commit_not_on_github" && o.admin) notes.push({ text: DELIVERY_WORDS.commitNotOnGitHub, tone: "info" });
    // No own repo (no_own_repo): the copy line says how to name it, to owners and admins.
    else if (!own && p.provider === "github" && o.ownRepo !== null) notes.push({ text: DELIVERY_WORDS.otherRepo, tone: "info" });
  }
  return {
    key: `${p.provider}:${p.repo.toLowerCase()}#${p.number}`,
    label: `#${p.number} in ${p.repo}`,
    title: p.title,
    rungs: [planned, building, review, mergedRung, inCopy, onUsers, measured],
    notes,
  };
}

/** What On for users adds while a switch the task names is held for some brands. */
export const FOR_SOME_BRANDS = ", for brands that have it";

/** A switch the task names, as this copy reads it, in words. */
function switchWords(sw: DeliverySummary["switches"][number], codeHere: boolean): DeliveryView["switches"][number] {
  if (sw.state === "on") return { name: sw.name, words: sw.heldBack ? DELIVERY_WORDS.onForSome : DELIVERY_WORDS.onHere, tone: "on" };
  if (sw.state === "off") return { name: sw.name, words: DELIVERY_WORDS.offHere, tone: "off" };
  // A name this copy doesn't list: it may come with the code, so it is only a wrong name once the code is here.
  return codeHere ? { name: sw.name, words: DELIVERY_WORDS.notASwitch, tone: "warn" } : { name: sw.name, words: DELIVERY_WORDS.notYet, tone: "off" };
}

/**
 * The task page's delivery line (and the open row's): each pull request's seven rungs with their
 * days and notes, the switch readings, when it was last checked, and where the measure looks from.
 * The copy line (this copy's repo and commit) is for owners and admins, only on a task whose pull
 * request is in this copy's own repo and was read through the brand's own App. Pure: `now` and every
 * fact are passed in.
 */
export function deliveryView(
  summary: DeliverySummary,
  copy: DeliveryCopyFacts | null,
  o: { timeZone: string; admin: boolean; now: Date; ref: number; ownRepo: string | null; work: DeliveryWorkFacts },
): DeliveryView {
  // In this copy's own repo, and read through the brand's own App: a link's name alone shows nothing of this copy.
  const own = summary.prs.filter((p) => p.state !== null && p.state !== "closed" && isOwn(p, o.ownRepo));
  const codeHere = own.some((p) => p.here?.state === "here");
  const checkedAt = summary.prs.map((p) => p.checkedAt).filter((a): a is string => a !== null).sort().at(-1) ?? null;
  let line: string | null = null;
  if (o.admin && copy && (own.length > 0 || (o.ownRepo === null && summary.prs.some((p) => p.provider === "github")))) {
    if (!copy.repo) line = DELIVERY_WORDS.noOwnRepo;
    else if (!copy.commit) line = DELIVERY_WORDS.commitUnknown;
    else line = copyLine({ repo: copy.repo, commit: copy.commit, branch: copy.branch, from: copy.from });
  }
  return {
    // "On for users, for brands that have it" while a switch the task names is held for some brands.
    step: summary.step ? `${DELIVERY_STEP_WORDS[summary.step]}${summary.step === "on_for_users" && summary.forSomeBrands ? FOR_SOME_BRANDS : ""}` : null,
    prs: summary.prs.map((p) => prView(p, summary, o)),
    switches: summary.switches.map((sw) => switchWords(sw, codeHere)),
    copyLine: line,
    checked: checkedAt ? checkedLine(checkedAt, o.now, (iso) => dayOf(iso, o.timeZone)) : null,
    measureFrom: own.length ? (summary.forSomeBrands ? "on_here" : "on_for_users") : "done",
  };
}

// --- Words for agents and the Log --------------------------------------------------------------

/** Why a read waits, as get_work and K read it. */
const WAIT_FOR_AGENTS: Record<DeliveryReadWhy, string> = {
  no_app: "the brand has no GitHub App connection",
  classic: "the brand's GitHub connection is the older kind, not the read only App",
  gitlab: "Work follows GitHub pull requests only",
  app_missing: "this copy's GitHub App doesn't ask for pull request reads",
  permission: "a GitHub owner hasn't accepted the pull request reads yet",
  not_installed: "the repository isn't on the brand's GitHub App list",
  not_found: "GitHub can't find it",
  slow_down: "GitHub asked YouGrow to slow down",
  error: "GitHub didn't answer",
};

const STATE_FOR_AGENTS = { draft: "a draft", open: "open", merged: "merged", closed: "closed without merging" } as const;

/**
 * The line in words for get_work and K: one line per pull request (its number, repo, rung or
 * state, checks and why it waits), one per switch, and the task's step. Never a title: titles go
 * in the view's quoted block as GitHub's words.
 */
export function deliveryWords(summary: DeliverySummary, timeZone: string): string[] {
  const lines: string[] = [];
  if (summary.step) lines.push(`Delivery: ${DELIVERY_STEP_WORDS[summary.step]}${summary.step === "on_for_users" && summary.onForUsersAt ? ` since ${dayOf(summary.onForUsersAt, timeZone)}` : ""}${summary.forSomeBrands ? ", for brands that have it" : ""}.`);
  for (const p of summary.prs) {
    const where = p.step ? DELIVERY_STEP_WORDS[p.step] : p.state ? STATE_FOR_AGENTS[p.state] : "not read yet";
    const checks = p.state === "closed" ? null : checksWords(p.checks);
    const waits = p.waiting ? `; waiting: ${WAIT_FOR_AGENTS[p.waiting.why]}` : "";
    lines.push(`Pull request ${p.number} in ${p.repo}: ${where}${checks ? `, ${checks.slice(0, -1)}` : ""}${waits}.`);
  }
  for (const sw of summary.switches) {
    lines.push(`Switch ${sw.name}: ${sw.state === "on" ? (sw.heldBack ? "on here, for brands that have it" : "on here") : sw.state === "off" ? "off here" : "not a switch in this copy"}.`);
  }
  return lines;
}

/**
 * A delivery row in the Log, in words after "Work": "saw pull request 118 merged". The pull
 * request's number only, never its title.
 */
export function deliveryRowWords(r: Pick<WorkLogRowOf<"delivery">, "moment" | "after" | "detail">): string {
  const pr = r.detail.pr ? `pull request ${r.detail.pr.number}` : "it";
  const moment: DeliveryMoment = r.moment;
  switch (moment) {
    case "merged":
      return `saw ${pr} merged`;
    case "closed":
      return `saw ${pr} closed without merging`;
    case "checks":
      return `saw the checks on ${pr}'s merge ${r.after === "failing" ? "fail" : "pass"}`;
    case "in_this_copy":
      return `saw ${pr} in this copy`;
    case "left_this_copy":
      return `saw ${pr} leave this copy`;
    case "on_for_users":
      return r.detail.forSomeBrands ? "saw it go on for users, for brands that have it" : "saw it go on for users";
    case "off_for_users":
      return "saw it go off for users";
  }
}
