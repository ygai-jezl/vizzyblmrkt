import { z } from "zod";

/**
 * What this copy of YouGrow knows about itself for Work's delivery line (ADR-0038): one document
 * per backend in the control plane, `delivery_copy/{K_SERVICE | "local"}` (src/lib/tenant/
 * deliveryCopy.ts), written only by the delivery lane through src/lib/work/delivery/copy.ts. No
 * people, no brands and no words: a commit, a repo, a branch, switch names with on or off, and the
 * lane's own cursors. Pure: shapes only.
 *
 * A new commit or switch value counts once two lane runs see it (`pending` holds the first), so a
 * rollout's old and new instances can't flip it back and forth; `since` is the first of the two. A
 * switch's value is on, off, or not here (`on: null`) when the build doesn't list it, so a switch a
 * build adds or drops counts on two readings too, with the commit it comes with. The first values
 * the copy ever reads are a baseline, with `since` null, and so are the values the lane's first run
 * after a gap of more than a day reads (`resumedAt`).
 */

/** Switch readings the copy keeps, at most: only names that tasks ask about, listed by the build or not. */
export const MAX_COPY_SWITCHES = 200;
/** A switch name no task has asked about for longer than this is no longer kept. */
export const COPY_SWITCH_KEEP_MS = 30 * 24 * 60 * 60_000;

const At = z.string().max(40);
const Sha = z.string().regex(/^[0-9a-f]{40}$/);
const Repo = z.string().max(140);
const Branch = z.string().max(200);
export const COPY_FROM = ["file", "git", "none"] as const;

export const CopySwitchSchema = z.object({
  /** On or off, or null when the build doesn't list it (not here). */
  on: z.boolean().nullable(),
  since: At.nullable().default(null),
  pending: z.object({ on: z.boolean().nullable(), firstSeenAt: At }).optional(),
  /** When a task the lane read last asked about it: kept 30 days from then. */
  askedAt: At.optional(),
});
export type CopySwitch = z.infer<typeof CopySwitchSchema>;

export const SeedCursorSchema = z.object({
  /** The last task id the seed pass read in this region, in document id order; null starts again. */
  after: z.string().max(200).nullable().default(null),
  doneAt: At.nullable().default(null),
});
export type SeedCursor = z.infer<typeof SeedCursorSchema>;

export const DeliveryCopySchema = z.object({
  commit: Sha.nullable().default(null),
  repo: Repo.nullable().default(null),
  provider: z.literal("github").default("github"),
  branch: Branch.nullable().default(null),
  from: z.enum(COPY_FROM).default("none"),
  /** When the commit counted (the first of its two readings); null for the baseline. */
  since: At.nullable().default(null),
  /** The last lane run that read the commit. */
  seenAt: At.nullable().default(null),
  /** A different commit seen once, waiting for a second reading. */
  pending: z
    .object({ commit: Sha.nullable(), repo: Repo.nullable(), branch: Branch.nullable(), firstSeenAt: At })
    .nullable()
    .default(null),
  /** Whether GitHub knows the commit (a compare answered); null until one does. */
  knownToGitHub: z.boolean().nullable().default(null),
  /** Whether this copy's GitHub App asks for the delivery reads, and when that was read. */
  appReads: z.object({ ok: z.boolean(), at: At }).nullable().default(null),
  switches: z
    .record(z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/), CopySwitchSchema)
    .default({})
    .refine((s) => Object.keys(s).length <= MAX_COPY_SWITCHES, `the copy keeps at most ${MAX_COPY_SWITCHES} switch readings`),
  /** The seed pass's cursor per region. */
  seed: z.object({ us: SeedCursorSchema.optional(), eu: SeedCursorSchema.optional(), asia: SeedCursorSchema.optional() }).default({}),
  laneRanAt: At.nullable().default(null),
  /**
   * The lane's first run after it last stopped for more than a day (the switch off, or the lane
   * down): a pull request not seen whole since then is read as a baseline, so what changed
   * meanwhile writes no row.
   */
  resumedAt: At.nullable().default(null),
  updatedAt: At.nullable().default(null),
});
export type DeliveryCopy = z.infer<typeof DeliveryCopySchema>;
