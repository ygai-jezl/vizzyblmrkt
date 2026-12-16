import { getDb } from "./firestore";
import type { FirestoreLike } from "./types";
import {
  MAX_TAG_ADDRESSES,
  MAX_TAG_CLAIMS_KEPT,
  TAG_MISSES_TO_DROP,
  isLiveClaim,
  parsePageTagClaims,
  provenTagOrigins,
  type PageTagClaim,
  type TagResult,
} from "@/lib/types/pageTag";

/**
 * The one writer of a brand's page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED,
 * src/lib/types/pageTag.ts): `pageTagClaims`, and `pageTagOrigins` kept in step with it in the same
 * transaction, so the origin check never sees an address the claims don't hold as proven. Who may
 * add an address, and whether its tag is there, is decided in src/lib/sites/pageAddresses.ts; this
 * is the persistence step. The brand always comes from the caller's server side context.
 */

function defaultDb(): FirestoreLike {
  return getDb() as unknown as FirestoreLike;
}

function claimsWrite(claims: PageTagClaim[], now: string): Record<string, unknown> {
  return { pageTagClaims: claims, pageTagOrigins: provenTagOrigins(claims), updatedAt: now };
}

/** The brand's claims, damaged entries left out. None for a brand that isn't there. */
export async function readPageTagClaims(tenantId: string, db: FirestoreLike = defaultDb()): Promise<PageTagClaim[]> {
  const snap = await db.collection("tenants").doc(tenantId).get();
  return snap.exists ? parsePageTagClaims(snap.data()?.pageTagClaims) : [];
}

export type AddPageTagClaimResult =
  | { ok: true; claim: PageTagClaim; added: boolean }
  | { ok: false; error: "no_brand" | "already_verified" | "too_many" };

/**
 * Add an address, pending until its tag is seen. Adding one that is already there keeps its token
 * (the tag may still be on the page); a dropped one goes back to pending. Refused when the brand
 * already has it as a verified domain, or already has MAX_TAG_ADDRESSES pending or proven. The
 * oldest dropped claims make room past MAX_TAG_CLAIMS_KEPT.
 */
export async function addPageTagClaim(
  tenantId: string,
  input: { origin: string; token: string; addedBy?: string; now: string },
  db: FirestoreLike = defaultDb(),
): Promise<AddPageTagClaimResult> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, error: "no_brand" } as const;
    const data = snap.data() ?? {};
    const allowed = Array.isArray(data.allowedOrigins) ? (data.allowedOrigins as unknown[]) : [];
    if (allowed.includes(input.origin)) return { ok: false, error: "already_verified" } as const;
    const claims = parsePageTagClaims(data.pageTagClaims);
    const live = claims.filter((c) => c.state !== "dropped");
    const existing = claims.find((c) => c.origin === input.origin);
    if (existing && existing.state !== "dropped") return { ok: true, claim: existing, added: false } as const;
    if (live.length >= MAX_TAG_ADDRESSES) return { ok: false, error: "too_many" } as const;

    let next: PageTagClaim[];
    let claim: PageTagClaim;
    if (existing) {
      claim = { origin: existing.origin, token: existing.token, state: "pending", addedAt: existing.addedAt, ...(existing.addedBy ? { addedBy: existing.addedBy } : {}) };
      next = claims.map((c) => (c.origin === input.origin ? claim : c));
    } else {
      claim = { origin: input.origin, token: input.token, state: "pending", addedAt: input.now, ...(input.addedBy ? { addedBy: input.addedBy } : {}) };
      next = [...claims, claim];
      while (next.length > MAX_TAG_CLAIMS_KEPT) {
        const oldestDropped = next.findIndex((c) => c.state === "dropped");
        if (oldestDropped < 0) break;
        next.splice(oldestDropped, 1);
      }
    }
    tx.update(ref, claimsWrite(next, input.now));
    return { ok: true, claim, added: !existing } as const;
  });
}

/**
 * Keep what a check of the address's home page found, for the claim that holds `token` (a claim
 * removed and added again since the check began has a new token, so an old check never proves it).
 *
 * - `found` proves it and clears its misses;
 * - `taken` drops it: another brand holds the address;
 * - anything else leaves a pending or dropped claim as it is, and counts a miss against a proven
 *   one, dropping it at TAG_MISSES_TO_DROP (`unreachable` when the page couldn't be read, else
 *   `tag_gone`).
 *
 * Returns the claim as kept, with whether it was proven, and live (isLiveClaim at `now`), as
 * stored just before this write, or null when it is gone.
 */
export async function setPageTagResult(
  tenantId: string,
  input: { origin: string; token: string; result: TagResult; now: string },
  db: FirestoreLike = defaultDb(),
): Promise<{ claim: PageTagClaim; wasProven: boolean; wasLive: boolean } | null> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const claims = parsePageTagClaims(snap.data()?.pageTagClaims);
    const current = claims.find((c) => c.origin === input.origin);
    if (!current || current.token !== input.token) return null;
    const checked = { ...current, lastCheckAt: input.now, lastResult: input.result };
    let claim: PageTagClaim;
    if (input.result === "found") {
      const { droppedAt: _a, droppedWhy: _b, ...rest } = checked;
      claim = { ...rest, state: "proven", provenAt: current.state === "proven" && current.provenAt ? current.provenAt : input.now, lastFoundAt: input.now, misses: 0 };
    } else if (input.result === "taken") {
      claim = { ...checked, state: "dropped", droppedAt: input.now, droppedWhy: "taken" };
    } else if (current.state === "proven") {
      const misses = (current.misses ?? 0) + 1;
      claim =
        misses >= TAG_MISSES_TO_DROP
          ? { ...checked, state: "dropped", misses, droppedAt: input.now, droppedWhy: input.result === "unreachable" ? "unreachable" : "tag_gone" }
          : { ...checked, misses };
    } else {
      claim = checked;
    }
    tx.update(ref, claimsWrite(claims.map((c) => (c.origin === input.origin ? claim : c)), input.now));
    return { claim, wasProven: current.state === "proven", wasLive: isLiveClaim(current, Date.parse(input.now)) };
  });
}

/** Remove an address, whatever its state. Returns the claim removed, or null when there was none. */
export async function removePageTagClaim(
  tenantId: string,
  input: { origin: string; now: string },
  db: FirestoreLike = defaultDb(),
): Promise<PageTagClaim | null> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const claims = parsePageTagClaims(snap.data()?.pageTagClaims);
    const gone = claims.find((c) => c.origin === input.origin);
    if (!gone) return null;
    tx.update(ref, claimsWrite(claims.filter((c) => c.origin !== input.origin), input.now));
    return gone;
  });
}

/**
 * Drop an address at once as `taken`, whatever its token: another brand proved the origin by DNS
 * (provisionWebRouting), which beats a tag. Returns the claim as kept, with whether it was proven,
 * or null when the brand holds no live claim on it.
 */
export async function dropPageTagClaim(
  tenantId: string,
  input: { origin: string; now: string },
  db: FirestoreLike = defaultDb(),
): Promise<{ claim: PageTagClaim; wasProven: boolean } | null> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const claims = parsePageTagClaims(snap.data()?.pageTagClaims);
    const current = claims.find((c) => c.origin === input.origin);
    if (!current || current.state === "dropped") return null;
    const claim: PageTagClaim = { ...current, state: "dropped", droppedAt: input.now, droppedWhy: "taken", lastResult: "taken" };
    tx.update(ref, claimsWrite(claims.map((c) => (c.origin === input.origin ? claim : c)), input.now));
    return { claim, wasProven: current.state === "proven" };
  });
}
