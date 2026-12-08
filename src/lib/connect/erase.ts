import { eraseHistory, forgetProductConsents, forTenant, type TenantContext } from "@/lib/tenant";
import { personIdOf } from "@/lib/audience/personSync";
import type { FirestoreLike } from "@/lib/tenant/types";
import { tombstoneOf } from "./profile";
import { personAfterProductErase, previousPersonKey } from "@/lib/audience/personHooks";
import { forgetGonePersonHistory, forgetLeftBehindPeople, leftBehindPersonKeys, productUserPersonId } from "@/lib/ontology/erase";

/**
 * Erasure (GDPR Art. 17) of one product user. Two routes in: the product's own
 * DELETE /api/v2/users/{userId}, and this operator's equivalent (e.g. for a
 * request that arrives by email). Both leave the PII-free tombstone and run the
 * same cascade. Returns false when the user isn't on this connection.
 */
export async function eraseProductUser(
  ctx: TenantContext,
  connectionId: string,
  productUserId: string,
  db?: FirestoreLike,
  nowMs = Date.now(),
): Promise<boolean> {
  const repo = forTenant(ctx, db);
  const user = await repo.productUsers.getById(productUserId);
  if (!user || user.connectionId !== connectionId) return false;
  const email = user.emailNormalized ?? null;
  const personKey = previousPersonKey(user);
  // The people they left behind on a move, read before their moves are erased with their history.
  const leftBehind = await leftBehindPersonKeys(ctx, productUserId, personKey, { db });
  await repo.productUsers.claim(productUserId, (cur) =>
    cur.status === "deleted" ? null : tombstoneOf(cur, nowMs),
  );
  await eraseProductUserHistory(ctx, productUserId, db);
  // Their product's consent leaves their person (piece F), whatever any switch says: its events went
  // with their history above; the hashed opt-out rows stay.
  if (personKey) await forgetProductConsents(ctx, { personId: personIdOf(ctx.tenantId, personKey), connectionId }, { db });
  if (email) await scrubSuppressionEmails(ctx, email, db);
  await personAfterProductErase(ctx, personKey, { db, nowMs });
  // Their person's event history and agent actions, when the person record went with them.
  await forgetGonePersonHistory(ctx, personKey, { db });
  // A person they left behind, kept while it held field values, goes too when nothing else keeps it.
  await forgetLeftBehindPeople(ctx, leftBehind, { db, nowMs });
  return true;
}

/**
 * Everything keyed to a product user beyond their profile: their event log,
 * journey enrolments (progress + send log), email engagement rows, AI drafts
 * (which hold their facts and a preview of the email), their plan, their person
 * moves, their event history and agent actions (by their id, and by their pu: person's id, which
 * reaches history from before they gave an address whatever ONTOLOGY_PERSON_IDS_ENABLED says), and
 * the link from any waitlist invite to them. Safe to repeat — every DELETE re-runs it.
 * A store added here belongs in the person's export too (audience/personExport.ts).
 */
export async function eraseProductUserHistory(
  ctx: TenantContext,
  productUserId: string,
  db?: FirestoreLike,
): Promise<void> {
  const repo = forTenant(ctx, db);
  await repo.productEvents.deleteWhere([["productUserId", "==", productUserId]]);
  await repo.lifecycleEnrolments.deleteWhere([["productUserId", "==", productUserId]]);
  await repo.emailEvents.deleteWhere([["signupId", "==", productUserId]]);
  await repo.emailSends.deleteWhere([["signupId", "==", productUserId]]);
  await repo.lifecycleDrafts.deleteWhere([["productUserId", "==", productUserId]]);
  // Their plan (LIFECYCLE_PERSON_PLANS): words about one person's situation.
  await repo.personPlans.deleteWhere([["productUserId", "==", productUserId]]);
  // Their person moves (ONTOLOGY_PERSON_IDS_ENABLED): which people they moved between.
  await repo.personMoves.deleteWhere([["productUserId", "==", productUserId]]);
  // Their event history and agent actions: rows about their own data, and their pu: person's.
  await eraseHistory(ctx, { productUserId }, { db });
  await eraseHistory(ctx, { personId: productUserPersonId(ctx.tenantId, productUserId) }, { db });
  // The invite stays (the waitlist side: who was invited, and the counts) but no longer points at this user.
  const invites = await repo.invites.find({ where: [["productUserId", "==", productUserId]], limit: 500 });
  for (const invite of invites) await repo.invites.update(invite.id, { productUserId: null });
}

/**
 * Opt-outs outlive the account — an unsubscribe must keep holding — but the
 * address doesn't: it's blanked on every opt-out row for it. A row's id is a
 * hash of the tenant and the address, so a later send to the same address still
 * finds it and is still suppressed.
 */
export async function scrubSuppressionEmails(ctx: TenantContext, normalizedEmail: string, db?: FirestoreLike): Promise<void> {
  const repo = forTenant(ctx, db);
  const rows = await repo.emailSuppressions.find({ where: [["normalizedEmail", "==", normalizedEmail]], limit: 100 });
  for (const row of rows) await repo.emailSuppressions.update(row.id, { email: "", normalizedEmail: "" });
}
