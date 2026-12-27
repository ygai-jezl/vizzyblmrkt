import { z } from "zod";
import { isCanonicalInstant, jsonBytes } from "@/lib/ontology/events";
import { AgentActionIdSchema, DECLINE_WHY, SIGNAL_REF } from "@/lib/types/agentAction";
import { ISO_WEEK_RE } from "@/lib/types/loopDay";
import { HASH_RE, NAME_RE } from "@/lib/types/vizzyTrace";
import { LOOP_RULES } from "../registry";
import type { RetroCardFacts } from "./task";

/**
 * The weekly retro's shapes (learning loops step 6, LOOPS_RETRO_ENABLED). Once a week the loops lane
 * reads this copy's counts across brands, the home organisation's Work and its delivery line, the
 * learning registry, the pull requests merged into this copy's repo and how the team took earlier
 * suggestions; it writes one entry into the home organisation's Work › Log and suggests up to 3
 * tasks in Review. Everything here is for the people LOOPS_OPERATOR_EMAILS names only.
 *
 * - RetroEntrySchema: the `retro` body of a `work_log` row of kind `retro` (src/lib/work/types.ts),
 *   one row per home organisation and ISO week, written only through appendRetroRow in
 *   src/lib/tenant/work.ts. The Log's year long reads leave the body out, so a row may come back
 *   with no `retro` at all.
 * - RetroProposalSchema: `proposal.retro` on a retro suggestion (`work_task.retro`), beside the
 *   task it would make.
 * - RetroLaneDocSchema: the `retro` document in `loop_lane` (src/lib/tenant/loopLane.ts), under
 *   its one map `d`: where the retro writes, its picks in flight and its tries.
 *
 * The privacy rules the shapes carry (decisions 9 and 10 of the plan):
 * - nothing stored holds a count of organisations across brands under 10: counts from a cell under
 *   LOOP_RULES.cellOrgs organisations are kept as "fewer_than_10", and a rest keeps the cells it
 *   began at (ids only, no value) and reads them again;
 * - no names: people and Work keys are kept as ids (`who`) and named when read, so a person who
 *   leaves shows as Former team member;
 * - from the repo, pull request numbers, the branch and the names of checks that failed, never
 *   titles, descriptions, authors, file paths, commit ids or code.
 *
 * Pure: zod and plain data, so screens can use it in the browser. It imports nothing from
 * src/lib/work (whose log row holds this body) and nothing from src/lib/tenant; the one type it
 * takes from task.ts (a card's facts) is erased when built.
 */

// --- Signals and families ----------------------------------------------------------------------

/**
 * The families a card can come from, in the order the retro picks them: a person's Work first,
 * then Vizzy (its slot is held for 6b, which adds its signal), then learning, then the repo, then
 * the registry. At most 1 card per family a week.
 */
export const RETRO_FAMILIES = ["work", "vizzy", "learning", "repo", "registry"] as const;
export type RetroFamily = (typeof RETRO_FAMILIES)[number];

/** What a card asks for: a fault to fix, or something working to take further. */
export const RETRO_INTENTS = ["fix", "enhance"] as const;
export type RetroIntent = (typeof RETRO_INTENTS)[number];

/**
 * The signals that can become a card in step 6, each with its family and intent (section 6 of the
 * plan). A new one is a code change with a test, never a setting. `vizzy_failing` comes with 6b,
 * and `gaps_due` stays a line until a read gives file paths with no code (6c).
 */
export const RETRO_CARD_SIGNALS = {
  read_worse: { family: "work", intent: "enhance" },
  held_off: { family: "work", intent: "enhance" },
  plan_stall: { family: "learning", intent: "fix" },
  learner_failing: { family: "learning", intent: "fix" },
  stamps_lost: { family: "learning", intent: "fix" },
  lane_behind: { family: "learning", intent: "fix" },
  checks_failing: { family: "repo", intent: "fix" },
} as const satisfies Record<string, { family: RetroFamily; intent: RetroIntent }>;
export type RetroCardSignal = keyof typeof RETRO_CARD_SIGNALS;

/** The card signals in the order they are picked within a family: a person's Worse read before a task held off, and so on. */
export const RETRO_CARD_ORDER = Object.keys(RETRO_CARD_SIGNALS) as RetroCardSignal[];

/** A fix this soon after a feature merged on the same task is listed. */
export const FIX_AFTER_DAYS = 3;
/** A coding agent's drafted decision waiting longer than this is listed; it is set aside after 7. */
export const DRAFT_WAIT_DAYS = 3;

/**
 * Lines the entry only lists, never a card, each with its family. Words are worked out once, when
 * the entry is written, with every count across brands under 10 organisations floored.
 */
export const RETRO_LINE_SIGNALS = {
  /** A measure read Better this week. */
  win: "work",
  /** The week's reads by kind. */
  reads: "work",
  /** Checks still unread more than 7 days after they came due. */
  checks_unread: "work",
  /** Decisions where the recommended pick was overruled, by who recommended. */
  decision_overruled: "work",
  /** Plans sent back with Change it. */
  plan_sent_back: "work",
  /** Tasks whose fix merged within 3 days of a feature on the same task (WORK_SIGNALS_ENABLED). */
  fix_after_merge: "work",
  /** Decisions coding agents drafted that have waited more than 3 days for a person (WORK_SIGNALS_ENABLED). */
  decisions_waiting: "work",
  /** How long this copy's own code takes from a merge to its users, and how many of its steps people take (WORK_SHIP_PATH_ENABLED). */
  merge_to_users: "work",
  /** A Worse read on a task in another region: listed by ref and region, never a card. */
  worse_elsewhere: "work",
  /** Task suggestions from Vizzy and coding agents at the home organisation, and what became of them. */
  task_suggestions: "work",
  /** Coding sessions started this week, and those not linked to a task. */
  sessions: "work",
  /** The delivery line's week at the home organisation. */
  delivery_week: "work",
  /** Vizzy in the home brand this week, from its own `vw:` week. */
  vizzy_home: "vizzy",
  /** Vizzy's Work suggestions across brands, with the floor of 10. */
  vizzy_suggestions: "vizzy",
  /** A stall under the card's thresholds. */
  stall_under: "learning",
  /** Learned looks waiting for a check. */
  looks_waiting: "learning",
  /** Go back cards across brands. */
  go_back_cards: "learning",
  /** One kind's week in words, such as its stamp coverage or votes. */
  kind_week: "learning",
  /** The Loops section's week, in words. */
  loops_week: "learning",
  /** The repo's merges, promotions, fix merges, reverts and pull requests from forks. */
  repo_week: "repo",
  /** A check failing on merges under the card's threshold. */
  checks_under: "repo",
  /** Registry lines that changed decision since last week. */
  registry_changed: "registry",
  /** Learning gaps past their revisit date, for whoever maintains the code this copy runs. */
  gaps_due: "registry",
  /** Release switches past their review date, and release switches past the soft limit, for whoever maintains the code this copy runs (ADR-0048). */
  switches_due: "registry",
} as const satisfies Record<string, RetroFamily>;
export type RetroLineSignal = keyof typeof RETRO_LINE_SIGNALS;

export type RetroSignalName = RetroCardSignal | RetroLineSignal;
export const RETRO_SIGNALS = [...(Object.keys(RETRO_CARD_SIGNALS) as RetroCardSignal[]), ...(Object.keys(RETRO_LINE_SIGNALS) as RetroLineSignal[])] as [
  RetroSignalName,
  ...RetroSignalName[],
];

/** A signal's family, card or line. */
export function familyOf(signal: RetroSignalName): RetroFamily {
  return Object.hasOwn(RETRO_CARD_SIGNALS, signal) ? RETRO_CARD_SIGNALS[signal as RetroCardSignal].family : RETRO_LINE_SIGNALS[signal as RetroLineSignal];
}

/** Whether a signal can become a card in step 6. */
export function isCardSignal(signal: string): signal is RetroCardSignal {
  return Object.hasOwn(RETRO_CARD_SIGNALS, signal);
}

/** The step a `checks_failing` card suggests, by how many of the last 8 weeks' entries the same check fired in: a note, then an AGENTS.md line or skill step, then a test. */
export const RETRO_RUNGS = [1, 2, 3] as const;
export type RetroRung = (typeof RETRO_RUNGS)[number];

/** Each source the retro reads, as the entry's Read line names them. `vizzy_fleet` comes with 6b and reads `not_yet` until then. */
export const RETRO_SOURCES = ["fleet", "work", "delivery", "suggestions", "registry", "repo", "vizzy_home", "vizzy_fleet"] as const;
export type RetroSource = (typeof RETRO_SOURCES)[number];

/** How a source was read: in full, in part, switched off, not set up, not built yet, or failed. */
export const RETRO_READ_STATES = ["read", "partial", "off", "not_set_up", "not_yet", "failed"] as const;
export type RetroReadState = (typeof RETRO_READ_STATES)[number];

/**
 * A line's state: a card waiting in Review (suggested), a card that fired with its family's slot
 * taken (waiting), only listed, still open from an earlier week, resting, or dismissed while its
 * signal holds.
 */
export const RETRO_LINE_STATES = ["suggested", "waiting", "listed", "open", "resting", "dismissed"] as const;
export type RetroLineState = (typeof RETRO_LINE_STATES)[number];

/** What became of a card: added as written, edited then added, dismissed, expired (past its date), or still open. */
export const RETRO_OUTCOMES = ["added", "edited", "dismissed", "expired", "open"] as const;
export type RetroOutcome = (typeof RETRO_OUTCOMES)[number];

/**
 * The retro's reading on a task it led to, from when it went on for users (Work's lookStart).
 * `not_read`: a follow up of a count across brands in a week those counts weren't read (off on this
 * copy, or the read failed), so it has no reading at all.
 */
export const RETRO_CALLS = ["better", "same", "worse", "too_few", "not_on_yet", "not_read"] as const;
export type RetroCall = (typeof RETRO_CALLS)[number];

/** Why the home was lost: its setter is no longer an owner, the brand moved organisation, the setter no longer runs the copy, or the brand is gone. */
export const RETRO_HOME_LOST = ["not_owner", "brand_moved", "not_operator", "brand_missing"] as const;
export type RetroHomeLost = (typeof RETRO_HOME_LOST)[number];

// --- Limits ------------------------------------------------------------------------------------

export const RETRO_LIMITS = {
  /** Lines in one entry. */
  lines: 40,
  /** One line's words, and each Loops line. */
  words: 280,
  /** A card's evidence in words, for operators only. */
  why: 600,
  /** People and Work keys a line or a card names, as ids. */
  who: 3,
  /** Refs a line keeps. */
  refs: 5,
  /** Refs a card keeps on its action; only task, log and pull request refs reach the task. Must match AGENT_ACTION_LIMITS.signals or less. */
  signals: 10,
  /** Must match WORK_LIMITS.title (src/lib/work/types.ts), which a test holds it to. */
  title: 200,
  /** Earlier cards' outcomes, the last 12 weeks at up to 3 a week. */
  outcomes: 36,
  /** Tasks the retro led to whose follow ups the entry keeps, the 10 due soonest. */
  followUps: 10,
  /** Kinds resting at once. */
  resting: 10,
  /** Cells a rest keeps to read again, ids only. */
  restCells: 3,
  /** Tasks `held_off` follows. */
  watching: 30,
  /**
   * Cards added to Work whose task the retro still follows up, by action id: a task is followed for
   * LOOP_RULES.followWeeks from its look start, which can come weeks after the card, so about 34
   * weeks of cards at up to 3 a week, apart from the 36 newest outcomes.
   */
  following: 104,
  /** Reverts listed by number. */
  revertsListed: 5,
  /** Failing check names kept: the top 5 plus every name an open or added task follows. */
  checkNames: 15,
  /** A check name, one line. */
  checkName: 100,
  /** Pull requests named for one failing check. */
  checkPrs: 5,
  /** Task refs named for one delivery move. */
  deliveryRefs: 5,
  /** Vizzy versions named in the home brand's week. */
  vizzyVersions: 3,
  /** Vizzy tools named for errors in the home brand's week. */
  vizzyTools: 5,
  /** Loops section lines in words. */
  loops: 20,
  /** Gap keys kept, so next week can say which lines changed: more than every line the registry has. */
  gapKeys: 200,
  /** A signal's key. */
  key: 120,
  /** A git branch name. */
  branch: 100,
  /** An entry as UTF-8 JSON at every list's maximum, a quarter of Firestore's 1 MiB a document; a usual week is about 20 KB. */
  entryBytes: 262_144,
} as const;

// --- Small values ------------------------------------------------------------------------------

/** Ids the retro keeps; these four must match Work's (src/lib/work/types.ts), which a test holds them to. */
export const RETRO_IDS = {
  task: /^wt_[a-z2-7]{20}$/,
  organisation: /^org_[A-Za-z0-9_-]{1,155}$/,
  tenant: /^[A-Za-z0-9_-]{1,128}$/,
  member: /^[A-Za-z0-9_.:-]{1,128}$/,
} as const;

/** A signal's key: its name, a colon, then ids, such as `read_worse:wt_...` or `plan_stall:edit_mode:pro:signalled`. Never words. */
export const RETRO_KEY = /^[a-z][a-z_]{1,39}(?::[A-Za-z0-9_.|-]{1,80}){0,4}$/;
/** A row and cell across brands: a `fleet_cells` id (`fh:<kind>:<week>`) and a counter path in it. Never a value. */
const FLEET_ROW_ID = /^fh:[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)?:\d{4}-W\d{2}$/;
const CELL_PATH = /^[A-Za-z0-9_.-]{1,120}$/;
/** A repo branch: letters, digits and . _ / - only. */
const BRANCH = /^[A-Za-z0-9._/-]{1,100}$/;
/** A reason code for a source's read state, such as delivery_off or slow_down; words come from words.ts. */
const REASON = /^[a-z][a-z_]{0,39}$/;
const REPO_PATH = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,9}$/;

const Canonical = z.string().refine(isCanonicalInstant, { message: "not a canonical instant (toISOString)" });
const Week = z.string().regex(ISO_WEEK_RE);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Count = z.number().int().min(0).max(1_000_000_000);
const TaskRef = z.number().int().min(1).max(999_999);
/** A pull request's number in this copy's own repo. */
const PrNumber = z.number().int().min(1).max(2_147_483_647);
const TaskId = z.string().regex(RETRO_IDS.task);
const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !/[\r\n]/.test(s), { message: "one line" });

export const RetroSignalSchema = z.enum(RETRO_SIGNALS);
export const RetroFamilySchema = z.enum(RETRO_FAMILIES);
export const RetroIntentSchema = z.enum(RETRO_INTENTS);
export const RetroKeySchema = z.string().max(RETRO_LIMITS.key).regex(RETRO_KEY);

/** A person by user id, Vizzy, or a coding agent by its Work key's id: named only when read. */
export const RetroWhoSchema = z
  .object({ kind: z.enum(["person", "vizzy", "coding_agent"]), id: z.string().regex(RETRO_IDS.member).nullable() })
  .strict()
  .refine((w) => (w.kind === "vizzy") === (w.id === null), { message: "Vizzy has no id, and a person or key always has one" });
export type RetroWho = z.infer<typeof RetroWhoSchema>;

/**
 * What a line or card points at, by id only: a task, a log row, a pull request in this copy's own
 * repo (`github:<number>`, no commit id), a cell across brands (`fh:<kind>:<week>|<path>`, no
 * value) or a learning registry line. The last two stay on the agent action and never reach a task.
 */
export const RETRO_REF_KINDS = ["work_task", "work_log", "repo_pull", "fleet_cell", "loop_line"] as const;
export const RetroRefSchema = z.object({ kind: z.enum(RETRO_REF_KINDS), ref: z.string().regex(SIGNAL_REF) }).strict();
export type RetroRef = z.infer<typeof RetroRefSchema>;

/**
 * A number the retro reads, as kept: a count, a share, or "fewer_than_10" for a count across
 * brands from a cell under LOOP_RULES.cellOrgs organisations. The home organisation's own counts
 * (Worse reads, tasks held off, merges) stay numbers whatever their size.
 */
export const RetroValueSchema = z.union([z.object({ n: Count }).strict(), z.object({ share: z.number().min(0).max(1) }).strict(), z.literal("fewer_than_10")]);
export type RetroValue = z.infer<typeof RetroValueSchema>;

/** A cell a rest began at: its row and counter path, so the next run reads it again. No value. */
export const RetroCellSchema = z.object({ id: z.string().regex(FLEET_ROW_ID), cell: z.string().regex(CELL_PATH) }).strict();
export type RetroCell = z.infer<typeof RetroCellSchema>;

// --- The entry ---------------------------------------------------------------------------------

const SourceRead = z.object({ state: z.enum(RETRO_READ_STATES), why: z.string().regex(REASON).optional() }).strict();

/** The entry's Read line: each source's state and why, regions that didn't answer, the repo, how much of it was counted, and the brands that reported. */
export const RetroReadSchema = z
  .object({
    sources: z.object(Object.fromEntries(RETRO_SOURCES.map((s) => [s, SourceRead])) as Record<RetroSource, typeof SourceRead>).strict(),
    regionsMissing: z.array(z.enum(["us", "eu", "asia"])).max(3),
    /** This copy's repo and the branch read, when one is named. */
    repo: z.object({ path: z.string().max(200).regex(REPO_PATH), branch: z.string().regex(BRANCH).nullable() }).strict().nullable(),
    /** Merges counted against merges in the week, when the repo was read in part. */
    counted: z.object({ merges: Count, of: Count }).strict().nullable(),
    /**
     * Brands that reported to the counts across brands: `all` alone on a copy with fewer than 10
     * organisations, with the numbers only from 10.
     */
    coverage: z.object({ all: z.boolean(), reported: Count.optional(), listed: Count.optional() }).strict().nullable(),
  })
  .strict();
export type RetroRead = z.infer<typeof RetroReadSchema>;

export const RetroLineSchema = z
  .object({
    signal: RetroSignalSchema,
    family: RetroFamilySchema,
    key: RetroKeySchema,
    words: oneLine(RETRO_LIMITS.words).min(1),
    who: z.array(RetroWhoSchema).max(RETRO_LIMITS.who),
    state: z.enum(RETRO_LINE_STATES),
    refs: z.array(RetroRefSchema).max(RETRO_LIMITS.refs),
  })
  .strict()
  .refine((l) => l.family === familyOf(l.signal), { message: "a line's family is its signal's", path: ["family"] });
export type RetroLine = z.infer<typeof RetroLineSchema>;

export const RetroSuggestedSchema = z.object({ agentActionId: AgentActionIdSchema, key: RetroKeySchema, title: oneLine(RETRO_LIMITS.title).min(1) }).strict();

export const RetroOutcomeSchema = z
  .object({
    agentActionId: AgentActionIdSchema,
    /** The week the card was suggested in. */
    week: Week,
    key: RetroKeySchema,
    outcome: z.enum(RETRO_OUTCOMES),
    why: z.enum(DECLINE_WHY).optional(),
    taskId: TaskId.optional(),
    /** The fields a person changed before adding it. */
    edited: z.array(z.string().regex(/^[a-z][A-Za-z]{0,23}$/)).max(10).optional(),
  })
  .strict()
  .refine((o) => o.why === undefined || o.outcome === "dismissed", { message: "a why goes only with dismissed", path: ["why"] })
  .refine((o) => (o.taskId !== undefined) === (o.outcome === "added" || o.outcome === "edited"), { message: "an added card names its task, and only it", path: ["taskId"] });
export type RetroOutcomeRow = z.infer<typeof RetroOutcomeSchema>;

export const RetroFollowUpSchema = z
  .object({
    taskId: TaskId,
    ref: TaskRef,
    key: RetroKeySchema,
    /** The day its reading counts from: Work's lookStart, or the merge of its own pull request for a checks_failing task. */
    from: Day,
    was: RetroValueSchema.nullable(),
    now: RetroValueSchema.nullable(),
    call: z.enum(RETRO_CALLS).optional(),
    words: oneLine(RETRO_LIMITS.words).min(1),
    /**
     * A checks_failing task's process check, the home organisation's own counts: the check's name,
     * the task's own pull request when it merged (null counts from Done), and merges with the check
     * failing out of merges, before and since. The task page's line says it from these.
     */
    repo: z
      .object({
        name: oneLine(RETRO_LIMITS.checkName).min(1),
        pr: PrNumber.nullable(),
        before: z.object({ hits: Count, n: Count }).strict(),
        after: z.object({ hits: Count, n: Count }).strict(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type RetroFollowUp = z.infer<typeof RetroFollowUpSchema>;

/**
 * A resting kind: listed only until `until`, or sooner once its number doubles. A rest of a count
 * across brands keeps the cells it began at (`cells`, no value) and reads them again; one of the
 * home organisation's own counts keeps the number (`n`).
 */
export const RetroRestSchema = z
  .object({
    signal: z.enum(Object.keys(RETRO_CARD_SIGNALS) as [RetroCardSignal, ...RetroCardSignal[]]),
    since: Week,
    until: Week,
    cells: z.array(RetroCellSchema).max(RETRO_LIMITS.restCells).optional(),
    n: Count.optional(),
  })
  .strict()
  .refine((r) => !(r.cells && r.n !== undefined), { message: "a rest keeps cells or a number, never both" });
export type RetroRest = z.infer<typeof RetroRestSchema>;

/** A task `held_off` follows, from the week it was first seen merged or in this copy. */
/** A task `held_off` follows, with its region once read, so next week reads it there by id, once. */
export const RetroWatchSchema = z.object({ taskId: TaskId, ref: TaskRef, since: Day, region: z.enum(["us", "eu", "asia"]).optional() }).strict();
export type RetroWatch = z.infer<typeof RetroWatchSchema>;

const RefCount = z.object({ n: Count, refs: z.array(TaskRef).max(RETRO_LIMITS.deliveryRefs) }).strict();

/** The repo's week: counts, reverts with what each reverts, failing checks by name with every merge each failed on, and the branch. Never titles, head refs or commit ids. */
export const RetroRepoSchema = z
  .object({
    branch: z.string().regex(BRANCH),
    merged: Count,
    promotions: Count,
    fixes: Count,
    fromForks: Count,
    reverts: Count,
    revertsListed: z.array(z.object({ pr: PrNumber, reverted: PrNumber, days: Count }).strict()).max(RETRO_LIMITS.revertsListed),
    checksFailing: z.array(z.object({ name: oneLine(RETRO_LIMITS.checkName).min(1), n: Count, prs: z.array(PrNumber).max(RETRO_LIMITS.checkPrs) }).strict()).max(RETRO_LIMITS.checkNames),
    /** Merge commits whose checks were read, and those skipped (a tracked pull request whose merge checks passed). */
    checksRead: Count,
    skipped: Count,
    /** Whether the repo uses commit statuses, as last read. */
    statuses: z.boolean().nullable(),
  })
  .strict();
export type RetroRepo = z.infer<typeof RetroRepoSchema>;

/** The delivery line's week at the home organisation, by task ref. */
export const RetroDeliverySchema = z
  .object({
    merged: Count,
    closed: Count,
    inThisCopy: Count,
    onForUsers: Count,
    offForUsers: RefCount,
    leftThisCopy: RefCount,
    mergeChecksFailing: RefCount,
    pushesFailing: Count,
  })
  .strict();
export type RetroDelivery = z.infer<typeof RetroDeliverySchema>;

/** Vizzy in the home brand this week, from its own `vw:` week: counts only, no words. */
export const RetroVizzyHomeSchema = z
  .object({
    turns: Count,
    versions: z
      .array(z.object({ vz: z.string().refine((v) => v === "none" || HASH_RE.test(v)), turns: Count, engine: Count, broke: Count }).strict())
      .max(RETRO_LIMITS.vizzyVersions),
    toolErrors: z.array(z.object({ name: z.string().regex(NAME_RE), calls: Count, errors: Count }).strict()).max(RETRO_LIMITS.vizzyTools),
  })
  .strict();
export type RetroVizzyHome = z.infer<typeof RetroVizzyHomeSchema>;

export const RetroRegistrySchema = z
  .object({
    /** Lines by what they decide. */
    byDecision: z.object({ learns: Count, fleet: Count, own: Count, none: Count, gap: Count }).strict(),
    /** Gaps past their revisit date. */
    gapsDue: Count,
    /** Every gap's key, so next week can say which lines changed. */
    gapKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/)).max(RETRO_LIMITS.gapKeys),
  })
  .strict();
export type RetroRegistry = z.infer<typeof RetroRegistrySchema>;

/**
 * One weekly entry. Lists are capped so an entry at every maximum stays under
 * RETRO_LIMITS.entryBytes; a usual week is about 20 KB.
 */
export const RetroEntrySchema = z
  .object({
    week: Week,
    /** The Sunday the week closed on. */
    weekEnds: Day,
    read: RetroReadSchema,
    lines: z.array(RetroLineSchema).max(RETRO_LIMITS.lines),
    suggested: z.array(RetroSuggestedSchema).max(LOOP_RULES.retroSuggestions),
    outcomes: z.array(RetroOutcomeSchema).max(RETRO_LIMITS.outcomes),
    followUps: z.array(RetroFollowUpSchema).max(RETRO_LIMITS.followUps),
    /** Follow ups past the 10 kept. */
    followUpsMore: Count,
    resting: z.array(RetroRestSchema).max(RETRO_LIMITS.resting),
    watching: z.array(RetroWatchSchema).max(RETRO_LIMITS.watching),
    /** The cards added to Work whose task is still followed up, by action id, newest first: read again by id next week. */
    following: z.array(AgentActionIdSchema).max(RETRO_LIMITS.following).optional(),
    /** The last of the cards' tasks this week read, in id order: next week reads on from the one after it. */
    cardsAfter: TaskId.optional(),
    repo: RetroRepoSchema.optional(),
    delivery: RetroDeliverySchema.optional(),
    vizzyHome: RetroVizzyHomeSchema.optional(),
    sessions: z.object({ started: Count, unlinked: Count }).strict().optional(),
    registry: RetroRegistrySchema,
    loops: z.array(oneLine(RETRO_LIMITS.words).min(1)).max(RETRO_LIMITS.loops),
    /** The retro's own suggestions declined (dismissed or expired) against those decided, over the last 8 weeks; null in its first week. */
    declineShare: z.object({ declined: Count, of: Count }).strict().nullable(),
  })
  .strict()
  .superRefine((e, c) => {
    if (jsonBytes(e) > RETRO_LIMITS.entryBytes) c.addIssue({ code: "custom", message: `an entry is at most ${RETRO_LIMITS.entryBytes} bytes` });
  });
export type RetroEntry = z.infer<typeof RetroEntrySchema>;

// --- A suggestion ------------------------------------------------------------------------------

/** The agent action a retro card is: Review's kind `work_retro` reads it, and Work's add paths accept it beside Vizzy's. */
export const RETRO_SUGGEST_ACTION = "work_task.retro";

/**
 * `proposal.retro` on a retro suggestion, beside `proposal.task` (Work's SuggestedTaskSchema, built
 * only by retroTask). `why` is the evidence in words, floored, for operators only; `who` names
 * people and keys by id, named when read. `was` is floored as the entry's counts are.
 */
export const RetroProposalSchema = z
  .object({
    signal: z.enum(Object.keys(RETRO_CARD_SIGNALS) as [RetroCardSignal, ...RetroCardSignal[]]),
    key: RetroKeySchema,
    family: RetroFamilySchema,
    intent: RetroIntentSchema,
    week: Week,
    rung: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    was: RetroValueSchema.nullable(),
    why: z.string().max(RETRO_LIMITS.why),
    who: z.array(RetroWhoSchema).max(RETRO_LIMITS.who),
    /**
     * The organisation the card was made for, set when it is written (proposeRetroSuggestion). A
     * card stays with its brand's agent_actions if the brand moves organisation, so Review and Add
     * show it only where this is the person's organisation.
     */
    organisationId: z.string().regex(RETRO_IDS.organisation).optional(),
  })
  .strict()
  .refine((p) => p.family === RETRO_CARD_SIGNALS[p.signal].family && p.intent === RETRO_CARD_SIGNALS[p.signal].intent, { message: "a card's family and intent are its signal's" })
  .refine((p) => (p.rung !== undefined) === (p.signal === "checks_failing"), { message: "only a checks_failing card has a rung", path: ["rung"] });
export type RetroProposal = z.infer<typeof RetroProposalSchema>;

// --- The lane's document -----------------------------------------------------------------------

/** The one document in `loop_lane` the retro keeps (src/lib/tenant/loopLane.ts), under the map `d`. */
export const RETRO_DOC_ID = "retro" as const;

/** A pick kept before any card is written, so a try after a cut off run reuses it for the same organisation and week only. No count, no title. */
export const RetroPickSchema = z.object({ signal: z.enum(Object.keys(RETRO_CARD_SIGNALS) as [RetroCardSignal, ...RetroCardSignal[]]), key: RetroKeySchema, actionId: AgentActionIdSchema }).strict();
export type RetroPick = z.infer<typeof RetroPickSchema>;

/**
 * Where the retro writes and how its runs went. One user id (`home.setBy`), no addresses, no words
 * and no counts. Setting, changing or losing the home clears `pending`, `lastWeek`, `due` and
 * `tries`, so nothing carries from one home to the next.
 */
export const RetroLaneDocSchema = z
  .object({
    /** The home organisation and brand, set by an owner of it who runs this copy (or the brand's admin with plans off). */
    home: z
      .object({
        organisationId: z.string().regex(RETRO_IDS.organisation),
        brandId: z.string().regex(RETRO_IDS.tenant),
        setBy: z.string().regex(RETRO_IDS.member),
        setAt: Canonical,
      })
      .strict()
      .optional(),
    /**
     * Why the last home was cleared, until a new one is set, with the organisation it was and who
     * had picked it (ids only, the home's own), so Settings › Loops can say whose home was lost.
     */
    homeLost: z
      .object({
        reason: z.enum(RETRO_HOME_LOST),
        at: Canonical,
        organisationId: z.string().regex(RETRO_IDS.organisation).optional(),
        setBy: z.string().regex(RETRO_IDS.member).optional(),
      })
      .strict()
      .optional(),
    /** An operator's pick of branch; otherwise the most common base of the window's merges. */
    branch: z.string().regex(BRANCH).optional(),
    /** Whether the repo uses commit statuses, and when that was read (again every 4 weeks). */
    statuses: z.object({ uses: z.boolean(), at: Canonical }).strict().optional(),
    /** The last week an entry was written for (or found already written). */
    lastWeek: Week.optional(),
    lastRunAt: Canonical.optional(),
    /** Run it now: an operator asked for a run once the week is ready. */
    due: z.object({ at: Canonical }).strict().optional(),
    pending: z
      .object({ organisationId: z.string().regex(RETRO_IDS.organisation), week: Week, picks: z.array(RetroPickSchema).max(LOOP_RULES.retroSuggestions) })
      .strict()
      .optional(),
    /** Tries on one UTC day: at most LOOP_RULES.triesPerDay, LOOP_RULES.retryHours apart. */
    tries: z.object({ day: Day, count: z.number().int().min(0).max(100), nextAt: Canonical }).strict().optional(),
    /** UTC days in a row whose runs didn't finish, and the last reason, for Settings › Loops. */
    failedDays: z.number().int().min(0).max(366).default(0),
    lastFailure: z.object({ reason: z.string().regex(REASON), at: Canonical }).strict().optional(),
  })
  .strict();
export type RetroLaneDoc = z.infer<typeof RetroLaneDocSchema>;

// --- In memory only ----------------------------------------------------------------------------

/**
 * One signal as the pure readers give it. `words` are floored once, here; `value` and `cells` hold
 * raw counts and stay in memory, so nothing stored takes a count across brands from them.
 */
export interface RetroSignal {
  signal: RetroSignalName;
  family: RetroFamily;
  key: string;
  words: string;
  refs: RetroRef[];
  who: RetroWho[];
  /** The kind's number where higher is worse, for the wake rule: raw, never stored for a count across brands. */
  value: number;
  /** The cells that gave the value, with their raw counts: compared in memory, kept only as ids. */
  cells: Array<RetroCell & { n: number }>;
  /** Whether it crosses its firing line this week (a card signal) or is a line only. */
  fires: boolean;
  /**
   * For a card signal that fires, the facts its task is built from (retroTask in task.ts): ids,
   * refs, labels and the home organisation's own numbers, never a count across brands. A signal
   * with none never becomes a card.
   */
  card?: RetroCardFacts;
}
