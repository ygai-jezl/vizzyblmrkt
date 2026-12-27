import { z } from "zod";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { LOOP_RULES, LOOPS, VENDOR, type LoopKind } from "@/lib/loops/registry";
import { RESOURCES, type ResourcePurpose } from "@/lib/plans/resources";
import { isCanonicalInstant } from "@/lib/ontology/events";
import { AgentActionIdSchema, SignalRefSchema } from "@/lib/types/agentAction";
import { RetroEntrySchema } from "@/lib/loops/retro/types";
import { EVENT_NAME_RE } from "@/lib/types/productConnection";
import type { Region } from "@/lib/types/tenant";
import { COMPANY_STAGE_IDS } from "./stages";

/**
 * Work's data (ADR-0020): `work_tasks` and `work_log`, both in regional databases, written only
 * through src/lib/tenant/work.ts.
 *
 * - A task lives in the regional database of the brand it names, or for a whole business task
 *   (no brand) of the brand it was added from. It never moves database: a brand move changes its
 *   organisation, never its region.
 * - Every change to a task writes a `work_log` row with the value before and after, in the same
 *   transaction. Log rows are append only and have no time to live: they go only when the
 *   organisation's Work is erased.
 * - Refs (#73) are numbered per organisation by a counter in the control plane
 *   (src/lib/tenant/workRefs.ts); a task's document id is random (`wt_`), so a suggestion can name
 *   the task it would make before it exists.
 * - Origin, the proposed kind of win and `recommended` on a decision are set by the server, never
 *   read from a request.
 *
 * Pure: zod, plain data and type imports, so the add page, the list and measureKind.ts can use it
 * in the browser. Text people write here is data, never instructions, for Vizzy.
 */

// --- Limits ------------------------------------------------------------------------------------

export const WORK_LIMITS = {
  title: 200,
  description: 4000,
  notes: 4000,
  links: 20,
  blockedBy: 5,
  typedLinks: 10,
  /** Decisions on one task. */
  decisions: 50,
  /** Tasks in one organisation, across every region. */
  tasks: 5000,
  /** Log entries people write in one organisation on one day. */
  entriesPerDay: 500,
  /** Log entries coding agents write in one organisation on one day, apart from people's 500. */
  agentEntriesPerDay: 200,
  /** Plan versions kept in Work for one step of one task. */
  planVersions: 20,
  /** A kept plan version's text: characters, and bytes as UTF-8. */
  planText: 100_000,
  planBytes: 200_000,
  /** Changes kept on the task itself; every change is also a log row. */
  recent: 20,
  /** Signals a Vizzy suggestion's origin keeps. */
  evidence: 10,
  /** The most tasks Review's Ready to start lists, and a Start's row keeps the numbers of. */
  readyShown: 10,
  linkUrl: 2000,
  linkLabel: 120,
  waitingOn: 120,
  checkNote: 280,
  workstream: 80,
  entryNote: 280,
  entryLinks: 3,
  /** Where a shipping step went, on a Log entry (WORK_SHIP_PATH_ENABLED). */
  shipWhere: 40,
  question: 200,
  optionLabel: 120,
  reason: 280,
  why: 280,
  planUrl: 2000,
  planTitle: 120,
  planVersion: 40,
  proposedReason: 140,
  noneReason: 140,
  word: 40,
  importFile: 120,
  importRows: 1000,
  /** The longest a recent entry keeps a value before and after. */
  recentValue: 200,
} as const;

// --- Ids and small values ----------------------------------------------------------------------

/** `wt_` and 20 base32 characters: random, never the ref. */
export const WORK_TASK_ID = /^wt_[a-z2-7]{20}$/;
/** `wl_` and 24 hex. */
export const WORK_LOG_ID = /^wl_[0-9a-f]{24}$/;
/** An import's id, shared by every task it made. */
export const WORK_IMPORT_ID = /^wi_[0-9a-f]{16}$/;
/** `wp_` and 20 base32 characters: one plan version kept in Work. */
export const WORK_PLAN_ID = /^wp_[a-z2-7]{20}$/;
/** `wk_` and the 20 lower case base32 characters a Work key carries (src/lib/work/keys/types.ts). */
export const WORK_KEY_ID = /^wk_[a-z2-7]{20}$/;
/** `ws_` and 20 base32 characters: one coding session, worked out from its key and Claude Code's own id (src/lib/work/sessions/ids.ts). */
export const WORK_SESSION_ID = /^ws_[a-z2-7]{20}$/;
/**
 * The apps a Work key is made for. A script is always read only. VS Code (GitHub Copilot) comes with
 * website builder 8, and its keys are made only while SITES_MORE_EDITORS_ENABLED is on.
 */
export const WORK_KEY_APPS = ["claude_code", "cursor", "vscode", "mcp_other", "script", "antigravity", "base44"] as const;
export type WorkKeyApp = (typeof WORK_KEY_APPS)[number];
/**
 * The apps whose chats Work records as coding sessions: Claude Code, and from website builder
 * slice 4 Antigravity (its keys exist only while SITES_MCP_ENABLED is on, and the session routes
 * check the switch again). Transcripts come from Claude Code only.
 */
export const SESSION_APPS = ["claude_code", "antigravity"] as const satisfies readonly WorkKeyApp[];
export type SessionApp = (typeof SESSION_APPS)[number];
/** The largest ref; the task page's address takes 1 to 6 digits. */
export const MAX_WORK_REF = 999_999;

const REGION_IDS = ["us", "eu", "asia"] as const satisfies readonly Region[];
const ORGANISATION_ID = /^org_[A-Za-z0-9_-]{1,155}$/;
const TENANT_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** A team member's user id, a product connection or an idea: no address, no spaces. */
const PLAIN_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
/** A tool that wrote a row, such as work_page, quick_add, import, review_add or draft_work_log. */
const TOOL = /^[a-z][a-z_]{0,39}$/;
/** A repo as its connection keeps it (fullPath): owner/name, or a GitLab group/sub/project. */
const REPO_PATH = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,9}$/;
/** A switch's name: capitals, digits and underscores, up to 80. */
export const SWITCH_NAME = /^[A-Z][A-Z0-9_]{0,79}$/;
/** An ontology type's id (src/lib/ontology/registry.ts). */
const TYPE_ID = /^[a-z][a-z0-9_]{0,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const Canonical = z.string().refine(isCanonicalInstant, { message: "not a canonical instant (toISOString)" });
const PlainId = z.string().regex(PLAIN_ID);
const MemberId = z.string().regex(PLAIN_ID);
const TenantId = z.string().regex(TENANT_ID);
export const WorkTaskIdSchema = z.string().regex(WORK_TASK_ID);
export const WorkLogIdSchema = z.string().regex(WORK_LOG_ID);
export const WorkPlanIdSchema = z.string().regex(WORK_PLAN_ID);
export const OrganisationIdSchema = z.string().regex(ORGANISATION_ID);
export const RegionSchema = z.enum(REGION_IDS);
export const WorkRefSchema = z.number().int().min(1).max(MAX_WORK_REF);

/** A real calendar day, YYYY-MM-DD. */
export function isDay(v: unknown): v is string {
  return typeof v === "string" && DAY.test(v) && new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v;
}
export const DaySchema = z.string().refine(isDay, { message: "not a YYYY-MM-DD day" });

const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !/[\r\n]/.test(s), { message: "one line" });

// --- Statuses ----------------------------------------------------------------------------------

export const WORK_STATUSES = ["todo", "in_progress", "waiting", "done", "dropped"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

/** The statuses that close a task: it gets a closedAt. */
export const CLOSED_STATUSES = ["done", "dropped"] as const satisfies readonly WorkStatus[];

export function isClosedStatus(s: WorkStatus): boolean {
  return (CLOSED_STATUSES as readonly string[]).includes(s);
}

// --- Who did it --------------------------------------------------------------------------------

export const WHO_KINDS = ["person", "vizzy", "coding_agent", "system"] as const;

/**
 * Who did it: a team member by user id, Vizzy, a coding agent by its Work key's id, or the system.
 * Ids only.
 */
export const WhoSchema = z.object({ kind: z.enum(WHO_KINDS), id: PlainId.nullable() });
export type WorkWho = z.infer<typeof WhoSchema>;

/** Who wrote a row, with which tool and in which session. */
export const WorkSourceSchema = z.object({ who: WhoSchema, tool: z.string().regex(TOOL), session: PlainId.nullable() });
export type WorkSource = z.infer<typeof WorkSourceSchema>;

// --- Plans -------------------------------------------------------------------------------------

/** A plan's two steps (K's Work slice, decision 11): the Plan, then the Build plan. */
export const PLAN_STEPS = ["plan", "build"] as const;
export type PlanStep = (typeof PLAN_STEPS)[number];
export const PLAN_STEP_LABEL: Record<PlanStep, string> = { plan: "Plan", build: "Build plan" };

/** A kept version's `version` on its link: its number in the step, as text. */
const KEPT_VERSION = /^(?:[1-9]|1\d|20)$/;

// --- Links -------------------------------------------------------------------------------------

/** An http(s) address with no user name or password in it. */
function isWebAddress(v: string, httpsOnly: boolean): boolean {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && (httpsOnly || u.protocol !== "http:")) return false;
  return !u.username && !u.password && Boolean(u.hostname);
}

/** A free link: an AI chat, a page, a doc. */
export const WorkLinkSchema = z.object({
  url: z
    .string()
    .max(WORK_LIMITS.linkUrl)
    .refine((v) => isWebAddress(v, false), { message: "an http or https address with no user name or password" }),
  label: oneLine(WORK_LIMITS.linkLabel).optional(),
});
export type WorkLink = z.infer<typeof WorkLinkSchema>;

/** A clipping from a programme's Scrapbook (idea items). */
export const ClippingSchema = z.object({ brandId: TenantId, workspaceId: PlainId, itemId: PlainId });
export type Clipping = z.infer<typeof ClippingSchema>;

/** A plan page: https only, up to 2,000 characters, with no user name or password in it. */
export const PlanUrlSchema = z
  .string()
  .max(WORK_LIMITS.planUrl)
  .refine((v) => isWebAddress(v, true), { message: "an https address with no user name or password" });

const isLoopKind = (v: string): v is LoopKind => Object.prototype.hasOwnProperty.call(LOOPS, v);
const LoopKindSchema = z.string().refine(isLoopKind, { message: "not a kind in src/lib/loops/registry.ts" }) as unknown as z.ZodType<LoopKind>;

export const TYPED_LINK_KINDS = ["pull_request", "switch", "idea", "loop_line", "plan"] as const;
export type TypedLinkKind = (typeof TYPED_LINK_KINDS)[number];

const PullRequestLink = z.object({ kind: z.literal("pull_request"), provider: z.enum(["github", "gitlab"]), repo: z.string().max(200).regex(REPO_PATH), number: z.number().int().min(1).max(2_147_483_647) });
const SwitchLink = z.object({ kind: z.literal("switch"), name: z.string().regex(SWITCH_NAME).optional(), none: oneLine(WORK_LIMITS.noneReason).min(1).optional() });
const IdeaLink = z.object({ kind: z.literal("idea"), brandId: TenantId, ideaId: PlainId });
const LoopLineLink = z.object({ kind: z.literal("loop_line"), loopKind: LoopKindSchema.optional(), none: oneLine(WORK_LIMITS.noneReason).min(1).optional() });

/** A plan link as anyone may send it: an outside https page, or a version kept in Work, with its title. */
const PlanLinkFields = {
  kind: z.literal("plan"),
  title: oneLine(WORK_LIMITS.planTitle).min(1),
  /** An outside https page, which can change after an approval. */
  url: PlanUrlSchema.optional(),
  /** A version kept in Work (work_plans), whose words never change: exactly one of url and planId. */
  planId: WorkPlanIdSchema.optional(),
  version: oneLine(WORK_LIMITS.planVersion).min(1).optional(),
};

/**
 * A plan link as Work keeps it. Only a plan saved with a step counts for the build gate
 * (src/lib/work/buildGate.ts); a plan link a person adds is a page for reference. The step, who
 * saved it, when, and the ask for a person's OK are set by Work (save_plan, ask_plan_approval),
 * never read from a request: the input shape below has none of them.
 */
const PlanLink = z.object({
  ...PlanLinkFields,
  step: z.enum(PLAN_STEPS).optional(),
  by: WhoSchema.optional(),
  /** When this version was saved. */
  at: Canonical.optional(),
  /** Asked for a person's OK (ask_plan_approval): Review shows it until a person decides. */
  asked: z.object({ at: Canonical, by: WhoSchema }).optional(),
});

type LinkForCheck = { kind: string; name?: string; none?: string; loopKind?: string; url?: string; planId?: string; version?: string; step?: string; by?: unknown; at?: string; asked?: unknown };

/** What a typed link must hold: as Work keeps it (`stored`), or as a request sends it. */
function typedLinkProblems(l: LinkForCheck, stored: boolean): Array<{ path: string; message: string }> {
  if (l.kind === "switch" || l.kind === "loop_line") {
    const named = l.kind === "switch" ? l.name : l.loopKind;
    if ((named === undefined) !== (l.none === undefined)) return [];
    return [{ path: "none", message: l.kind === "switch" ? "a switch link names a switch, or none with why" : "a loop line names a LOOPS kind, or none with why" }];
  }
  if (l.kind !== "plan") return [];
  const out: Array<{ path: string; message: string }> = [];
  if ((l.url === undefined) === (l.planId === undefined)) out.push({ path: "url", message: "a plan link is an https page or a version kept in Work, never both" });
  // A request names a kept version by its id alone: the rest is the task's own.
  if (!stored) return out;
  if (l.planId !== undefined && (l.step === undefined || l.version === undefined || !KEPT_VERSION.test(l.version))) {
    out.push({ path: "version", message: "a kept version names its step and its number in the step" });
  }
  if (l.step !== undefined && (l.by === undefined || l.at === undefined || l.version === undefined)) out.push({ path: "step", message: "a plan saved with a step says who saved it, when, and its version" });
  if (l.asked !== undefined && l.step === undefined) out.push({ path: "asked", message: "only a plan saved with a step is asked for an OK" });
  return out;
}

/**
 * The join keys of the delivery chain, beside the free links: agents can't read free links
 * reliably. A switch or a loop line is named, or `none` with the reason why there is none. A plan
 * is an outside page or a version kept in Work.
 */
export const TypedLinkSchema = z.discriminatedUnion("kind", [PullRequestLink, SwitchLink, IdeaLink, LoopLineLink, PlanLink]).superRefine((l, c) => {
  for (const p of typedLinkProblems(l, true)) c.addIssue({ code: "custom", path: [p.path], message: p.message });
});
export type TypedLink = z.infer<typeof TypedLinkSchema>;
export type PlanLink = Extract<TypedLink, { kind: "plan" }>;

/**
 * Typed links as a request sends them: a plan link without the step, who saved it, when or its
 * ask, which Work sets. A kept version sent back is matched to the task's own by its id, and one
 * the task doesn't have is refused (src/lib/work/validate.ts).
 */
export const TypedLinkInputSchema = z.discriminatedUnion("kind", [PullRequestLink, SwitchLink, IdeaLink, LoopLineLink, z.object(PlanLinkFields)]).superRefine((l, c) => {
  for (const p of typedLinkProblems(l, false)) c.addIssue({ code: "custom", path: [p.path], message: p.message });
});
export type TypedLinkInput = z.infer<typeof TypedLinkInputSchema>;

/** Typed links without loop lines, which only operators see (decision 14). */
export function withoutLoopLines<T extends { kind: string }>(links: readonly T[]): T[] {
  return links.filter((l) => l.kind !== "loop_line");
}

/**
 * One typed link's identity, so a list keeps each once and an old link isn't checked again. An
 * outside plan page saved as a step keys with it: one page and version may be both the Plan and the
 * Build plan. A pull request's key (`pr:github:acme/yougrow#118`) also names its entry on the
 * task's delivery line. Here, not in validate.ts, so the tenant layer can use it without a cycle.
 */
export function typedLinkKey(l: TypedLink): string {
  switch (l.kind) {
    case "pull_request":
      return `pr:${l.provider}:${l.repo.toLowerCase()}#${l.number}`;
    case "switch":
      return `switch:${l.name ?? `none:${l.none}`}`;
    case "idea":
      return `idea:${l.brandId}:${l.ideaId}`;
    case "loop_line":
      return `loop:${l.loopKind ?? `none:${l.none}`}`;
    case "plan":
      return l.planId ? `plan:${l.planId}` : `plan:${l.url}@${l.version ?? ""}#${l.step ?? ""}`;
  }
}

// --- How we'll know it worked ------------------------------------------------------------------

export const MEASURE_KINDS = ["used", "moves", "runs_better", "done"] as const;
export type MeasureKind = (typeof MEASURE_KINDS)[number];

export const RUNS_BETTER_WHAT = ["errors", "crashes", "memory", "cost", "speed"] as const;
export type RunsBetterWhat = (typeof RUNS_BETTER_WHAT)[number];

const MEANING_KEYS = Object.keys(MEANINGS) as [MeaningKey, ...MeaningKey[]];
const PURPOSES = new Set<string>(Object.values(RESOURCES).flatMap((r) => r.purposes as readonly string[]));
const isPurpose = (v: string): v is ResourcePurpose => PURPOSES.has(v);

/** When to look: N days after Done, or after N outputs once the loops count outputs (the verdict's looks). */
export const LookSchema = z.union([
  z.object({ days: z.number().int().min(1).max(365) }).strict(),
  z.object({ outputs: z.number().int().refine((n) => (LOOP_RULES.looks as readonly number[]).includes(n), { message: "10, 20 or 40" }) }).strict(),
]);
export type Look = z.infer<typeof LookSchema>;

/**
 * What a Used measure counts: exactly one of an AI purpose in the usage meter, an ontology type, a
 * LOOPS kind (those three for operators only), the brand's own product event, or none (the
 * person's read is the record, with an optional reason).
 */
export const UsedCountsSchema = z.union([
  z.object({ purpose: z.string().refine(isPurpose, { message: "not a purpose in src/lib/plans/resources.ts" }) }).strict(),
  z.object({ type: z.string().regex(TYPE_ID) }).strict(),
  z.object({ loopKind: LoopKindSchema }).strict(),
  z.object({ productEvent: z.object({ connectionId: PlainId, event: z.string().max(80).regex(EVENT_NAME_RE) }).strict() }).strict(),
  z.object({ none: oneLine(WORK_LIMITS.noneReason) }).strict(),
]);
export type UsedCounts = z.infer<typeof UsedCountsSchema>;

const UsedFields = { kind: z.literal("used"), counts: UsedCountsSchema, look: LookSchema };
const MovesFields = {
  kind: z.literal("moves"),
  meaning: z.enum(MEANING_KEYS),
  direction: z.enum(["up", "down"]),
  /** The brand's own word for conversions, such as Sign ups or Orders. */
  word: oneLine(WORK_LIMITS.word).min(1).optional(),
  look: LookSchema,
};
const RunsBetterFields = { kind: z.literal("runs_better"), what: z.enum(RUNS_BETTER_WHAT), look: LookSchema };

/** A then: one second measure with the first's shape, never Done is the win. */
export const ThenSchema = z.discriminatedUnion("kind", [z.object(UsedFields), z.object(MovesFields), z.object(RunsBetterFields)]);
export type ThenMeasure = z.infer<typeof ThenSchema>;

/** Which branch of the rule in measureKind.ts proposed the kind, first match wins, kept so picks can be counted per branch (Work task 54). */
export const KIND_RULES = ["set_up", "billing_tax", "legal", "runs", "switch", "idea", "brand"] as const;
export type KindRule = (typeof KIND_RULES)[number];

/**
 * The kind proposed for the task, set by the server: the rule's (measureKind.ts), Vizzy's, a coding
 * agent's or the weekly retro's (learning loops step 6, src/lib/loops/retro/measure.ts). `rule` says
 * which one matched, kept while PICKS_KEPT_ENABLED is on (Work task 54).
 */
export const ProposedKindSchema = z.object({
  kind: z.enum(MEASURE_KINDS),
  reason: oneLine(WORK_LIMITS.proposedReason).min(1),
  by: z.enum(["rule", "vizzy", "coding_agent", "retro"]),
  rule: z.enum(KIND_RULES).optional(),
});
export type ProposedKind = z.infer<typeof ProposedKindSchema>;

const SetFields = { setBy: MemberId, setAt: Canonical, proposed: ProposedKindSchema.nullable().optional() };

/** Problems with one measure's own fields: a vendor's or a date meaning, or a word not on conversions. */
function measureFieldProblems(m: { kind: string; meaning?: string; word?: string }): string[] {
  if (m.kind !== "moves" || !m.meaning) return [];
  const out: string[] = [];
  if (VENDOR.test(m.meaning)) out.push("a Moves a number measure never names one provider's number");
  if ((MEANINGS as Record<string, { unit: string }>)[m.meaning]?.unit === "date") out.push("a date is not a number that moves");
  if (m.word !== undefined && m.meaning !== "conversions") out.push("the brand's word goes only with conversions");
  return out;
}

export const MeasureSchema = z
  .discriminatedUnion("kind", [
    z.object({ ...UsedFields, ...SetFields, then: ThenSchema.nullable().optional() }),
    z.object({ ...MovesFields, ...SetFields, then: ThenSchema.nullable().optional() }),
    z.object({ ...RunsBetterFields, ...SetFields, then: ThenSchema.nullable().optional() }),
    z.object({ kind: z.literal("done"), ...SetFields }),
  ])
  .superRefine((m, c) => {
    for (const p of measureFieldProblems(m as { kind: string; meaning?: string; word?: string })) c.addIssue({ code: "custom", path: ["meaning"], message: p });
    const then = "then" in m ? m.then : null;
    if (!then) return;
    for (const p of measureFieldProblems(then as { kind: string; meaning?: string; word?: string })) c.addIssue({ code: "custom", path: ["then", "meaning"], message: p });
    const first = "look" in m ? m.look : null;
    if (first && "days" in first && "days" in then.look && then.look.days <= first.days) {
      c.addIssue({ code: "custom", path: ["then", "look"], message: "when both look by days, the then looks later" });
    }
  });
export type Measure = z.infer<typeof MeasureSchema>;

/** A Moves a number measure's direction to start from: down for a rank or a meaning where lower is better, else up. */
export function startingDirection(meaning: MeaningKey): "up" | "down" {
  const m = MEANINGS[meaning] as { unit: string; better?: "higher" | "lower" };
  if (m.unit === "rank") return "down";
  return m.better === "lower" ? "down" : "up";
}

// --- Origin ------------------------------------------------------------------------------------

export const ORIGIN_KINDS = ["person", "import", "suggestion", "coding_agent"] as const;
export type OriginKind = (typeof ORIGIN_KINDS)[number];

/**
 * Where a task came from, set by the path that made it, never read from a request. A suggestion
 * is Vizzy's, a coding agent's (with its Work key's id) or the weekly retro's (LOOPS_RETRO_ENABLED,
 * for the people who run the copy), added by a person. A coding agent's
 * own origin, adding straight to the list, stays refused by the store: agents suggest tasks, and
 * people add them.
 */
export const OriginSchema = z
  .discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), by: MemberId }),
  z.object({
    kind: z.literal("import"),
    by: MemberId,
    importId: z.string().regex(WORK_IMPORT_ID),
    row: z.number().int().min(1).max(100_000),
    /** The file's base name, as the task page shows it ("Imported from Backlog.csv"). */
    file: oneLine(WORK_LIMITS.importFile).min(1).optional(),
  }),
    z.object({
      kind: z.literal("suggestion"),
      agent: z.enum(["vizzy", "coding_agent", "retro"]),
      /** The Work key a coding agent suggested it through. */
      keyId: z.string().regex(WORK_KEY_ID).optional(),
      agentActionId: AgentActionIdSchema,
      evidence: z.array(SignalRefSchema).max(WORK_LIMITS.evidence),
      /** Who added it from Review. */
      by: MemberId,
      chatId: PlainId.optional(),
    }),
    z.object({ kind: z.literal("coding_agent"), tool: z.string().regex(TOOL), session: PlainId, keyId: PlainId }),
  ])
  .superRefine((o, c) => {
    if (o.kind === "suggestion" && (o.agent === "coding_agent") !== (o.keyId !== undefined)) c.addIssue({ code: "custom", path: ["keyId"], message: "a coding agent's suggestion names its key, and only it" });
  });
export type WorkOrigin = z.infer<typeof OriginSchema>;

// --- Checks ------------------------------------------------------------------------------------

/** The most closed weeks one count from the learning loops reads: USED_WEEKS_MAX in src/lib/loops/used.ts, which a test holds this to. */
export const COUNTED_WEEKS_MAX = 13;

/**
 * A count from the learning loops' weekly counts across brands (LOOPS_ENABLED on, for a purpose, a
 * type or a LOOPS kind), never a walk over brands. `read`: the closed ISO weeks read, the newest
 * 13 at most, with `from` the first one's Monday and `to` the last one's end; `shown`: those with
 * counts from 10 organisations or more, which `n` adds up; `orgs`: the fewest organisations in a
 * week shown; `open` from `openFrom`: weeks the check covers that weren't over when it was
 * counted, left out; `older`: closed weeks before the 13 read, left out; `beforeDone`: the first
 * week read starts before Done; `row`: the row a LOOPS kind counts under when that isn't the kind
 * itself, as the image kinds count together.
 */
export const CountedWeeksSchema = z
  .object({
    read: z.number().int().min(0).max(COUNTED_WEEKS_MAX),
    shown: z.number().int().min(0).max(COUNTED_WEEKS_MAX),
    orgs: z.number().int().min(0).optional(),
    open: z.number().int().min(0),
    openFrom: Canonical.optional(),
    older: z.number().int().min(0),
    beforeDone: z.boolean().optional(),
    row: z.string().max(60).optional(),
  })
  .strict();
export type CountedWeeks = z.infer<typeof CountedWeeksSchema>;

/**
 * What a measure's check counted, read once when the check first shows and kept on it: a count
 * (`n`), units a purpose spent, how many brands used it (or `hidden` below the cell size), and
 * `capped` with `backTo` when only the newest rows could be read. `backTo` alone: a product
 * event's count starts after `from`, where the events still kept (90 days) began when it was
 * counted. `gone`, with no `n`: none of the time from `from` to `to` was still kept by then.
 * `weeks`: the count came from the learning loops' weekly counts (CountedWeeksSchema), with `n`
 * the weeks shown added up, or `hidden` when none showed. Every field but the times is optional,
 * so a check counted before any of them still reads.
 */
export const CountedSchema = z.object({
  n: z.number().int().min(0).optional(),
  units: z.number().min(0).optional(),
  brands: z.number().int().min(0).optional(),
  hidden: z.boolean().optional(),
  capped: z.boolean().optional(),
  backTo: Canonical.optional(),
  gone: z.boolean().optional(),
  weeks: CountedWeeksSchema.optional(),
  from: Canonical,
  to: Canonical,
  at: Canonical,
});
export type Counted = z.infer<typeof CountedSchema>;

/**
 * A count only the people who run this copy's own learning loop see (decision 14): a purpose's
 * units from every brand's meter, or a count from the loops' weekly counts across brands.
 */
export function isOperatorCounted(c: { units?: unknown; weeks?: unknown } | null | undefined): boolean {
  return !!c && (c.units !== undefined || c.weeks !== undefined);
}

export const CHECK_KINDS = ["date", "after_task"] as const;
export const MEASURE_WHICH = ["first", "then"] as const;
export type MeasureWhich = (typeof MEASURE_WHICH)[number];
/** The setBy of a check a measure set. */
export const SET_BY_MEASURE = "measure";

/**
 * One check slot: on a date, or when another task is done. `setBy` is a person's user id, or
 * "measure" when a measure set it (always a date check), with `which` measure it asks about.
 */
export const CheckSchema = z
  .object({
    kind: z.enum(CHECK_KINDS),
    /** When it is due; null on an after_task check, which is due once the task it waits for is done. */
    at: Canonical.nullable(),
    taskId: WorkTaskIdSchema.nullable(),
    note: z.string().max(WORK_LIMITS.checkNote),
    setBy: MemberId,
    setAt: Canonical,
    which: z.enum(MEASURE_WHICH).nullable(),
    counted: CountedSchema.nullable().optional(),
  })
  .superRefine((ch, c) => {
    const issue = (path: string, message: string) => c.addIssue({ code: "custom", path: [path], message });
    if (ch.kind === "date" && (ch.at === null || ch.taskId !== null)) issue("at", "a date check has a time and no task");
    if (ch.kind === "after_task" && (ch.at !== null || ch.taskId === null)) issue("taskId", "an after_task check names a task and no time");
    const byMeasure = ch.setBy === SET_BY_MEASURE;
    if (byMeasure !== (ch.which !== null)) issue("which", "only a measure's check says which measure");
    if (byMeasure && ch.kind !== "date") issue("kind", "a measure's check is on a date");
    if (!byMeasure && ch.counted != null) issue("counted", "only a measure's check keeps a count");
  });
export type WorkCheck = z.infer<typeof CheckSchema>;

export const READS = ["better", "same", "worse", "too_soon"] as const;
export type WorkRead = (typeof READS)[number];

// --- Changes -----------------------------------------------------------------------------------

/**
 * The fields a change row names. "added" is the task's first row (after: its ref, title and origin
 * kind), "deleted" its last (before: the same).
 */
export const WORK_CHANGE_FIELDS = [
  "added",
  "deleted",
  "title",
  "description",
  "notes",
  "status",
  "stage",
  "mustHave",
  "brandId",
  "organisationId",
  "ref",
  "links",
  "blockedBy",
  "waitingOn",
  "ideaId",
  "ideaBrandId",
  "clipping",
  "typedLinks",
  "measure",
  "check",
  "agentCanBuild",
  "planText",
  "sessions",
] as const;
export type WorkChangeField = (typeof WORK_CHANGE_FIELDS)[number];

const ShortValue = z.union([z.string().max(WORK_LIMITS.recentValue), z.number(), z.boolean(), z.null()]);

/** One of a task's last 20 changes, kept on the task: the short fields keep their value before and after. */
export const RecentSchema = z.object({ at: Canonical, field: z.enum(WORK_CHANGE_FIELDS), who: WhoSchema, before: ShortValue.optional(), after: ShortValue.optional() });
export type WorkRecent = z.infer<typeof RecentSchema>;

// --- Delivery (ADR-0038) -----------------------------------------------------------------------

/**
 * Work's delivery line: where a task's pull requests are, from Building through In review, Merged,
 * In this copy and On for users, each read from evidence by the delivery lane
 * (src/lib/work/delivery/). Kept on the task as `delivery` and `deliveryNextAt`, written by the
 * lane through src/lib/tenant/work.ts (recordWorkDelivery, and deferWorkDeliveries for the next
 * read alone), and never by a person's change; a task writer only sets deliveryNextAt to now when
 * its caller watches delivery and the task gains a pull request or changes a switch. Lenient on read: a
 * value this code can't read is dropped, so it never makes a task unreadable. Never sent as it is
 * kept: every Work response drops both fields, and a view carries a DeliverySummary instead.
 *
 * It keeps a pull request's number, title, state, branch, commit ids and check counts, never its
 * description, comments, author or code. Planned and Measured come from Work's own rows.
 */
export const DELIVERY_LIMITS = {
  /** Pull requests a task's line follows: one per pull request link. */
  prs: WORK_LIMITS.typedLinks,
  /** Switch readings a task keeps: one per switch link. */
  switches: WORK_LIMITS.typedLinks,
  title: 200,
  base: 100,
  etag: 200,
  account: 100,
  /** A delivery row's value before and after. */
  value: 40,
} as const;

/**
 * Why a pull request couldn't be read: the brand has no GitHub connection (no_app) or a classic one
 * (classic), it is a GitLab merge request (gitlab), the three cases of GitHub access (app_missing,
 * permission, not_installed), or GitHub's own answer (not_found, slow_down, error).
 */
export const DELIVERY_READ_WHY = ["no_app", "classic", "gitlab", "app_missing", "permission", "not_installed", "not_found", "slow_down", "error"] as const;
export type DeliveryReadWhy = (typeof DELIVERY_READ_WHY)[number];

/** The rungs the line reads from GitHub and this copy; Planned and Measured are Work's own. */
export const DELIVERY_STEPS = ["building", "in_review", "merged", "in_this_copy", "on_for_users"] as const;
export type DeliveryStep = (typeof DELIVERY_STEPS)[number];

/** The moments a delivery row records: one row per move, never one per push. */
export const DELIVERY_MOMENTS = ["merged", "closed", "checks", "in_this_copy", "left_this_copy", "on_for_users", "off_for_users"] as const;
export type DeliveryMoment = (typeof DELIVERY_MOMENTS)[number];

/** The tools that write the line: the lane in the tick, and a person's Check now. */
export const DELIVERY_TOOLS = ["delivery_lane", "check_now"] as const;
export type DeliveryTool = (typeof DELIVERY_TOOLS)[number];

export const DELIVERY_PR_STATES = ["draft", "open", "merged", "closed"] as const;
export const DELIVERY_CHECK_STATES = ["none", "running", "waiting", "passing", "failing"] as const;
export const DELIVERY_HERE_STATES = ["unknown", "not_yet", "here", "left"] as const;
/**
 * Why where the code is can't be said: this copy's commit unknown, a commit GitHub doesn't have, no
 * own repo, a repository GitHub won't compare, or a compare whose answer couldn't be read.
 */
export const DELIVERY_HERE_WHY = ["commit_unknown", "commit_not_on_github", "no_own_repo", "compare_off", "compare_unreadable"] as const;
export const DELIVERY_SWITCH_STATES = ["on", "off", "not_here"] as const;

const Sha = z.string().regex(/^[0-9a-f]{40}$/);
const Count = z.number().int().min(0).max(1_000_000);
const Etag = z.string().max(DELIVERY_LIMITS.etag);
/** A pull request link's key, as typedLinkKey gives it. */
const PR_KEY = /^pr:(?:github|gitlab):[a-z0-9_.-]+(?:\/[a-z0-9_.-]+){1,9}#[1-9]\d{0,9}$/;

/** A read that worked, or why it didn't: since when, until when for slow_down, and the GitHub account (owners and admins only). */
export const DeliveryReadSchema = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    why: z.enum(DELIVERY_READ_WHY),
    since: Canonical,
    until: Canonical.optional(),
    account: z.string().max(DELIVERY_LIMITS.account).optional(),
  }),
]);
export type DeliveryRead = z.infer<typeof DeliveryReadSchema>;

/** One commit's checks, counted: the head commit's while open, then the merge commit's until they settle. */
export const DeliveryChecksSchema = z.object({
  on: z.enum(["head", "merge"]),
  sha: Sha,
  state: z.enum(DELIVERY_CHECK_STATES),
  passed: Count,
  failed: Count,
  running: Count,
  total: Count,
  at: Canonical,
  settledAt: Canonical.nullable(),
});
export type DeliveryChecks = z.infer<typeof DeliveryChecksSchema>;

/** Whether this copy runs the merge commit: null for another repo's pull request. */
export const DeliveryHereSchema = z.object({
  state: z.enum(DELIVERY_HERE_STATES),
  since: Canonical.nullable(),
  /** This copy's commit the last compare that said where the code is was made with: where it was placed. */
  comparedWith: Sha.nullable(),
  why: z.enum(DELIVERY_HERE_WHY).optional(),
  /** The commit a compare that couldn't say was last made with, kept apart from where the code was placed. */
  triedWith: Sha.optional(),
  /** When that compare is asked again, for code a compare placed: an hour after the first, then a day. None for code no compare placed, asked again only with a new commit (Check now asks at once). */
  retryAt: Canonical.optional(),
});
export type DeliveryHere = z.infer<typeof DeliveryHereSchema>;

/** One pull request on the line. */
export const DeliveryPrSchema = z.object({
  key: z.string().max(240).regex(PR_KEY),
  read: DeliveryReadSchema,
  /** GitHub's words, one line; cleared 30 days after access to the pull request ends. */
  title: oneLine(DELIVERY_LIMITS.title).nullable(),
  state: z.enum(DELIVERY_PR_STATES).nullable(),
  base: oneLine(DELIVERY_LIMITS.base).nullable(),
  headSha: Sha.nullable(),
  mergeCommit: Sha.nullable(),
  mergedAt: Canonical.nullable(),
  checks: DeliveryChecksSchema.nullable(),
  /** Pushes whose checks were read, and how many of them failed: a counter only, never a row. */
  pushes: z.object({ checked: Count, failing: Count }),
  /** Whether its description names this task (a `Work task:` line); null until read. */
  stamped: z.boolean().nullable(),
  here: DeliveryHereSchema.nullable(),
  etag: z.object({ pr: Etag.optional(), runs: Etag.optional(), suites: Etag.optional(), status: Etag.optional() }),
  /** When GitHub last answered a read of it. */
  readAt: Canonical,
  /**
   * The last run that saw it whole: GitHub answered all the line needs (an open pull request's
   * pull, a merged one's due checks and a compare), or there was nothing to ask, and where its code
   * is was said. Only a reading seen whole since the lane's first run after a gap (resumedAt) is a
   * base that rows move from.
   */
  seenAt: Canonical.optional(),
});
export type DeliveryPr = z.infer<typeof DeliveryPrSchema>;

/** A switch the task names, as this copy reads it: only for a pull request from this copy's own repo. */
export const DeliverySwitchSchema = z.object({
  name: z.string().regex(SWITCH_NAME),
  state: z.enum(DELIVERY_SWITCH_STATES),
  /** On here, but its feature is kept for some brands (GRANTED_ONLY_FEATURES or plans). */
  heldBack: z.boolean(),
  since: Canonical.nullable(),
});
export type DeliverySwitch = z.infer<typeof DeliverySwitchSchema>;

export const DeliverySchema = z
  .object({
    prs: z.array(DeliveryPrSchema).max(DELIVERY_LIMITS.prs),
    switches: z.array(DeliverySwitchSchema).max(DELIVERY_LIMITS.switches),
    onForUsersAt: Canonical.nullable(),
    /** False when On for users was the first reading (the baseline), which moves no check. */
    onForUsersObserved: z.boolean(),
    offForUsersAt: Canonical.nullable(),
    forSomeBrands: z.boolean(),
    step: z.enum(DELIVERY_STEPS).nullable(),
    /** The latest time the line went On for users, observed or not: the 30 day watch counts from it. */
    lastOnAt: Canonical.nullable().optional(),
    /**
     * The line said On for users and has read nothing since that shows users without it (a switch not
     * on, code not here for this copy's commit, or a pull request merged since): a return to On for
     * users while it holds is the same On, with no row.
     */
    onKept: z.boolean().optional(),
  })
  .superRefine((d, c) => {
    if (new Set(d.prs.map((p) => p.key)).size !== d.prs.length) c.addIssue({ code: "custom", path: ["prs"], message: "each pull request once" });
    if (new Set(d.switches.map((s) => s.name)).size !== d.switches.length) c.addIssue({ code: "custom", path: ["switches"], message: "each switch once" });
  });
export type WorkDelivery = z.infer<typeof DeliverySchema>;

/** What a delivery row says about the move: the pull request, the switches, the commit or the check counts. Never a title. */
export const DeliveryDetailSchema = z.object({
  pr: z
    .object({
      provider: z.enum(["github", "gitlab"]),
      repo: z.string().max(200).regex(REPO_PATH),
      number: z.number().int().min(1).max(2_147_483_647),
    })
    .nullable(),
  switches: z.array(z.string().regex(SWITCH_NAME)).max(DELIVERY_LIMITS.switches).optional(),
  commit: Sha.optional(),
  sha: Sha.optional(),
  passed: Count.optional(),
  failed: Count.optional(),
  forSomeBrands: z.boolean().optional(),
  /** When GitHub says it happened (a merge's merged_at). */
  githubAt: Canonical.optional(),
});
export type DeliveryDetail = z.infer<typeof DeliveryDetailSchema>;

// --- Tasks -------------------------------------------------------------------------------------

/**
 * The stored `open`: not Done or Dropped, or Done while a measure's check still waits for its read,
 * so the (organisationId, open, closedAt) read finds the task when its check comes due.
 */
export function workTaskOpen(t: { status: WorkStatus; check: Pick<WorkCheck, "setBy"> | null }): boolean {
  if (!isClosedStatus(t.status)) return true;
  return t.status === "done" && t.check?.setBy === SET_BY_MEASURE;
}

/**
 * On the Open list and in its count (the plan's small call): not Done or Dropped, or Done while
 * its measure's check is due. A Done task whose check is still to come is closed until then.
 */
export function onOpenList(t: { status: WorkStatus; check: Pick<WorkCheck, "setBy" | "at"> | null }, now: Date): boolean {
  if (!isClosedStatus(t.status)) return true;
  return t.status === "done" && t.check?.setBy === SET_BY_MEASURE && t.check.at !== null && Date.parse(t.check.at) <= now.getTime();
}

export const WorkTaskSchema = z
  .object({
    id: WorkTaskIdSchema,
    organisationId: OrganisationIdSchema,
    /** The brand it names; null for a whole business task. */
    brandId: TenantId.nullable(),
    /** The brand it was added from: its region and, for a whole business task, its time zone. */
    addedFrom: TenantId,
    /** The regional database it is kept in. Never changes. */
    region: RegionSchema,
    ref: WorkRefSchema,
    title: oneLine(WORK_LIMITS.title).min(1),
    description: z.string().max(WORK_LIMITS.description),
    notes: z.string().max(WORK_LIMITS.notes),
    status: z.enum(WORK_STATUSES),
    open: z.boolean(),
    stage: z.enum(COMPANY_STAGE_IDS).nullable(),
    mustHave: z.boolean(),
    links: z.array(WorkLinkSchema).max(WORK_LIMITS.links),
    blockedBy: z.array(WorkTaskIdSchema).max(WORK_LIMITS.blockedBy),
    waitingOn: oneLine(WORK_LIMITS.waitingOn).nullable(),
    /** The idea this task became (Make it an idea), and the brand it is in. */
    ideaId: PlainId.nullable(),
    ideaBrandId: TenantId.nullable(),
    clipping: ClippingSchema.nullable(),
    typedLinks: z.array(TypedLinkSchema).max(WORK_LIMITS.typedLinks),
    measure: MeasureSchema.nullable(),
    origin: OriginSchema,
    /**
     * Agent can build: who ticked it and when, set by people only (K's Work slice, decision 11).
     * Missing on tasks kept before it, which read as not ticked.
     */
    agentCanBuild: z.object({ by: MemberId, at: Canonical }).nullable().optional(),
    check: CheckSchema.nullable(),
    /** check !== null, so checks are found by equality alone. */
    hasCheck: z.boolean(),
    recent: z.array(RecentSchema).max(WORK_LIMITS.recent),
    createdAt: Canonical,
    updatedAt: Canonical,
    /** When it went Done or Dropped; null while open (never missing: the list orders by it). */
    closedAt: Canonical.nullable(),
    /**
     * The delivery line (ADR-0038), written only by the lane's recordWorkDelivery. Missing on tasks
     * with no pull request read yet; dropped on read when this code can't read it.
     */
    delivery: DeliverySchema.nullable().optional().catch(undefined),
    /** When the delivery lane reads this task next; null stops it. Missing on tasks it never read. */
    deliveryNextAt: Canonical.nullable().optional().catch(undefined),
  })
  .superRefine((t, c) => {
    const issue = (path: string, message: string) => c.addIssue({ code: "custom", path: [path], message });
    if (t.hasCheck !== (t.check !== null)) issue("hasCheck", "hasCheck says whether there is a check");
    if (isClosedStatus(t.status) !== (t.closedAt !== null)) issue("closedAt", "a Done or Dropped task has closedAt, an open one null");
    if (t.open !== workTaskOpen(t)) issue("open", "open follows the status and a measure's check");
    if ((t.ideaId === null) !== (t.ideaBrandId === null)) issue("ideaBrandId", "an idea names its brand");
    if (t.blockedBy.includes(t.id) || new Set(t.blockedBy).size !== t.blockedBy.length) issue("blockedBy", "a task never blocks itself, and names each blocker once");
    if (t.check?.taskId === t.id) issue("check", "a task never waits for itself");
    if (t.check?.setBy === SET_BY_MEASURE && (!t.measure || t.measure.kind === "done")) issue("check", "a measure's check needs a measure that isn't Done is the win");
  });
export type WorkTask = z.infer<typeof WorkTaskSchema>;

/** The task without its delivery fields, which the lane writes on its own: what a person's edit compares against. */
export function taskForCompare<T extends Partial<Pick<WorkTask, "delivery" | "deliveryNextAt">>>(t: T): Omit<T, "delivery" | "deliveryNextAt"> {
  const { delivery: _delivery, deliveryNextAt: _next, ...rest } = t;
  return rest;
}

// --- Decisions ---------------------------------------------------------------------------------

export const DECISION_OPTION_IDS = ["a", "b", "c", "d"] as const;
export type DecisionOptionId = (typeof DECISION_OPTION_IDS)[number];

export const PLAN_APPROVAL_QUESTION = "Approve the plan";
export const PLAN_APPROVAL_OPTIONS = [
  { id: "a", label: "Approve" },
  { id: "b", label: "Change it" },
  { id: "c", label: "Not now" },
] as const satisfies ReadonlyArray<{ id: DecisionOptionId; label: string }>;

/** Why a person approved a plan, in one tap (WORK_SIGNALS_ENABLED): always optional, and only on Approve. */
export const APPROVE_REASONS = ["as_written", "after_chat", "good_enough"] as const;
export type ApproveReason = (typeof APPROVE_REASONS)[number];

/**
 * A plan approval's question, in any case or spacing: nobody drafts or recommends one. Read in
 * time that grows with its length only: anything longer than a question may be is not one, and
 * the trailing marks are stripped by a loop (an anchored regex backtracks over a long run of them).
 */
export function isPlanApprovalQuestion(q: string): boolean {
  const t = q.trim();
  if (t.length > WORK_LIMITS.question) return false;
  const s = t.toLowerCase().replace(/\s+/g, " ");
  let end = s.length;
  while (end > 0 && ".?!".includes(s[end - 1]!)) end -= 1;
  return s.slice(0, end) === PLAN_APPROVAL_QUESTION.toLowerCase();
}

/** Worked out, never sent: whether the choice took the recommended option; null with no choice or no recommendation. */
export function agreedOf(d: { recommended: { option: string } | null; chosen: { option: string } | null }): boolean | null {
  return d.recommended && d.chosen ? d.recommended.option === d.chosen.option : null;
}

export const DecisionSchema = z
  .object({
    question: oneLine(WORK_LIMITS.question).min(1),
    options: z
      .array(z.object({ id: z.enum(DECISION_OPTION_IDS), label: oneLine(WORK_LIMITS.optionLabel).min(1) }))
      .min(2)
      .max(4),
    recommended: z
      .object({
        option: z.enum(DECISION_OPTION_IDS),
        by: z.object({ kind: z.enum(["vizzy", "coding_agent"]), name: oneLine(80).min(1).optional() }),
        reason: z.string().min(1).max(WORK_LIMITS.reason),
      })
      .nullable(),
    chosen: z.object({ option: z.enum(DECISION_OPTION_IDS), by: MemberId }).nullable(),
    agreed: z.boolean().nullable(),
    why: z.string().max(WORK_LIMITS.why).nullable(),
    /** The decision row a changed mind replaces: a new row, the first kept. */
    replaces: WorkLogIdSchema.nullable(),
    /**
     * On a plan approval: the plan it approves, an outside page by its url and version, or a
     * version kept in Work by its id (with its version), so the approved words can't change after.
     * An outside page saved with a step names it, so its approval never counts for the other step.
     */
    plan: z
      .object({ url: PlanUrlSchema.optional(), planId: WorkPlanIdSchema.optional(), version: oneLine(WORK_LIMITS.planVersion).min(1).optional(), step: z.enum(PLAN_STEPS).optional() })
      .nullable(),
    /** On a plan approved: why, when the person said (WORK_SIGNALS_ENABLED). Missing means they skipped it, or weren't asked. */
    approveReason: z.enum(APPROVE_REASONS).optional(),
    /**
     * Where the choice was made, when it wasn't on Work (WORK_SIGNALS_ENABLED): "chat" for one a
     * person made in their coding agent's chat and recorded themselves. It has no recommendation, as
     * the pick was theirs from the start, so it never counts as an agent's pick taken or overruled.
     */
    chosenIn: z.literal("chat").optional(),
  })
  .superRefine((d, c) => {
    const issue = (path: string, message: string) => c.addIssue({ code: "custom", path: [path], message });
    if (d.options.some((o, i) => o.id !== DECISION_OPTION_IDS[i])) issue("options", "options are a, b, c and d, in order");
    const ids = new Set(d.options.map((o) => o.id));
    if (d.recommended && !ids.has(d.recommended.option)) issue("recommended", "the recommended pick is one of the options");
    if (d.chosen && !ids.has(d.chosen.option)) issue("chosen", "the choice is one of the options");
    if (d.agreed !== agreedOf(d)) issue("agreed", "agreed is worked out from the pick and the choice");
    if (d.approveReason && !(d.plan && d.chosen?.option === "a")) issue("approveReason", "a reason to approve goes only with a plan approved");
    if (d.chosenIn && (d.plan || !d.chosen || d.recommended)) issue("chosenIn", "a choice made in chat has a choice, no recommendation, and is never a plan approval");
    if (d.plan) {
      if ((d.plan.url === undefined) === (d.plan.planId === undefined)) issue("plan", "a plan approval names an outside page or a version kept in Work, never both");
      if (d.plan.planId !== undefined && d.plan.version === undefined) issue("plan", "a kept version's approval names its version");
      if (d.question !== PLAN_APPROVAL_QUESTION) issue("question", `a plan approval asks "${PLAN_APPROVAL_QUESTION}"`);
      if (d.options.length !== PLAN_APPROVAL_OPTIONS.length || d.options.some((o, i) => o.label !== PLAN_APPROVAL_OPTIONS[i]!.label)) {
        issue("options", "a plan approval's options are Approve, Change it and Not now");
      }
      if (d.recommended) issue("recommended", "nobody recommends approving a plan");
    } else if (isPlanApprovalQuestion(d.question)) {
      issue("plan", "a plan approval names the plan link and version it approves");
    }
  });
export type WorkDecision = z.infer<typeof DecisionSchema>;

// --- Log rows ----------------------------------------------------------------------------------

export const WORK_LOG_KINDS = ["entry", "change", "check", "decision", "delivery", "retro"] as const;
export type WorkLogKind = (typeof WORK_LOG_KINDS)[number];

export const ENTRY_STATES = ["doing", "done", "blocked", "waiting"] as const;
export type EntryState = (typeof ENTRY_STATES)[number];

/**
 * The steps a Log entry can say it took towards the people who use the work (how you ship,
 * WORK_SHIP_PATH_ENABLED), in the order they usually come. Work learns each repo's path from them,
 * beside what the delivery line reads (src/lib/work/shipPath/).
 */
export const SHIP_STEPS = ["pushed", "pull_request", "merged", "deployed", "promoted", "switched_on", "published", "released", "checked"] as const;
export type ShipStep = (typeof SHIP_STEPS)[number];
/** Who takes a step: a coding agent or a script, or a person. */
export const SHIP_BY = ["agent", "person"] as const;
export type ShipBy = (typeof SHIP_BY)[number];
const SHIP_WHERE = /^[\p{L}\p{N}][\p{L}\p{N}._/-]*(?: [\p{L}\p{N}][\p{L}\p{N}._/-]*){0,2}$/u;
/** Letters that are drawn as a quote mark: the modifier letters, and the ones of Greek, NKo, Latin and Japanese. */
const QUOTE_LIKE = /[\u02B0-\u02FF\u0374\u07F4\u07F5\uA78B\uA78C\uFF9E\uFF9F]/;
const partsOf = (s: string): number => s.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
/**
 * Where a step went: up to three words ("production", "npm", "eu west", "my-notes.example.app") of
 * letters, digits, dots, slashes, dashes and underscores, with at most six parts between those and
 * four joined by dashes or underscores ("prod-eu-west-1"). No letter that looks like a quote mark.
 * Other agents read it back in what they are told to do next, so it is a name and never a sentence
 * or a command.
 */
export const isShipPlace = (s: string): boolean =>
  s.length <= WORK_LIMITS.shipWhere && SHIP_WHERE.test(s) && !QUOTE_LIKE.test(s) && partsOf(s) <= 6 && s.split(/[ ./]/).every((label) => partsOf(label) <= 4);
// A refine, not a regex: a tool's JSON Schema would carry the pattern, and not every client reads \p{L}.
export const ShipWhereSchema = z
  .string()
  .trim()
  .max(WORK_LIMITS.shipWhere)
  .refine(isShipPlace, { message: "a short name such as production or app.example.com: up to 3 words and 6 parts, no more than 4 of them joined by dashes, with letters, digits, dots, slashes, dashes and underscores" });
export const EntryShipSchema = z.object({ step: z.enum(SHIP_STEPS), where: ShipWhereSchema.optional(), by: z.enum(SHIP_BY).optional() });
export type EntryShip = z.infer<typeof EntryShipSchema>;

export const CHECK_ACTIONS = ["checked", "look_again", "read"] as const;
export type CheckAction = (typeof CHECK_ACTIONS)[number];

const RowBase = {
  id: WorkLogIdSchema,
  organisationId: OrganisationIdSchema,
  brandId: TenantId.nullable(),
  region: RegionSchema,
  /** The day it belongs to, in the time zone of the brand it was written from. */
  day: DaySchema,
  at: Canonical,
  source: WorkSourceSchema,
};

/** A check marked, moved on or read. A read is taken only on a measure's check. */
export const CheckRowSchema = z
  .object({
    action: z.enum(CHECK_ACTIONS),
    kind: z.enum(CHECK_KINDS),
    /** When the check was due (null on an after_task check). */
    at: Canonical.nullable(),
    /** The next check it set: Look again, Tomorrow, or Too soon to tell's 7 days on. */
    next: Canonical.nullable(),
    measureKind: z.enum(MEASURE_KINDS).nullable(),
    which: z.enum(MEASURE_WHICH).nullable(),
    counted: CountedSchema.nullable(),
    read: z.enum(READS).nullable(),
  })
  .superRefine((r, c) => {
    const onMeasure = r.which !== null;
    if (onMeasure !== (r.measureKind !== null)) c.addIssue({ code: "custom", path: ["measureKind"], message: "a measure's check names its kind and which" });
    if (r.measureKind === "done") c.addIssue({ code: "custom", path: ["measureKind"], message: "Done is the win has no check" });
    if ((r.action === "read") !== (r.read !== null)) c.addIssue({ code: "custom", path: ["read"], message: "a read row carries the read, and only it" });
    if (r.read !== null && !onMeasure) c.addIssue({ code: "custom", path: ["read"], message: "a read is taken only on a measure's check" });
    if (!onMeasure && r.counted !== null) c.addIssue({ code: "custom", path: ["counted"], message: "only a measure's check keeps a count" });
  });
export type WorkCheckRow = z.infer<typeof CheckRowSchema>;

export const WorkLogRowSchema = z.discriminatedUnion("kind", [
  z.object({
    ...RowBase,
    kind: z.literal("entry"),
    taskId: WorkTaskIdSchema.nullable(),
    workstream: oneLine(WORK_LIMITS.workstream).min(1),
    state: z.enum(ENTRY_STATES),
    note: z.string().max(WORK_LIMITS.entryNote),
    links: z.array(WorkLinkSchema).max(WORK_LIMITS.entryLinks),
    /** The coding session whose workstream this row is (K's Work slice, decision S17); missing on everyone else's. */
    sessionId: z.string().regex(WORK_SESSION_ID).optional(),
    /** The step it took towards the people who use the work, when a coding agent said so (WORK_SHIP_PATH_ENABLED). A row whose step can't be read keeps its words. */
    ship: EntryShipSchema.optional().catch(undefined),
  }),
  z.object({
    ...RowBase,
    kind: z.literal("change"),
    taskId: WorkTaskIdSchema,
    field: z.enum(WORK_CHANGE_FIELDS),
    /** The value before and after, each at its field's own cap, so text keeps its full words. */
    before: z.unknown(),
    after: z.unknown(),
    /**
     * The numbers of the tasks Review's Ready to start listed when a person started this one, in
     * order, as the page had them: one started from the same page a moment before is still there
     * (PICKS_KEPT_ENABLED, Work task 54). Numbers only, for a later learner: no screen gets them.
     */
    shown: z.array(WorkRefSchema).max(WORK_LIMITS.readyShown).optional(),
  }),
  z.object({ ...RowBase, kind: z.literal("check"), taskId: WorkTaskIdSchema, check: CheckRowSchema }),
  z.object({ ...RowBase, kind: z.literal("decision"), taskId: WorkTaskIdSchema, decision: DecisionSchema }),
  /**
   * A move on the delivery line (ADR-0038), written by the system through recordWorkDelivery: a
   * pull request merged or closed, its merge commit's checks settled, its code in or out of this
   * copy, or its switches on or off for users. One row per move, never one per push.
   */
  z.object({
    ...RowBase,
    kind: z.literal("delivery"),
    taskId: WorkTaskIdSchema,
    moment: z.enum(DELIVERY_MOMENTS),
    before: z.string().max(DELIVERY_LIMITS.value).nullable(),
    after: z.string().max(DELIVERY_LIMITS.value),
    detail: DeliveryDetailSchema,
  }),
  /**
   * The weekly retro's entry (learning loops step 6, LOOPS_RETRO_ENABLED), written by the system
   * through appendRetroRow: one row per home organisation and ISO week, about no task and no brand,
   * for the people who run the copy only. The Log's year long reads leave `retro` out (a row then
   * comes back as its base fields and kind), and only a read by id loads it.
   */
  z.object({
    ...RowBase,
    kind: z.literal("retro"),
    brandId: z.null(),
    retro: RetroEntrySchema.optional(),
  }),
]);
export type WorkLogRow = z.infer<typeof WorkLogRowSchema>;
export type WorkLogRowOf<K extends WorkLogKind> = Extract<WorkLogRow, { kind: K }>;

// --- Plan versions -----------------------------------------------------------------------------

/** A text's length in UTF-8 bytes, in the browser and on the server. */
export function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).length;
}

/**
 * One plan version kept in Work (`work_plans`, K's Work slice, decision 10), in the regional
 * database beside its task, written only through src/lib/tenant/work.ts. Created once and never
 * changed, except that removing its text (a key, a password or someone's personal details in it)
 * blanks `text` and keeps everything else. A plan approval names its id, so the words a person
 * approved can't change after. Deleted with its task, and erased with its organisation.
 *
 * Its id is worked out from its task, step and number (src/lib/tenant/work.ts), so two saves at
 * once can't both take one number, and a task's versions are found by id.
 */
export const WorkPlanSchema = z
  .object({
    id: WorkPlanIdSchema,
    organisationId: OrganisationIdSchema,
    /** The task's brand; null for a whole business task. */
    brandId: TenantId.nullable(),
    region: RegionSchema,
    taskId: WorkTaskIdSchema,
    step: z.enum(PLAN_STEPS),
    /** Its number in the step, from 1. */
    n: z.number().int().min(1).max(WORK_LIMITS.planVersions),
    title: oneLine(WORK_LIMITS.planTitle).min(1),
    /** Markdown, as its writer wrote it; "" once removed. */
    text: z.string().max(WORK_LIMITS.planText),
    /** SHA-256 hex of the text as saved, kept after a removal. */
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    lines: z.number().int().min(1),
    by: WhoSchema,
    /** For a coding agent: the app its key was made for, and its session. */
    app: z.enum(WORK_KEY_APPS).nullable(),
    session: PlainId.nullable(),
    /** The version before it in the step; null for the first. */
    replaces: WorkPlanIdSchema.nullable(),
    at: Canonical,
    removed: z.object({ by: MemberId, at: Canonical }).nullable(),
  })
  .superRefine((p, c) => {
    const issue = (path: string, message: string) => c.addIssue({ code: "custom", path: [path], message });
    if (p.removed === null && p.text.length === 0) issue("text", "a plan version has its text, until it is removed");
    if (p.removed !== null && p.text !== "") issue("text", "a removed version keeps no text");
    if (utf8Bytes(p.text) > WORK_LIMITS.planBytes) issue("text", `a plan version's text is at most ${WORK_LIMITS.planBytes} bytes`);
    if ((p.n === 1) !== (p.replaces === null)) issue("replaces", "every version but the first replaces the one before");
    if ((p.by.kind === "coding_agent") !== (p.app !== null)) issue("app", "a coding agent's version names its app, and only it");
  });
export type WorkPlan = z.infer<typeof WorkPlanSchema>;
