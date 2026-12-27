import { randomUUID } from "node:crypto";
import { countDraftOutcome } from "@/lib/loops/count";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { MAX_WHATS_NEW_DRAFTS, type WhatsNewDraft, type WhatsNewDraftLine, type WhatsNewDraftPull } from "@/lib/types/whatsNew";
import { changedTicks } from "./picks";
import { sectionMarkdown } from "./section";

/**
 * What's new drafts (Work task 39), one product's at a time, through forTenant only. Drafts are
 * found by product with one equality query and sorted here, so no index is needed; a product keeps
 * its newest MAX_WHATS_NEW_DRAFTS. A draft changes only while it is a draft, and is approved or
 * declined once, in a transaction (claim).
 */

export interface StoreDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

export type StoreResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

/** A product's drafts, newest first. Reads a few more than the cap, so a draft over it is seen and removed. */
export async function listDrafts(ctx: TenantContext, connectionId: string, deps: StoreDeps = {}): Promise<WhatsNewDraft[]> {
  const rows = await forTenant(ctx, deps.db).whatsNewDrafts.find({ where: [["connectionId", "==", connectionId]], limit: MAX_WHATS_NEW_DRAFTS + 10 });
  return rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1));
}

/** The newest approved draft: the one the period in hand starts from. */
export function lastApproved(drafts: readonly WhatsNewDraft[]): WhatsNewDraft | null {
  return drafts.find((d) => d.status === "approved") ?? null;
}

/** The end of the newest approved draft's window: where the next read starts. */
export function lastApprovedEnd(drafts: readonly WhatsNewDraft[]): string | null {
  return lastApproved(drafts)?.window.to ?? null;
}

/** Drafts made in the 24 hours before `nowMs`. */
export function draftsToday(drafts: readonly WhatsNewDraft[], nowMs: number): number {
  const since = new Date(nowMs - 86_400_000).toISOString();
  return drafts.filter((d) => d.createdAt >= since).length;
}

export type NewDraft = Omit<WhatsNewDraft, "id" | "tenantId" | "createdAt" | "updatedAt" | "updatedBy" | "status">;

/** Save a new draft, then remove the product's drafts past the cap, oldest first. */
export async function createDraft(ctx: TenantContext, input: NewDraft, deps: StoreDeps = {}): Promise<WhatsNewDraft> {
  const repo = forTenant(ctx, deps.db).whatsNewDrafts;
  const at = (deps.now?.() ?? new Date()).toISOString();
  const id = `wnd_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const saved = await repo.create(id, { ...input, status: "draft", createdAt: at, updatedAt: at, updatedBy: input.createdBy });
  const all = await listDrafts(ctx, input.connectionId, deps).catch(() => [] as WhatsNewDraft[]);
  for (const old of all.slice(MAX_WHATS_NEW_DRAFTS)) {
    if (old.id !== id) await repo.delete(old.id).catch(() => undefined);
  }
  return saved;
}

/** A product's draft by id, or null when it is another product's, another brand's or gone. */
export async function getDraft(ctx: TenantContext, connectionId: string, id: string, deps: StoreDeps = {}): Promise<WhatsNewDraft | null> {
  const d = await forTenant(ctx, deps.db).whatsNewDrafts.getById(id);
  return d && d.connectionId === connectionId ? d : null;
}

export interface DraftEdit {
  pulls?: WhatsNewDraftPull[];
  lines?: WhatsNewDraftLine[];
  heading?: string;
  markdown?: string;
}

/** Change a draft while it is still a draft. */
export async function updateDraft(ctx: TenantContext, connectionId: string, id: string, edit: DraftEdit, by: string, deps: StoreDeps = {}): Promise<StoreResult<WhatsNewDraft>> {
  return change(ctx, connectionId, id, deps, (d) => (d.status === "draft" ? { ...edit, updatedAt: at(deps), updatedBy: by } : null));
}

/**
 * Approve a draft, once: its section can then go into a newsletter or a journey email. The approval
 * counts the draft's stamp kept or edited (Work task 55), once, as only one approval claims it: the
 * AI's lines under the section's heading as approved, against the section as approved, so a new
 * heading alone, which the AI never wrote, is no edit. Its pull requests are counted the same way
 * by their own stamp (Work task 54): kept when no tick changed which ones it writes about, edited
 * otherwise, once for each version a period was picked with. A count never fails the approval.
 */
export async function approveDraft(ctx: TenantContext, connectionId: string, id: string, by: string, deps: StoreDeps = {}): Promise<StoreResult<WhatsNewDraft>> {
  const r = await change(ctx, connectionId, id, deps, (d) => {
    if (d.status !== "draft" || !d.markdown.trim()) return null;
    const now = at(deps);
    return { status: "approved", approvedAt: now, approvedBy: by, updatedAt: now, updatedBy: by };
  });
  if (r.ok && r.value.stamp && r.value.ai.length) {
    await countDraftOutcome(ctx, r.value.stamp, { draft: sectionMarkdown(r.value.heading, r.value.ai), final: r.value.markdown }, { db: deps.db, now: deps.now?.() }).catch(() => null);
  }
  // The measure here is ticks, not words: any that changed is an edit.
  if (r.ok && r.value.pullsStamp && !(await answeredAlready(ctx, r.value, deps))) {
    await countDraftOutcome(ctx, r.value.pullsStamp, { wordsChanged: changedTicks(r.value) }, { db: deps.db, now: deps.now?.() }).catch(() => null);
  }
  return r;
}

/**
 * Whether a draft of the period this one was made in was approved before it, picked with the same
 * version on the same side of the holdback: the period's picks were counted made once (pickedAlready
 * in ./draft.ts), and that approval counted what became of them.
 */
async function answeredAlready(ctx: TenantContext, d: WhatsNewDraft, deps: StoreDeps): Promise<boolean> {
  const drafts = await listDrafts(ctx, d.connectionId, deps).catch(() => [] as WhatsNewDraft[]);
  const before = drafts.flatMap((o) => (o.id !== d.id && o.status === "approved" && o.approvedAt && o.approvedAt < (d.approvedAt ?? "") ? [{ o, approvedAt: o.approvedAt }] : []));
  // This one's period began at the last approval before it was made. A draft older than that,
  // approved late, belongs to the period that closed.
  const began = before.reduce((last, b) => (b.approvedAt <= d.createdAt && b.approvedAt > last ? b.approvedAt : last), "");
  return before.some((b) => b.o.pullsStamp?.made === d.pullsStamp?.made && b.approvedAt > d.createdAt && b.o.createdAt > began);
}

/** Decline a draft, once. */
export async function declineDraft(ctx: TenantContext, connectionId: string, id: string, by: string, deps: StoreDeps = {}): Promise<StoreResult<WhatsNewDraft>> {
  return change(ctx, connectionId, id, deps, (d) => {
    if (d.status !== "draft") return null;
    const now = at(deps);
    return { status: "declined", declinedAt: now, declinedBy: by, updatedAt: now, updatedBy: by };
  });
}

const at = (deps: StoreDeps) => (deps.now?.() ?? new Date()).toISOString();

async function change(
  ctx: TenantContext,
  connectionId: string,
  id: string,
  deps: StoreDeps,
  plan: (d: WhatsNewDraft) => Partial<WhatsNewDraft> | null,
): Promise<StoreResult<WhatsNewDraft>> {
  const repo = forTenant(ctx, deps.db).whatsNewDrafts;
  let why: "not_found" | "not_a_draft" | "empty" = "not_found";
  const done = await repo.claim(id, (d) => {
    if (d.connectionId !== connectionId) return null;
    const patch = plan(d);
    if (!patch) why = d.status !== "draft" ? "not_a_draft" : "empty";
    return patch;
  });
  if (done) return { ok: true, value: done };
  return { ok: false, status: why === "not_found" ? 404 : 409, error: why };
}
