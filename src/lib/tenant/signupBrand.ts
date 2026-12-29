import { randomBytes } from "node:crypto";
import type { PlanId } from "@/lib/types/organisation";
import { TenantSchema, type Region } from "@/lib/types/tenant";
import { deriveFaviconUrl } from "./favicon";
import { getDb } from "./firestore";
import { ifRegionIsHere, provisionedRegions, regionStore, type OrganisationStores } from "./organisationConnections";
import { brandDeletedRowId, ORGANISATION_CHANGES, ORGANISATIONS, organisationIdFor, startOrganisation } from "./organisations";
import { signupPlaceIn } from "./signupLinks";
import { slugifyTenantId } from "./tenantId";
import type { FirestoreLike, TransactionLike } from "./types";

/**
 * Make a founder's brand with a sign-up link (Work task 81, SIGNUP_LINKS_ENABLED). The brand, its
 * organisation on Free, its one admin, what they agreed to and the place on the link are written in
 * one transaction. So a brand is never there without its plan, which would open every feature to it,
 * no place is used for a brand that wasn't made, and one place never makes two.
 *
 * It says nothing about signing in. Whoever calls it has checked the account, and puts the brand on it
 * after (src/lib/auth); if that fails, asking again gives the same brand.
 */

/** The plan a founder starts on. scripts/set-plan.ts can change it later. */
const PLAN: PlanId = "free";
/** For a name with no letter or number an id can hold, such as one in Japanese. */
const NO_SLUG = "ten_brand";
/** How many ids to try for a name before one with letters nobody else will have. */
const NUMBERED = 9;

export interface SignupBrand {
  /** What the link's address ends with. */
  token: unknown;
  /** The founder's account: its Firebase id. */
  accountId: string;
  name: string;
  /** Their site's host, or "" when they have none yet. */
  rootDomain: string;
  region: Region;
  /** Which text of each page they agreed to (legalVersion), or null where the copy shows none. */
  terms: string | null;
  privacy: string | null;
}

/** `made` is false for the brand the account had already. `closed` when it has none and the link isn't open. */
export type SignupBrandResult = { ok: true; tenantId: string; made: boolean } | { ok: false; why: "closed" };

/** An id for the brand that nothing here has ever had: not another brand, a deleted one, or an organisation left behind by one that moved. */
async function freeId(tx: TransactionLike, db: FirestoreLike, name: string): Promise<string> {
  const base = slugifyTenantId(name) || NO_SLUG;
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : n <= NUMBERED ? `${base}-${n}` : `${base}-${randomBytes(4).toString("hex")}`;
    const refs = [db.collection("tenants").doc(id), db.collection(ORGANISATION_CHANGES).doc(brandDeletedRowId(id)), db.collection(ORGANISATIONS).doc(organisationIdFor(id))];
    const held = await Promise.all(refs.map((ref) => tx.get(ref)));
    if (held.every((snap) => !snap.exists)) return id;
  }
}

export async function makeSignupBrand(input: SignupBrand, db: FirestoreLike = getDb() as unknown as FirestoreLike, nowMs: number = Date.now()): Promise<SignupBrandResult> {
  const { accountId, region, rootDomain, terms, privacy } = input;
  const name = input.name.trim();
  return db.runTransaction(async (tx): Promise<SignupBrandResult> => {
    const place = await signupPlaceIn(tx, db, input.token, accountId, nowMs);
    // A place whose brand is gone (its record was taken away by hand) is as good as none.
    if (place.mine && (await tx.get(db.collection("tenants").doc(place.mine))).exists) return { ok: true, tenantId: place.mine, made: false };
    if (!place.open) return { ok: false, why: "closed" };
    const id = await freeId(tx, db, name);

    const at = new Date(nowMs).toISOString();
    const organisation = startOrganisation(tx, db, { tenantId: id, name, plan: PLAN, ownerIds: [accountId], createdBy: accountId, actor: accountId, at });
    const { id: _id, ...brand } = TenantSchema.parse({
      id,
      tenantName: name,
      rootDomain,
      faviconUrl: deriveFaviconUrl(rootDomain),
      status: "active",
      region,
      // None until they prove a domain, as for any new brand.
      allowedOrigins: [],
      // Unread, but builds from before plans require it to list brands: kept until the field goes.
      billingTier: "mvp_free",
      ...organisation,
      ownerId: accountId,
      signupLink: { id: place.open.linkId, ...(terms || privacy ? { agreed: { at, ...(terms ? { terms } : {}), ...(privacy ? { privacy } : {}) } } : {}) },
      // The people who run this copy pay for its Mailchimp account, so newsletters wait for the brand's own.
      mailchimpConfig: { requiresOwnApiKey: true },
      createdAt: at,
      updatedAt: at,
    });
    tx.create(db.collection("tenants").doc(id), brand);
    tx.create(db.collection("tenant_users").doc(`${id}_${accountId}`), { userId: accountId, tenantId: id, role: "admin", joinedAt: at });
    place.open.use(id);
    return { ok: true, tenantId: id, made: true };
  });
}

/**
 * The regions a founder's data can live in here: those this copy has a database in. A brand made in one
 * it has none in would lose everything written to it. Throws when a region doesn't answer, which says
 * nothing about whether it is there.
 */
export async function brandRegions(stores: OrganisationStores = {}): Promise<Region[]> {
  const here = await Promise.all(
    provisionedRegions().map((region) =>
      ifRegionIsHere(null, async () => {
        await regionStore(region, stores).collection("signups").limit(1).get();
        return region;
      }),
    ),
  );
  return here.filter((r): r is Region => r !== null);
}
