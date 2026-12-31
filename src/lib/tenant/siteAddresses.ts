import { SITE_ADDRESSES_A_BRAND, SiteAddressSchema, siteAddressProblem, type SiteAddress } from "@/lib/types/siteAddress";
import { getDb } from "./firestore";
import type { FirestoreLike } from "./types";

/**
 * The one writer of brands' addresses for the pages they built (Work task 28,
 * SITES_HOSTING_ENABLED). Control plane, `site_addresses/{name}`: which brand a name belongs to,
 * made once and never deleted or given to another brand, whatever the brand does with it later. The
 * brand's own record holds the name in use and the ones before it (`siteAddress`), written in the
 * same transaction, so the two never disagree. The brand always comes from the signed-in context.
 */

const COLLECTION = "site_addresses";

function defaultDb(): FirestoreLike {
  return getDb() as unknown as FirestoreLike;
}

/** The brand a name belongs to, or null when nobody has ever had it. */
export async function siteAddressOwner(name: string, db: FirestoreLike = defaultDb()): Promise<string | null> {
  if (siteAddressProblem(name)) return null;
  const snap = await db.collection(COLLECTION).doc(name).get();
  const owner = snap.exists ? (snap.data() ?? {}).tenantId : null;
  // A record that can't be read as a brand's still means the name was used.
  return snap.exists ? (typeof owner === "string" ? owner : "") : null;
}

/** Every name a brand ever had, from the records that keep each one its own for good: also once the brand itself is gone. */
export async function siteAddressNamesOf(tenantId: string, db: FirestoreLike = defaultDb()): Promise<string[]> {
  const snap = await db.collection(COLLECTION).where("tenantId", "==", tenantId).get();
  return snap.docs.map((d) => d.id);
}

export type TakeSiteAddress =
  | { ok: true; address: SiteAddress; changed: boolean }
  | { ok: false; error: "taken" | "changed" | "too_many" | "no_brand" | "not_allowed" };

/**
 * Give a brand the name it picked. `expect` is the name the person saw in use (null for none): when
 * someone changed it since, it is `changed` and nothing is written. The name in use before joins the
 * old ones; one of the brand's own old names may come back into use.
 */
export async function takeSiteAddress(
  tenantId: string,
  input: { name: string; expect: string | null; now: string },
  db: FirestoreLike = defaultDb(),
): Promise<TakeSiteAddress> {
  if (siteAddressProblem(input.name)) return { ok: false, error: "not_allowed" };
  const brandRef = db.collection("tenants").doc(tenantId);
  const nameRef = db.collection(COLLECTION).doc(input.name);
  return db.runTransaction(async (tx): Promise<TakeSiteAddress> => {
    const [brand, held] = [await tx.get(brandRef), await tx.get(nameRef)];
    if (!brand.exists) return { ok: false, error: "no_brand" };
    const parsed = SiteAddressSchema.safeParse((brand.data() ?? {}).siteAddress);
    const current = parsed.success ? parsed.data : null;
    // Already so: someone picked it a moment ago, or this very write went in with its answer lost and
    // the database runs it again.
    if (current?.name === input.name) return { ok: true, address: current, changed: current.since === input.now };
    if ((current?.name ?? null) !== input.expect) return { ok: false, error: "changed" };
    if (held.exists && (held.data() ?? {}).tenantId !== tenantId) return { ok: false, error: "taken" };
    const old = [...new Set([...(current?.old ?? []), ...(current ? [current.name] : [])])].filter((n) => n !== input.name);
    if (old.length + 1 > SITE_ADDRESSES_A_BRAND) return { ok: false, error: "too_many" };
    const address: SiteAddress = { name: input.name, old, since: input.now };
    if (!held.exists) tx.create(nameRef, { name: input.name, tenantId, createdAt: input.now });
    tx.update(brandRef, { siteAddress: address, updatedAt: input.now });
    return { ok: true, address, changed: true };
  });
}
