import { z } from "zod";
import { isCanonicalInstant } from "@/lib/ontology/events";
import { DaySchema, DELIVERY_MOMENTS, DeliveryDetailSchema, EntryShipSchema, OrganisationIdSchema, RegionSchema, SHIP_BY, SHIP_STEPS, WorkLogIdSchema, WorkTaskIdSchema } from "../types";

/**
 * How you ship (Work task 63, WORK_SHIP_PATH_ENABLED): what Work keeps to learn one repo's path
 * from a merge to the people who use it. `work_ship_paths` holds one document per organisation and
 * repo, in the region its tasks are kept in, written at most once a day by the run in the scheduled
 * tick (./run.ts) through src/lib/tenant/workShipPaths.ts.
 *
 * It holds the repo's name, kinds of step, branch names, the places logged steps name, check names,
 * counts and times, with the pull request numbers and the ids of the tasks and Log rows they come
 * from: never a title, a person or anyone's words. The path informs people and their coding agents.
 * It never does, approves or holds up a step.
 */

export const SHIP_LIMITS = {
  /** Days of the Log a run reads, at most: the first one learns from a month of work. */
  days: 30,
  /** Delivered tasks a path is worked out from: the ones that moved last. */
  tasks: 20,
  /** Tasks with no merge yet, kept so a step logged before the merge isn't lost. */
  waiting: 10,
  /** Steps one task keeps: up to 10 pull requests, each opened, merged, here and promoted, and its logged ones. */
  facts: 60,
  /** A step shows once this many tasks took it, and a promotion once there were this many of them, so one odd day never becomes the way a team ships. */
  minTasks: 2,
  /** Steps a path shows, at most. */
  steps: 12,
  /** Branches a promotion's step says it carries, at most. */
  heads: 3,
  /** A branch's or a check's name, as src/lib/integrations/githubDelivery.ts cuts them. */
  name: 100,
  /** Branches whose check names are read. */
  branches: 3,
  /** Check names kept for a branch: the ones seen on its newest merges and on no other branch's. */
  checks: 5,
  /** A repo's full name. */
  repo: 200,
  /** Repos the card on the Log shows, and repos whoami gives an agent. */
  cardRepos: 5,
  whoamiRepos: 3,
} as const;

/** Where a step was read: the task's own delivery line, GitHub's merged pull requests, or a Log entry's step. */
export const SHIP_FROM = ["delivery", "github", "log"] as const;
export type ShipFrom = (typeof SHIP_FROM)[number];

const Canonical = z.string().refine(isCanonicalInstant, { message: "not a canonical instant (toISOString)" });
const Name = z
  .string()
  .min(1)
  .max(SHIP_LIMITS.name)
  .refine((s) => !/[\r\n]/.test(s), { message: "one line" });
const PullNumber = z.number().int().min(1).max(2_147_483_647);

/** One step a task took. */
export const ShipFactSchema = z.object({
  kind: z.enum(SHIP_STEPS),
  /** The branch a merge or a promotion went into, or the place a logged step names. */
  where: Name.nullable(),
  /** The branch a promotion carried on. */
  head: Name.nullable(),
  /** When it was, or null when nothing says: a first reading shows that it happened, never when. */
  at: Canonical.nullable(),
  /** Who took it, when something said. */
  by: z.enum(SHIP_BY).nullable(),
  from: z.enum(SHIP_FROM),
  /** Read on this copy of YouGrow: its code here, or its switches on for users. */
  here: z.literal(true).optional(),
  /** The pull request it is about: the task's own, or the promotion's. */
  pr: PullNumber.optional(),
  /** The Log row a logged step is from, so a day read twice keeps it once. */
  row: WorkLogIdSchema.optional(),
});
export type ShipFact = z.infer<typeof ShipFactSchema>;

/** One task's steps in this repo. */
export const ShipTaskSchema = z.object({
  id: WorkTaskIdSchema,
  /** When it last moved: a path keeps the tasks that moved last. */
  movedAt: Canonical,
  /** Whether it names a feature switch: one that names none never waits for one. */
  switches: z.boolean(),
  facts: z.array(ShipFactSchema).max(SHIP_LIMITS.facts),
});
export type ShipTask = z.infer<typeof ShipTaskSchema>;

/** Who usually takes a step, or null when nothing says. */
const ShipWhoSchema = z.enum(SHIP_BY).nullable();

/** One step of the path, as people and agents read it. */
export const ShipPathStepSchema = z.object({
  kind: z.enum(SHIP_STEPS),
  where: Name.nullable(),
  /** The branches a promotion carries on, the most usual first: each that at least 2 of its tasks came from. */
  heads: z.array(Name).max(SHIP_LIMITS.heads),
  /** This copy of YouGrow's own step, which Work reads by itself. */
  here: z.boolean(),
  /** How many tasks took it, of the ones that got far enough to. */
  seen: z.number().int().min(1).max(SHIP_LIMITS.tasks),
  of: z.number().int().min(1).max(SHIP_LIMITS.tasks),
  who: ShipWhoSchema,
  /** The middle wait in hours since the step before it on the same task, over the tasks with both times. */
  waitHours: z.number().min(0).nullable(),
  /** Checks seen on the newest merges into its branch and on no other branch's. */
  checks: z.array(Name).max(SHIP_LIMITS.checks),
});
export type ShipPathStep = z.infer<typeof ShipPathStepSchema>;

export const ShipPathSchema = z.object({
  steps: z.array(ShipPathStepSchema).min(1).max(SHIP_LIMITS.steps),
  /** The delivered tasks it was worked out from. */
  tasks: z.number().int().min(SHIP_LIMITS.minTasks).max(SHIP_LIMITS.tasks),
  /**
   * The middle time from a task's last merge to its end, over the tasks that got there: the people
   * who use it (`branch` null), or the last branch it is carried to when that is all Work can see.
   */
  toEnd: z.object({ hours: z.number().min(0), tasks: z.number().int().min(1), branch: Name.nullable() }).nullable(),
});
export type ShipPath = z.infer<typeof ShipPathSchema>;

/**
 * Why the repo's pull requests weren't read: this copy doesn't follow pull requests (off), the
 * brand's GitHub connection can't (the delivery line's own reasons), or GitHub's answer that day.
 */
export const SHIP_GITHUB_WHY = ["off", "gitlab", "no_app", "classic", "not_installed", "app_missing", "permission", "not_found", "slow_down", "deadline", "error"] as const;
export type ShipGithubWhy = (typeof SHIP_GITHUB_WHY)[number];

/** The checks that ran on the newest merges into one branch and on no other branch's. */
export const ShipBranchChecksSchema = z.object({ branch: Name, names: z.array(Name).max(SHIP_LIMITS.checks) });
export type ShipBranchChecks = z.infer<typeof ShipBranchChecksSchema>;

export const ShipPathDocSchema = z.object({
  organisationId: OrganisationIdSchema,
  region: RegionSchema,
  provider: z.enum(["github", "gitlab"]),
  /** The repo's full name, as its newest pull request link wrote it. */
  repo: z.string().min(3).max(SHIP_LIMITS.repo),
  tasks: z.array(ShipTaskSchema).max(SHIP_LIMITS.tasks + SHIP_LIMITS.waiting),
  checks: z.array(ShipBranchChecksSchema).max(SHIP_LIMITS.branches),
  /** The path as last worked out, or null while no step was taken by 2 tasks. */
  path: ShipPathSchema.nullable(),
  /** When the path was last worked out. */
  pathAt: Canonical.nullable(),
  /** The last day of the Log it holds. */
  foldedDay: DaySchema,
  github: z.object({
    /** When GitHub last answered with its pull requests. */
    readAt: Canonical.nullable(),
    /** How far back they say what went on, or null for all of the repo's: whether an older merge was promoted isn't known. */
    from: Canonical.nullable(),
    /** Why the last try didn't read it, and when; null once it did. */
    why: z.enum(SHIP_GITHUB_WHY).nullable(),
    triedAt: Canonical.nullable(),
  }),
  updatedAt: Canonical,
});
export type ShipPathDoc = z.infer<typeof ShipPathDocSchema>;

/** The run's bookmark in the control plane (`loop_lane/ship_path`, src/lib/tenant/loopLane.ts): the last day of the Log each region's paths hold. */
export const ShipLaneDocSchema = z.object({ days: z.partialRecord(RegionSchema, DaySchema).default({}) });
export type ShipLaneDoc = z.infer<typeof ShipLaneDocSchema>;

const ShipRowBase = { id: WorkLogIdSchema, organisationId: OrganisationIdSchema, taskId: WorkTaskIdSchema, at: Canonical };
/**
 * A Log row as the daily run reads it (pageWorkLogSteps, src/lib/tenant/work.ts): an entry that
 * says the step its task took, or a move on a task's delivery line. Never a note, a link or a title.
 */
export const ShipRowSchema = z.discriminatedUnion("kind", [
  z.object({ ...ShipRowBase, kind: z.literal("entry"), ship: EntryShipSchema }),
  z.object({ ...ShipRowBase, kind: z.literal("delivery"), moment: z.enum(DELIVERY_MOMENTS), detail: DeliveryDetailSchema }),
]);
export type ShipRow = z.infer<typeof ShipRowSchema>;

/** A repo as a path names it. */
export interface ShipRepo {
  provider: "github" | "gitlab";
  repo: string;
}

/** A repo's key: names on both hosts are the same whatever their case. */
export const shipRepoKey = (r: ShipRepo): string => `${r.provider}:${r.repo.trim().toLowerCase()}`;
