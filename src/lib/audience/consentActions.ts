import { recordConsent, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Contact, ContactConsentEntry } from "@/lib/types/contact";
import { decide, type ConsentEntry, type ConsentItem, type ConsentStop } from "@/lib/ontology/consent";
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
 * - Withdraw: a stop on all of the brand's marketing email (`stop|marketing|brand`, decision 5),
 *   so every marketing place granted before it stops and product (service) emails keep going.
 *   Withdrawn already (no marketing grant since the last stop) writes nothing.
 *
 * For someone added by hand, B's own entry (`consent.marketing_email`) and their reach change in
 * the same commit, so the People list and every later sync agree with what was recorded.
 */

export type AdminConsentResult =
  | { outcome: "recorded" | "withdrawn" | "unchanged"; item: ConsentItem | null }
  | { outcome: "rejected"; error: "not_found" | "no_user" };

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

/** Whether a Withdraw already stands: a marketing stop with no marketing grant after it. */
export function marketingWithdrawn(entries: readonly ConsentEntry[], stops: readonly ConsentStop[]): boolean {
  const ms = (iso: string) => Date.parse(iso);
  const withdraw = stops.filter((s) => s.stop === "marketing").sort((a, b) => ms(b.at) - ms(a.at))[0];
  if (!withdraw) return false;
  return !entries.some((e) => e.purpose === "marketing_email" && e.state === "granted" && ms(e.at) > ms(withdraw.at));
}

/** Record that someone agreed to all of the brand's marketing email. Admins only (the route checks). */
export async function recordAgreed(
  ctx: TenantContext,
  personId: string,
  agreed: { how: ConsentWay; note: string | null },
  deps: { db?: FirestoreLike; nowIso?: string } = {},
): Promise<AdminConsentResult> {
  const userId = ctx.userId;
  if (!userId || userId.includes("@")) return { outcome: "rejected", error: "no_user" };
  if (!isContactPersonId(personId)) return { outcome: "rejected", error: "not_found" };
  const at = deps.nowIso ?? new Date().toISOString();
  const r = await recordConsent(
    ctx,
    { personId, purpose: "marketing_email", scope: "brand", state: "granted", basis: "consent", how: agreed.how, source: "hand", at, note: agreed.note, recordedBy: userId },
    {
      db: deps.db,
      nowIso: at,
      requireRecord: true,
      unless: ({ entries, stops }) => brandAgreed(entries, stops),
      alsoPatch: (contact) => handPatch(contact, contact.consent?.marketing_email?.state === "granted" ? null : consentEntry(agreed, userId, at)),
    },
  );
  if (r.outcome === "rejected") return { outcome: "rejected", error: "not_found" };
  if (r.outcome === "unchanged") return { outcome: "unchanged", item: r.entries.find((e) => e.purpose === "marketing_email" && e.scope === "brand") ?? null };
  if (r.outcome === "duplicate") return { outcome: "unchanged", item: null };
  return { outcome: "recorded", item: r.item };
}

/** Withdraw all of the brand's marketing email for someone: a stop, kept as its own event. Admins only. */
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
  const r = await recordConsent(
    ctx,
    { personId, stop: "marketing", how: WITHDRAWN_HOW, source: "hand", at, note: input.note, recordedBy: userId },
    {
      db: deps.db,
      nowIso: at,
      requireRecord: true,
      unless: ({ entries, stops }) => marketingWithdrawn(entries, stops),
      alsoPatch: (contact) =>
        handPatch(
          contact,
          contact.consent?.marketing_email?.state === "granted"
            ? { state: "withdrawn", how: WITHDRAWN_HOW, note: input.note, recordedBy: userId, at, agreedAt: null }
            : null,
        ),
    },
  );
  if (r.outcome === "rejected") return { outcome: "rejected", error: "not_found" };
  if (r.outcome === "unchanged") return { outcome: "unchanged", item: r.stops.find((s) => s.stop === "marketing") ?? null };
  if (r.outcome === "duplicate") return { outcome: "unchanged", item: null };
  return { outcome: "withdrawn", item: r.item };
}
