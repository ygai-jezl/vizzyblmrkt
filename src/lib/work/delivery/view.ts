import {
  typedLinkKey,
  type DeliveryReadWhy,
  type DeliveryStep,
  type TypedLink,
  type WorkTask,
} from "../types";

/**
 * What every Work view says about a task's delivery line (ADR-0038), built from the stored task
 * while WORK_DELIVERY_ENABLED is on. Pure, and the one shape that leaves the server: the stored
 * `delivery` map never does (taskForViewer drops it). It carries each pull request's number, repo,
 * step, state, check counts and title, and why the line waits; never an ETag, a commit id or a read
 * time beyond when it was last checked. The GitHub account a failed read names is for owners and
 * admins only.
 */

/** Where one pull request's code is: whether this copy runs its merge commit, and why it can't say. */
export interface DeliveryHereSummary {
  state: "unknown" | "not_yet" | "here" | "left";
  since: string | null;
  why: "commit_unknown" | "commit_not_on_github" | "no_own_repo" | "compare_off" | null;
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
