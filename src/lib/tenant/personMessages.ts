import { TENANT_FIELD } from "./repository";
import { TenantValidationError } from "./errors";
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
