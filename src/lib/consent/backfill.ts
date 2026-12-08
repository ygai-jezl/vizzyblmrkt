import { forTenant, recordConsent, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { consentRecordedEvent } from "@/lib/ontology/eventBuilders";
import { isConsentScope, isConsentStopKind, stopNames, type ConsentChange, type ConsentEntry, type ConsentStop } from "@/lib/ontology/consent";
import { isContactPersonId, type ContactPersonId } from "@/lib/ontology/person";
import { personIdForAddress, personIdForProductUser, personIdForSignup } from "@/lib/ontology/personRef";
import { isPeopleConnection } from "@/lib/audience/personSync";
import type { Contact } from "@/lib/types/contact";
import type { EmailSuppression } from "@/lib/types/emailSuppression";
import type { EventWrite } from "@/lib/types/ontologyEvent";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import type { Signup } from "@/lib/types/signup";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import { deterministicEventId } from "@/lib/crm/identifiers";
import { productConsentState } from "./product";

/**
 * The consent backfill (scripts/consent-backfill.ts), one brand at a time: one event per signal
 * known from before the record, with source `before_f` and the original time where one exists, put
 * on the person's record through the one writer:
 * - a confirmed sign-up: a grant for its idea, at its createdAt, and again at resubscribedAt when
 *   they confirmed again after unsubscribing;
 * - an unsubscribe kept on a sign-up (unsubscribedAt) when the brand-wide row has since been lifted;
 * - an opt-out row: an unsubscribe or a spam report is a stop on everything at its createdAt, a
 *   category is a stop on that category; a hard bounce is the address's alone and makes none;
 * - a product user: their product's grant, dated when the user first came (consent.at moves on to
 *   every write that carries consent), or their withdrawal;
 * - a hand entry (piece B): its own consent.recorded event is the proof, so no new row is written.
 * Keys are deterministic (`consent|<person>|<key>|<state>|bf:<id>`), so a second run writes no
 * event twice. A signal for someone with no person record yet is left for a later run, once the
 * sync has made one: nothing is filed under a person no record holds. The dry run reads and counts,
 * writing nothing. Never an address in a count or a log.
 *
 * It never copies or outranks what the record took live, so turning the switch on first is safe:
 * - a cut off per brand (`before`, else the first change the record took live, from any source but
 *   this backfill): a signal at or after it is skipped, as the live writers recorded it;
 * - a hand entry already on the record (an admin's Record or Withdraw) is skipped;
 * - at the same moment, a change from before never takes a live change's proof (applyToRecord);
 * - a grant from before is kept off the record (its event is still the proof) when an opt-out that
 *   still holds today, or any live stop, came before it: today nothing reaches them from it.
 */

export const BACKFILL_SIGNALS = ["sign_up", "confirmed_again", "unsubscribed", "spam_report", "topic", "product", "hand"] as const;
export type BackfillSignal = (typeof BACKFILL_SIGNALS)[number];

export interface ConsentBackfillCounts {
  /** Signals found, by kind: what --apply writes (or found written). */
  bySignal: Record<BackfillSignal, number>;
  /** Apply only: new events, events already there, changes the person record took, and signals for someone with no record yet (written by a later run). */
  written: number;
  already: number;
  onRecord: number;
  noRecord: number;
  /** Rows read that make no change: unconfirmed, bounced, no address, test users. */
  skipped: number;
  /** Signals at or after the cut off, or already on the record: the live writers recorded them. */
  afterCutoff: number;
  failed: number;
}

const PAGE = 300;
const SYSTEM = { type: "system", id: null } as const;

const emptyCounts = (): ConsentBackfillCounts => ({
  bySignal: Object.fromEntries(BACKFILL_SIGNALS.map((s) => [s, 0])) as Record<BackfillSignal, number>,
  written: 0,
  already: 0,
  onRecord: 0,
  noRecord: 0,
  skipped: 0,
  afterCutoff: 0,
  failed: 0,
});

/** The time as stored, or null for one that isn't a time. */
function when(v: unknown): string | null {
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

type Planned = { signal: BackfillSignal; change: ConsentChange; proof?: EventWrite };

/** A confirmed sign-up's grants, and an unsubscribe the brand-wide row no longer holds. */
function fromSignup(tenantId: string, s: Signup, stillStopped: ReadonlySet<string>): Planned[] {
  if (!s.email) return [];
  const personId = personIdForSignup(tenantId, s);
  const scope = `idea:${s.campaignId}`;
  if (!personId || !isConsentScope(scope)) return [];
  const out: Planned[] = [];
  const how = s.joinedVia === "site" ? "confirmed_on_site" : s.verificationToken ? "confirmed_by_email" : "signed_up";
  const base = { personId, purpose: "marketing_email" as const, scope, basis: "consent" as const, how, source: "before_f" as const, refs: { signupId: s.id } };
  const joined = when(s.createdAt);
  if (s.status === "verified_active" && joined) out.push({ signal: "sign_up", change: { ...base, state: "granted", at: joined, keyPart: `bf:${s.id}` } });
  const again = when(s.resubscribedAt);
  if (s.status === "verified_active" && again) out.push({ signal: "confirmed_again", change: { ...base, state: "granted", at: again, keyPart: `bf:${s.id}:again` } });
  const left = when(s.unsubscribedAt);
  if (left && !stillStopped.has(normalizeEmail(s.email))) {
    out.push({ signal: "unsubscribed", change: { personId, stop: "brand", how: "unsubscribed", source: "before_f", at: left, refs: { signupId: s.id }, keyPart: `bf:${s.id}:unsub` } });
  }
  return out;
}

/** An opt-out row's stop. A bounce, or a row whose address an erase blanked, makes none. */
function fromSuppression(tenantId: string, row: EmailSuppression): Planned | null {
  const personId = personIdForAddress(tenantId, row.normalizedEmail);
  const at = when(row.createdAt);
  if (!personId || !at) return null;
  const common = { personId, source: "before_f" as const, at, keyPart: `bf:${row.id}` };
  if (row.scope === "category") {
    const stop = `topic:${row.category ?? ""}`;
    if (!isConsentStopKind(stop)) return null;
    return {
      signal: "topic",
      change: { ...common, stop, how: "unsubscribed_topic", refs: row.connectionId ? { connectionId: row.connectionId } : null, ...(row.recipientId ? { productUserId: row.recipientId } : {}) },
    };
  }
  if (row.reason === "hard_bounce") return null;
  const refs = row.signupId ? { signupId: row.signupId } : null;
  return row.reason === "spam"
    ? { signal: "spam_report", change: { ...common, stop: "brand", how: "reported_spam", refs } }
    : { signal: "unsubscribed", change: { ...common, stop: "brand", how: "unsubscribed", refs } };
}

/** A product user's grant or withdrawal for their product, as the product says now. */
function fromProductUser(tenantId: string, u: ProductUser, connection: ProductConnection | undefined): Planned | null {
  if (!connection || !isPeopleConnection(connection)) return null;
  const said = productConsentState(u);
  const personId = personIdForProductUser(tenantId, u, connection);
  const scope = `product:${connection.id}`;
  if (!said || !personId || !isConsentScope(scope)) return null;
  // A grant is dated when the user first came: consent.at moves on to every write that carries consent.
  const first = [when(u.createdAt), when(u.firstSeenAt)].filter((t): t is string => !!t).sort()[0] ?? null;
  const at = said.state === "granted" ? first : (when(u.stateUpdatedAt) ?? when(u.updatedAt));
  if (!at) return null;
  return {
    signal: "product",
    change: {
      personId,
      purpose: "product_email",
      scope,
      state: said.state,
      basis: said.state === "granted" ? said.basis : null,
      how: said.how,
      source: "before_f",
      at,
      refs: { connectionId: connection.id },
      keyPart: `bf:${u.id}`,
      productUserId: u.id,
    },
  };
}

/** A hand entry (piece B), proved by the event B wrote with it. */
function fromHandEntry(c: Pick<Contact, "id" | "addedBy" | "consent">): Planned | null {
  const entry = c.consent?.marketing_email;
  const at = when(entry?.at);
  if (!c.addedBy || !entry || !at || !isContactPersonId(c.id) || entry.recordedBy.includes("@")) return null;
  const personId = c.id as ContactPersonId;
  const proof = consentRecordedEvent({
    personId,
    purpose: "marketing_email",
    state: entry.state,
    how: entry.how,
    note: entry.note,
    recordedBy: entry.recordedBy,
    agreedAt: entry.agreedAt,
    at,
    actor: { type: "member", id: entry.recordedBy },
  });
  return {
    signal: "hand",
    proof,
    change: {
      personId,
      purpose: "marketing_email",
      scope: "brand",
      state: entry.state,
      basis: entry.state === "granted" ? "consent" : null,
      how: entry.how,
      source: "hand",
      at,
      note: entry.note,
      recordedBy: entry.recordedBy,
      agreedAt: entry.agreedAt,
    },
  };
}

/** Every row of one store, a page at a time, by document id. */
async function eachPage<T extends { id: string }>(read: (after: string | null) => Promise<T[]>, visit: (rows: T[]) => Promise<void>): Promise<void> {
  let after: string | null = null;
  for (;;) {
    const rows = await read(after);
    await visit(rows);
    if (rows.length < PAGE) return;
    after = rows[rows.length - 1]!.id;
  }
}

/**
 * When the record started taking changes live in this brand: the earliest consent.recorded row from
 * any piece F source but this backfill (B's rows have no source and are from before). Equality on
 * the kind, paged by id: no composite index. Null when nothing was recorded live yet.
 */
export async function liveCutoff(ctx: TenantContext, db?: FirestoreLike): Promise<string | null> {
  const repo = forTenant(ctx, db);
  let first: string | null = null;
  let after: string | null = null;
  for (;;) {
    const rows = await repo.ontologyEvents.find({ where: [["kind", "==", "consent.recorded"]], orderBy: [["__name__", "asc"]], ...(after ? { startAfter: [after] } : {}), limit: PAGE });
    for (const row of rows) {
      const source = (row.properties as { source?: unknown } | undefined)?.source;
      const at = when(row.at);
      if (typeof source === "string" && source !== "before_f" && at && (!first || at < first)) first = at;
    }
    if (rows.length < PAGE) return first;
    after = rows[rows.length - 1]!.id;
  }
}

/** Whether a grant from before would outrank a stop that holds today: an opt-out row still there, or any live stop. */
function outranksAStop(change: ConsentChange, holdsToday: boolean): ((record: { stops: ConsentStop[] }) => boolean) | undefined {
  if ("stop" in change || change.state !== "granted") return undefined;
  const purpose = change.purpose;
  const at = Date.parse(change.at);
  return ({ stops }) => stops.some((st) => stopNames(st.stop, purpose) && Date.parse(st.at) < at && (holdsToday || st.source !== "before_f"));
}

/**
 * A hand entry the record already holds at this moment from a live change: an admin's Record (the
 * brand entry, proved by another event than B's) or Withdraw (the stop).
 */
function handOnRecord(rec: { entries: ConsentEntry[]; stops: ConsentStop[] }, at: string, proofId: string): boolean {
  const t = Date.parse(at);
  return (
    rec.entries.some((e) => e.scope === "brand" && e.purpose === "marketing_email" && e.eventId !== proofId && Date.parse(e.at) === t) ||
    rec.stops.some((st) => st.stop === "marketing" && Date.parse(st.at) === t)
  );
}

/**
 * Backfill one brand. `apply: false` is the dry run: it reads and counts, writing nothing. `before`
 * is the cut off (default: the first change the record took live, see liveCutoff).
 */
export async function backfillConsent(
  ctx: TenantContext,
  opts: { apply: boolean; db?: FirestoreLike; nowIso?: string; before?: string | null },
): Promise<ConsentBackfillCounts> {
  const repo = forTenant(ctx, opts.db);
  const counts = emptyCounts();
  const page = (after: string | null) => ({ orderBy: [["__name__", "asc"]] as Array<[string, "asc"]>, ...(after ? { startAfter: [after] } : {}), limit: PAGE });
  const cutoff = when(opts.before ?? null) ?? (await liveCutoff(ctx, opts.db));
  // Opt-outs that hold today, by address: a grant from before never outranks one.
  const stillStopped = new Set<string>();

  const apply = async (p: Planned, address: string | null = null) => {
    if (cutoff && Date.parse(p.change.at) >= Date.parse(cutoff)) {
      counts.afterCutoff += 1;
      return;
    }
    counts.bySignal[p.signal] += 1;
    if (!opts.apply) return;
    const keepOffRecord = outranksAStop(p.change, !!address && stillStopped.has(address));
    try {
      const r = await recordConsent(ctx, p.change, {
        db: opts.db,
        nowIso: opts.nowIso,
        actor: SYSTEM,
        recordOnDuplicate: true,
        ...(p.proof ? { proof: p.proof } : {}),
        ...(keepOffRecord ? { keepOffRecord } : {}),
        // An admin's Record or Withdraw already on the record (its B entry at the same moment) is not copied.
        ...(p.signal === "hand" && p.proof
          ? { unless: (rec: { entries: ConsentEntry[]; stops: ConsentStop[] }) => handOnRecord(rec, p.change.at, deterministicEventId(ctx.tenantId, p.proof!.key)) }
          : {}),
      });
      if (r.outcome === "recorded") counts.written += 1;
      else if (r.outcome === "duplicate") counts.already += 1;
      else if (r.outcome === "rejected") counts.noRecord += 1;
      else {
        // Already on the record live: counted with the cut off's.
        counts.bySignal[p.signal] -= 1;
        counts.afterCutoff += 1;
      }
      if ((r.outcome === "recorded" || r.outcome === "duplicate") && r.onRecord) counts.onRecord += 1;
    } catch (err) {
      counts.failed += 1;
      console.warn(`[consent-backfill] ${ctx.tenantId} ${p.signal}: not written (${err instanceof Error ? err.name : "error"})`);
    }
  };

  // Opt-out rows first: a sign-up's unsubscribe is written only when its brand-wide row is gone.
  await eachPage(
    (after) => repo.emailSuppressions.find(page(after)),
    async (rows) => {
      for (const row of rows) {
        if (row.scope !== "category" && row.normalizedEmail) stillStopped.add(row.normalizedEmail);
        const planned = fromSuppression(ctx.tenantId, row);
        if (planned) await apply(planned);
        else counts.skipped += 1;
      }
    },
  );

  await eachPage(
    (after) => repo.signups.find(page(after)),
    async (rows) => {
      for (const s of rows) {
        const planned = fromSignup(ctx.tenantId, s, stillStopped);
        if (!planned.length) counts.skipped += 1;
        for (const p of planned) await apply(p, s.email ? normalizeEmail(s.email) : null);
      }
    },
  );

  const connections = new Map((await repo.productConnections.find({ limit: 500 })).map((c) => [c.id, c] as const));
  await eachPage(
    (after) => repo.productUsers.find(page(after)),
    async (rows) => {
      for (const u of rows) {
        const planned = fromProductUser(ctx.tenantId, u, connections.get(u.connectionId));
        if (planned) await apply(planned, u.emailNormalized ?? null);
        else counts.skipped += 1;
      }
    },
  );

  await eachPage(
    (after) => repo.contacts.findFields(["addedBy", "consent"], page(after)),
    async (rows) => {
      for (const c of rows) {
        const planned = fromHandEntry(c);
        if (planned) await apply(planned);
      }
    },
  );
  return counts;
}

/** One brand's line for the script: its signals by kind, and what was written. */
export function countsLine(c: ConsentBackfillCounts, applied: boolean): string {
  const signals = BACKFILL_SIGNALS.map((s) => `${s} ${c.bySignal[s]}`).join(", ");
  return applied
    ? `${signals}; written ${c.written}, already there ${c.already}, on the record ${c.onRecord}, no record yet ${c.noRecord}, recorded live ${c.afterCutoff}, skipped ${c.skipped}, failed ${c.failed}`
    : `${signals}; recorded live ${c.afterCutoff}, skipped ${c.skipped}`;
}
