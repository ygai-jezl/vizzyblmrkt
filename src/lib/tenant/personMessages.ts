import { TENANT_FIELD } from "./repository";
import { TenantIsolationError, TenantValidationError } from "./errors";
import type { FirestoreLike, TenantContext } from "./types";
import { regionalStoreFor } from "./ontologyEvents";
import { isContactPersonId } from "@/lib/ontology/person";
import type { Contact } from "@/lib/types/contact";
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

/**
 * Two people's starts as one: the earlier, whole only when both were whole (a side with no start
 * may have had contact nobody kept). Idempotent, so a move run again changes nothing more. Pure.
 */
export function joinedStart(to: MessagesStart | null, from: MessagesStart | null, at: string): MessagesStart {
  const since = [to?.since, from?.since, at].filter((s): s is string => !!s).sort()[0]!;
  return { since, complete: !!to?.complete && !!from?.complete };
}

/** The most messages of one person a move reads at once (a run again moves the rest). */
const MOVE_READ = 500;

export interface MovePersonMessagesResult {
  moved: number;
  /** Skipped: the old record is still someone in People, so its messages are its own. */
  skipped: "still_a_person" | null;
}

/**
 * A person's messages follow them to the person they are now, whatever any switch says: a LinkedIn
 * only record joined into the one with their email (Paste keeps everything), or a record a product
 * user's move left behind (the person_repoint job). Each message moves to `to` in one transaction
 * with `to`'s start (joinedStart), so their first message is never claimed from half a history.
 * `fromStart` is `from`'s start when its record has already gone (the join deletes it first); a
 * record still there gives its own. Only off a record the move left behind, as list entries: one
 * still in Everyone keeps its own. Idempotent: a moved message is no longer `from`'s.
 */
export async function movePersonMessages(
  ctx: TenantContext,
  input: { from: string; to: string; fromStart?: unknown },
  opts: { db?: FirestoreLike } = {},
): Promise<MovePersonMessagesResult> {
  if (!isContactPersonId(input.from) || !isContactPersonId(input.to)) throw new TenantValidationError("movePersonMessages takes two person ids");
  const out: MovePersonMessagesResult = { moved: 0, skipped: null };
  if (input.from === input.to) return out;
  const store = regionalStoreFor(ctx, opts.db);
  let fromStart = startOf(input.fromStart);
  const fromSnap = await store.collection("contacts").doc(input.from).get();
  if (fromSnap.exists) {
    const old = fromSnap.data() ?? {};
    if (old[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`contacts/${input.from} belongs to another tenant`);
    if (Array.isArray(old.memberOf) && (old.memberOf as unknown[]).includes("all")) return { ...out, skipped: "still_a_person" };
    fromStart = startOf(old.raiseMessages) ?? fromStart;
  }
  const snap = await store.collection("person_messages").where(TENANT_FIELD, "==", ctx.tenantId).where("personId", "==", input.from).limit(MOVE_READ).get();
  for (const doc of snap.docs) {
    const moved = await store.runTransaction(async (txn) => {
      const ref = store.collection("person_messages").doc(doc.id);
      const toRef = store.collection("contacts").doc(input.to);
      const m = await txn.get(ref);
      const t = await txn.get(toRef);
      const message = m.exists ? (m.data() ?? {}) : null;
      if (!message || message[TENANT_FIELD] !== ctx.tenantId || message.personId !== input.from) return false;
      const target = t.exists ? (t.data() ?? {}) : null;
      if (!target || target[TENANT_FIELD] !== ctx.tenantId) return false;
      const before = startOf(target.raiseMessages);
      const next = joinedStart(before, fromStart, typeof message.at === "string" ? message.at : new Date(0).toISOString());
      txn.update(ref, { personId: input.to });
      if (!before || before.since !== next.since || before.complete !== next.complete) txn.update(toRef, { raiseMessages: next });
      return true;
    });
    if (moved) out.moved += 1;
  }
  return out;
}
