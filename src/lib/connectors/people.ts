import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import type { LiveRow } from "./handlers/types";
import type { LiveAnswer } from "./live";
import type { ProducedStream } from "./manifest";

/**
 * People in a connector's rows, matched to the brand's own (the events shape): a provider names a
 * person by email, and the email is matched on the server to a person already in this brand, then
 * dropped, so features and Vizzy get the person's contact id, never the email.
 *
 * - A person is in the brand when the contact the email would make (deterministicContactId, from the
 *   brand's own tenant id and the email as the CRM writes it) is there and not deleted. The brand
 *   comes only from ctx, and contacts are read through forTenant, so another brand's people are
 *   never matched or seen.
 * - A row that names someone not in the brand is left out. Such people are counted, once each, and
 *   never shown or kept. A row that names nobody (a visitor who gave no email) is left out too.
 * - Every key of the stream that joins on person is matched; a row stays only when each is.
 */

/** The most people one answer looks up: a live read is capped at 100 rows. */
const MAX_LOOKUPS = 200;

/** A stream's keys that name a person (they join on person). */
export const personKeysOf = (stream: Pick<ProducedStream, "joins">): string[] =>
  Object.entries(stream.joins)
    .filter(([, shared]) => shared === "person")
    .map(([key]) => key);

/** An email as the CRM keys it, or null for anything that isn't one. */
export function emailKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = normalizeEmail(value);
  return /^[^@\s]{1,128}@[^@\s]{1,253}\.[^@\s]{2,63}$/.test(email) ? email : null;
}

/** The note when some people in the provider's rows aren't in this brand. */
export const unmatchedNote = (count: number) =>
  count === 1 ? "1 person in these rows isn't in this brand, so they are counted here and never shown." : `${count} people in these rows aren't in this brand, so they are counted here and never shown.`;

/** The note when some rows name nobody: a visitor who gave no email. */
export const unnamedNote = "Rows that name nobody are left out.";

/**
 * An answer with each person's email replaced by their contact id in this brand, rows about anyone
 * else left out and counted (unmatchedPeople). The same answer for a stream that names no one.
 */
export async function matchPeople(ctx: TenantContext, stream: Pick<ProducedStream, "joins">, answer: LiveAnswer, db?: FirestoreLike): Promise<LiveAnswer> {
  const keys = personKeysOf(stream);
  if (!keys.length) return answer;
  const emails = new Set<string>();
  for (const row of answer.rows) for (const k of keys) {
    const e = emailKey(row[k]);
    if (e) emails.add(e);
  }
  const contacts = forTenant(ctx, db).contacts;
  const found = new Map<string, string>();
  await Promise.all(
    [...emails].slice(0, MAX_LOOKUPS).map(async (email) => {
      const id = deterministicContactId(ctx.tenantId, email);
      const contact = await contacts.getById(id).catch(() => null);
      if (contact && contact.status !== "deleted") found.set(email, id);
    }),
  );
  const unmatched = new Set<string>();
  let unnamed = false;
  const rows: LiveRow[] = [];
  for (const row of answer.rows) {
    const out: LiveRow = { ...row };
    let keep = true;
    for (const k of keys) {
      const email = emailKey(row[k]);
      const id = email ? found.get(email) : undefined;
      if (id) out[k] = id;
      else {
        keep = false;
        if (email) unmatched.add(email);
        else unnamed = true;
      }
    }
    if (keep) rows.push(out);
  }
  const notes = [...answer.notes, ...(unmatched.size ? [unmatchedNote(unmatched.size)] : []), ...(unnamed ? [unnamedNote] : [])];
  return { ...answer, rows, notes, unmatchedPeople: unmatched.size };
}
