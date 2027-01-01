import { randomUUID } from "node:crypto";
import { z } from "zod";
import { SUBJECT_ID } from "@/lib/ontology/events";
import { TenantIsolationError, writeRecordWithEvents, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { COUNT_LIMITS, type Idea, type IdeaCount } from "@/lib/types/campaign";
import { oneLine } from "./offerWords";

/**
 * Counts typed by hand (IDEA_SIGNALS_ENABLED, Work task 87), for somebody selling at a market with
 * nothing to connect. Each says who typed it and when. Nothing here reaches a step, a percentage or
 * the brand's one number: whoever shows one shows it on its own line. A count is never changed, only
 * removed and typed again, so its name and day always belong to the number beside them.
 */

const words = (max: number) => z.string().max(1_000).transform(oneLine).pipe(z.string().min(1).max(max));
/** A day on the calendar: 2027-02-30 isn't one. */
const day = z
  .string()
  .regex(/^20\d{2}-\d{2}-\d{2}$/)
  .refine((d) => {
    const at = new Date(`${d}T00:00:00.000Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(d);
  });

export const NewCountSchema = z.object({ what: words(COUNT_LIMITS.what), n: z.number().int().min(0).max(COUNT_LIMITS.n), of: words(COUNT_LIMITS.of), on: day }).strict();
export type NewCount = z.infer<typeof NewCountSchema>;
export const CountIdSchema = z.object({ id: z.string().regex(/^ic_[a-z0-9]{8}$/) }).strict();

export type CountsError = "not_found" | "counts_full" | "day_to_come" | "not_an_idea";
export type CountsResult = { ok: true; counts: IdeaCount[] } | { ok: false; status: 400 | 404; error: CountsError };
export interface CountsDeps {
  db?: FirestoreLike;
  nowIso?: string;
}

/** The latest day it can be anywhere just now, so nobody east of here is told their today hasn't happened. */
const latestDay = (nowIso: string) => new Date(Date.parse(nowIso) + 14 * 3_600_000).toISOString().slice(0, 10);

/** The newest day first, and the last typed first within a day. */
export function countsOfIdea(idea: Pick<Idea, "counts"> | null | undefined): IdeaCount[] {
  return [...(idea?.counts ?? [])].sort((a, b) => b.on.localeCompare(a.on) || b.at.localeCompare(a.at));
}

export async function addCount(ctx: TenantContext, campaignId: string, count: NewCount, deps: CountsDeps = {}): Promise<CountsResult> {
  const nowIso = deps.nowIso ?? new Date().toISOString();
  if (count.on > latestDay(nowIso)) return { ok: false, status: 400, error: "day_to_come" };
  const by = ctx.userId && !ctx.userId.includes("@") ? ctx.userId : null;
  const made: IdeaCount = { id: `ic_${randomUUID().replace(/-/g, "").slice(0, 8)}`, ...count, at: nowIso, by };
  return change(ctx, campaignId, (had) => (had.length >= COUNT_LIMITS.max ? "counts_full" : [...had, made]), { ...deps, nowIso });
}

/** One that is gone already is as asked. */
export function removeCount(ctx: TenantContext, campaignId: string, id: string, deps: CountsDeps = {}): Promise<CountsResult> {
  return change(ctx, campaignId, (had) => had.filter((c) => c.id !== id), deps);
}

/** In one transaction, so two people typing at once both keep their count. */
async function change(ctx: TenantContext, campaignId: string, next: (had: IdeaCount[]) => IdeaCount[] | "counts_full", deps: CountsDeps): Promise<CountsResult> {
  const gone = { ok: false, status: 404, error: "not_found" } as const;
  if (!SUBJECT_ID.test(campaignId)) return gone;
  let written;
  try {
    written = await writeRecordWithEvents(
      ctx,
      "campaigns",
      campaignId,
      (current) => {
        if (!current) return { reject: "not_found" };
        if (current.idea?.justAList) return { reject: "not_an_idea" };
        const had = current.idea?.counts ?? [];
        const counts = next(had);
        if (typeof counts === "string") return { reject: counts };
        return counts.length === had.length ? null : { patch: { idea: { ...current.idea, counts } }, events: [] };
      },
      { db: deps.db, nowIso: deps.nowIso },
    );
  } catch (err) {
    if (err instanceof TenantIsolationError) return gone;
    throw err;
  }
  if (written.outcome === "rejected") return written.reason === "not_found" ? gone : { ok: false, status: 400, error: written.reason as CountsError };
  return written.doc ? { ok: true, counts: countsOfIdea(written.doc.idea) } : gone;
}
