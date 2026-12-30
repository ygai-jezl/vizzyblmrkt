import type { LifecycleJourney, LifecycleVersion } from "@/lib/types/lifecycle";
import { TenantIsolationError } from "./errors";
import { getDb } from "./firestore";
import { databaseIdForRegion } from "./region";
import { TENANT_FIELD } from "./repository";
import type { FirestoreLike, TenantContext } from "./types";

export interface LifecyclePublish {
  /** The journey as it was read: it is published over that version and no other. */
  journey: Pick<LifecycleJourney, "id" | "publishedVersion">;
  /** The new version's document. */
  id: string;
  version: Omit<LifecycleVersion, "id" | "tenantId">;
  /** What else publishing says on the journey. Whether it is on isn't for the caller: see below. */
  patch: Partial<Omit<LifecycleJourney, "id" | "tenantId" | "createdAt" | "status">>;
}

/**
 * Publish a journey's next version: the version, and the journey that runs it from now on, in one
 * transaction. Written one after the other, a journey whose second write failed could never be
 * published again: its next version was there already. Such a leftover, which nobody has ever been on,
 * is written over.
 *
 * A draft goes live as it is published, and one that is paused, even just now, stays paused. Null when
 * the journey has been published since it was read, or is gone.
 */
export async function publishLifecycleVersion(ctx: TenantContext, a: LifecyclePublish, db?: FirestoreLike): Promise<{ journey: LifecycleJourney; version: LifecycleVersion } | null> {
  const store = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const journeyRef = store.collection("lifecycle_journeys").doc(a.journey.id);
  const versionRef = store.collection("lifecycle_versions").doc(a.id);
  const version = { ...a.version, [TENANT_FIELD]: ctx.tenantId };
  return store.runTransaction(async (txn) => {
    const now = (await txn.get(journeyRef)).data();
    const there = (await txn.get(versionRef)).data();
    if (now?.[TENANT_FIELD] !== ctx.tenantId) return null;
    if (there && there[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`lifecycle_versions/${a.id} belongs to another tenant`);
    const answer = (journey: object) => ({ journey: { ...journey, id: a.journey.id } as LifecycleJourney, version: { ...version, id: a.id } as unknown as LifecycleVersion });
    // Its own write, whose answer was lost.
    if (now.publishedVersion === version.version && there?.publishedAt === version.publishedAt && there.publishedBy === version.publishedBy) return answer(now);
    if ((now.publishedVersion ?? null) !== (a.journey.publishedVersion ?? null)) return null;
    const patch = { ...a.patch, status: now.status === "draft" ? "active" : now.status };
    txn.set(versionRef, version);
    txn.update(journeyRef, patch);
    return answer({ ...now, ...patch });
  });
}
