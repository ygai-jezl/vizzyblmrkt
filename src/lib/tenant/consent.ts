import { TENANT_FIELD } from "./repository";
import { TenantIsolationError, TenantValidationError } from "./errors";
import type { FirestoreLike, TenantContext } from "./types";
import { prepareEventsTx, regionalStoreFor, retryOnceOnExists, stageEvent } from "./ontologyEvents";
import { deterministicEventId } from "@/lib/crm/identifiers";
import { actorOf, isCanonicalInstant, type EventActor } from "@/lib/ontology/events";
import { consentChangeEvent } from "@/lib/ontology/eventBuilders";
import {
  applyToRecord,
  itemOf,
  readRecord,
  type ConsentChange,
  type ConsentEntry,
  type ConsentItem,
  type ConsentRecord,
  type ConsentStop,
} from "@/lib/ontology/consent";
import { isContactPersonId } from "@/lib/ontology/person";
import type { Contact } from "@/lib/types/contact";
import type { EventWrite } from "@/lib/types/ontologyEvent";

/**
 * The one writer of a person's consent record (piece F, CONSENT_RECORD_ENABLED; the callers check
 * the switch). One transaction in the brand's regional database reads the person record and the
 * event's key, appends the consent.recorded event (the proof) and updates `contacts.consents`
 * (the entry for the purpose and place, or the stop). Nothing is ever deleted when someone changes
 * their mind: a new event is added, and the record keeps the newest change per key, so an older
 * change (the backfill's original times) never undoes a newer one.
 *
 * Nothing is written for someone with no person record (after an erase, a late webhook or an old
 * unsubscribe link, or a sync that hasn't run): an event filed under a person id no record holds is
 * one that erase and export never reach. The opt-out row already holds a stop; the backfill puts
 * earlier changes on a record once the sync has made one.
 * The record holds at most CONSENT_RECORD_CAP keys: past it the oldest withdrawn idea entries
 * live in the event history only.
 */

export type RecordConsentResult =
  /** The event was written; `onRecord` when the person record took it too (false: an older change). */
  | { outcome: "recorded"; eventId: string; item: ConsentItem; onRecord: boolean; movedOut: string[] }
  /** The same event key was stored before: no event written (`onRecord`: the record took it, with recordOnDuplicate). */
  | { outcome: "duplicate"; eventId: string; onRecord: boolean }
  /** `unless` held for the record as it stands: nothing written. */
  | { outcome: "unchanged"; entries: ConsentEntry[]; stops: ConsentStop[] }
  /** No person record (not_found), or `refuse` said why. */
  | { outcome: "rejected"; reason: string };

export interface RecordConsentOptions {
  db?: FirestoreLike;
  /** When it was written (createdAt), canonical. */
  nowIso?: string;
  /** Who made the change; actorOf(ctx) unless said. */
  actor?: EventActor;
  /** Refuse with this reason, from the person record as it stands (an admin's Withdraw for someone not added by hand). */
  refuse?: (contact: Contact) => string | null;
  /** Write nothing when this holds for the record as the transaction reads it (recorded already). */
  unless?: (record: { entries: ConsentEntry[]; stops: ConsentStop[] }, contact: Contact | null) => boolean;
  /**
   * More of the person record to change in the same commit, from the record after this change:
   * B's hand-added entry and their reach, so the People list and the sync keep agreeing.
   */
  alsoPatch?: (contact: Contact, record: ConsentRecord) => Partial<Omit<Contact, "id" | "tenantId" | "createdAt" | "consents">> | null;
  /**
   * The backfill: when the event is stored already, still put the change on the record (a person
   * whose record came after the event, or a run started again). The record keeps the newest per key.
   */
  recordOnDuplicate?: boolean;
  /**
   * The backfill, for B's hand entries: the change's proof is this event, as B wrote it (same key),
   * not a new piece F row. Must be consent.recorded about the same person.
   */
  proof?: EventWrite;
  /**
   * The backfill: write the event as proof, but leave the record as it is when this holds for it
   * (a grant from before that would outrank an opt-out still holding today).
   */
  keepOffRecord?: (record: { entries: ConsentEntry[]; stops: ConsentStop[] }) => boolean;
}

/** Record one change to a person's consent: its event and its entry or stop, together. */
export async function recordConsent(ctx: TenantContext, change: ConsentChange, opts: RecordConsentOptions = {}): Promise<RecordConsentResult> {
  if (!isContactPersonId(change.personId)) throw new TenantValidationError("recordConsent needs a person's ct_ id");
  const nowIso = opts.nowIso ?? new Date().toISOString();
  if (!isCanonicalInstant(nowIso)) throw new TenantValidationError("nowIso must be canonical (toISOString)");
  // Checked here, before any read: a bad change throws with the field, never the value.
  const event = opts.proof ?? consentChangeEvent(change, opts.actor ?? actorOf(ctx));
  if (event.kind !== "consent.recorded" || event.personId !== change.personId) throw new TenantValidationError("a consent change's proof is its person's consent.recorded event");
  const eventId = deterministicEventId(ctx.tenantId, event.key);
  const store = regionalStoreFor(ctx, opts.db);
  const ref = store.collection("contacts").doc(change.personId);
  return retryOnceOnExists(() =>
    store.runTransaction(async (txn): Promise<RecordConsentResult> => {
      const snap = await txn.get(ref);
      let contact: Contact | null = null;
      if (snap.exists) {
        const data = snap.data() ?? {};
        if (data[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`contacts/${ref.id} belongs to another tenant`);
        contact = { ...data, id: snap.id } as unknown as Contact;
      }
      if (!contact) return { outcome: "rejected", reason: "not_found" };
      const refused = opts.refuse?.(contact) ?? null;
      if (refused) return { outcome: "rejected", reason: refused };
      const current = (contact.consents ?? {}) as ConsentRecord;
      if (opts.unless) {
        const now = readRecord(current);
        if (opts.unless(now, contact)) return { outcome: "unchanged", ...now };
      }
      // Still the read phase: the event's key.
      const { fresh } = await prepareEventsTx(txn, store, ctx, [event]);
      const prepared = fresh[0];
      if (!prepared && !opts.recordOnDuplicate) return { outcome: "duplicate", eventId, onRecord: false };
      const item = itemOf(change, eventId, event.at);
      const keepOff = opts.keepOffRecord?.(readRecord(current)) === true;
      const applied = keepOff ? { record: current, changed: false, movedOut: [] as string[] } : applyToRecord(current, item);
      const extra = opts.alsoPatch?.(contact, applied.record) ?? null;
      const patch: Record<string, unknown> = { ...(extra ?? {}), ...(applied.changed ? { consents: applied.record } : {}) };
      if (Object.keys(patch).length) txn.update(ref, { ...patch, updatedAt: nowIso });
      const onRecord = applied.changed;
      const movedOut = applied.movedOut;
      if (!prepared) return { outcome: "duplicate", eventId, onRecord };
      stageEvent(txn, store, ctx, prepared, nowIso);
      return { outcome: "recorded", eventId: prepared.id, item, onRecord, movedOut };
    }),
  );
}
