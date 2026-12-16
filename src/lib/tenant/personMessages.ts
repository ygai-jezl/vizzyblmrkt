import { TENANT_FIELD } from "./repository";
import { TenantIsolationError, TenantValidationError } from "./errors";
import type { FirestoreLike, TenantContext } from "./types";
import { regionalStoreFor } from "./ontologyEvents";
import { RECORD_FIELD_LISTS, settingsDocId } from "./settingsLog";
import { isContactPersonId } from "@/lib/ontology/person";
import { jsonBytes } from "@/lib/ontology/events";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { touchedOn } from "@/lib/raise/said/touched";
import { RAISE_INTRO_KEEP, type Contact } from "@/lib/types/contact";
import { FIELD_LIST_SUBJECT, type RecordField } from "@/lib/types/recordField";
import { PERSON_MESSAGE_ID, type PersonMessage } from "@/lib/types/personMessage";

/** What a plan writes: the message, and the change to the person's contact (null for none). */
export interface PersonMessagePlan {
  message: Omit<PersonMessage, "id" | "tenantId" | "personId">;
  contact: Record<string, unknown> | null;
}

/**
 * The one writer of a message to a person (`person_messages`, RAISE_MESSAGE_HISTORY_ENABLED,
 * src/lib/raise/said/messages.ts): the message and the change to their contact (the draft it came
 * from cleared, where their history starts) in one transaction in the brand's region. So a message
 * is never written for someone erased meanwhile, two sends never pair with the same draft, and a
 * draft is never cleared without its message.
 *
 * `plan` sees the contact as the transaction reads it and returns what to write, or null to write
 * nothing; it may run more than once, so it keeps nothing outside but what the last run decides.
 * `id` is the message's id, made once by the caller, so a run again writes the same message. The
 * tenant comes from ctx only; someone not this brand's is nobody. The message, or null.
 */
export async function recordPersonMessage(
  ctx: TenantContext,
  personId: string,
  id: string,
  plan: (contact: Contact) => PersonMessagePlan | null,
  opts: { db?: FirestoreLike } = {},
): Promise<PersonMessage | null> {
  if (!isContactPersonId(personId)) return null;
  if (!PERSON_MESSAGE_ID.test(id)) throw new TenantValidationError("a person message id is pm_ and up to 40 letters or digits");
  const store = regionalStoreFor(ctx, opts.db);
  const contactRef = store.collection("contacts").doc(personId);
  const messageRef = store.collection("person_messages").doc(id);
  return store.runTransaction(async (txn) => {
    const snap = await txn.get(contactRef);
    if (!snap.exists) return null;
    const data = snap.data() ?? {};
    // Another brand's person is invisible, never written beside.
    if (data[TENANT_FIELD] !== ctx.tenantId) return null;
    const p = plan({ ...data, id: snap.id } as unknown as Contact);
    if (!p) return null;
    const { tenantId: _t, id: _i, personId: _p, ...rest } = p.message as Record<string, unknown>;
    const doc = { ...rest, personId, [TENANT_FIELD]: ctx.tenantId };
    txn.create(messageRef, doc);
    if (p.contact && Object.keys(p.contact).length) {
      const { tenantId: _ct, id: _ci, ...patch } = p.contact;
      txn.update(contactRef, patch);
    }
    return { id, ...doc } as unknown as PersonMessage;
  });
}

/** Where a person's kept messages start, on their contact, and whether nothing went before. */
export interface MessagesStart {
  since: string;
  complete: boolean;
}

const startOf = (v: unknown): MessagesStart | null =>
  v && typeof v === "object" && typeof (v as MessagesStart).since === "string" ? { since: (v as MessagesStart).since, complete: (v as MessagesStart).complete === true } : null;

type Doc = Record<string, unknown>;
type KeptIntro = { at: string; channel: unknown; body: unknown } & Doc;

function introOf(record: Doc | null): { draft: Doc | null; sent: KeptIntro[] } {
  const intro = record?.raiseIntro && typeof record.raiseIntro === "object" ? (record.raiseIntro as Doc) : {};
  const sent = Array.isArray(intro.sent) ? (intro.sent as KeptIntro[]).filter((s) => s && typeof s.at === "string") : [];
  return { draft: intro.draft && typeof intro.draft === "object" ? (intro.draft as Doc) : null, sent };
}

/**
 * One side of a join: its start; "empty" when nothing was kept for them and their record shows no
 * contact (no Last touch, Deck sent, Stage past the first or intro kept on the contact), so it adds
 * nothing; or null, unknown: contact may have gone that nobody kept.
 */
function sideOf(record: Doc | null, fields: readonly RecordField[]): MessagesStart | "empty" | null {
  if (!record) return null;
  const start = startOf(record.raiseMessages);
  if (start) return start;
  if (introOf(record).sent.length) return null;
  const values = record.fields && typeof record.fields === "object" ? (record.fields as Doc) : {};
  return touchedOn(raiseFieldsOf(fields), values) ? null : "empty";
}

/** What joining `from`'s history into `to`'s writes on `to`: its start and the intros kept on it (null for no change). */
export interface HistoryJoin {
  raiseMessages: MessagesStart | null;
  raiseIntro: { draft: Doc | null; sent: KeptIntro[] } | null;
}

/**
 * Two records of one person as one history (a paste join, or a record a product user's move left
 * behind), pure: the earlier start, whole only when each side was whole or empty, so their first
 * message is never claimed from half a history; and the intros kept on `from`'s contact beside
 * `to`'s, the newest RAISE_INTRO_KEEP.sent, with `to`'s draft or else `from`'s. `moved` are the
 * moments of messages moving with it: one before the start means something went before. `from`
 * null is a record already gone with nothing known of it. Idempotent: joining the result again
 * changes nothing more.
 */
export function joinHistory(to: Doc, from: Doc | null, fields: readonly RecordField[], moved: readonly string[], nowIso: string): HistoryJoin {
  const a = sideOf(to, fields);
  const b = sideOf(from, fields);
  const toIntro = introOf(to);
  const fromIntro = introOf(from);
  const key = (s: KeptIntro) => JSON.stringify([s.at, s.channel, s.body]);
  const have = new Set(toIntro.sent.map(key));
  const added = fromIntro.sent.filter((s) => !have.has(key(s)));
  const draft = toIntro.draft ?? fromIntro.draft;
  const raiseIntro =
    added.length || (!toIntro.draft && fromIntro.draft)
      ? { draft, sent: [...toIntro.sent, ...added].sort((x, y) => x.at.localeCompare(y.at)).slice(-RAISE_INTRO_KEEP.sent) }
      : null;
  const starts = [a, b].filter((s): s is MessagesStart => !!s && s !== "empty");
  const earliest = [...starts.map((s) => s.since), ...moved].sort()[0];
  let next: MessagesStart | null = null;
  // `to` unknown with nothing coming from `from` keeps its own: its next message reads its own record.
  if (starts.length || moved.length || b === null) {
    const since = earliest ?? nowIso;
    const whole = [a, b].every((s) => s === "empty" || (!!s && s.complete)) && !moved.some((at) => at < (starts.map((s) => s.since).sort()[0] ?? at));
    next = { since, complete: whole && starts.length > 0 };
  }
  const before = startOf(to.raiseMessages);
  const raiseMessages = next && (!before || before.since !== next.since || before.complete !== next.complete) ? next : null;
  return { raiseMessages, raiseIntro };
}

/** A contact's byte budget: RECORD_BYTE_BUDGET in ./recordFieldWrites.ts, here to keep imports one way (a test checks they match). */
export const CONTACT_BYTES = 900 * 1024;

/** The most messages of one person moved in one transaction (a run again moves the rest). */
export const MESSAGES_MOVED_AT_ONCE = 400;

/** The ids of up to MESSAGES_MOVED_AT_ONCE of a person's messages, to read again inside a transaction. */
export async function messageIdsOf(store: FirestoreLike, ctx: TenantContext, personId: string): Promise<string[]> {
  const snap = await store.collection("person_messages").where(TENANT_FIELD, "==", ctx.tenantId).where("personId", "==", personId).limit(MESSAGES_MOVED_AT_ONCE).get();
  return snap.docs.map((d) => d.id);
}

export interface MovePersonMessagesResult {
  moved: number;
  /** Erased: neither record is there any more, so nobody is left to keep them for. */
  erased: number;
  /** Skipped: the old record is still someone in People, so its messages are its own. */
  skipped: "still_a_person" | null;
  /** With skipped: that record still owes the sync that would take it out of Everyone. */
  owesSync?: boolean;
  /** With skipped: messages are still under that record. */
  holds?: boolean;
  /** Messages are still under the old record and the person they are now has no record yet. */
  noTarget?: boolean;
  /** More messages are still under the old record than one call moves: call again. */
  more?: boolean;
}

/**
 * A person's messages, and the history marks on their contact, follow them to the person they are
 * now, whatever any switch says: a record a product user's move left behind (the person_repoint
 * job), or what a paste join (joinIntoContact, which moves them in its own transaction) left behind
 * when a message was written as it ran. One transaction with both contacts and the messages
 * (joinHistory), so `to`'s start and the messages never disagree. Only off a record the move left
 * behind, as list entries: one still in Everyone keeps its own. A record already gone with nothing
 * under it changes nothing; with messages still under it, `fromRecord` (`from` as it was) judges
 * them, and nothing is carried from it. With `eraseIfNobody`, messages whose old and new records
 * are both gone (the person was erased meanwhile) are erased. Idempotent.
 */
export async function movePersonMessages(
  ctx: TenantContext,
  input: { from: string; to: string; fromRecord?: Doc | null; eraseIfNobody?: boolean },
  opts: { db?: FirestoreLike } = {},
): Promise<MovePersonMessagesResult> {
  if (!isContactPersonId(input.from) || !isContactPersonId(input.to)) throw new TenantValidationError("movePersonMessages takes two person ids");
  const out: MovePersonMessagesResult = { moved: 0, erased: 0, skipped: null };
  if (input.from === input.to) return out;
  const store = regionalStoreFor(ctx, opts.db);
  const fromRef = store.collection("contacts").doc(input.from);
  const toRef = store.collection("contacts").doc(input.to);
  const listRef = store.collection(RECORD_FIELD_LISTS).doc(settingsDocId(ctx.tenantId, FIELD_LIST_SUBJECT.person));
  let full = false;
  for (let round = 0; round < 3; round += 1) {
    const ids = await messageIdsOf(store, ctx, input.from);
    const r = await store.runTransaction(async (txn) => {
      const listSnap = await txn.get(listRef);
      const fromSnap = await txn.get(fromRef);
      const toSnap = await txn.get(toRef);
      const refs = ids.map((id) => store.collection("person_messages").doc(id));
      const snaps = await Promise.all(refs.map((ref) => txn.get(ref)));
      const old = fromSnap.exists ? (fromSnap.data() ?? {}) : null;
      if (old && old[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`contacts/${input.from} belongs to another tenant`);
      const mine = snaps
        .map((snap, i) => ({ snap, ref: refs[i]! }))
        .filter(({ snap }) => snap.exists && (snap.data() ?? {})[TENANT_FIELD] === ctx.tenantId && (snap.data() ?? {}).personId === input.from);
      if (old && Array.isArray(old.memberOf) && (old.memberOf as unknown[]).includes("all"))
        return { moved: 0, erased: 0, skipped: "still_a_person" as const, owesSync: old.needsSync === true, holds: mine.length > 0 };
      const target = toSnap.exists ? (toSnap.data() ?? {}) : null;
      if (target && target[TENANT_FIELD] !== ctx.tenantId) return { moved: 0, erased: 0, skipped: null };
      if (!target) {
        // Nobody to move to: only when their old record is gone too, and the caller says so, do they go.
        if (old || !input.eraseIfNobody) return { moved: 0, erased: 0, skipped: null, ...(mine.length ? { noTarget: true } : {}) };
        for (const m of mine) txn.delete(m.ref);
        return { moved: 0, erased: mine.length, skipped: null };
      }
      const fields = listSnap.exists && (listSnap.data() ?? {})[TENANT_FIELD] === ctx.tenantId && Array.isArray((listSnap.data() ?? {}).items) ? ((listSnap.data() ?? {}).items as RecordField[]) : [];
      // A record already gone with nothing under it: whatever joined it did the rest.
      if (!old && !mine.length) return { moved: 0, erased: 0, skipped: null };
      const at = (m: (typeof mine)[number]) => String((m.snap.data() ?? {}).at ?? "");
      const join = joinHistory(target, old ?? input.fromRecord ?? null, fields, mine.map(at), new Date().toISOString());
      for (const m of mine) txn.update(m.ref, { personId: input.to });
      const patch: Doc = {};
      if (join.raiseMessages) patch.raiseMessages = join.raiseMessages;
      // The intros kept on a record still there now live on the new one, while it stays in its budget;
      // a record already gone carried its own when it went.
      const carry = !!old && !!join.raiseIntro && jsonBytes({ ...target, ...patch, raiseIntro: join.raiseIntro }) <= CONTACT_BYTES;
      if (carry) patch.raiseIntro = join.raiseIntro;
      if (Object.keys(patch).length) txn.update(toRef, patch);
      if (carry) txn.update(fromRef, { raiseIntro: { draft: null, sent: [] } });
      return { moved: mine.length, erased: 0, skipped: null };
    });
    out.moved += r.moved;
    out.erased += r.erased;
    if (r.skipped) return { ...out, skipped: r.skipped, owesSync: r.owesSync, holds: r.holds };
    if (r.noTarget) return { ...out, noTarget: true };
    full = ids.length >= MESSAGES_MOVED_AT_ONCE && r.moved + r.erased > 0;
    if (!full) break;
  }
  // Every round took a full batch: say so if some are still there, so the caller comes back for them.
  if (full && (await messageIdsOf(store, ctx, input.from)).length) out.more = true;
  return out;
}
