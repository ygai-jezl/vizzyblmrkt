import { TenantValidationError } from "./errors";
import { getDb } from "./firestore";
import type { DocRefLike, FirestoreLike } from "./types";
import { DeliveryCopySchema, type DeliveryCopy } from "@/lib/types/deliveryCopy";

/**
 * What this copy of YouGrow knows about itself for Work's delivery line (ADR-0038):
 * `delivery_copy/{K_SERVICE | "local"}` in the control plane `(default)` database, one document per
 * backend, since each backend runs its own build. It holds the commit the copy was built from, its
 * repo and branch, the switch readings tasks ask about, whether the copy's GitHub App asks for the
 * delivery reads, and the lane's seed cursor per region. It is the copy's own, not any brand's, and
 * holds no people, brands or words. Read by the delivery lane and Work's screens; written only by
 * the lane through src/lib/work/delivery/copy.ts, in a transaction.
 */
export const DELIVERY_COPY = "delivery_copy" as const;

/** A backend id (Cloud Run's K_SERVICE) or "local": letters, digits and hyphens. */
const COPY_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const controlDb = (db?: FirestoreLike): FirestoreLike => db ?? (getDb() as unknown as FirestoreLike);

function copyRef(id: string, db?: FirestoreLike): DocRefLike {
  if (!COPY_ID.test(id)) throw new TenantValidationError("delivery_copy ids are a backend id or local");
  return controlDb(db).collection(DELIVERY_COPY).doc(id);
}

/** What is stored, or null when there is nothing or it can't be read (the lane then starts afresh). */
function parsed(data: unknown): DeliveryCopy | null {
  const p = DeliveryCopySchema.safeParse(data ?? undefined);
  return p.success ? p.data : null;
}

/** The copy's document, or null when it has none yet or it can't be read. */
export async function readDeliveryCopy(id: string, db?: FirestoreLike): Promise<DeliveryCopy | null> {
  const snap = await copyRef(id, db).get();
  return snap.exists ? parsed(snap.data()) : null;
}

/**
 * Read the copy's document, give it to `plan`, and write what it returns, in one transaction, so two
 * instances running the lane at once never undo each other's reading. `plan` returning null writes
 * nothing. Gives what was written, or what is there.
 */
export async function writeDeliveryCopy(
  id: string,
  plan: (current: DeliveryCopy | null) => DeliveryCopy | null,
  db?: FirestoreLike,
): Promise<DeliveryCopy | null> {
  const ref = copyRef(id, db);
  return controlDb(db).runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const current = snap.exists ? parsed(snap.data()) : null;
    const next = plan(current);
    if (!next) return current;
    const value = DeliveryCopySchema.parse(next);
    txn.set(ref, value);
    return value;
  });
}
