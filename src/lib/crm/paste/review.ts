import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { dropIdFromOpenProposal, forTenant } from "@/lib/tenant";
import { agentActionReviewItem, listOpenAgentActions } from "@/lib/ontology/agentActions";
import type { ReviewItem } from "@/lib/review/summary";
import type { AgentAction } from "@/lib/types/agentAction";
import { PASTE_REVIEW, PASTE_TOOL_WORDS, reviewDetail } from "./words";

/**
 * A pasted list waiting for an admin (RAISE_PASTE_ENABLED): one agent action of action
 * `paste.add_rows`, target the brand, shown in Review's Pasted lists for admins and opened as the
 * Paste a list sheet on People. Its words never hold a name, an address or a cell: only how many
 * people and companies it adds, and where the list is from in the admin's own words.
 */

export const PASTE_ACTION = "paste.add_rows";
/** How long a pasted list waits before the tick's sweep declines it and clears its rows. */
export const PASTE_DAYS = 7;
/** Open lists read for Review. */
const REVIEW_READ = 20;

/** Where a pasted list opens: People, with the list's id only. */
export function pasteHref(id: string): string {
  return `/admin/crm?paste=${encodeURIComponent(id)}`;
}

/** Waiting lists read for an erase's scrub: a brand never has many, each waits 7 days. */
const SCRUB_READ = 200;
/** What names the rows already here, by record id only: who joins the list a card names, and the firms it marks as investors. */
const NAMED = ["existing", "investors"] as const;

/**
 * A person's or company's erase (or a company's removal) takes their record id off every pasted
 * list still waiting that names it among the rows already here (version 2's `existing`, piece E, and
 * a list of investors' firms), whatever any switch says. The rest of each list waits as it was. A
 * count only.
 */
export async function forgetInPastedLists(ctx: TenantContext, recordId: string, opts: { db?: FirestoreLike } = {}): Promise<number> {
  let scrubbed = 0;
  for (const a of await waitingNaming(ctx, recordId, opts.db)) {
    let mine = false;
    for (const key of NAMED) if (await dropIdFromOpenProposal(ctx, a.id, key, recordId, opts)) mine = true;
    if (mine) scrubbed += 1;
  }
  return scrubbed;
}

/** The pasted lists still waiting that name a record among the rows already here. */
async function waitingNaming(ctx: TenantContext, recordId: string, db?: FirestoreLike): Promise<AgentAction[]> {
  const open = await forTenant(ctx, db).agentActions.find({
    where: [
      ["action", "==", PASTE_ACTION],
      ["state", "==", "proposed"],
    ],
    orderBy: [["createdAt", "desc"]],
    limit: SCRUB_READ,
  });
  return open.filter((a) => {
    const p = a.proposal as Partial<Record<(typeof NAMED)[number], unknown>> | null;
    return NAMED.some((key) => {
      const ids = p?.[key];
      return Array.isArray(ids) && ids.includes(recordId);
    });
  });
}

/**
 * A LinkedIn only person joined into an address (Paste keeps everything): every pasted list still
 * waiting that names them among the rows already here names the person they are now instead, so
 * they still join its list at Add. Ids only. A count only.
 */
export async function followInPastedLists(ctx: TenantContext, from: string, to: string, opts: { db?: FirestoreLike } = {}): Promise<number> {
  if (from === to) return 0;
  let moved = 0;
  for (const a of await waitingNaming(ctx, from, opts.db)) if (await dropIdFromOpenProposal(ctx, a.id, "existing", from, { ...opts, replaceWith: to })) moved += 1;
  return moved;
}

/** This brand's pasted list: the action, aimed at the brand itself. */
export function isPasteBatch(ctx: TenantContext, a: AgentAction): boolean {
  return a.action === PASTE_ACTION && a.target.type === "brand" && a.target.id === ctx.tenantId;
}

/** Whether a card's rows are firms a connected tool found, not a list someone pasted. */
export function fromTool(a: Pick<AgentAction, "basis">): boolean {
  return (a.basis as { from?: unknown } | null)?.from === "tool";
}

/** How what a card adds came in, as its records and their history say it. */
export const cardVia = (a: Pick<AgentAction, "basis">): "paste" | "tool" => (fromTool(a) ? "tool" : "paste");

/** How many people and companies a stored list adds, how many firms here already it shows in Find investors, and where it is from, or null once its rows are gone. */
export function pasteCounts(a: AgentAction): { people: number; companies: number; investors?: number; source: string } | null {
  const p = a.proposal as { rows?: unknown; source?: unknown; investors?: unknown } | null;
  if (!p || !Array.isArray(p.rows) || typeof p.source !== "string") return null;
  const rows = p.rows as Array<{ kind?: unknown }>;
  return {
    people: rows.filter((r) => r?.kind === "person").length,
    companies: rows.filter((r) => r?.kind === "company").length,
    ...(Array.isArray(p.investors) && p.investors.length ? { investors: p.investors.length } : {}),
    source: p.source,
  };
}

/** A waiting list as a Review item, or null once it is decided or its rows are gone. */
export function pasteBatchItem(a: AgentAction): ReviewItem | null {
  const counts = pasteCounts(a);
  if (!counts) return null;
  return agentActionReviewItem(a, { title: fromTool(a) ? PASTE_TOOL_WORDS.itemTitle : PASTE_REVIEW.itemTitle, detail: reviewDetail(counts, counts.source), action: PASTE_REVIEW.action });
}

/** The brand's pasted lists waiting for an admin, newest first (the existing action, state, createdAt index). */
export async function pasteBatchItems(ctx: TenantContext, db?: FirestoreLike, now?: string): Promise<ReviewItem[]> {
  const open = await listOpenAgentActions(ctx, { action: PASTE_ACTION, limit: REVIEW_READ, now, db });
  return open
    .filter((a) => isPasteBatch(ctx, a))
    .map(pasteBatchItem)
    .filter((i): i is ReviewItem => !!i);
}
