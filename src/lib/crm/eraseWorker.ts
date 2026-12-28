import { eraseHistory, eraseListEntries, forTenant, type WhereClause } from "@/lib/tenant";
import type { TenantContext, FirestoreLike } from "@/lib/tenant/types";
import type { Contact } from "@/lib/types/contact";
import type { EmailJob } from "@/lib/types/emailJob";
import { removeSignupFromAudience } from "@/lib/mailchimp";
import { eraseProductUser, scrubSuppressionEmails } from "@/lib/connect/erase";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import { isOneViewEnabled } from "@/lib/audience/flags";
import { productUserPersonId } from "@/lib/ontology/erase";
import { stripSignupFromThemes } from "@/lib/voiceInsights/themeRecords";
import { removeFromSentUpdates } from "@/lib/raise/updates/store";
import { forgetInPastedLists } from "@/lib/crm/paste/review";
import { eraseRoomLinks } from "@/lib/raise/room/links";
import { eraseRoomChatPerson } from "@/lib/raise/room/chat/store";
import { RoomNamesErasedPerson, eraseRoomViews } from "@/lib/raise/room/store";
import { eraseMessages } from "@/lib/raise/said/messages";

/**
 * Process a `contact_erase` job — the GDPR Art.17 cascade (§H2). Idempotent and
 * best-effort across steps so a partial failure can be retried. Logs a PII-free
 * audit line (counts only).
 *
 * The person's sign-ups go too, on every launch: each one holds their address and
 * name. Their opt-out rows stay with the address blanked, as for a product user.
 * With the one view on (AUDIENCE_ONE_VIEW_ENABLED) this is "Erase everywhere": their
 * user record in every connected product goes as well, as each product's own erase does it.
 *
 * Their event history and agent actions go whatever any switch says: by their person id (first,
 * so a retried job for a contact already deleted still clears them, and again at the end for rows
 * written while the job ran), by the pu: person id of each product user they link (history from
 * before a merge, even when the product users are kept), and the company's when it goes. Their
 * field values (AUDIENCE_FIELDS_ENABLED) sit on the contact and go with it, and a company's go with
 * the company; each value's record.field_changed rows go with that history. Their list entries
 * (piece E) go before the contact, whatever any switch says, and a company's entries go with it. Their
 * data room link goes too, whatever any switch says, and so do the messages the team recorded with I
 * sent it (RAISE_MESSAGE_HISTORY_ENABLED), before the contact and again after it.
 *
 * NOTE: a self-service DSR entry-point must wrap this job to fully satisfy Art.17,
 * and the audit should be promoted to the WORM store used by launch deletion.
 */
export async function processContactEraseJob(
  ctx: TenantContext,
  job: EmailJob,
  db?: FirestoreLike,
): Promise<"done"> {
  const contactId = String(job.payload.contactId ?? "");
  if (!contactId) return "done";

  const repo = forTenant(ctx, db);
  // Their event history and agent actions, before anything else: a retry for a contact already deleted
  // (step 2 can remove a product-only record) still clears what is left. Kept rows of a product user
  // they still have go with that user's own erase.
  const history = await eraseHistory(ctx, { personId: contactId }, { db });
  // The moves to or from them (ONTOLOGY_PERSON_IDS_ENABLED: ids only, but about them) go at step 2c, or
  // on a retry that finds the contact gone.
  const eraseMoves = async () => {
    await repo.personMoves.deleteWhere([["personId", "==", contactId]]);
    await repo.personMoves.deleteWhere([["fromPersonId", "==", contactId]]);
  };
  // Their list entries (piece E) too, whatever any switch says, so a retry finds what is left.
  let listEntries = await eraseListEntries(ctx, { personId: contactId }, { db });
  // The messages the team recorded to them (person_messages), whatever any switch says.
  let personMessages = await eraseMessages(ctx, contactId, { db });
  // Their data room link and questions too, whatever any switch says: a move to their id
  // (movePersonRoom) that ended as the contact went can leave them after it, and a retry clears that.
  await eraseRoomLinks(ctx, contactId, { db });
  await eraseRoomChatPerson(ctx, contactId, { db });
  // And their id off each Papermark item's last check (RAISE_ROOM_VIEWS_ENABLED): a check that read
  // them before the contact went can write them after it, and a retry clears that. A room that
  // doesn't read and can't be written without them doesn't stop the rest of the erase here: step 4b
  // tries again and keeps the contact if it still fails. Unless the contact is already gone, when
  // this is the last place it can fail the job, so it runs again.
  let roomViews: RoomNamesErasedPerson | null = null;
  try {
    await eraseRoomViews(ctx, contactId, db);
  } catch (err) {
    if (!(err instanceof RoomNamesErasedPerson)) throw err;
    roomViews = err;
  }
  const contact = await repo.contacts.getById(contactId);
  if (!contact) {
    await eraseMoves();
    if (roomViews) throw roomViews;
    return "done"; // already erased: idempotent
  }

  const email = contact.email ?? null;
  const companyId = contact.companyId ?? null;

  // 1. Everything keyed by each of their sign-ups, then the sign-up itself. Email
  //    engagement events (opens/clicks/etc.) are keyed by signupId in the
  //    Mandrill-webhook `email_events` stream. A queued send for a deleted sign-up
  //    drops when it runs.
  const signupIds = await signupIdsOf(ctx, contact, db);
  // Their sign-up ids come off every investor update sent to them (each id is a hash of the list
  // and their address); how many each update went to stays.
  await removeFromSentUpdates(ctx, signupIds, { db });
  let messagesDeleted = 0;
  let signupsDeleted = 0;
  for (const sid of signupIds) {
    messagesDeleted += await repo.emailEvents.deleteWhere([["signupId", "==", sid]]);
    messagesDeleted += await repo.emailSends.deleteWhere([["signupId", "==", sid]]);
    // Their invites into a connected product (nav v2 phase 4) go too, and their
    // progress through waitlist journeys on the lifecycle engine (engine move).
    await repo.invites.deleteWhere([["signupId", "==", sid]]);
    await repo.waitlistEnrolments.deleteWhere([["signupId", "==", sid]]);
    const signup = await repo.signups.getById(sid);
    // Their place in the launch's voice chat themes (ADR-0032), whatever any switch says: a theme
    // left with nobody goes. Their chat's summary leaves brand search too, forced. A removal that
    // fails stops the job here, while the sign-up still says which chat it was, so it is tried again.
    if (signup) await stripSignupFromThemes(ctx, signup.campaignId, sid, db);
    if (signup?.aiConversation?.insight) {
      const { removeFromIndex } = await import("@/lib/search/indexer");
      if ((await removeFromIndex(ctx, "voice_chat", sid, { force: true })) === "failed") throw new Error("voice_chat_search_remove_failed");
    }
    // Last, so a retry after a partial failure still finds the ids above.
    if (signup) {
      await repo.signups.delete(sid);
      signupsDeleted += 1;
      // Once more now it is gone: a themes build that read it before can't keep it (themeRecords.ts).
      await stripSignupFromThemes(ctx, signup.campaignId, sid, db).catch((err: unknown) => {
        console.warn(`[crm] erase themes recheck failed tenant=${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      });
    }
  }

  // 2. With the one view: their user in every product, linked or found by address.
  const productUsers = await productUsersOf(ctx, contact, db);
  let productUsersErased = 0;
  if (isOneViewEnabled()) {
    for (const u of productUsers) {
      if (await eraseProductUser(ctx, u.connectionId, u.id, db)) productUsersErased += 1;
    }
  }

  // 2b. History kept under the pu: person of each product user they link: from before a merge
  //     that the repoint job hasn't moved (or can't, with its switch off). Whatever the one view says.
  for (const u of productUsers) {
    const puPerson = productUserPersonId(ctx.tenantId, u.id);
    const h = await eraseHistory(ctx, { personId: puPerson }, { db });
    history.events += h.events;
    history.agentActions += h.agentActions;
    // And list entries still under that pu: person (piece E), whatever any switch says.
    listEntries += await eraseListEntries(ctx, { personId: puPerson }, { db });
  }

  // 2c. The moves to or from them, only now: erasing a product user (step 2) reads them to find a
  //     record an address change left behind that the repoint job hasn't reached yet.
  await eraseMoves();

  // 3. Opt-outs keep holding, without the address (the row id is a hash of it).
  if (email) await scrubSuppressionEmails(ctx, normalizeEmail(email), db);

  // 4. Unsubscribe/archive at the external provider (best-effort; gated for EU).
  try {
    await removeSignupFromAudience(ctx, email);
  } catch (err) {
    console.warn(
      "[crm] erase external unsubscribe failed:",
      err instanceof Error ? err.message : "error",
    );
  }

  // 4b. Once more just before the contact goes, for an entry added while the job ran: with the
  //     contact gone, no add can find them. Their record.list_* rows go with their history. And
  //     their id comes off pasted lists still waiting to add them to a list (piece E).
  listEntries += await eraseListEntries(ctx, { personId: contactId }, { db });
  await forgetInPastedLists(ctx, contactId, { db });
  // Their data room link (RAISE_ROOM_LINKS_ENABLED), whatever any switch says: it stops working first,
  // then leaves the brand's room. Then their Ask the room questions and their place on its off list
  // (ROOM_CHAT_ENABLED), so none is kept after their link has gone. And their id off the last check of
  // each Papermark item they opened (RAISE_ROOM_VIEWS_ENABLED): a room that doesn't read and can't be
  // written without them (RoomNamesErasedPerson) stops the job here, so the contact stays to try again.
  await eraseRoomLinks(ctx, contactId, { db });
  await eraseRoomChatPerson(ctx, contactId, { db });
  await eraseRoomViews(ctx, contactId, db);

  // 5. Hard-delete the contact record (true erasure — a later signup re-creates
  //    a fresh contact with new consent). A person who only used products may
  //    already be gone: erasing their last product user removed the record.
  if (await repo.contacts.getById(contactId)) await repo.contacts.delete(contactId);
  // Once more by their id, for rows written while the job ran: list entries, messages and history
  // here, and at step 6b their place in the data room, for a move to their id that ended after step
  // 4b, or a Papermark check that read the contact before it went and wrote after it.
  listEntries += await eraseListEntries(ctx, { personId: contactId }, { db });
  personMessages += await eraseMessages(ctx, contactId, { db });
  const late = await eraseHistory(ctx, { personId: contactId }, { db });
  history.events += late.events;
  history.agentActions += late.agentActions;

  // 6. Maintain the company rollup; drop the company when it has no contacts left.
  if (companyId) {
    const remaining = await repo.contacts.count([["companyId", "==", companyId]]);
    if (remaining <= 0) {
      await repo.companies.delete(companyId).catch(() => {});
      // The company's list entries and its own history, and the agent actions about it, go with it.
      await eraseListEntries(ctx, { companyId }, { db });
      await forgetInPastedLists(ctx, companyId, { db });
      const h = await eraseHistory(ctx, { recordKey: `company:${companyId}` }, { db });
      history.events += h.events;
      history.agentActions += h.agentActions;
    } else {
      await repo.companies
        .update(companyId, { contactCount: remaining })
        .catch(() => {});
    }
  }

  // 6b. Their data room link, their questions and their id on its Papermark checks once more, after the
  //     company step: a retry finds no contact and stops at the top, so one that fails here has skipped
  //     nothing, and the job runs again for it alone.
  await eraseRoomLinks(ctx, contactId, { db });
  await eraseRoomChatPerson(ctx, contactId, { db });
  await eraseRoomViews(ctx, contactId, db);

  // 7. PII-free audit (counts only).
  console.info(
    `[crm] contact_erase done tenant=${ctx.tenantId} region=${ctx.region} contact=${contactId} signupsDeleted=${signupsDeleted} listEntriesDeleted=${listEntries} productUsersErased=${productUsersErased} messagesDeleted=${messagesDeleted} personMessagesDeleted=${personMessages} eventsDeleted=${history.events} agentActionsDeleted=${history.agentActions} companyId=${companyId ?? "-"}`,
  );
  return "done";
}

/**
 * Every sign-up of this person, on any launch: the ones the contact links, and any
 * it doesn't yet (a site sign-up joins the contact only once it's confirmed).
 * Sign-ups store the address normalised, or the phone when there's no address,
 * which is how the contact was keyed too.
 */
async function signupIdsOf(ctx: TenantContext, contact: Contact, db?: FirestoreLike): Promise<string[]> {
  const ids = new Set(contact.campaigns.map((c) => c.signupId).filter(Boolean));
  const where: WhereClause | null = contact.email
    ? ["email", "==", normalizeEmail(contact.email)]
    : contact.phone?.trim()
      ? ["phone", "==", contact.phone.trim()]
      : null;
  if (where) {
    const rows = await forTenant(ctx, db).signups.find({ where: [where], limit: 500 });
    for (const row of rows) ids.add(row.id);
  }
  return Array.from(ids);
}

/**
 * Their user in every product: the ones the person record links, and any with their address. Read
 * whatever the one view says: without it the users are kept, but their pu: person's history goes.
 */
async function productUsersOf(ctx: TenantContext, contact: Contact, db?: FirestoreLike): Promise<Array<{ id: string; connectionId: string }>> {
  const users = new Map((contact.products ?? []).map((p) => [p.productUserId, { id: p.productUserId, connectionId: p.connectionId }]));
  if (contact.email) {
    const rows = await forTenant(ctx, db).productUsers.find({ where: [["emailNormalized", "==", normalizeEmail(contact.email)]], limit: 100 });
    for (const u of rows) if (u.status === "active") users.set(u.id, { id: u.id, connectionId: u.connectionId });
  }
  return [...users.values()];
}
