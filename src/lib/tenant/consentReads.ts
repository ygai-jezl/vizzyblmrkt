import { TENANT_FIELD } from "./repository";
import { regionalStoreFor } from "./ontologyEvents";
import type { DocRefLike, DocSnapLike, FirestoreLike, GetAllLike, TenantContext } from "./types";
import type { Contact } from "@/lib/types/contact";
import type { EmailSuppression } from "@/lib/types/emailSuppression";

/**
 * What a send reads to ask the consent record (piece F2, src/lib/email/consentCheck.ts): each
 * person's record (`contacts`, their consents and launches) and their address's opt-out rows
 * (`email_suppressions`: the brand-wide `sup_` row, and a category's `supc_` row when the send has
 * one). Both live in the brand's regional database, so one `getAll` reads up to
 * CONSENT_READ_BATCH people's documents in a single round trip. A document of another brand reads
 * as missing, as getById does. Read only: nothing here writes.
 */

/** People read per round trip. */
export const CONSENT_READ_BATCH = 100;
/** Round trips in flight at once, for a read of many (the count before a send). */
const IN_FLIGHT = 4;

const CONTACTS = "contacts";
const OPT_OUTS = "email_suppressions";

export interface ConsentDocsAsk {
  /** Their person record's `ct_` id; null when the address makes none. */
  personId: string | null;
  /** The address's brand-wide opt-out row id (`sup_`). */
  optOutId: string;
  /** The address's opt-out row for one category (`supc_`), when the send has a category. */
  topicOptOutId?: string | null;
}

export interface ConsentDocs {
  contact: Pick<Contact, "consents" | "campaigns"> | null;
  optOut: (Pick<EmailSuppression, "reason" | "createdAt"> & { latestAt?: string | null }) | null;
  topicOptOut: Pick<EmailSuppression, "createdAt" | "category"> | null;
}

/** One `getAll` when the database has it, else one `get` each (a fake without it). */
async function readMany(store: FirestoreLike, refs: DocRefLike[]): Promise<DocSnapLike[]> {
  if (!refs.length) return [];
  const many = store as FirestoreLike & Partial<GetAllLike>;
  if (typeof many.getAll === "function") return many.getAll(...refs);
  return Promise.all(refs.map((r) => r.get()));
}

/** The documents a batch of sends asks about, in the order asked. */
export async function readConsentDocs(ctx: TenantContext, asks: readonly ConsentDocsAsk[], opts: { db?: FirestoreLike } = {}): Promise<ConsentDocs[]> {
  const store = regionalStoreFor(ctx, opts.db);
  const starts: number[] = [];
  for (let i = 0; i < asks.length; i += CONSENT_READ_BATCH) starts.push(i);
  const results: ConsentDocs[][] = new Array(starts.length);
  let next = 0;
  // A few round trips at once, each one getAll of up to CONSENT_READ_BATCH people, in order.
  const worker = async () => {
    while (next < starts.length) {
      const n = next++;
      results[n] = await readChunk(ctx, store, asks.slice(starts[n]!, starts[n]! + CONSENT_READ_BATCH));
    }
  };
  await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, starts.length) }, worker));
  return results.flat();
}

async function readChunk(ctx: TenantContext, store: FirestoreLike, chunk: readonly ConsentDocsAsk[]): Promise<ConsentDocs[]> {
  const out: ConsentDocs[] = [];
  const refs = new Map<string, DocRefLike>();
  const person = (id: string | null | undefined) => {
    if (id && !refs.has(`${CONTACTS}/${id}`)) refs.set(`${CONTACTS}/${id}`, store.collection(CONTACTS).doc(id));
  };
  const optOut = (id: string | null | undefined) => {
    if (id && !refs.has(`${OPT_OUTS}/${id}`)) refs.set(`${OPT_OUTS}/${id}`, store.collection(OPT_OUTS).doc(id));
  };
  for (const a of chunk) {
    person(a.personId);
    optOut(a.optOutId);
    optOut(a.topicOptOutId);
  }
  const snaps = await readMany(store, [...refs.values()]);
  // Keyed by id, never by position: person ids (`ct_`) and opt-out ids (`sup_`, `supc_`) never meet.
  const found = new Map<string, Record<string, unknown>>();
  for (const snap of snaps) {
    if (!snap?.exists) continue;
    const data = snap.data() ?? {};
    // Defence in depth: a document of another brand is no document here.
    if (data[TENANT_FIELD] !== ctx.tenantId) continue;
    found.set(snap.id, data);
  }
  for (const a of chunk) {
    const contact = a.personId ? found.get(a.personId) : undefined;
    const optOut = found.get(a.optOutId);
    const topic = a.topicOptOutId ? found.get(a.topicOptOutId) : undefined;
    out.push({
      contact: contact ? { consents: contact.consents as Contact["consents"], campaigns: contact.campaigns as Contact["campaigns"] } : null,
      optOut: optOut
        ? { reason: optOut.reason as EmailSuppression["reason"], createdAt: String(optOut.createdAt ?? ""), latestAt: typeof optOut.latestAt === "string" ? optOut.latestAt : null }
        : null,
      topicOptOut: topic ? { createdAt: String(topic.createdAt ?? ""), category: (topic.category as string | null | undefined) ?? null } : null,
    });
  }
  return out;
}
