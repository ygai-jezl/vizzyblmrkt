import { forTenant, recordConsent, type TenantContext } from "@/lib/tenant";
import { grantInMailchimp, stopInMailchimp } from "@/lib/consent/mailchimpStop";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Contact, ContactConsentEntry } from "@/lib/types/contact";
import { decide, personMadeStop, readRecord, type ConsentEntry, type ConsentItem, type ConsentStop } from "@/lib/ontology/consent";
import { marketingWithdrawn, standingPersonStop } from "@/lib/consent/view";
import { readConsentInputs } from "@/lib/email/consentCheck";
import { isContactPersonId } from "@/lib/ontology/person";
import { handAddedOf, summarize } from "./personLinks";
import { consentEntry } from "./addPerson";
import { WITHDRAWN_HOW, type ConsentWay } from "./newPerson";

/**
 * An admin's two consent actions on a person's page (CONSENT_RECORD_ENABLED; the routes check it
 * and the admin role), through the one writer, src/lib/tenant/consent.ts. Vizzy never calls these:
 * its routes have no way to record or withdraw.
 *
 * - Record that they agreed: for anyone, not only people added by hand, to all of the brand's
 *   marketing email (`marketing_email|brand`), with how and an optional note. Recorded already
 *   (a grant no stop came after) writes nothing.
 * - Withdraw: where piece B offers it, someone added by hand with an agreement recorded, and with
 *   B's effect: B's entry becomes withdrawn and their reach is worked out again, while whatever they
 *   agreed to on a launch or in a product still stands. No send reads the record until F2, so it
 *   promises no more than that; the record keeps `stop|marketing|brand` as history (decision 5's
 *   effect on every marketing email comes with F2's check). Anyone not added by hand is refused
 *   (consent_elsewhere), and someone with nothing recorded (nothing_to_withdraw), as B does.
 *   Withdrawn already writes nothing. With F2's check on (CONSENT_CHECK_ENABLED) sends read the
 *   record, so decision 5 holds: Withdraw is for anyone, and its stop ends all of the brand's
 *   marketing email to them while product (service) emails keep going; withdrawn already (no
 *   marketing grant since the last Withdraw) writes nothing.
 *
 * For someone added by hand, B's own entry (`consent.marketing_email`) and their reach change in
 * the same commit, so the People list and every later sync agree with what was recorded.
 */

export type AdminConsentResult =
  | { outcome: "recorded" | "withdrawn" | "unchanged"; item: ConsentItem | null }
  | { outcome: "rejected"; error: "not_found" | "no_user" | "consent_elsewhere" | "nothing_to_withdraw" }
  /** Record that they agreed over a stop they made themselves, without the admin's confirm (F2). */
  | { outcome: "rejected"; error: "person_stopped"; stop: { kind: "unsubscribed" | "spam"; at: string } };

/** B's entry and reach for someone added by hand, after this change; null for anyone else, or nothing to change. */
function handPatch(contact: Contact, entry: ContactConsentEntry | null): Partial<Contact> | null {
  if (!contact.addedBy || !entry) return null;
  const next = { ...contact, consent: { ...(contact.consent ?? {}), marketing_email: entry } };
  const summary = summarize(contact.campaigns ?? [], contact.products ?? [], contact.optOuts, handAddedOf(next));
  return { consent: next.consent, reach: summary.reach, ...(summary.reach !== contact.reach ? { changedAt: entry.at } : {}) };
}

/** Whether marketing email to all of the brand stands now: a brand grant no stop came after. */
function brandAgreed(entries: readonly ConsentEntry[], stops: readonly ConsentStop[]): boolean {
  return decide(entries, stops, { purpose: "marketing_email", scope: "brand" }).ok;
}

/**
 * Record that someone agreed to all of the brand's marketing email. Admins only (the route checks).
 * Over a stop they made themselves (their own unsubscribe from everything, a spam report, read from
 * the record and their opt-out row) it needs `overrideStop`: the admin confirms they told them they
 * want email again (decision 10 stands, never silently). Otherwise it is refused with the stop.
 */
export async function recordAgreed(
  ctx: TenantContext,
  personId: string,
  agreed: { how: ConsentWay; note: string | null; overrideStop?: boolean },
  deps: { db?: FirestoreLike; nowIso?: string } = {},
): Promise<AdminConsentResult> {
  const userId = ctx.userId;
  if (!userId || userId.includes("@")) return { outcome: "rejected", error: "no_user" };
  if (!isContactPersonId(personId)) return { outcome: "rejected", error: "not_found" };
  const at = deps.nowIso ?? new Date().toISOString();
  if (!agreed.overrideStop) {
    const person = await forTenant(ctx, deps.db).contacts.getById(personId);
    if (!person) return { outcome: "rejected", error: "not_found" };
    const [inputs] = person.email ? await readConsentInputs(ctx, [{ email: person.email }], { db: deps.db }) : [null];
    const { entries, stops } = inputs ?? readRecord(person.consents);
    const stop = inputs?.addressBlock === "spam" ? { kind: "spam" as const, at: stops.find(personMadeStop)?.at ?? at } : standingPersonStop(entries, stops);
    if (stop) return { outcome: "rejected", error: "person_stopped", stop };
  }
  const r = await recordConsent(
    ctx,
    { personId, purpose: "marketing_email", scope: "brand", state: "granted", basis: "consent", how: agreed.how, source: "hand", at, note: agreed.note, recordedBy: userId },
    {
      db: deps.db,
      nowIso: at,
      unless: ({ entries, stops }) => brandAgreed(entries, stops),
      alsoPatch: (contact) => handPatch(contact, contact.consent?.marketing_email?.state === "granted" ? null : consentEntry(agreed, userId, at)),
    },
  );
  if (r.outcome === "rejected") return { outcome: "rejected", error: "not_found" };
  if (r.outcome === "unchanged") return { outcome: "unchanged", item: r.entries.find((e) => e.purpose === "marketing_email" && e.scope === "brand") ?? null };
  if (r.outcome === "duplicate") return { outcome: "unchanged", item: null };
  // With the consent check on, their Mailchimp tags follow (decision 7).
  if (isConsentCheckEnabled()) await grantInMailchimp(ctx, (await forTenant(ctx, deps.db).contacts.getById(personId))?.email, { db: deps.db });
  return { outcome: "recorded", item: r.item };
}

/** Withdraw what the team recorded for someone added by hand, as B does, with the stop kept as history. Admins only. */
export async function withdrawMarketing(
  ctx: TenantContext,
  personId: string,
  input: { note: string | null },
  deps: { db?: FirestoreLike; nowIso?: string } = {},
): Promise<AdminConsentResult> {
  const userId = ctx.userId;
  if (!userId || userId.includes("@")) return { outcome: "rejected", error: "no_user" };
  if (!isContactPersonId(personId)) return { outcome: "rejected", error: "not_found" };
  const at = deps.nowIso ?? new Date().toISOString();
  const live = isConsentCheckEnabled();
  const hand = (contact: Contact) => handPatch(contact, { state: "withdrawn", how: WITHDRAWN_HOW, note: input.note, recordedBy: userId, at, agreedAt: null });
  const r = await recordConsent(
    ctx,
    { personId, stop: "marketing", how: WITHDRAWN_HOW, source: "hand", at, note: input.note, recordedBy: userId },
    live
      ? {
          db: deps.db,
          nowIso: at,
          unless: ({ entries, stops }) => marketingWithdrawn(entries, stops),
          // B's own entry follows for someone added by hand whose agreement stood.
          alsoPatch: (contact) => (contact.consent?.marketing_email?.state === "granted" ? hand(contact) : null),
        }
      : {
          db: deps.db,
          nowIso: at,
          refuse: (contact) => (!contact.addedBy ? "consent_elsewhere" : !contact.consent?.marketing_email ? "nothing_to_withdraw" : null),
          unless: (_record, contact) => contact?.consent?.marketing_email?.state === "withdrawn",
          alsoPatch: hand,
        },
  );
  if (r.outcome === "rejected") {
    return { outcome: "rejected", error: r.reason === "consent_elsewhere" || r.reason === "nothing_to_withdraw" ? r.reason : "not_found" };
  }
  if (r.outcome === "unchanged") return { outcome: "unchanged", item: r.stops.find((s) => s.stop === "marketing") ?? null };
  if (r.outcome === "duplicate") return { outcome: "unchanged", item: null };
  // With the consent check on, broadcasts leave them out too (decision 7).
  if (isConsentCheckEnabled()) await stopInMailchimp(ctx, (await forTenant(ctx, deps.db).contacts.getById(personId))?.email, { db: deps.db });
  return { outcome: "withdrawn", item: r.item };
}
