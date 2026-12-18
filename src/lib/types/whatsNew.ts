import { z } from "zod";

/**
 * What's new from pull requests (Work task 39): a product's own setting, kept on its connection
 * (`product_connections.whatsNew`). Off by default. Read leniently: a stored value this code can't
 * read counts as off, so it never breaks reading the connection.
 */

export const WHATS_NEW_LIMITS = {
  /** Repositories a product reads, at most (as Learn from repo). */
  repos: 3,
  skipLabels: 10,
  label: 50,
  heading: 60,
  branch: 100,
} as const;

/** The heading a section gets when the product sets none. */
export const DEFAULT_WHATS_NEW_HEADING = "What's new";

/** A branch name as git allows it, kept plain: no spaces, no `..`, nothing that could make a path. */
const BRANCH_RE = /^(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;

export const WhatsNewRepoSchema = z.object({
  /** GitHub's id for the repository, from the brand's GitHub App list (seenRepos). */
  id: z.number().int().positive(),
  /** owner/name, as GitHub lists it. */
  fullPath: z.string().min(3).max(512),
});
export type WhatsNewRepo = z.infer<typeof WhatsNewRepoSchema>;

export const WhatsNewSettingsSchema = z.object({
  enabled: z.boolean(),
  repos: z.array(WhatsNewRepoSchema).max(WHATS_NEW_LIMITS.repos).default([]),
  /** The branch merges are read into; null is each repository's default branch. */
  branch: z.string().regex(BRANCH_RE).nullable().default(null),
  /** Pull requests with any of these labels are left out as internal, before any AI. */
  skipLabels: z.array(z.string().min(1).max(WHATS_NEW_LIMITS.label)).max(WHATS_NEW_LIMITS.skipLabels).default([]),
  /** The section's heading; null is DEFAULT_WHATS_NEW_HEADING. */
  heading: z.string().min(1).max(WHATS_NEW_LIMITS.heading).nullable().default(null),
  updatedAt: z.string().optional(),
  /** Firebase UID of the admin who last changed it. */
  updatedBy: z.string().nullable().optional(),
});
export type WhatsNewSettings = z.infer<typeof WhatsNewSettingsSchema>;

/**
 * What a save may send (PATCH /api/admin/connections/[id], `whatsNew`): any of the fields, merged
 * over what is kept. Repositories are named by owner/name; the server finds each in the brand's
 * GitHub App list and keeps its id.
 */
export const WhatsNewInputSchema = z
  .object({
    enabled: z.boolean(),
    repos: z.array(z.string().trim().min(3).max(512)).max(WHATS_NEW_LIMITS.repos),
    branch: z.string().trim().max(WHATS_NEW_LIMITS.branch).nullable(),
    skipLabels: z.array(z.string().trim().min(1).max(WHATS_NEW_LIMITS.label)).max(WHATS_NEW_LIMITS.skipLabels),
    heading: z.string().trim().max(WHATS_NEW_LIMITS.heading).nullable(),
  })
  .partial()
  .strict();
export type WhatsNewInput = z.infer<typeof WhatsNewInputSchema>;

/** A product's setting as kept, or null when it has none or it can't be read (off). */
export function whatsNewOf(conn: { whatsNew?: unknown } | null | undefined): WhatsNewSettings | null {
  if (!conn?.whatsNew) return null;
  const parsed = WhatsNewSettingsSchema.safeParse(conn.whatsNew);
  return parsed.success ? parsed.data : null;
}

/** Whether a product has What's new on (its setting kept and on). */
export function isWhatsNewOn(conn: { whatsNew?: unknown } | null | undefined): boolean {
  return whatsNewOf(conn)?.enabled === true;
}

/** The heading a product's section gets. */
export function whatsNewHeading(settings: Pick<WhatsNewSettings, "heading"> | null | undefined): string {
  return settings?.heading?.trim() || DEFAULT_WHATS_NEW_HEADING;
}

export const isBranchName = (v: string): boolean => BRANCH_RE.test(v);

/**
 * What a merged pull request is for the people who use the product: something new (feature), something
 * better (improvement), something that works again (fix), nothing they'd notice (internal), or the
 * words don't say (unclear). Only features and improvements are written about unless a person ticks
 * one in.
 */
export const WHATS_NEW_KINDS = ["feature", "improvement", "fix", "internal", "unclear"] as const;
export type WhatsNewKind = (typeof WHATS_NEW_KINDS)[number];
