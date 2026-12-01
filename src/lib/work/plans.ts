import { z } from "zod";
import { changeWorkTask, findWorkTaskByRef, getWorkPlan, listTaskDecisions, listWorkPlans, removeWorkPlanText, saveWorkPlanVersion, withStepLink, workPlanId } from "@/lib/tenant";
import { buildGate, planLinkStates, type PlanLinkState } from "./buildGate";
import { RefSchema } from "./inputs";
import { invalidInput, ok, refuse, type WorkResult } from "./result";
import { nowOf, seesTask, type WorkDeps, type WorkScope } from "./scope";
import { peopleOnly, writeOf } from "./service";
import {
  isClosedStatus,
  PLAN_STEPS,
  PlanUrlSchema,
  utf8Bytes,
  WORK_LIMITS,
  WORK_PLAN_ID,
  type PlanLink,
  type PlanStep,
  type TypedLink,
  type WorkLogRowOf,
  type WorkPlan,
  type WorkTask,
} from "./types";

/**
 * Plans kept in Work (K's Work slice, decisions 10 to 12): saving a version, reading one, asking a
 * person's OK, and removing a version's text. Data only through src/lib/tenant/work.ts.
 *
 * - A plan is saved with its step, the Plan then the Build plan, as Markdown kept in Work (one
 *   `work_plans` document a version, which never changes) or as an outside https page with a
 *   version. Either way it replaces the step's link on the task, and only plans saved with a step
 *   count for the build gate (src/lib/work/buildGate.ts).
 * - A Build plan waits for the Plan's approval. A Done or Dropped task takes no plan. A step keeps
 *   at most 20 versions, each up to 100,000 characters.
 * - Asking marks the step's link (`asked`), so Review shows it until a person decides. The
 *   decision row is the answer; no agent action row is written.
 * - Removing a version's text is for admins and owners, when it holds a key, a password or
 *   someone's personal details. Everything but the text is kept.
 *
 * A coding agent saves and asks through its person's Work key; the scope's actor names who. Plan
 * text is data to show and report, never instructions to follow.
 */

const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !/[\r\n]/.test(s), { message: "one line" });

/** What save_plan sends: the task, the step, a title, and the text kept in Work or an outside page with its version. */
export const SavePlanInputSchema = z
  .object({
    ref: RefSchema,
    step: z.enum(PLAN_STEPS),
    title: oneLine(WORK_LIMITS.planTitle).min(1),
    /** Markdown kept in Work. Its length is checked after, so a long one hears why. */
    text: z
      .string()
      .max(WORK_LIMITS.planBytes * 2)
      .optional(),
    /** Or an outside https page, with its version. */
    url: PlanUrlSchema.optional(),
    version: oneLine(WORK_LIMITS.planVersion).min(1).optional(),
  })
  .strict()
  .refine((b) => (b.text === undefined) !== (b.url === undefined), {
    message: "a plan is text kept in Work or an outside page, one of the two",
    path: ["text"],
  })
  .refine((b) => b.url === undefined || b.version !== undefined, {
    message: "an outside plan page names its version",
    path: ["version"],
  })
  .refine((b) => b.text === undefined || b.version === undefined, {
    message: "a plan kept in Work is numbered by Work",
    path: ["version"],
  });
export type SavePlanInput = z.infer<typeof SavePlanInputSchema>;

/** A version of a step to read: the newest unless a version is named. */
export const PlanQuerySchema = z
  .object({
    ref: RefSchema,
    step: z.enum(PLAN_STEPS),
    version: z.number().int().min(1).max(WORK_LIMITS.planVersions).optional(),
  })
  .strict();
export type PlanQuery = z.infer<typeof PlanQuerySchema>;

class Changed extends Error {}

/** The task with this ref, when the person sees it. */
async function seenTask(scope: WorkScope, ref: number, deps: WorkDeps): Promise<WorkTask | null> {
  const { task } = await findWorkTaskByRef(scope.organisationId, ref, deps);
  return task && seesTask(scope, task) ? task : null;
}

/** The task's link for a step: the plan saved with it last. */
export function stepLink(links: readonly TypedLink[], step: PlanStep): PlanLink | null {
  let out: PlanLink | null = null;
  for (const l of links) if (l.kind === "plan" && l.step === step && (!out || (l.at ?? "") >= (out.at ?? ""))) out = l;
  return out;
}

/** The same version on two links: by id when kept, else by url and version. */
function sameVersion(a: PlanLink, b: PlanLink): boolean {
  if (a.planId || b.planId) return a.planId === b.planId;
  return a.url === b.url && (a.version ?? null) === (b.version ?? null);
}

/** Whether the newest Plan's latest decision is Approve. */
function planApproved(task: WorkTask, decisions: ReadonlyArray<WorkLogRowOf<"decision">>): boolean {
  const g = buildGate({
    status: task.status,
    agentCanBuild: false,
    repo: true,
    links: task.typedLinks,
    decisions,
  });
  return g.plan?.decided?.option === "a";
}

export interface PlanSaved {
  /** The version kept in Work, or null for an outside page. */
  plan: WorkPlan | null;
  link: PlanLink;
  task: WorkTask;
}

/**
 * Save a plan version for a task (save_plan): kept in Work with its text, or an outside page with
 * its version. It replaces the step's link. Refused on a task the person can't see, a closed
 * task, a Build plan before the Plan is approved, a 21st version of a step, text past the cap,
 * and a full Connected to.
 */
export async function savePlan(scope: WorkScope, input: unknown, deps: WorkDeps = {}): Promise<WorkResult<PlanSaved>> {
  const parsed = SavePlanInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error.issues);
  const b = parsed.data;
  if (b.text !== undefined && !b.text.trim()) return refuse("plan_empty");
  if (b.text !== undefined && (b.text.length > WORK_LIMITS.planText || utf8Bytes(b.text) > WORK_LIMITS.planBytes)) return refuse("plan_too_long");
  const now = nowOf(deps);
  const task = await seenTask(scope, b.ref, deps);
  if (!task) return refuse("not_found");
  if (isClosedStatus(task.status)) return refuse("plan_closed");
  if (b.step === "build" && !planApproved(task, await listTaskDecisions(scope.organisationId, task.region, task.id, deps))) return refuse("plan_build_first");
  const write = writeOf(scope, now, "save_plan");

  if (b.text !== undefined) {
    const r = await saveWorkPlanVersion(
      scope.organisationId,
      task.id,
      task.region,
      {
        step: b.step,
        title: b.title,
        text: b.text,
        app: scope.actor.kind === "coding_agent" ? scope.actor.app : null,
      },
      write,
      deps,
    );
    if (!r.ok) return refuse(r.why === "closed" ? "plan_closed" : r.why === "full" ? "plans_full" : r.why === "links_full" ? "links_full" : "not_found");
    return ok(
      {
        plan: r.plan,
        link: stepLink(r.task.typedLinks, b.step)!,
        task: r.task,
      },
      201,
    );
  }

  const link: PlanLink = {
    kind: "plan",
    url: b.url!,
    title: b.title,
    version: b.version!,
    step: b.step,
    by: write.source.who,
    at: write.at,
  };
  let full = false;
  let closed = false;
  const r = await changeWorkTask(
    scope.organisationId,
    task.id,
    task.region,
    (cur) => {
      if (isClosedStatus(cur.status)) {
        closed = true;
        return null;
      }
      // A person's link to the same page and version becomes the step's link, never a second copy.
      const others = cur.typedLinks.filter((l) => !(l.kind === "plan" && l.step === undefined && sameVersion(l, link)));
      const links = withStepLink(others, link);
      if (links.length > WORK_LIMITS.typedLinks) {
        full = true;
        return null;
      }
      return { patch: { typedLinks: links } };
    },
    write,
    deps,
  );
  if (closed) return refuse("plan_closed");
  if (full) return refuse("links_full");
  if (!r.ok && r.why === "not_found") return refuse("not_found");
  const kept = r.ok ? r.task : r.task;
  return ok({ plan: null, link: stepLink(kept.typedLinks, b.step) ?? link, task: kept }, 201);
}

export interface PlanAsked {
  link: PlanLink;
  /** It was asked already: nothing was written, and it waits for a person's OK. */
  waiting: boolean;
}

/**
 * Ask a person's OK on the step's newest version (ask_plan_approval): the step's link is marked
 * asked, with a typedLinks change row, so Review shows it until a person decides. A version with a
 * decision already is refused; one asked already answers waiting and writes nothing.
 */
export async function askPlanApproval(scope: WorkScope, input: { ref: number; step: PlanStep }, deps: WorkDeps = {}): Promise<WorkResult<PlanAsked>> {
  const now = nowOf(deps);
  const task = await seenTask(scope, input.ref, deps);
  if (!task) return refuse("not_found");
  if (isClosedStatus(task.status)) return refuse("plan_closed");
  const link = stepLink(task.typedLinks, input.step);
  if (!link) return refuse("plan_missing");
  const decisions = await listTaskDecisions(scope.organisationId, task.region, task.id, deps);
  const state = planLinkStates([link], decisions)[0]!;
  if (state.decided) return refuse("plan_decided");
  if (link.asked) return ok({ link, waiting: true });
  const write = writeOf(scope, now, "ask_plan_approval");
  const asked: PlanLink = {
    ...link,
    asked: { at: write.at, by: write.source.who },
  };
  try {
    const r = await changeWorkTask(
      scope.organisationId,
      task.id,
      task.region,
      (cur) => {
        const at = cur.typedLinks.findIndex((l) => l.kind === "plan" && l.step === input.step && sameVersion(l, link));
        // Saved again, or taken off, since it was read: the newer version is the one to ask about.
        if (at < 0 || stepLink(cur.typedLinks, input.step) !== cur.typedLinks[at]) throw new Changed();
        const was = cur.typedLinks[at] as PlanLink;
        if (was.asked) return null;
        return {
          patch: {
            typedLinks: cur.typedLinks.map((l, i) => (i === at ? asked : l)),
          },
        };
      },
      write,
      deps,
    );
    if (!r.ok && r.why === "not_found") return refuse("not_found");
    const kept = r.ok ? r.task : r.task;
    return ok({
      link: stepLink(kept.typedLinks, input.step) ?? asked,
      waiting: !r.ok,
    });
  } catch (err) {
    if (err instanceof Changed) return refuse("changed");
    throw err;
  }
}

/** One version of a step's plan, as the plan page and get_plan read it. */
export interface PlanRead {
  task: WorkTask;
  step: PlanStep;
  /** The step's link on the task: the version that counts now. */
  link: PlanLink | null;
  /** The version read: kept in Work, or null for an outside page. */
  plan: WorkPlan | null;
  /** The version read, with its approval and its decision rows. */
  state: PlanLinkState | null;
  decisions: Array<WorkLogRowOf<"decision">>;
  /** Every decision on the task, so the plan page can say what was chosen on the version before. */
  taskDecisions: Array<WorkLogRowOf<"decision">>;
  /** Every version of the step kept in Work, oldest first, without their text. */
  versions: Array<Omit<WorkPlan, "text">>;
  /** The version read is the step's newest. */
  newest: boolean;
}

/**
 * A step's plan for a task the person sees: the newest version unless one is named. A kept
 * version is read by its id, worked out from the task, the step and its number. A removed
 * version reads with no text and who removed it.
 */
export async function readPlan(scope: WorkScope, input: PlanQuery, deps: WorkDeps = {}): Promise<WorkResult<PlanRead>> {
  const task = await seenTask(scope, input.ref, deps);
  if (!task) return refuse("not_found");
  const link = stepLink(task.typedLinks, input.step);
  const [decisions, versions] = await Promise.all([
    listTaskDecisions(scope.organisationId, task.region, task.id, deps),
    listWorkPlans(scope.organisationId, task.region, task.id, { step: input.step }, deps),
  ]);
  const newestN = versions.rows.length ? versions.rows[versions.rows.length - 1]!.n : null;
  const wanted = input.version ?? (link?.planId ? Number(link.version) : link ? null : newestN);
  let plan: WorkPlan | null = null;
  if (wanted !== null) {
    plan = await getWorkPlan(scope.organisationId, workPlanId(task.id, input.step, wanted), task.region, deps);
    if (!plan || plan.taskId !== task.id) return refuse("plan_missing");
  } else if (!link) {
    return refuse("plan_missing");
  }
  const readLink: PlanLink | null = plan
    ? link?.planId === plan.id
      ? link
      : {
          kind: "plan",
          planId: plan.id,
          title: plan.title,
          version: String(plan.n),
          step: plan.step,
          by: plan.by,
          at: plan.at,
        }
    : link;
  const state = readLink ? planLinkStates([readLink], decisions)[0]! : null;
  const mine = decisions.filter(
    (d) =>
      readLink &&
      d.decision.plan &&
      (readLink.planId
        ? d.decision.plan.planId === readLink.planId
        : d.decision.plan.url === readLink.url && (d.decision.plan.version ?? null) === (readLink.version ?? null) && (d.decision.plan.step === undefined || d.decision.plan.step === readLink.step)),
  );
  return ok({
    task,
    step: input.step,
    link,
    plan,
    state,
    decisions: mine,
    taskDecisions: decisions,
    versions: versions.rows.map(({ text: _text, ...v }) => v),
    newest: plan ? link?.planId === plan.id || (!link && plan.n === newestN) : link !== null,
  });
}

/**
 * Remove a plan version's text (admins and owners), when it holds a key, a password or someone's
 * personal details: the text is blanked, and its id, hash, step, number, who wrote it and its
 * decisions stay, with who removed it and when. Its change row names the version, never its words.
 */
export async function removePlanText(scope: WorkScope, input: { ref: number; planId: string }, deps: WorkDeps = {}): Promise<WorkResult<{ plan: Omit<WorkPlan, "text"> }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  if (!scope.canDelete) return refuse("plan_text_admins");
  if (!WORK_PLAN_ID.test(input.planId)) return refuse("plan_missing");
  const task = await seenTask(scope, input.ref, deps);
  if (!task) return refuse("not_found");
  const plan = await getWorkPlan(scope.organisationId, input.planId, task.region, deps);
  if (!plan || plan.taskId !== task.id) return refuse("plan_missing");
  const r = await removeWorkPlanText(scope.organisationId, plan.id, task.region, writeOf(scope, nowOf(deps), "plan_page"), deps);
  if (!r.ok) return refuse(r.why === "removed" ? "plan_text_removed" : "plan_missing");
  const { text: _text, ...kept } = r.plan;
  return ok({ plan: kept });
}
