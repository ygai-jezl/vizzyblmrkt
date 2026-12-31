import { createHash } from "node:crypto";
import type { z } from "zod";
import { TenantValidationError } from "./errors";
import { provisionedRegions, regionStore, type OrganisationStores } from "./organisationConnections";
import type { DocRefLike, FirestoreLike, QueryLike } from "./types";
import type { Region } from "@/lib/types/tenant";
import { SHIP_LIMITS, ShipPathDocSchema, shipRepoKey, type ShipPathDoc, type ShipRepo } from "@/lib/work/shipPath/types";

/**
 * How an organisation ships (Work task 63, WORK_SHIP_PATH_ENABLED): `work_ship_paths`, one document
 * per organisation and repo in the regional database its tasks are kept in, holding the steps the
 * last tasks took and the path worked out from them. The repo's name, kinds of step, branch names,
 * places, check names, counts and times, with pull request numbers and the ids of tasks and Log
 * rows: no titles, no people and no one's words.
 *
 * Written by id, and read by id or by the organisation alone, so it needs no composite index. The
 * id is worked out here from the organisation and the repo, never taken from a request. Written
 * once a day by the run in the scheduled tick (src/lib/work/shipPath/run.ts), and erased with the
 * organisation's Work (eraseOrganisationWork, ./work.ts). When a brand moves to another
 * organisation its paths stay with the one it left, whose people no longer see them once no brand
 * of theirs has the repo. When a brand is deleted they go from the ones it was in too
 * (forgetWorkShipPaths).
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

/** Forget how these repos ship, as an organisation learned it, in one region. Says how many it had. */
export async function forgetWorkShipPaths(region: Region, organisationId: string, repos: readonly ShipRepo[], stores: OrganisationStores = {}): Promise<number> {
  let gone = 0;
  for (const repo of repos) {
    const ref = pathRef(regionStore(region, stores), organisationId, repo);
    if (!(await ref.get()).exists) continue;
    await ref.delete();
    gone += 1;
  }
  return gone;
}

/** The most paths read in a region for one organisation: a path needs delivered tasks, so far fewer repos have one than are connected. */
export const WORK_SHIP_PATHS_READ = 50;
/** What a path's readers load of it: everything but its tasks' own steps, by far its largest part. */
const LEAN_FIELDS = Object.keys(ShipPathDocSchema.shape).filter((f) => f !== "tasks");
const LeanSchema = ShipPathDocSchema.partial({ tasks: true });
/** A path as its readers load it: its tasks' own steps only when asked for. */
export type WorkShipPathRead = z.infer<typeof LeanSchema>;

/**
 * An organisation's paths in every provisioned region: an organisation has no region, and a repo
 * its brands use from two has a document in each. The caller shows only the repos of the brands its
 * person sees. Names the regions that didn't answer, so silence is never read as no path.
 */
export async function listWorkShipPaths(organisationId: string, opts: { tasks?: boolean } = {}, stores: OrganisationStores = {}): Promise<{ paths: WorkShipPathRead[]; unanswered: Region[] }> {
  if (!organisationId.startsWith("org_")) throw new TenantValidationError("bad_work:organisationId");
  const read = await Promise.all(
    provisionedRegions().map(async (region) => {
      try {
        let q: QueryLike = regionStore(region, stores).collection(WORK_SHIP_PATHS).where("organisationId", "==", organisationId).limit(WORK_SHIP_PATHS_READ);
        if (!opts.tasks && q.select) q = q.select(...LEAN_FIELDS);
        const snap = await q.get();
        return {
          region,
          docs: snap.docs.flatMap((d) => {
            const p = LeanSchema.safeParse(d.data());
            return p.success ? [p.data] : [];
          }),
        };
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
