import { isClosedStatus, type ApproveReason, type PlanStep, type TypedLink, type WorkLogRowOf, type WorkStatus, type WorkWho } from "./types";
import { askBeforePush } from "./rules/words";
import { dayOf, type PlanState } from "./words";

/**
 * The build gate (K's Work slice, decision 11) and what it tells a coding agent to do next.
 * Pure: it reads only what people ticked and approved, from the task and its decision rows.
 *
 * - Only plans saved with a step count (save_plan): the Plan, then the Build plan. A plan link a
 *   person adds is a page for reference.
 * - An approval covers only the version it names: a kept version by its id, an outside page by its
 *   url and version, and for a page saved with a step only a decision made after that save. A new
 *   version moves the gate back, and so does saving a page and version again, under either step:
 *   an approval given before never counts for it.
 * - The gate is open only when Agent can build is ticked, the newest Plan's latest decision is
 *   Approve, the newest Build plan's latest decision is Approve, and that Build plan was saved
 *   after the Plan's approval.
 *
 * It opens no other gate: the agent still asks its person before it pushes, unless a rule its team
 * keeps says it needn't (WORK_RULES_ENABLED), and merges, deploys and switch flips stay with people.
 */

/** Decisions oldest first: by time, and a row that replaces another always after it. */
export function decisionOrder(a: WorkLogRowOf<"decision">, b: WorkLogRowOf<"decision">): number {
  return a.at.localeCompare(b.at) || (b.decision.replaces === a.id ? -1 : a.decision.replaces === b.id ? 1 : a.id.localeCompare(b.id));
}

/** A plan link with its approval: the newest choice on the version it names. */
export interface PlanLinkState {
  title: string;
  /** An outside page, or null for a version kept in Work. */
  url: string | null;
  /** A version kept in Work, or null for an outside page. */
  planId: string | null;
  version: string | null;
  /** The step it was saved with; null for a page a person linked for reference. */
  step: PlanStep | null;
  by: WorkWho | null;
  /** When it was saved, for a plan saved with a step. */
  at: string | null;
  asked: { at: string; by: WorkWho } | null;
  state: PlanState;
  decisionId: string | null;
  /** The newest choice: who, when and why. */
  decided: {
    option: "a" | "b" | "c";
    by: string;
    at: string;
    why: string | null;
    /** Why they approved, when they said (WORK_SIGNALS_ENABLED). */
    approveReason?: ApproveReason;
  } | null;
}

type PlanLinkOf = Extract<TypedLink, { kind: "plan" }>;

/**
 * Whether a decision row answers this plan link: a kept version by its id, an outside page by its
 * url and version. For an outside page saved with a step (save_plan), the approval must name the
 * same step when it names one, and be made at or after that save, so an agent can't reuse an
 * approval by saving the same page and version again, as the other step or after a newer version.
 */
export function answersPlanLink(d: WorkLogRowOf<"decision">, l: Pick<PlanLinkOf, "url" | "planId" | "version" | "step" | "at">): boolean {
  const p = d.decision.plan;
  if (!p) return false;
  if (l.planId) return p.planId === l.planId;
  if (p.planId !== undefined || p.url !== l.url || (p.version ?? null) !== (l.version ?? null)) return false;
  if (l.step === undefined) return true;
  if (p.step !== undefined && p.step !== l.step) return false;
  return !l.at || d.at >= l.at;
}

const STATE_OF: Record<string, PlanState> = {
  a: "approved",
  b: "change_it",
  c: "not_now",
};

/**
 * Each plan link's approval: the newest decision row with a choice for the same version. A change
 * to an outside link's url or version leaves the old rows in place, so it reads Not approved yet.
 */
export function planLinkStates(links: readonly TypedLink[], decisions: ReadonlyArray<WorkLogRowOf<"decision">>): PlanLinkState[] {
  return links
    .filter((l): l is PlanLinkOf => l.kind === "plan")
    .map((l) => {
      const rows = decisions.filter((d) => d.decision.chosen && answersPlanLink(d, l)).sort(decisionOrder);
      const newest = rows[rows.length - 1];
      const option = newest?.decision.chosen?.option;
      const decided =
        newest && option && option in STATE_OF
          ? {
              option: option as "a" | "b" | "c",
              by: newest.decision.chosen!.by,
              at: newest.at,
              why: newest.decision.why,
              ...(newest.decision.approveReason ? { approveReason: newest.decision.approveReason } : {}),
            }
          : null;
      return {
        title: l.title,
        url: l.url ?? null,
        planId: l.planId ?? null,
        version: l.version ?? null,
        step: l.step ?? null,
        by: l.by ?? null,
        at: l.at ?? null,
        asked: l.asked ?? null,
        state: decided ? STATE_OF[decided.option]! : "not_approved_yet",
        decisionId: newest?.id ?? null,
        decided,
      };
    });
}

export const GATE_STATES = [
  "plan",
  "ask_plan",
  "wait_plan",
  "change_plan",
  "stop",
  "no_repo",
  "build_plan",
  "ask_build_plan",
  "wait_build_plan",
  "change_build_plan",
  "needs_tick",
  "build",
  "in_review",
  "closed",
] as const;
export type GateState = (typeof GATE_STATES)[number];

export interface Gate {
  state: GateState;
  /** The agent may build: every condition holds. */
  open: boolean;
  /** The newest Plan and Build plan saved with a step, with their approvals. */
  plan: PlanLinkState | null;
  buildPlan: PlanLinkState | null;
  /** build_plan only: the newest Build plan was saved before the Plan's approval. */
  stale: boolean;
  /** in_review: the pull request linked last. */
  pullRequest: number | null;
}

export interface GateInput {
  status: WorkStatus;
  /** Agent can build is ticked. */
  agentCanBuild: boolean;
  /** The task's brand, or for a whole business task any brand, has a connected repo. */
  repo: boolean;
  links: readonly TypedLink[];
  decisions: ReadonlyArray<WorkLogRowOf<"decision">>;
}

/** The newest link saved with this step: the latest saved, the later on the list when two tie. */
function newestOf(states: readonly PlanLinkState[], step: PlanStep): PlanLinkState | null {
  let out: PlanLinkState | null = null;
  for (const s of states) if (s.step === step && (!out || (s.at ?? "") >= (out.at ?? ""))) out = s;
  return out;
}

/** The gate's state for a task, from what people ticked and approved. */
export function buildGate(o: GateInput): Gate {
  const states = planLinkStates(o.links, o.decisions);
  const plan = newestOf(states, "plan");
  const buildPlan = newestOf(states, "build");
  const prs = o.links.filter((l): l is Extract<TypedLink, { kind: "pull_request" }> => l.kind === "pull_request");
  const gate = (state: GateState, stale = false): Gate => ({
    state,
    open: state === "build" || state === "in_review",
    plan,
    buildPlan,
    stale,
    pullRequest: prs.length ? prs[prs.length - 1]!.number : null,
  });
  if (isClosedStatus(o.status)) return gate("closed");
  if (!plan) return gate("plan");
  if (!plan.decided) return gate(plan.asked ? "wait_plan" : "ask_plan");
  if (plan.decided.option === "b") return gate("change_plan");
  if (plan.decided.option === "c") return gate("stop");
  if (!o.repo) return gate("no_repo");
  if (!buildPlan) return gate("build_plan");
  // A Build plan written before the Plan's approval was written for another plan.
  if (!buildPlan.at || buildPlan.at <= plan.decided.at) return gate("build_plan", true);
  if (!buildPlan.decided) return gate(buildPlan.asked ? "wait_build_plan" : "ask_build_plan");
  if (buildPlan.decided.option === "b") return gate("change_build_plan");
  if (buildPlan.decided.option === "c") return gate("stop");
  if (!o.agentCanBuild) return gate("needs_tick");
  return gate(prs.length ? "in_review" : "build");
}

/** A version as the agent reads it: "v2" for a number, else as it was written. */
export function versionWords(v: string | null): string {
  if (!v) return "";
  return /^\d+$/.test(v) ? `v${v}` : v;
}

/**
 * What the gate tells the agent to do (Next for the agent), in words for any repo. `name` gives a
 * person's name by user id; `timeZone` is the task's. `merged` says the task's pull requests have
 * merged and what usually comes next, as Work learned how the team ships (WORK_SHIP_PATH_ENABLED,
 * src/lib/work/shipPath/read.ts): it names a step, and never opens the gate to one.
 */
export function nextWords(g: Gate, o: { name: (userId: string) => string; timeZone: string; merged?: { pullRequest: number | null; words: string | null } | null; rules?: boolean }): string {
  const which = g.state.endsWith("build_plan") || (g.state === "stop" && g.plan?.decided?.option === "a") ? g.buildPlan : g.plan;
  const v = versionWords(which?.version ?? null);
  const label = which === g.buildPlan ? "build plan" : "plan";
  const Label = which === g.buildPlan ? "Build plan" : "Plan";
  // Why, quoted as the person wrote it, ending the sentence with their own stop when it has one.
  const said = which?.decided?.why?.trim();
  const why = said ? `: “${said}”${/[.!?]$/.test(said) ? "" : "."}` : ".";
  const who = which?.decided ? o.name(which.decided.by) : "A person";
  switch (g.state) {
    case "plan":
      return "Write a plan, save it with save_plan (step plan), then ask_plan_approval.";
    case "ask_plan":
    case "ask_build_plan":
      return `${Label} ${v} is saved but not asked. Call ask_plan_approval${g.state === "ask_build_plan" ? " with step build" : ""}.`;
    case "wait_plan":
    case "wait_build_plan":
      return `${Label} ${v} waits for a person's OK, asked ${dayOf(which!.asked!.at, o.timeZone)}. Stop and tell them. Don't check again in a loop.`;
    case "change_plan":
    case "change_build_plan":
      return `${who} chose Change it on ${label} ${v}${why} Save a new version and ask again.`;
    case "stop":
      return `${who} chose Not now on ${label} ${v}. Stop: don't build or replan unless a person asks.`;
    case "no_repo":
      return "No agent builds this task: it has no connected repo. You can plan it, log and draft decisions.";
    case "build_plan":
      return g.stale
        ? `The plan is approved, but build plan ${versionWords(g.buildPlan?.version ?? null)} was saved before that approval. Write a new version, save it with step build, then ask.`
        : "The plan is approved. Write the build plan, save it with step build, then ask.";
    case "needs_tick":
      return "Both plans are approved, but no one has ticked Agent can build. Ask your person to tick it on the task.";
    case "build":
      return `You may build. Start a new branch from your repo's default branch and follow its own contribution guide (AGENTS.md, CONTRIBUTING.md) if it has one. ${askBeforePush(o.rules ?? false)}`;
    case "in_review":
      if (o.merged) return `${o.merged.pullRequest === null ? "The Log says this task's pull request merged." : `Pull request ${o.merged.pullRequest} is merged.`}${o.merged.words ? ` ${o.merged.words}` : ""} Log what's left.`;
      return `Pull request ${g.pullRequest} is linked. A person reviews and merges it. Log what's left.`;
    case "closed":
      return "This task is Done or Dropped.";
  }
}
