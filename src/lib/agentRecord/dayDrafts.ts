import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { listRecentAgentActions } from "@/lib/ontology/agentActions";
import type { EventActor } from "@/lib/ontology/events";
import { reviewIdOfDraft } from "@/lib/review/ids";
import { AgentActionSchema, type AgentAction, type AgentActionId, type AgentActionState, type AgentName, type DeclineWhy } from "@/lib/types/agentAction";
import { decidedByOf } from "./agentDrafts";
import { lineFor, SOURCES, type SourceLine } from "./sources";

/**
 * One day of the agent record (ADR-0026 decision 10, ADR-0027), for Work's Log: what Vizzy, research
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
 *   it, and names its day. Superseded with no newer save of the same draft (a brand map run a newer
 *   research run replaced) reads as replaced.
 * - A record closed as declined kept no label (clearDetailsOnClose), so dismissed, gone and nobody
 *   decided rows show the kind word only.
 * - While it waits, a row names the Review row that lists it (src/lib/review/ids.ts).
 */

/** Each state's page in a day's read. */
export const DAY_PAGE = 20;
/** The most "saved again later" reads one call makes. */
export const LATER_READS = 20;
/** The records one draft's equality read takes (a draft saved again more often than this in its life may show an older one). */
const SAME_DRAFT_READ = 50;
const STATES: readonly AgentActionState[] = ["proposed", "acted", "declined"];

/**
 * What became of a draft: waiting; kept (with the line's word); dismissed by a person; saved again
 * later (superseded); replaced by newer research; gone (stale); nobody decided (expired).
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

/** One action's records made in the range, in each of the three states, a page each, newest first within a state. */
export async function actionsMadeBetween(ctx: TenantContext, action: string, range: { from: string; to: string }, db?: FirestoreLike): Promise<{ rows: AgentAction[]; atLeast: boolean }> {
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

  const drafts = rows.map(({ a, line }): DayDraft => {
    const standing = standingOf(a, line.kept, nowIso);
    const found = laterOf.get(a.id);
    // Read, with no newer save of the same draft: a newer run replaced it.
    if (standing.outcome === "superseded" && found === null) standing.outcome = "replaced";
    const laterLine = found ? (lineFor(found.action) ?? line) : null;
    const laterStanding = found && laterLine ? standingOf(found, laterLine.kept, nowIso) : null;
    const later =
      found && laterStanding
        ? {
            ...laterStanding,
            id: found.id,
            made: found.createdAt,
            label: labelOf(found),
            href: found.review?.href ?? null,
            reviewId: laterStanding.outcome === "waiting" ? reviewIdOfDraft(found.draft, found.proposal) : null,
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
      reviewId: standing.outcome === "waiting" ? reviewIdOfDraft(a.draft, a.proposal) : null,
      later,
    };
  });
  return { drafts, atLeast };
}
