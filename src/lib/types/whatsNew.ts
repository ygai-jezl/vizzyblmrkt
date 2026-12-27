import { z } from "zod";
import type { LoopStamp, Made } from "./loopStamp";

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
 * one in, or what was learned from the team's ticks goes the other way.
 */
export const WHATS_NEW_KINDS = ["feature", "improvement", "fix", "internal", "unclear"] as const;
export type WhatsNewKind = (typeof WHATS_NEW_KINDS)[number];

/** How many drafts a product keeps: the newest, about six months of weekly ones. */
export const MAX_WHATS_NEW_DRAFTS = 26;
/** Drafts a product may make in a day. */
export const WHATS_NEW_DRAFTS_A_DAY = 10;

/** Who sorted a pull request: the pre-sort's fixed rules, the model, or a person. */
export type WhatsNewSortedBy = "code" | "ai" | "person";

/**
 * One pull request on a draft. Its full description and file names are never kept: only its title,
 * labels, link, what it was sorted as and why, and at most 240 cleaned characters that back it.
 */
export interface WhatsNewDraftPull {
  /** `owner/name#number`: what a person's tick names, the same across drafts. */
  key: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  labels: string[];
  kind: WhatsNewKind;
  /** It says it ships turned off. */
  off: boolean;
  sortedBy: WhatsNewSortedBy;
  /** A code for why code sorted it (the pre-sort's, or the analysis's), or why it's in or out where its kind doesn't say, else null. */
  reason: string | null;
  why: string;
  evidence: string;
  /** In the section: by default (a feature or improvement that isn't off, or what was learned) or by a person's tick. */
  written: boolean;
  /** A person's tick: in, out, or null for the default. */
  ticked: "in" | "out" | null;
  /**
   * Whether it would have been written about with no tick and no kind of a person's
   * (PICKS_KEPT_ENABLED, Work task 54): what their choice is read against. Once they choose, it stays
   * what it was on the draft they chose on. Left out with the switch off, on older drafts, where
   * nothing sorted it or only a person's ask had it read, as there was no default to choose over, and
   * where their choice can't be read against one (defaultsChosenOver in src/lib/whatsNew/draft.ts).
   */
  byDefault?: boolean;
  /**
   * With no `byDefault` to read their tick against, whether it still goes against what this draft's
   * own sorting would do: it teaches nothing, and counts as a change when the draft is approved.
   */
  overruled?: boolean;
}

export type WhatsNewCheck = "passed" | "rewritten" | "flagged" | "unchecked";

export interface WhatsNewDraftLine {
  id: string;
  /** The keys of the pull requests it comes from. */
  pulls: string[];
  title: string;
  text: string;
  check: WhatsNewCheck;
  problems: string[];
  note: string;
  /** The first words, when the meaning check's rewrite replaced them. */
  original?: { title: string; text: string } | null;
  /** A person changed it after the AI wrote it. */
  edited?: boolean;
}

export type WhatsNewDraftStatus = "draft" | "approved" | "declined";

/** What a draft's read left out, so the card can say so. */
export interface WhatsNewDraftLeft {
  /** Repositories read in part or not at all, with why. */
  repos: Array<{ repo: string; cut: string }>;
  /** Pull requests sorted without their file names. */
  filesLeft: number;
  /** Pull requests past the model's limit, left for a person to sort. */
  notAnalysed: number;
  /** The model couldn't sort them. */
  notSorted: boolean;
  /** The model couldn't write the lines. */
  notWritten: boolean;
  /** Lines dropped for naming no pull request. */
  uncited: number;
}

/** One What's new draft for one product (regional `whats_new_drafts`). */
export interface WhatsNewDraft {
  id: string;
  tenantId: string;
  connectionId: string;
  status: WhatsNewDraftStatus;
  window: { from: string; to: string };
  repos: string[];
  pulls: WhatsNewDraftPull[];
  /** The keys of pull requests that make one change together, each group a map: Firestore keeps no array straight inside an array. */
  groups: Array<{ keys: string[] }>;
  /** The lines as the AI left them, kept for learning from a person's changes later. */
  ai: WhatsNewDraftLine[];
  lines: WhatsNewDraftLine[];
  heading: string;
  /** The section as Markdown: what Copy, Add to a newsletter and the journey block use. */
  markdown: string;
  left: WhatsNewDraftLeft;
  /** The prompts and model that made it, or null when no model wrote anything. */
  made: { promptIds: string[]; model: string } | null;
  /**
   * The learning loops' stamp of the lines (Work task 55): which version of what was learned wrote
   * them, and on which side of the 1 in 20 held back, or why it has none. Approving counts it once,
   * kept or edited. Left out on drafts made before it was kept, and when no model wrote anything.
   */
  stamp?: Made | null;
  /**
   * The same for which pull requests it writes about (Work task 54): the version of what was
   * learned from the team's ticks that the sorter followed, if any. Approving counts it once, kept
   * when no tick changed the choice. Kept with PICKS_KEPT_ENABLED and LOOPS_ENABLED on.
   */
  pullsStamp?: LoopStamp | null;
  createdAt: string;
  /** A user id, or "vizzy". */
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  declinedAt?: string | null;
  declinedBy?: string | null;
}
