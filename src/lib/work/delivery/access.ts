import { ZodError } from "zod";
import { brandWorkHome, getOrganisation, getTenantById, type WorkStores } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import type { DeliveryReadWhy, TypedLink, WorkTask } from "../types";

/**
 * Where one repository is read from (ADR-0038): the brand walk Work's delivery lane uses for each
 * pull request, shared with the weekly retro's read of this copy's own repo (learning loops step 6,
 * src/lib/work/delivery/sourceRepo.ts), so the two can't drift. Server only. It reads only what
 * YouGrow keeps (the brand records, their organisation and their GitHub App connections): no
 * GitHub call, and no write.
 */

type PrLink = Extract<TypedLink, { kind: "pull_request" }>;

/** Where one repository is read from: a brand's App installation and GitHub's id for it, or why there is none. */
export type RepoAccess =
  | { ok: true; brandId: string; installationId: number; repoId: number; accepted: boolean | null }
  | { ok: false; why: DeliveryReadWhy; brandLeft?: boolean };

/** What the walk keeps for one run: the brand records, where each brand's Work is kept, and each organisation's brands. */
export interface AccessRun {
  stores: WorkStores;
  tenants: Map<string, Promise<Tenant | null>>;
  homes: Map<string, Promise<string | null>>;
  orgBrands: Map<string, Promise<string[]>>;
  /** Whether a read that fails throws instead of passing the brand over: "no connection" is then always true. */
  strict?: boolean;
}

/** A run's empty caches for the walk. */
export function newAccessRun(stores: WorkStores, strict = false): AccessRun {
  return { stores, tenants: new Map(), homes: new Map(), orgBrands: new Map(), strict };
}

export function cached<K, V>(map: Map<K, Promise<V>>, key: K, load: () => Promise<V>): Promise<V> {
  let p = map.get(key);
  if (!p) {
    p = load();
    map.set(key, p);
  }
  return p;
}

/** A record that can't be had is passed over, and so is one this build can't parse; a strict run is told of a read that failed. */
const passedOver =
  (run: AccessRun) =>
  (err: unknown): null => {
    if (run.strict && !(err instanceof ZodError)) throw err;
    return null;
  };
export const tenantOf = (run: AccessRun, id: string) => cached(run.tenants, id, () => getTenantById(id, run.stores.controlDb).catch(passedOver(run)));
const homeOf = (run: AccessRun, t: Tenant) => cached(run.homes, t.id, () => brandWorkHome(t, run.stores.controlDb).catch(passedOver(run)));
const brandsOfOrg = (run: AccessRun, organisationId: string) =>
  cached(run.orgBrands, organisationId, async () => (await getOrganisation(organisationId, run.stores.controlDb).catch(passedOver(run)))?.brandIds ?? []);

const WHY_RANK: Record<"no_app" | "classic" | "not_installed", number> = { no_app: 0, classic: 1, not_installed: 2 };

/**
 * The connection one pull request is read through. The task's brand, or for a whole business task
 * the brand it was added from and then its organisation's brands, each used only when its Work is
 * kept under the task's organisation, it isn't suspended, and its App connection lists the repo.
 */
export async function repoAccess(run: AccessRun, task: Pick<WorkTask, "organisationId" | "brandId" | "addedFrom">, link: Pick<PrLink, "provider" | "repo">): Promise<RepoAccess> {
  if (link.provider !== "github") return { ok: false, why: "gitlab" };
  const ids = task.brandId ? [task.brandId] : [...new Set([task.addedFrom, ...(await brandsOfOrg(run, task.organisationId))])];
  const wanted = link.repo.trim().toLowerCase();
  let why: keyof typeof WHY_RANK = "no_app";
  let brandLeft = false;
  for (const id of ids) {
    const t = await tenantOf(run, id);
    if (!t || t.status === "suspended") continue;
    if ((await homeOf(run, t)) !== task.organisationId) {
      if (task.brandId) brandLeft = true;
      continue;
    }
    const conn = t.gitConnections?.github;
    if (!conn) continue;
    if (conn.kind !== "app" || !conn.installationId) {
      if (WHY_RANK.classic > WHY_RANK[why]) why = "classic";
      continue;
    }
    const repo = conn.seenRepos?.repos.find((r) => r.fullPath.toLowerCase() === wanted);
    if (!repo) {
      why = "not_installed";
      continue;
    }
    return { ok: true, brandId: t.id, installationId: conn.installationId, repoId: repo.id, accepted: conn.delivery?.accepted ?? null };
  }
  return { ok: false, why, ...(brandLeft ? { brandLeft } : {}) };
}
