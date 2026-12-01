import { expireAgentActions, forTenant, type WhereClause } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ReviewItem } from "@/lib/review/summary";
import { REVIEW_IDS } from "@/lib/review/ids";
import { AgentActionSchema, type AgentAction, type AgentActionId, type AgentActionState } from "@/lib/types/agentAction";
import type { ContactPersonId } from "./person";

/**
 * Reading agent actions (agent_actions), and turning an open one into a Review item. Writes are
 * in src/lib/tenant/agentActions.ts (proposeAgentAction and the rest, from @/lib/tenant).
 *
 * Open actions are listed per action, so one consumer's backlog can never push another's items
 * out of Review or its count. Every action expires within 90 days, so a person's open actions stay
 * a bounded set; their full agent history is listPersonEvents with the agent.* kinds.
 */

const OPEN_PAGE = { default: 50, max: 200 } as const;
const PERSON_PAGE = { default: 100, max: 200 } as const;

function clamp(limit: number | undefined, bounds: { default: number; max: number }): number {
  const n = Math.floor(limit ?? bounds.default);
  return Math.min(Math.max(1, Number.isFinite(n) ? n : bounds.default), bounds.max);
}

/** Parsed rows only: one that fails is dropped with a count, never its contents. */
function parsed(ctx: TenantContext, rows: readonly unknown[]): AgentAction[] {
  const out: AgentAction[] = [];
  for (const row of rows) {
    const r = AgentActionSchema.safeParse(row);
    if (r.success) out.push(r.data as AgentAction);
  }
  if (out.length < rows.length) console.warn(`[ontology] dropped ${rows.length - out.length} unreadable agent actions tenant=${ctx.tenantId}`);
  return out;
}

const newestFirst = (a: AgentAction, b: AgentAction) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);

export async function getAgentAction(ctx: TenantContext, id: AgentActionId, opts: { db?: FirestoreLike } = {}): Promise<AgentAction | null> {
  const row = await forTenant(ctx, opts.db).agentActions.getById(id);
  return row ? (parsed(ctx, [row])[0] ?? null) : null;
}

/**
 * One action's open suggestions, newest first (index c: action and state, createdAt desc).
 * Ones past their expiry are left out (the sweep declines them). A caller with two actions calls
 * it twice.
 */
export async function listOpenAgentActions(
  ctx: TenantContext,
  opts: { action: string; limit?: number; now?: string; db?: FirestoreLike },
): Promise<AgentAction[]> {
  const rows = await forTenant(ctx, opts.db).agentActions.find({
    where: [
      ["action", "==", opts.action],
      ["state", "==", "proposed"],
    ],
    orderBy: [["createdAt", "desc"]],
    limit: clamp(opts.limit, OPEN_PAGE),
  });
  const now = opts.now ?? new Date().toISOString();
  return parsed(ctx, rows).filter((a) => a.expiresAt > now);
}

/**
 * How many of one action are open from one agent in the brand: an equality only count (action,
 * state proposed, agent), which single field indexes serve. Ones past their expiry still count
 * until the sweep declines them, so a cap read from it errs strict. For a coding agent's caps on
 * what waits in Review (K's Work slice): 10 suggestions and 10 drafted decisions a brand.
 */
export async function countOpenAgentActions(ctx: TenantContext, opts: { action: string; agent: AgentAction["agent"]; db?: FirestoreLike }): Promise<number> {
  return forTenant(ctx, opts.db).agentActions.count([
    ["action", "==", opts.action],
    ["state", "==", "proposed"],
    ["agent", "==", opts.agent],
  ]);
}

/**
 * One agent's open actions of one kind in the brand, newest first: an equality only read (action,
 * state proposed, agent), which single field indexes serve, sorted in memory. Ones past their
 * expiry are left out. For Review's From your coding agents (K's Work slice), which reads coding
 * agents' suggestions and drafts apart from Vizzy's, so neither crowds the other out; the caps keep
 * at most 10 of each waiting a brand, so a small page holds them all.
 */
export async function listOpenAgentActionsFrom(
  ctx: TenantContext,
  opts: { action: string; agent: AgentAction["agent"]; limit?: number; now?: string; db?: FirestoreLike },
): Promise<AgentAction[]> {
  const rows = await forTenant(ctx, opts.db).agentActions.find({
    where: [
      ["action", "==", opts.action],
      ["state", "==", "proposed"],
      ["agent", "==", opts.agent],
    ],
    limit: clamp(opts.limit, OPEN_PAGE),
  });
  const now = opts.now ?? new Date().toISOString();
  return parsed(ctx, rows)
    .filter((a) => a.expiresAt > now)
    .sort(newestFirst);
}

/**
 * One action's newest suggestions in one state, newest first, through the same index as the open
 * ones (action and state, createdAt desc), with none left out: for Vizzy's get_work, the Work
 * suggestions people dismissed lately and why, so it doesn't word one back. `createdFrom` and
 * `createdBefore` bound it to the ones made in a range (createdAt >= from and < before), on the
 * same field the index orders by, so the same index serves it: Work's Log reads one day this way.
 */
export async function listRecentAgentActions(
  ctx: TenantContext,
  opts: { action: string; state: AgentActionState; limit?: number; createdFrom?: string; createdBefore?: string; db?: FirestoreLike },
): Promise<AgentAction[]> {
  const where: WhereClause[] = [
    ["action", "==", opts.action],
    ["state", "==", opts.state],
  ];
  if (opts.createdFrom) where.push(["createdAt", ">=", opts.createdFrom]);
  if (opts.createdBefore) where.push(["createdAt", "<", opts.createdBefore]);
  const rows = await forTenant(ctx, opts.db).agentActions.find({ where, orderBy: [["createdAt", "desc"]], limit: clamp(opts.limit, OPEN_PAGE) });
  return parsed(ctx, rows);
}

/** The most pages listRecentAgentActionsKept reads past rows it leaves out. */
const KEPT_PAGES = 5;

/**
 * One action's newest rows in one state that `keep` takes, newest first, through the same index as
 * listRecentAgentActions (action and state, createdAt desc; Firestore orders ties by document id
 * the same way, which the cursor names). It reads a page of `limit` at a time until `limit` are
 * kept, a page comes back short, or 5 pages are read. For a reader of one agent's rows that
 * another agent's may crowd: an equality on the agent beside the order would need a composite
 * index. `more` is true when `limit` were kept or rows were left unread, as a full page says it.
 */
export async function listRecentAgentActionsKept(
  ctx: TenantContext,
  opts: { action: string; state: AgentActionState; limit?: number; keep: (a: AgentAction) => boolean; createdFrom?: string; createdBefore?: string; db?: FirestoreLike },
): Promise<{ rows: AgentAction[]; more: boolean }> {
  const limit = clamp(opts.limit, OPEN_PAGE);
  const where: WhereClause[] = [
    ["action", "==", opts.action],
    ["state", "==", opts.state],
  ];
  if (opts.createdFrom) where.push(["createdAt", ">=", opts.createdFrom]);
  if (opts.createdBefore) where.push(["createdAt", "<", opts.createdBefore]);
  const rows: AgentAction[] = [];
  let after: unknown[] | null = null;
  for (let page = 0; page < KEPT_PAGES; page++) {
    const read = await forTenant(ctx, opts.db).agentActions.find({
      where,
      orderBy: [
        ["createdAt", "desc"],
        ["__name__", "desc"],
      ],
      ...(after ? { startAfter: after } : {}),
      limit,
    });
    for (const a of parsed(ctx, read)) if (opts.keep(a)) rows.push(a);
    if (rows.length >= limit) return { rows: rows.slice(0, limit), more: true };
    if (read.length < limit) return { rows, more: false };
    const last = read[read.length - 1]!;
    after = [last.createdAt, last.id];
  }
  return { rows, more: true };
}

export interface ActionPage {
  actions: AgentAction[];
  /** The page's last id: the next page's `after`. */
  last: string | null;
  more: boolean;
}

async function pageBy(ctx: TenantContext, where: WhereClause[], opts: { after?: string | null; limit: number; db?: FirestoreLike }): Promise<ActionPage> {
  const rows = await forTenant(ctx, opts.db).agentActions.find({
    where,
    orderBy: [["__name__", "asc"]],
    ...(opts.after ? { startAfter: [opts.after] } : {}),
    limit: opts.limit,
  });
  return {
    actions: parsed(ctx, rows),
    last: rows.length ? rows[rows.length - 1]!.id : (opts.after ?? null),
    more: rows.length === opts.limit,
  };
}

/**
 * A person's actions in one state, by equality only (no composite index), a page at a time in id
 * order and sorted newest first within the page. For their open suggestions and the "one open
 * suggestion per field" check.
 */
export async function listAgentActionsForPerson(
  ctx: TenantContext,
  personId: ContactPersonId,
  opts: { state: AgentActionState; limit?: number; after?: string | null; db?: FirestoreLike },
): Promise<ActionPage> {
  const page = await pageBy(
    ctx,
    [
      ["personId", "==", personId],
      ["state", "==", opts.state],
    ],
    { after: opts.after, limit: clamp(opts.limit, PERSON_PAGE), db: opts.db },
  );
  return { ...page, actions: [...page.actions].sort(newestFirst) };
}

/** Every action of one kind in one state, a page at a time in id order (equality only). */
export function pageAgentActions(
  ctx: TenantContext,
  where: { action: string; state: AgentActionState },
  opts: { after?: string | null; limit: number; db?: FirestoreLike },
): Promise<ActionPage> {
  return pageBy(
    ctx,
    [
      ["action", "==", where.action],
      ["state", "==", where.state],
    ],
    { after: opts.after, limit: clamp(opts.limit, OPEN_PAGE), db: opts.db },
  );
}

/** An action's Review item id, beside the others' prefixes ("repo:", "lcj:"): built in one place (src/lib/review/ids.ts). */
export function agentActionReviewItemId(id: AgentActionId): `aa:${string}` {
  return REVIEW_IDS.agentAction(id);
}

/**
 * An open action as a Review item, with the consumer's own words; null once it is decided or when
 * it has no Review link.
 */
export function agentActionReviewItem(a: AgentAction, copy: { title: string; detail: string; action: string }): ReviewItem | null {
  if (!a.review || a.state !== "proposed") return null;
  return { id: agentActionReviewItemId(a.id), kind: a.review.kind, href: a.review.href, title: copy.title, detail: copy.detail, action: copy.action };
}

/** The most pages one expiry run reads, whatever time is left. */
const EXPIRY_PAGES = 20;

/**
 * Decline every action past its expiry, whatever its agent, a page at a time until none are left,
 * the deadline passes or EXPIRY_PAGES are read (the lifecycle tick, while person links are on). A
 * declined action that asks for it (a New person draft) has its typed details cleared with the
 * decision. Returns how many were declined.
 */
export async function expireDueAgentActions(ctx: TenantContext, opts: { now: () => number; deadlineMs: number; db?: FirestoreLike }): Promise<number> {
  let declined = 0;
  for (let page = 0; page < EXPIRY_PAGES && opts.now() < opts.deadlineMs; page++) {
    const r = await expireAgentActions(ctx, { now: new Date(opts.now()).toISOString(), db: opts.db });
    declined += r.declined;
    if (!r.more) break;
  }
  return declined;
}
