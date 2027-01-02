import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { listRecentAgentActions, listRecentAgentActionsKept } from "@/lib/ontology/agentActions";
import type { EventActor } from "@/lib/ontology/events";
import { journeyListed, launchJourneyListed, planListedFor, planReviewId, REVIEW_IDS, reviewIdOfDraft, ROW_BY_DRAFT } from "@/lib/review/ids";
import { AgentActionSchema, type AgentAction, type AgentActionId, type AgentActionState, type AgentName, type DeclineWhy } from "@/lib/types/agentAction";
import { decidedByOf } from "./agentDrafts";
import { readMapLists, runState, runVerdict, type MapLists } from "./mapRuns";
import { lineFor, SOURCES, type SourceLine } from "./sources";

/**
 * One day of the agent record (ADR-0026 decision 10, ADR-0031), for Work's Log: what Vizzy, research
 * and the autopilot drafted for one brand in a range (the shown day's wall clock bounds), and what
 * became of each as it stands now. Read only, and nothing is kept: the rows are worked out from the
 * records on each read, so the Log is a view over the same records Review and get_drafts read.
 *
 * - Each line in each of proposed, acted and declined, 20 a page, through (action, state,
 *   createdAt desc) bounded to the range: `atLeast` when a page is full. Admin only lines (styles
 *   and notes) only for admins.
 * - One row per draft (its kind and ref): the newest record that day wins, so a re-save the same
 *   day shows once. A journey Vizzy drafted and then styled is one draft.
 * - A record Vizzy saved again on a later day (superseded) reads that draft's newest record, by
 *   equality on its kind and ref, any state, as openRecordsFor does without the state: at most 20
 *   such reads a call, `atLeast` past that. The row takes that record's label and what became of
 *   it, and names its day. A brand map run superseded with nothing newer saved (a newer research
 *   run replaced it) reads as replaced; any other draft stays saved again later, with no day to
 *   name (saved again while the record was off, or past the equality read).
 * - A brand map run closes from the map's own lists in the daily catch-up, never when a person
 *   decides on the map. So while its record still waits, the run is worked out from the map's
 *   lists now, as the catch-up will close it (mapRuns.ts), with no write: at most MAP_RUN_READS a
 *   call, the rest as recorded.
 * - A record closed as declined kept no label (clearDetailsOnClose), so dismissed, gone and nobody
 *   decided rows show the kind word only.
 * - While it waits, a row names the Review row that lists it (src/lib/review/ids.ts). Review lists
 *   a journey, a launch's welcome emails or a plan only while the draft allows (a journey never
 *   published, a plan with nothing approved), so those drafts are read by id and checked by
 *   Review's own rules, at most REVIEW_READS a call. One Review doesn't list names none.
 */

/** Each state's page in a day's read. */
export const DAY_PAGE = 20;
/** The most "saved again later" reads one call makes. */
export const LATER_READS = 20;
/** The most waiting brand map runs one call works out from the map's lists. */
export const MAP_RUN_READS = 20;
/** The most journeys and plans one call reads by id to see whether Review lists them. */
export const REVIEW_READS = 20;
/** The records one draft's equality read takes (a draft saved again more often than this in its life may show an older one). */
const SAME_DRAFT_READ = 50;
const STATES: readonly AgentActionState[] = ["proposed", "acted", "declined"];

/**
 * What became of a draft: waiting; kept (with the line's word); dismissed by a person; saved again
 * later (superseded); replaced by newer research (a brand map run only); gone (stale); nobody
 * decided (expired).
 */
export type DayOutcome = "waiting" | "kept" | "dismissed" | "superseded" | "replaced" | "stale" | "expired";

/** What became of one record, as it stands now. */
export interface DraftStanding {
  outcome: DayOutcome;
  /** The line's word for a kept draft ("published", "turned on"), or "added" for a Work task; null unless kept. */
  keptAs: string | null;
  /** Who kept or dismissed it, as stored; null while it waits. */
  decidedBy: EventActor | null;
  decidedAt: string | null;
  /** Kept after a person's edits; null when unknown or not kept. */
  edited: boolean | null;
  /** A brand map run's accepted suggestions, or the items a learning run kept; null when none were counted. */
  kept: number | null;
  /** A brand map run's dismissed suggestions, when it was kept. */
  dismissed: number | null;
  /** The reason a person tapped when they dismissed it (Work's suggestions), if any. */
  why: DeclineWhy | null;
}

export interface DayDraft extends DraftStanding {
  /** The record's id (aa_…). */
  id: AgentActionId;
  /** The record's line, as get_drafts names it ("lifecycle_journey", "brand_map_research"). */
  key: string;
  agent: AgentName;
  /** The draft as the record names it: its kind (a store) and its id there. */
  draft: { kind: string; ref: string } | null;
  /** The brand's own name for the draft, while the record keeps one. */
  label: string | null;
  /** When it was saved: the record's createdAt. */
  made: string;
  /** Who asked: the member in the chat or on the page, or the system for the autopilot. */
  requestedBy: EventActor;
  /** The draft's own page, as the record keeps it. */
  href: string | null;
  /** The Review row that lists it while it waits; null once decided. */
  reviewId: string | null;
  /** Saved again later: the draft's newest record, with its day (made), label and what became of it. */
  later: (DraftStanding & { id: AgentActionId; made: string; label: string | null; href: string | null; reviewId: string | null }) | null;
}

export interface DayDrafts {
  /** Newest first. */
  drafts: DayDraft[];
  /** A page was full, or there were more rows saved again later than the reads allowed: say "at least". */
  atLeast: boolean;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The label the record keeps: an acted one moved it to `result`, an open one has it in `proposal`. */
export function labelOf(a: Pick<AgentAction, "result" | "proposal">): string | null {
  const r = a.result?.label;
  if (typeof r === "string" && r) return r;
  const p = a.proposal?.label;
  return typeof p === "string" && p ? p : null;
}

/** What became of a record as it stands now, with `keptWord` for a kept one. One past its expiry and not yet swept is nobody's decision. */
export function standingOf(a: AgentAction, keptWord: string, nowIso: string): DraftStanding {
  const none: DraftStanding = { outcome: "waiting", keptAs: null, decidedBy: null, decidedAt: null, edited: null, kept: null, dismissed: null, why: null };
  if (a.state === "proposed" || a.state === "approved") return { ...none, outcome: a.expiresAt > nowIso ? "waiting" : "expired" };
  const decidedBy = decidedByOf(a);
  if (a.state === "acted" || a.state === "undone") {
    const r = a.result ?? {};
    // The record keeps "edited" as a yes or no; a Work suggestion keeps the fields a person changed.
    const edited = typeof r.edited === "boolean" ? r.edited : Array.isArray(r.edited) ? r.edited.length > 0 : null;
    return { ...none, outcome: "kept", keptAs: keptWord, decidedBy, decidedAt: a.actedAt ?? a.decidedAt, edited, kept: num(r.kept), dismissed: num(r.dismissed) };
  }
  const at = { decidedBy, decidedAt: a.decidedAt };
  switch (a.declined?.reason) {
    case "dismissed":
      return { ...none, ...at, outcome: "dismissed", why: a.declined?.why ?? null };
    case "superseded":
      return { ...none, ...at, outcome: "superseded" };
    case "stale":
      return { ...none, ...at, outcome: "stale" };
    default:
      return { ...none, ...at, outcome: "expired" };
  }
}

/**
 * One action's records made in the range, in each of the three states, a page each, newest first
 * within a state. With `keep`, only the records it takes, read a page at a time until a page's
 * worth are kept in each state (listRecentAgentActionsKept), so another agent's records never push
 * them out, and `atLeast` says only that the kept ones may be more than were read.
 */
export async function actionsMadeBetween(
  ctx: TenantContext,
  action: string,
  range: { from: string; to: string },
  db?: FirestoreLike,
  keep?: (a: AgentAction) => boolean,
): Promise<{ rows: AgentAction[]; atLeast: boolean }> {
  if (keep) {
    const kept = await Promise.all(STATES.map((state) => listRecentAgentActionsKept(ctx, { action, state, limit: DAY_PAGE, keep, createdFrom: range.from, createdBefore: range.to, db })));
    return { rows: kept.flatMap((p) => p.rows).filter((a) => a.tenantId === ctx.tenantId), atLeast: kept.some((p) => p.more) };
  }
  const pages = await Promise.all(STATES.map((state) => listRecentAgentActions(ctx, { action, state, limit: DAY_PAGE, createdFrom: range.from, createdBefore: range.to, db })));
  return { rows: pages.flat().filter((a) => a.tenantId === ctx.tenantId), atLeast: pages.some((p) => p.length === DAY_PAGE) };
}

/** A draft's newest record, any state, by equality on its kind and ref only (no composite index). */
export async function newestRecordOf(ctx: TenantContext, draft: { kind: string; ref: string }, db?: FirestoreLike): Promise<AgentAction | null> {
  const rows = await forTenant(ctx, db).agentActions.find({
    where: [
      ["draft.kind", "==", draft.kind],
      ["draft.ref", "==", draft.ref],
    ],
    limit: SAME_DRAFT_READ,
  });
  let newest: AgentAction | null = null;
  for (const row of rows) {
    const r = AgentActionSchema.safeParse(row);
    if (!r.success || r.data.tenantId !== ctx.tenantId) continue;
    const a = r.data as AgentAction;
    if (!newest || a.createdAt > newest.createdAt || (a.createdAt === newest.createdAt && a.id > newest.id)) newest = a;
  }
  return newest;
}

const draftKey = (a: AgentAction) => (a.draft ? `${a.draft.kind}\n${a.draft.ref}` : a.id);

/** Still open and not past its expiry. */
const waits = (a: AgentAction, nowIso: string) => (a.state === "proposed" || a.state === "approved") && a.expiresAt > nowIso;

/** A line whose records are brand map runs, each closed from the map's lists. */
const isMapRun = (line: SourceLine) => line.catchUp === "brand_map_run";

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const WAITING: DraftStanding = { outcome: "waiting", keptAs: null, decidedBy: null, decidedAt: null, edited: null, kept: null, dismissed: null, why: null };

/**
 * A waiting brand map run as the map's lists stand now: what the catch-up will close it as
 * (runVerdict), or null while any of it still waits. A run with a key still waiting on the map
 * waits, with no read of its proposals. Writes nothing.
 */
async function mapRunNow(ctx: TenantContext, a: AgentAction, line: SourceLine, lists: MapLists, db?: FirestoreLike): Promise<DraftStanding | null> {
  if (listOf(a.proposal?.keys).some((k) => lists.waiting.has(k))) return null;
  const verdict = runVerdict(await runState(ctx, a, lists, db));
  if (!verdict) return null;
  if (verdict.to === "acted") return { ...WAITING, outcome: "kept", keptAs: line.kept, kept: verdict.result.kept, dismissed: verdict.result.dismissed };
  // Nothing newer is saved for a run still open, so one research replaced reads as replaced.
  return { ...WAITING, outcome: verdict.reason === "superseded" ? "replaced" : verdict.reason };
}

/** The waiting runs as the map stands now, by record id: the map's lists read once. */
async function mapRunsNow(ctx: TenantContext, runs: ReadonlyArray<{ a: AgentAction; line: SourceLine }>, db?: FirestoreLike): Promise<Map<AgentActionId, DraftStanding>> {
  const out = new Map<AgentActionId, DraftStanding>();
  if (!runs.length) return out;
  const lists = await readMapLists(ctx, db).catch(() => null);
  if (!lists) return out;
  await Promise.all(
    runs.slice(0, MAP_RUN_READS).map(async ({ a, line }) => {
      const now = await mapRunNow(ctx, a, line, lists, db).catch(() => null);
      if (now) out.set(a.id, now);
    }),
  );
  return out;
}

/** The Review row a journey, a launch's welcome emails or a plan is listed in now, by Review's own rules; null for none. */
async function reviewRowNow(ctx: TenantContext, draft: { kind: string; ref: string }, db?: FirestoreLike): Promise<string | null> {
  switch (draft.kind) {
    case "lifecycle_journey": {
      const j = await forTenant(ctx, db).lifecycleJourneys.getById(draft.ref);
      return j && journeyListed(j) ? REVIEW_IDS.lifecycleJourney(draft.ref) : null;
    }
    case "launch_journey": {
      const repos = forTenant(ctx, db);
      const j = await repos.journeys.getById(draft.ref);
      return j && launchJourneyListed(j, await repos.campaigns.getById(j.campaignId)) ? REVIEW_IDS.launchJourney(draft.ref) : null;
    }
    case "content_plan": {
      // A plan's ref is its programme and its id (planRef).
      const at = draft.ref.indexOf(":");
      if (at <= 0) return null;
      const workspaceId = draft.ref.slice(0, at);
      const plan = await getContentPlan(ctx, workspaceId, draft.ref.slice(at + 1), db);
      return plan && planListedFor(ctx.role, plan) ? planReviewId(workspaceId, plan) : null;
    }
    default:
      return null;
  }
}

/** Review's row for each waiting journey and plan, by draft, for the first REVIEW_READS drafts; one unread names none. */
async function reviewRowsNow(ctx: TenantContext, records: readonly AgentAction[], db?: FirestoreLike): Promise<Map<string, string | null>> {
  const drafts = new Map<string, { kind: string; ref: string }>();
  for (const a of records) if (a.draft && ROW_BY_DRAFT.has(a.draft.kind) && !drafts.has(draftKey(a))) drafts.set(draftKey(a), a.draft);
  const out = new Map<string, string | null>();
  await Promise.all(
    [...drafts].slice(0, REVIEW_READS).map(async ([k, draft]) => {
      out.set(k, await reviewRowNow(ctx, draft, db).catch(() => null));
    }),
  );
  return out;
}

/**
 * What the brand's record lines drafted in [from, to) and what became of each, newest first. A
 * member (`admin` false) gets no styles or notes. `nowMs` is the clock an unswept expiry is read
 * against.
 */
export async function draftsMadeBetween(ctx: TenantContext, q: { from: string; to: string; admin: boolean }, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<DayDrafts> {
  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  const lines = (SOURCES as readonly SourceLine[]).filter((l) => q.admin || !l.adminOnly);
  const read = await Promise.all(lines.map((line) => actionsMadeBetween(ctx, line.action, q, deps.db)));
  let atLeast = read.some((r) => r.atLeast);

  // The newest record of each draft that day.
  const newest = new Map<string, { a: AgentAction; line: SourceLine }>();
  lines.forEach((line, i) => {
    for (const a of read[i]!.rows) {
      const k = draftKey(a);
      const was = newest.get(k);
      if (!was || a.createdAt > was.a.createdAt || (a.createdAt === was.a.createdAt && a.id > was.a.id)) newest.set(k, { a, line });
    }
  });
  const rows = [...newest.values()].sort((x, y) => y.a.createdAt.localeCompare(x.a.createdAt) || y.a.id.localeCompare(x.a.id));

  // Saved again later: the draft's newest record, for the first LATER_READS of them.
  const superseded = rows.filter((r) => r.a.state === "declined" && r.a.declined?.reason === "superseded" && r.a.draft);
  if (superseded.length > LATER_READS) atLeast = true;
  const laterOf = new Map<AgentActionId, AgentAction | null>();
  await Promise.all(
    superseded.slice(0, LATER_READS).map(async ({ a }) => {
      const found = await newestRecordOf(ctx, a.draft!, deps.db).catch(() => undefined);
      if (found !== undefined) laterOf.set(a.id, found && found.id !== a.id && found.createdAt >= a.createdAt ? found : null);
    }),
  );

  // The records still waiting that the rows show, each row's own and the newer save it points at:
  // a brand map run worked out from the map now, and Review's row for a journey or a plan.
  const shown: Array<{ a: AgentAction; line: SourceLine }> = [];
  for (const r of rows) {
    shown.push(r);
    const found = laterOf.get(r.a.id);
    if (found) shown.push({ a: found, line: lineFor(found.action) ?? r.line });
  }
  const waiting = shown.filter(({ a }) => waits(a, nowIso));
  const [runsNow, rowsNow] = await Promise.all([mapRunsNow(ctx, waiting.filter(({ line }) => isMapRun(line)), deps.db), reviewRowsNow(ctx, waiting.map(({ a }) => a), deps.db)]);
  const standingNow = (a: AgentAction, line: SourceLine): DraftStanding => ({ ...(runsNow.get(a.id) ?? standingOf(a, line.kept, nowIso)) });
  const reviewIdNow = (a: AgentAction, s: DraftStanding): string | null => {
    if (s.outcome !== "waiting") return null;
    return a.draft && ROW_BY_DRAFT.has(a.draft.kind) ? (rowsNow.get(draftKey(a)) ?? null) : reviewIdOfDraft(a.draft, a.proposal);
  };

  const drafts = rows.map(({ a, line }): DayDraft => {
    const standing = standingNow(a, line);
    const found = laterOf.get(a.id);
    // A brand map run read with no newer save of it: a newer research run replaced it. Any other
    // draft was saved again where the record didn't keep it (while it was off): saved again later.
    if (standing.outcome === "superseded" && found === null && isMapRun(line)) standing.outcome = "replaced";
    const laterLine = found ? (lineFor(found.action) ?? line) : null;
    const laterStanding = found && laterLine ? standingNow(found, laterLine) : null;
    // The newer save is the draft's newest record, so nothing is newer: a run superseded there was
    // replaced by research, and reads so on both days.
    if (laterStanding?.outcome === "superseded" && laterLine && isMapRun(laterLine)) laterStanding.outcome = "replaced";
    const later =
      found && laterStanding
        ? {
            ...laterStanding,
            id: found.id,
            made: found.createdAt,
            label: labelOf(found),
            href: found.review?.href ?? null,
            reviewId: reviewIdNow(found, laterStanding),
          }
        : null;
    return {
      ...standing,
      id: a.id,
      key: line.key,
      agent: a.agent,
      draft: a.draft ? { kind: a.draft.kind, ref: a.draft.ref } : null,
      label: labelOf(a) ?? later?.label ?? null,
      made: a.createdAt,
      requestedBy: a.requestedBy,
      href: a.review?.href ?? null,
      reviewId: reviewIdNow(a, standing),
      later,
    };
  });
  return { drafts, atLeast };
}
