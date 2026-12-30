import { createHash, randomUUID } from "node:crypto";
import { countDraftOutcome } from "@/lib/loops/count";
import { keptMade } from "@/lib/loops/made";
import { forTenant, recordPersonMessage, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Contact, RaiseIntroDraft, RaiseIntroSent } from "@/lib/types/contact";
import { PERSON_MESSAGES_READ, type PersonMessage } from "@/lib/types/personMessage";
import { isRaiseMessageHistoryEnabled } from "./flags";
import { followedOf, keptOf, wasEdited } from "./kept";

/**
 * Messages to a person (RAISE_MESSAGE_HISTORY_ENABLED; needs RAISE_INTRO_KEEP_ENABLED): every message
 * the team records with I sent it, one document each in `person_messages` in the brand's region,
 * beside the person and never anywhere else. YouGrow never sends one.
 *
 * - With words (the draft on the Intro panel): the words sent beside the words their draft was
 *   offered and whether they differ. Without words (I sent it with no draft): that a message went,
 *   how, with which deck and when.
 * - One transaction writes the message and clears the draft it came from (recordPersonMessage), so
 *   two sends never pair with one draft and a draft never goes without its message. Any I sent it
 *   with words, or naming the kept draft, clears it, as keeping intros did.
 * - Their first message: the first message kept also marks on the contact where their history
 *   starts (`raiseMessages`), and whether nothing went to them before, as far as their record shows:
 *   no Last touch, Deck sent, stage past the first, or intro kept on the contact. Only then is the
 *   oldest called their first message and the rest follow-ups; otherwise the list says it starts
 *   when it was first kept.
 * - A Vizzy intro's loop stamp, kept on the draft, goes on the message (LOOPS_ENABLED), and the send
 *   counts it kept or edited, once, for the send that paired with it (countDraftOutcome), so the
 *   learning loops can tell how often the team changes Vizzy's intros (raise_intro, per channel).
 * - Intros kept on the contact before (`raiseIntro.sent`, at most 10) stay there, so turning the
 *   switch off shows them as before, and are read beside the store under ids made from them.
 *
 * Personal data about them: in their export and erased with them (eraseMessages, from the person's
 * erase and the erase of a record a product user leaves). Switch off, nothing is written here and
 * nothing is shown; messages already kept stay until their erase.
 */

export interface MessageDeps {
  db?: FirestoreLike;
  nowIso: string;
  newId?: () => string;
}

const newMessageId = () => `pm_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

/** The id an intro kept on the contact is read under: the same for the same intro. Pure. */
export function keptIntroId(personId: string, s: Pick<RaiseIntroSent, "at" | "channel" | "body">): string {
  return `pm_l${createHash("sha256").update(JSON.stringify([personId, s.at, s.channel, s.body])).digest("hex").slice(0, 20)}`;
}

/** An intro kept on the contact, read as a message. Pure. */
export function messageFromKept(tenantId: string, personId: string, s: RaiseIntroSent): PersonMessage {
  return {
    id: keptIntroId(personId, s),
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
  /** Route in names someone now, so words with no draft of their own went to them, as the panel's would. */
  routeIn: boolean;
  /** Their record showed a touch before this send (Last touch, Deck sent, or a stage past the first), read before I sent it wrote. */
  touchedBefore: boolean;
}

/**
 * I sent it: one message for the person, with words when the panel had a draft, and that draft
 * cleared. The message, whether their history is whole (so the oldest is their first message) and
 * whether this one is their first, or null when the switch is off, they aren't this brand's, or the
 * write failed (never throws: Stage and Last touch are already saved).
 */
export async function keepMessage(ctx: TenantContext, personId: string, w: SentMessageInput, deps: MessageDeps): Promise<{ message: PersonMessage; complete: boolean; first: boolean; since: string } | null> {
  if (!isRaiseMessageHistoryEnabled()) return null;
  const words = w.body.trim().length > 0;
  // Set inside the transaction, which may run more than once: the last run's decision stands.
  const out: { paired: RaiseIntroDraft | null; complete: boolean; first: boolean; since: string } = { paired: null, complete: false, first: false, since: deps.nowIso };
  try {
    const message = await recordPersonMessage(
      ctx,
      personId,
      (deps.newId ?? newMessageId)(),
      (c) => {
        const kept = keptOf(c);
        const paired = words && kept.draft && w.draftId && kept.draft.id === w.draftId && kept.draft.channel === w.channel ? kept.draft : null;
        const clear = !!kept.draft && (words || (!!w.draftId && kept.draft.id === w.draftId));
        const offered = paired?.offered ?? null;
        const subject = words && w.channel === "email" ? w.subject : "";
        const start = c.raiseMessages ? null : { since: deps.nowIso, complete: !w.touchedBefore && kept.sent.length === 0 };
        out.paired = paired;
        out.complete = (c.raiseMessages ?? start)!.complete;
        out.since = (c.raiseMessages ?? start)!.since;
        out.first = !!start?.complete;
        const made = keptMade(paired?.made);
        // A draft says who it was written to; one kept before it did went to the investor when it has the privacy line only they get.
        const toIntroducer = paired && (paired.warm !== undefined || paired.privacyLine) ? !!paired.warm : w.routeIn;
        return {
          message: {
            direction: "out",
            channel: w.channel,
            subject,
            body: words ? w.body : "",
            privacyLine: words ? w.privacyLine : null,
            offered,
            drafted: paired?.drafted ?? false,
            edited: words ? wasEdited(offered, { subject: w.channel === "email" ? subject : (offered?.subject ?? ""), body: w.body }) : null,
            docId: w.docId,
            n: w.n,
            toIntroducer,
            ...(paired?.followUp ? { followUp: true as const } : {}),
            ...(made ? { made } : {}),
            ...followedOf(paired),
            source: "i_sent_it",
            at: deps.nowIso,
            by: ctx.userId ?? null,
          },
          contact: {
            ...(clear ? { raiseIntro: { ...(c.raiseIntro ?? {}), draft: null } } : {}),
            ...(start ? { raiseMessages: start } : {}),
          },
        };
      },
      { db: deps.db },
    );
    if (!message) return null;
    // The learning loops: how the team answered Vizzy's intro, by the words they could change, once
    // for the send that paired with it (never throws).
    const d = out.paired;
    if (d?.made && d.offered && words) {
      const email = w.channel === "email";
      await countDraftOutcome(ctx, d.made, { draft: email ? `${d.offered.subject}\n${d.offered.body}` : d.offered.body, final: email ? `${message.subject}\n${w.body}` : w.body }, { db: deps.db, now: new Date(deps.nowIso) });
    }
    return { message, complete: out.complete, first: out.first, since: out.since };
  } catch (err) {
    console.warn(`[raise] message for ${ctx.tenantId} not kept:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return null;
  }
}

/** A person's messages, newest first, and whether the oldest is their first message. */
export interface MessageHistory {
  messages: PersonMessage[];
  /** Nothing went to them before the oldest, as far as their record shows, and none is past the read. */
  complete: boolean;
  /** When the store started keeping theirs (null before any was kept there). */
  since: string | null;
}

/**
 * The person's messages, newest first: the store, and the intros kept on their contact. Empty with
 * the switch off. `contact` saves a read when the caller has it.
 */
export async function readMessages(ctx: TenantContext, personId: string, deps: { db?: FirestoreLike; contact?: Pick<Contact, "raiseIntro" | "raiseMessages"> | null } = {}): Promise<MessageHistory> {
  if (!isRaiseMessageHistoryEnabled()) return { messages: [], complete: false, since: null };
  const repo = forTenant(ctx, deps.db);
  const [stored, contact] = await Promise.all([
    repo.personMessages.find({ where: [["personId", "==", personId]], limit: PERSON_MESSAGES_READ }),
    deps.contact !== undefined ? Promise.resolve(deps.contact) : repo.contacts.getById(personId),
  ]);
  const byId = new Map(stored.map((m) => [m.id, m]));
  const kept = keptOf(contact).sent;
  for (const s of kept) {
    const m = messageFromKept(ctx.tenantId, personId, s);
    if (!byId.has(m.id)) byId.set(m.id, m);
  }
  const start = contact?.raiseMessages ?? null;
  // A read that reached its limit may have left the oldest out, an intro kept before the store
  // started means something went before it, and a whole history starts with its first message.
  const messages = [...byId.values()].sort(newestFirst);
  const oldest = messages[messages.length - 1];
  const complete = !!start?.complete && stored.length < PERSON_MESSAGES_READ && kept.every((s) => s.at >= start.since) && (!oldest || oldest.at === start.since);
  return { messages, complete, since: start?.since ?? null };
}

/** Erase a person's messages, whatever the switch says (the person's erase, and a record a product user left). The count deleted. */
export async function eraseMessages(ctx: TenantContext, personId: string, deps: { db?: FirestoreLike } = {}): Promise<number> {
  return forTenant(ctx, deps.db).personMessages.deleteWhere([["personId", "==", personId]]);
}
