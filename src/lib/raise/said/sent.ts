import { z } from "zod";
import { readFieldList } from "@/lib/audience/fieldList";
import { setFieldValues } from "@/lib/audience/fields";
import { CONTACT_PERSON_ID } from "@/lib/ontology/person";
import type { EventActor } from "@/lib/ontology/events";
import { getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { lookOf } from "@/lib/raise/docs/looks";
import { markVersionSent, readRaiseDoc } from "@/lib/raise/docs/store";
import { RAISE_DOC_ID } from "@/lib/raise/docs/types";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { clearFollowUpsAfterWrite, personValues } from "@/lib/raise/pipeline/followups";
import { todayFor } from "@/lib/raise/pipeline/due";
import { deckSentValue } from "./deckSent";

/**
 * I sent it (RAISE_REASONS_ENABLED, decision 5): the admin sent the intro themselves, so in one write
 * through the field writer Stage moves forward to Contacted (only from Research, or none: a later
 * stage is never moved back), Last touch is today in the brand's time zone, and Deck sent names the
 * deck version and its look. That version is marked sent on the deck first, so it is never trimmed
 * (decision 8). Needs Deck sent on the list (Set up for raising adds it). Nothing is sent from here.
 */

export type ApiResult = { status: number; body: unknown };

export const SENT_LIMIT: RateLimitConfig = { prefix: "raise_sent", burstLimit: 20, hourlyLimit: 300 };

const SentBody = z
  .object({
    personId: z.string().regex(CONTACT_PERSON_ID),
    docId: z.string().regex(RAISE_DOC_ID),
    n: z.number().int().min(1),
  })
  .strict();

/** The stage presets "contacted" means on each kit: Contacted for raising, Applied for funding. */
const FORWARD = ["contacted", "applied"] as const;

export interface SentDeps {
  db?: FirestoreLike;
  now?: () => Date;
  loadTenant?: (id: string) => Promise<Tenant | null>;
}

export async function sentRequest(ctx: TenantContext, raw: unknown, deps: SentDeps = {}): Promise<ApiResult> {
  const body = SentBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  if (await isRateLimited(`tenant:${ctx.tenantId}`, SENT_LIMIT, { db: deps.db })) return { status: 429, body: { error: "rate_limited" } };
  const { personId, docId, n } = body.data;
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", deps.db)).items);
  const lastTouch = rf.byPreset["raise.last_touch"];
  const deckSent = rf.byPreset["raise.deck_sent"];
  if (!rf.stage || !lastTouch || !deckSent || lastTouch.type !== "date" || deckSent.type !== "text") return { status: 409, body: { error: "setup_needed" } };
  const values = await personValues(ctx, personId, deps.db);
  if (!values) return { status: 404, body: { error: "not_found" } };
  const doc = await readRaiseDoc(ctx, docId, deps);
  if (!doc) return { status: 404, body: { error: "deck_not_found" } };
  const version = doc.versions.find((v) => v.n === n);
  if (!version) return { status: 404, body: { error: "version_not_kept" } };
  const marked = await markVersionSent(ctx, docId, n, deps);
  if (!marked.ok) return { status: marked.status, body: { error: marked.error } };

  const now = deps.now?.() ?? new Date();
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const stageField = rf.stage.field.key;
  const current = typeof values[stageField] === "string" ? (values[stageField] as string) : null;
  const role = current ? (rf.stage.options.find((o) => o.optionId === current)?.role ?? "active") : "open";
  const forward = rf.stage.options.find((o) => !o.archived && FORWARD.includes(o.preset as (typeof FORWARD)[number]));
  const moveStage = role === "open" && !!forward && forward.optionId !== current;
  const changes: Record<string, unknown> = {
    [lastTouch.key]: todayFor(tenant?.timeZone, now),
    [deckSent.key]: deckSentValue({ title: version.title, n, lookLabel: lookOf(version.look).label, docId }),
    ...(moveStage ? { [stageField]: forward!.optionId } : {}),
  };
  const by: EventActor = { type: "member", id: ctx.userId ?? null };
  const r = await setFieldValues(ctx, { object: "person", recordId: personId, changes, by, source: "editor", nowIso: now.toISOString(), ...(moveStage ? { expect: { [stageField]: current } } : {}) }, { db: deps.db });
  if (!r.ok) {
    if (r.error === "not_found") return { status: 404, body: { error: "not_found" } };
    if (r.error === "stale") return { status: 409, body: { error: "stale" } };
    return { status: 400, body: { error: "invalid_value" } };
  }
  // A new Last touch clears their quiet follow-ups, as on the board (follow-ups on; never throws).
  if (r.changed.length) await clearFollowUpsAfterWrite(ctx, personId, r.changed, by, { db: deps.db, now });
  return { status: 200, body: { ok: true, stage: moveStage ? forward!.label : null, lastTouch: changes[lastTouch.key], deckSent: changes[deckSent.key] } };
}
