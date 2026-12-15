import { createHash, randomUUID } from "node:crypto";
import { countDraftOutcome } from "@/lib/loops/count";
import { forTenant, TenantIsolationError, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Contact, RaiseIntroSent } from "@/lib/types/contact";
import { PERSON_MESSAGES_READ, type PersonMessage } from "@/lib/types/personMessage";
import { isRaiseMessageHistoryEnabled } from "./flags";
import { keptOf, wasEdited } from "./kept";

/**
 * Messages to a person (RAISE_MESSAGE_HISTORY_ENABLED; needs RAISE_INTRO_KEEP_ENABLED): every message
 * the team records with I sent it, one document each in `person_messages` in the brand's region,
 * beside the person and never anywhere else. YouGrow never sends one.
 *
 * - With words (the draft on the Intro panel): the words sent beside the words their draft was
 *   offered and whether they differ, and the draft is cleared, as keeping intros did on the contact.
 * - Without words (I sent it with no draft): that a message went, how, with which deck and when.
 * - Their oldest is the first message and the rest are follow-ups, worked out when read.
 * - A Vizzy intro's loop stamp, kept on the draft, goes on the message, and the send counts it kept
 *   or edited (countDraftOutcome, LOOPS_ENABLED), so the learning loops can tell how often the team
 *   changes Vizzy's intros (raise_write in src/lib/loops/registry.ts).
 * - Intros kept on the contact before (`raiseIntro.sent`, at most 10) move into the store on that
 *   person's next send, under ids made from them, so a retry never copies one twice; until then they
 *   are read beside the store, so the person's page shows one list.
 *
 * Personal data about them: in their export and erased with them (eraseMessages). Switch off,
 * nothing is written here and nothing is shown; messages already kept stay until their erase.
 */

export interface MessageDeps {
  db?: FirestoreLike;
  nowIso: string;
  newId?: () => string;
}

const newMessageId = () => `pm_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

/** The id an intro kept on the contact moves under: the same for the same intro, so moving it twice writes it once. Pure. */
export function movedMessageId(personId: string, s: Pick<RaiseIntroSent, "at" | "channel" | "body">): string {
  return `pm_l${createHash("sha256").update(JSON.stringify([personId, s.at, s.channel, s.body])).digest("hex").slice(0, 20)}`;
}

/** An intro kept on the contact as a message. Pure. */
export function messageFromKept(tenantId: string, personId: string, s: RaiseIntroSent): PersonMessage {
  return {
    id: movedMessageId(personId, s),
    tenantId,
    personId,
    direction: "out",
    channel: s.channel,
    subject: s.subject,
    body: s.body,
    privacyLine: s.privacyLine,
    offered: s.offered,
    drafted: s.drafted,
    edited: s.edited,
    docId: s.docId,
    n: s.n,
    source: "i_sent_it",
    at: s.at,
    by: s.by,
  };
}

/** Newest first; at the same moment, by id. */
const newestFirst = (a: Pick<PersonMessage, "at" | "id">, b: Pick<PersonMessage, "at" | "id">) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id);

/** What I sent it says about the message: words are optional. */
export interface SentMessageInput {
  channel: "email" | "linkedin" | null;
  subject: string;
  body: string;
  privacyLine: string | null;
  draftId: string | null;
  docId: string | null;
  n: number | null;
}

/**
 * I sent it: one message for the person, with words when the panel had a draft, and the draft
 * cleared. Their intros kept on the contact move into the store first. The message, or null when the
 * switch is off, they aren't this brand's, or the write failed (never throws: Stage and Last touch
 * are already saved).
 */
export async function keepMessage(ctx: TenantContext, personId: string, w: SentMessageInput, deps: MessageDeps): Promise<PersonMessage | null> {
  if (!isRaiseMessageHistoryEnabled()) return null;
  const repo = forTenant(ctx, deps.db);
  const made: string[] = [];
  try {
    const contact = await repo.contacts.getById(personId);
    if (!contact) return null;
    const kept = keptOf(contact);
    const words = w.body.trim().length > 0;
    const draft = words && kept.draft && w.draftId && kept.draft.id === w.draftId && kept.draft.channel === w.channel ? kept.draft : null;
    const offered = draft?.offered ?? null;
    const subject = words && w.channel === "email" ? w.subject : "";
    const message: PersonMessage = {
      id: (deps.newId ?? newMessageId)(),
      tenantId: ctx.tenantId,
      personId,
      direction: "out",
      channel: w.channel,
      subject,
      body: words ? w.body : "",
      privacyLine: words ? w.privacyLine : null,
      offered,
      drafted: draft?.drafted ?? false,
      edited: words ? wasEdited(offered, { subject: w.channel === "email" ? subject : (offered?.subject ?? ""), body: w.body }) : null,
      docId: w.docId,
      n: w.n,
      ...(draft?.made ? { made: draft.made } : {}),
      source: "i_sent_it",
      at: deps.nowIso,
      by: ctx.userId ?? null,
    };
    // Intros kept on the contact first, so the store holds the whole story before the new one.
    for (const s of kept.sent) {
      const moved = messageFromKept(ctx.tenantId, personId, s);
      try {
        const { id, tenantId: _t, ...data } = moved;
        await repo.personMessages.create(id, data);
        made.push(id);
      } catch (err) {
        // Moved by an earlier try: the same intro has the same id.
        if (!(err instanceof TenantIsolationError)) throw err;
      }
    }
    const movedAts = new Set(kept.sent.map((s) => s.at));
    const { id, tenantId: _t, ...data } = message;
    await repo.personMessages.create(id, data);
    made.push(id);
    // The draft goes once sent, and the intros moved leave the contact. Set inside the transaction,
    // which may run more than once: the last run's plan stands.
    const plan = { change: false };
    const written = await repo.contacts.claim(personId, (c) => {
      const now = keptOf(c);
      const clearDraft = !!draft && now.draft?.id === draft.id;
      const left = now.sent.filter((s) => !movedAts.has(s.at));
      plan.change = clearDraft || left.length !== now.sent.length;
      if (!plan.change) return null;
      return { raiseIntro: { draft: clearDraft ? null : now.draft, sent: left } };
    });
    if (plan.change ? written === null : !(await repo.contacts.getById(personId))) {
      // Erased while this ran: nothing of theirs stays behind.
      await Promise.all(made.map((m) => repo.personMessages.delete(m).catch(() => undefined)));
      return null;
    }
    // The learning loops: how the team answered Vizzy's intro, by the words they could change (never throws).
    if (draft?.made && offered) {
      const email = w.channel === "email";
      await countDraftOutcome(ctx, draft.made, { draft: email ? `${offered.subject}\n${offered.body}` : offered.body, final: email ? `${subject}\n${w.body}` : w.body }, { db: deps.db });
    }
    return message;
  } catch (err) {
    console.warn(`[raise] message for ${ctx.tenantId} not kept:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return null;
  }
}

/**
 * The person's messages, newest first: the store, and any intros still kept on their contact. None
 * with the switch off. `contact` saves a read when the caller has it.
 */
export async function listMessages(ctx: TenantContext, personId: string, deps: { db?: FirestoreLike; contact?: Pick<Contact, "raiseIntro"> | null } = {}): Promise<PersonMessage[]> {
  if (!isRaiseMessageHistoryEnabled()) return [];
  const repo = forTenant(ctx, deps.db);
  const [stored, contact] = await Promise.all([
    repo.personMessages.find({ where: [["personId", "==", personId]], limit: PERSON_MESSAGES_READ }),
    deps.contact !== undefined ? Promise.resolve(deps.contact) : repo.contacts.getById(personId),
  ]);
  const byId = new Map(stored.map((m) => [m.id, m]));
  for (const s of keptOf(contact).sent) {
    const m = messageFromKept(ctx.tenantId, personId, s);
    if (!byId.has(m.id)) byId.set(m.id, m);
  }
  return [...byId.values()].sort(newestFirst);
}

/** Erase a person's messages, whatever the switch says (processContactEraseJob). The count deleted. */
export async function eraseMessages(ctx: TenantContext, personId: string, deps: { db?: FirestoreLike } = {}): Promise<number> {
  return forTenant(ctx, deps.db).personMessages.deleteWhere([["personId", "==", personId]]);
}
