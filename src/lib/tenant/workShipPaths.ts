import { createHash } from "node:crypto";
import { TenantValidationError } from "./errors";
import { provisionedRegions, regionStore, type OrganisationStores } from "./organisationConnections";
import type { DocRefLike, FirestoreLike } from "./types";
import type { Region } from "@/lib/types/tenant";
import { SHIP_LIMITS, ShipPathDocSchema, shipRepoKey, type ShipPathDoc, type ShipRepo } from "@/lib/work/shipPath/types";

/**
 * How an organisation ships (Work task 63, WORK_SHIP_PATH_ENABLED): `work_ship_paths`, one document
 * per organisation and repo in the regional database its tasks are kept in, holding the steps the
 * last tasks took and the path worked out from them. Kinds of step, branch names, places, check
 * names, counts and times, with task ids: no titles, no people and no one's words.
 *
 * Read and written by id only, so it needs no index. The id is worked out here from the
 * organisation and the repo, never taken from a request. Written once a day by the run in the
 * scheduled tick (src/lib/work/shipPath/run.ts), and erased with the organisation's Work
 * (eraseOrganisationWork, ./work.ts). When a brand moves to another organisation its paths stay
 * with the one it left, whose people no longer see them once no brand of theirs has the repo.
 */
export const WORK_SHIP_PATHS = "work_ship_paths" as const;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** A path's id: `wsp_` and 20 base32 characters of SHA-256 of its organisation and repo. */
export function workShipPathId(organisationId: string, repo: ShipRepo): string {
  if (!organisationId.startsWith("org_")) throw new TenantValidationError("bad_work:organisationId");
  if (!repo.repo.trim() || repo.repo.length > SHIP_LIMITS.repo) throw new TenantValidationError("bad_work:repo");
  const digest = createHash("sha256").update(`${organisationId}|${shipRepoKey(repo)}`).digest();
  let out = "wsp_";
  for (let i = 0; i < 20; i++) out += BASE32[digest[i]! & 31];
  return out;
}

const pathRef = (store: FirestoreLike, organisationId: string, repo: ShipRepo): DocRefLike => store.collection(WORK_SHIP_PATHS).doc(workShipPathId(organisationId, repo));

/** What is stored, or null when there is none, it is another organisation's, or it can't be read (the run then learns it afresh). */
function parsed(organisationId: string, data: Record<string, unknown> | undefined): ShipPathDoc | null {
  if (!data || data.organisationId !== organisationId) return null;
  const p = ShipPathDocSchema.safeParse(data);
  return p.success ? p.data : null;
}

/** One repo's path in one region, or null. */
export async function getWorkShipPath(region: Region, organisationId: string, repo: ShipRepo, stores: OrganisationStores = {}): Promise<ShipPathDoc | null> {
  const snap = await pathRef(regionStore(region, stores), organisationId, repo).get();
  return snap.exists ? parsed(organisationId, snap.data()) : null;
}

/**
 * These repos' paths in every provisioned region: an organisation has no region, and a repo used
 * by brands in two has a document in each. Names the regions that didn't answer, so silence is
 * never read as a repo with no path.
 */
export async function listWorkShipPaths(organisationId: string, repos: readonly ShipRepo[], stores: OrganisationStores = {}): Promise<{ paths: ShipPathDoc[]; unanswered: Region[] }> {
  const wanted = [...new Map(repos.map((r) => [shipRepoKey(r), r])).values()];
  if (wanted.length === 0) return { paths: [], unanswered: [] };
  const read = await Promise.all(
    provisionedRegions().map(async (region) => {
      try {
        const docs = await Promise.all(wanted.map((r) => getWorkShipPath(region, organisationId, r, stores)));
        return { region, docs: docs.filter((d): d is ShipPathDoc => d !== null) };
      } catch (err) {
        console.warn(`[work] reading how ${organisationId} ships in ${region} failed:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
        return { region, docs: null };
      }
    }),
  );
  return { paths: read.flatMap((r) => r.docs ?? []), unanswered: read.filter((r) => r.docs === null).map((r) => r.region) };
}

/**
 * Read one repo's path, give it to `plan` and write what it returns, in one transaction, so two
 * instances running the daily run at once never undo each other's reading. `plan` returning null
 * writes nothing. Gives what was written, or what is there.
 */
export async function writeWorkShipPath(
  region: Region,
  organisationId: string,
  repo: ShipRepo,
  plan: (current: ShipPathDoc | null) => ShipPathDoc | null,
  stores: OrganisationStores = {},
): Promise<ShipPathDoc | null> {
  const store = regionStore(region, stores);
  const ref = pathRef(store, organisationId, repo);
  return store.runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const current = snap.exists ? parsed(organisationId, snap.data()) : null;
    const next = plan(current);
    if (!next) return current;
    const value = ShipPathDocSchema.safeParse(next);
    if (!value.success || next.organisationId !== organisationId || next.region !== region || shipRepoKey(next) !== shipRepoKey(repo)) throw new TenantValidationError("bad_work:ship_path");
    txn.set(ref, stored(value.data));
    return value.data;
  });
}

/** As Firestore keeps it: a fact's missing fields left out, since it keeps no undefined. */
function stored(doc: ShipPathDoc): Record<string, unknown> {
  return JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
}
