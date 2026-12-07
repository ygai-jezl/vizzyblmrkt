import { forTenant, recordConsent, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { consentRecordedEvent } from "@/lib/ontology/eventBuilders";
import { isConsentScope, isConsentStopKind, type ConsentChange } from "@/lib/ontology/consent";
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
 * - a product user: their product's grant at consent.at, or their withdrawal;
 * - a hand entry (piece B): its own consent.recorded event is the proof, so no new row is written.
 * Keys are deterministic (`consent|<person>|<key>|<state>|bf:<id>`), so a second run writes no
 * event twice. A signal for someone with no person record yet is left for a later run, once the
 * sync has made one: nothing is filed under a person no record holds. The dry run reads and counts,
 * writing nothing. Never an address in a count or a log.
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
    return { signal: "topic", change: { ...common, stop, how: "unsubscribed_topic", refs: row.connectionId ? { connectionId: row.connectionId } : null } };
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
  const at = said.state === "granted" ? (when(u.consent?.at) ?? when(u.updatedAt)) : (when(u.stateUpdatedAt) ?? when(u.updatedAt));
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

/** Backfill one brand. `apply: false` is the dry run: it reads and counts, writing nothing. */
export async function backfillConsent(ctx: TenantContext, opts: { apply: boolean; db?: FirestoreLike; nowIso?: string }): Promise<ConsentBackfillCounts> {
  const repo = forTenant(ctx, opts.db);
  const counts = emptyCounts();
  const page = (after: string | null) => ({ orderBy: [["__name__", "asc"]] as Array<[string, "asc"]>, ...(after ? { startAfter: [after] } : {}), limit: PAGE });

  const apply = async (p: Planned) => {
    counts.bySignal[p.signal] += 1;
    if (!opts.apply) return;
    try {
      const r = await recordConsent(ctx, p.change, { db: opts.db, nowIso: opts.nowIso, actor: SYSTEM, recordOnDuplicate: true, ...(p.proof ? { proof: p.proof } : {}) });
      if (r.outcome === "recorded") counts.written += 1;
      else if (r.outcome === "duplicate") counts.already += 1;
      else if (r.outcome === "rejected") counts.noRecord += 1;
      if ((r.outcome === "recorded" || r.outcome === "duplicate") && r.onRecord) counts.onRecord += 1;
    } catch (err) {
      counts.failed += 1;
      console.warn(`[consent-backfill] ${ctx.tenantId} ${p.signal}: not written (${err instanceof Error ? err.name : "error"})`);
    }
  };

  // Opt-out rows first: a sign-up's unsubscribe is written only when its brand-wide row is gone.
  const stillStopped = new Set<string>();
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
        for (const p of planned) await apply(p);
      }
    },
  );

  const connections = new Map((await repo.productConnections.find({ limit: 500 })).map((c) => [c.id, c] as const));
  await eachPage(
    (after) => repo.productUsers.find(page(after)),
    async (rows) => {
      for (const u of rows) {
        const planned = fromProductUser(ctx.tenantId, u, connections.get(u.connectionId));
        if (planned) await apply(planned);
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
    ? `${signals}; written ${c.written}, already there ${c.already}, on the record ${c.onRecord}, no record yet ${c.noRecord}, skipped ${c.skipped}, failed ${c.failed}`
    : `${signals}; skipped ${c.skipped}`;
}
