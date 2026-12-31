import { brandWorkHome, findWorkLogRow, findWorkTask, getOrganisation, getTenantById, isStoppedBrand, organisationIdFor, organisationMembership, REGION_CONFIGS, type TenantContext, type WorkStores } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isLoopsOperator } from "@/lib/loops/operators";
import type { UserLookup } from "@/lib/team/names";
import type { Region, Tenant } from "@/lib/types/tenant";
import { WORK_KEY_APPS, WORK_KEY_ID, type WorkKeyApp, type WorkLogRow, type WorkTask } from "./types";
import { zoneOf } from "./schedule";

/**
 * Who sees what in Work (ADR-0020, plan decision 7), read live on every request from the control
 * database, never from the request or the session's claims:
 *
 * - The organisation is the one the session brand's registry record names, and it must list the
 *   brand back. A brand with no organisation yet (plans off, before the backfill) is its own one
 *   brand organisation under the id the backfill gives it (org_<tenantId>), so its tasks line up
 *   with no move later. If a record already holds that id, Work refuses instead of guessing, even
 *   one that doesn't read as an organisation: taking that id up erases what is kept under it.
 * - The view is Plan and usage's rule: owners, and everyone in a one brand organisation, see the
 *   whole organisation; in a multi brand organisation everyone else sees the session brand's
 *   tasks only, and no whole business tasks.
 * - A brand somebody stopped (src/lib/brands/stop.ts) leaves Work, with everything that is for it,
 *   and comes back as it was when it is started again.
 * - Members add, edit, log, decide and accept; admins and owners also delete and import.
 * - A brand's region and time zone come from its registry record, never from a request.
 * - Who acts (`actor`): the person, or their coding agent through their Work key (K's Work
 *   slice), which sees exactly what its person sees and is never an operator. A coding agent only
 *   suggests and records: it never deletes or imports, and the service refuses it every gate a
 *   person keeps.
 */

/** What Work reads besides the regional databases: the control plane, a clock, and a way to look people up (tests). */
export interface WorkDeps extends WorkStores {
  now?: () => Date;
  lookup?: UserLookup;
  /** One page load's task reads, shared by the list and the open row (sharedReads()). */
  shared?: SharedReads;
}

/**
 * The team's tasks as one page load read them, by what was read, so the list and the open row on
 * it read each set once (WORK_QUICK_EDIT_ENABLED). Made for one request and dropped with it: never
 * kept between requests, so one team's tasks can't reach another. `reads` counts the reads made.
 */
export interface SharedReads {
  loads: Map<string, Promise<unknown>>;
  reads: number;
}

export function sharedReads(): SharedReads {
  return { loads: new Map(), reads: 0 };
}

export const nowOf = (deps: WorkDeps): Date => (deps.now ?? (() => new Date()))();

/** A brand as Work sees it. */
export interface WorkBrand {
  id: string;
  name: string;
  region: Region;
  /** The brand's own time zone, or UTC. */
  timeZone: string;
  /** The repos its git connections selected, as each connection keeps them. A legacy connection with none chosen has none. */
  repos: Array<{ provider: "github" | "gitlab"; fullPath: string }>;
}

/**
 * Who acts in Work: the person themselves, or their coding agent through their Work key, with the
 * key's app and the session its call names. The key's person is the scope's userId.
 */
export type WorkActor = { kind: "person" } | CodingAgentActor;

export interface CodingAgentActor {
  kind: "coding_agent";
  keyId: string;
  app: WorkKeyApp;
  /** The session the call names (an MCP session or a coding session), or null. */
  session: string | null;
}

const SESSION_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/** A coding agent's actor as the key path gives it, or null when it isn't one Work can name. */
function checkedActor(a: CodingAgentActor | undefined): CodingAgentActor | null {
  if (!a || a.kind !== "coding_agent" || !WORK_KEY_ID.test(a.keyId) || !(WORK_KEY_APPS as readonly string[]).includes(a.app)) return null;
  if (a.session !== null && !SESSION_ID.test(a.session)) return null;
  return { kind: "coding_agent", keyId: a.keyId, app: a.app, session: a.session };
}

export interface WorkScope {
  ctx: TenantContext;
  /** Who acts: the person, or their coding agent through their Work key. */
  actor: WorkActor;
  userId: string;
  organisationId: string;
  /** The organisation's name, or null for a brand on its own. */
  organisationName: string | null;
  /** No organisation record yet: the brand on its own (org_<tenantId>), as the backfill would make it. */
  standalone: boolean;
  owner: boolean;
  view: "organisation" | "brand";
  /** The organisation has one brand, so every task counts as the brand's. */
  oneBrand: boolean;
  /** The brand the person is in. */
  session: WorkBrand;
  /** The brands this person sees, the session brand first: every open brand of the organisation in its view, else the session brand. */
  brands: WorkBrand[];
  /** In the organisation view, its brands that are stopped: nothing for them shows (seesBrand). */
  stoppedBrandIds: readonly string[];
  canDelete: boolean;
  canImport: boolean;
  /** Named by LOOPS_OPERATOR_EMAILS (src/lib/loops/operators.ts). */
  operator: boolean;
}

export type ScopeRefusal = "signed_out" | "no_brand" | "no_organisation";

/**
 * The brand as Work sees it, with the repositories its git connections may be used for: the ones
 * an admin selected on a token connection (`repos`), and on a GitHub App connection the ones the
 * install had when it was linked (`seenRepos`, ADR-0030), which is the only list an App connection
 * keeps. Each repository once, by its path ignoring case. A legacy token connection with no
 * selection, or an App connection linked before the list existed, adds none: Work never guesses.
 */
export function brandOf(t: Tenant): WorkBrand {
  const repos: WorkBrand["repos"] = [];
  const seen = new Set<string>();
  const add = (provider: "github" | "gitlab", fullPath: string) => {
    const key = `${provider}:${fullPath.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    repos.push({ provider, fullPath });
  };
  for (const [provider, conn] of Object.entries(t.gitConnections ?? {})) {
    if (provider !== "github" && provider !== "gitlab") continue;
    for (const r of conn.repos ?? []) add(provider, r.fullPath);
    if (provider === "github" && conn.kind === "app") for (const r of conn.seenRepos?.repos ?? []) add(provider, r.fullPath);
  }
  return { id: t.id, name: t.tenantName, region: t.region, timeZone: zoneOf(t.timeZone), repos };
}

/** Run `fn` over `items`, `limit` at a time, keeping order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

const control = (deps: WorkDeps): FirestoreLike | undefined => deps.controlDb;

/**
 * Who the person is in Work, or why Work can't say. A Work key's context (source work_key) acts
 * as its coding agent and must name it (`actor`, from the key the key path checked); any other
 * context acts as the person and names none, so a session can never write as an agent, and a
 * key never as its person.
 */
export async function workScopeFor(ctx: TenantContext, deps: WorkDeps = {}, opts: { actor?: CodingAgentActor } = {}): Promise<{ ok: true; scope: WorkScope } | { ok: false; why: ScopeRefusal }> {
  if (!ctx.userId) return { ok: false, why: "signed_out" };
  const agent = checkedActor(opts.actor);
  if ((ctx.source === "work_key") !== (agent !== null) || (opts.actor !== undefined && agent === null)) return { ok: false, why: "signed_out" };
  const actor: WorkActor = agent ?? { kind: "person" };
  const db = control(deps);
  const tenant = db ? await getTenantById(ctx.tenantId, db) : await getTenantById(ctx.tenantId);
  if (!tenant || isStoppedBrand(tenant)) return { ok: false, why: "no_brand" };
  const session = brandOf(tenant);
  // A coding agent never deletes or imports, and is never an operator (a key's context carries no address).
  const role = { canDelete: !agent && ctx.role === "admin", operator: !agent && isLoopsOperator(ctx) };

  if (!tenant.organisationId) {
    const id = organisationIdFor(tenant.id);
    // Read as stored, parsed or not, as taking the id up does (reusableOrganisationId): any record
    // there means Work isn't kept under it, since taking it up erases the Work kept under it.
    const taken = db ? await organisationMembership(id, db) : await organisationMembership(id);
    if (taken.exists) return { ok: false, why: "no_organisation" };
    return {
      ok: true,
      scope: {
        ctx,
        actor,
        userId: ctx.userId,
        organisationId: id,
        organisationName: null,
        standalone: true,
        owner: false,
        view: "organisation",
        oneBrand: true,
        session,
        brands: [session],
        stoppedBrandIds: [],
        canDelete: role.canDelete,
        canImport: role.canDelete,
        operator: role.operator,
      },
    };
  }

  const org = db ? await getOrganisation(tenant.organisationId, db) : await getOrganisation(tenant.organisationId);
  if (!org || !org.brandIds.includes(tenant.id)) return { ok: false, why: "no_organisation" };
  const owner = org.ownerIds.includes(ctx.userId);
  const oneBrand = org.brandIds.length === 1;
  const view = owner || oneBrand ? "organisation" : "brand";
  let brands = [session];
  let stoppedBrandIds: string[] = [];
  if (view === "organisation") {
    const read = await mapLimit(
      org.brandIds.filter((id) => id !== tenant.id),
      5,
      async (id): Promise<Tenant | null> => {
        try {
          const t = db ? await getTenantById(id, db) : await getTenantById(id);
          // A listed brand whose own record names another organisation is drift: it is not shown.
          return t && t.organisationId === org.id ? t : null;
        } catch {
          return null;
        }
      },
    );
    const others = read.filter((t): t is Tenant => t !== null);
    brands = [session, ...others.filter((t) => !isStoppedBrand(t)).map(brandOf)];
    stoppedBrandIds = others.filter(isStoppedBrand).map((t) => t.id);
  }
  const canDelete = !agent && (role.canDelete || owner);
  return {
    ok: true,
    scope: { ctx, actor, userId: ctx.userId, organisationId: org.id, organisationName: org.name, standalone: false, owner, view, oneBrand, session, brands, stoppedBrandIds, canDelete, canImport: canDelete, operator: role.operator },
  };
}

/**
 * Whether the person sees the Work of an organisation with more than one brand. Then a task or a
 * line of the Log says which brand it is for, or the whole business, and a form asks. A stopped
 * brand still counts, as it does for who sees what (oneBrand): a task with no brand is the whole
 * business's, which the open brand's members don't see, so a form never leaves it out unasked.
 */
export function multiBrandOf(scope: Pick<WorkScope, "view" | "oneBrand">): boolean {
  return scope.view === "organisation" && !scope.oneBrand;
}

/** The brand with this id among those the person sees. */
export function brandIn(scope: WorkScope, id: string | null | undefined): WorkBrand | undefined {
  return id ? scope.brands.find((b) => b.id === id) : undefined;
}

/**
 * Whether the person sees what is for this brand, or for the whole business (null). An owner sees all of it but
 * a stopped brand's. Everybody else sees their own brand's, and the whole business's where theirs is the only
 * brand: never what a brand that has left still has here, which is on its way to where that brand is
 * (src/lib/tenant/workMoves.ts). Everything Work shows asks here: a task, a line of the Log, a draft, a
 * suggestion.
 */
export function seesBrand(scope: Pick<WorkScope, "view" | "oneBrand" | "owner" | "stoppedBrandIds"> & { session: Pick<WorkBrand, "id"> }, brandId: string | null): boolean {
  if (scope.view === "brand" || (scope.oneBrand && !scope.owner)) return brandId === scope.session.id || (brandId === null && scope.oneBrand);
  return brandId === null || !scope.stoppedBrandIds.includes(brandId);
}

/** Whether the person sees this task: one of their organisation's, for a brand they see. */
export function seesTask(scope: WorkScope, task: Pick<WorkTask, "organisationId" | "brandId">): boolean {
  return task.organisationId === scope.organisationId && seesBrand(scope, task.brandId);
}

/** What everyone in a brand sees of Work, as it is now. */
export interface WholeBrandView {
  /** Whether everyone in the brand sees what is for this brand, or for the whole business (null). */
  sees(brandId: string | null): boolean;
  /** This task; null when it is gone, another organisation's, one not everyone in the brand sees, or one this build can't read. */
  task(id: string): Promise<WorkTask | null>;
  /** This line of the Log, likewise. The Log shows a line by the brand it was written for, whatever its task is for since. */
  logRow(id: string): Promise<WorkLogRow | null>;
}

/**
 * What everyone in a brand sees: what is for the brand and, where it is its organisation's only
 * brand, for the whole business. What a brand learns from Work is read by all of its members (the
 * card on Work, get_work, get_learning), so its loops learn from this alone: never from a task only
 * the organisation's owners see, nor from another brand's. A read that fails throws, so a learner
 * tries again rather than guessing. One task this build can't read is left out instead, as trying
 * again would stop the others from ever teaching.
 */
export async function seenByWholeBrand(ctx: Pick<TenantContext, "tenantId">, stores: WorkStores = {}): Promise<WholeBrandView> {
  const tenant = await getTenantById(ctx.tenantId, stores.controlDb);
  const org = tenant?.organisationId ? await getOrganisation(tenant.organisationId, stores.controlDb) : null;
  const oneBrand = tenant !== null && (!tenant.organisationId || (org?.brandIds.length === 1 && org.brandIds[0] === tenant.id));
  const home = tenant ? await brandWorkHome(tenant, stores.controlDb) : null;
  const sees = (brandId: string | null) => brandId === ctx.tenantId || (brandId === null && oneBrand);
  const seen = <T extends { brandId: string | null }>(found: T | null, unanswered: readonly Region[]): T | null => {
    if (!found && unanswered.length) throw new Error("work_unread");
    return found && sees(found.brandId) ? found : null;
  };
  // A brand's own tasks and lines are nearly always kept in its region, so that one is read first.
  const near = tenant?.region;
  return {
    sees,
    task: async (id) => {
      const { task, unanswered, unreadable } = await findWorkTask(home ?? "", id, stores, near);
      return unreadable ? null : seen(task, unanswered);
    },
    logRow: async (id) => {
      const { row, unanswered } = await findWorkLogRow(home ?? "", id, stores, near);
      return seen(row, unanswered);
    },
  };
}

/** The brand a task counts as: its own, or in a one brand organisation the one brand. */
export function brandForTask(scope: WorkScope, task: Pick<WorkTask, "brandId">): WorkBrand | undefined {
  if (task.brandId) return brandIn(scope, task.brandId);
  return scope.oneBrand ? scope.brands[0] : undefined;
}

/** The time zone a task's checks use: its brand's, else the brand it was added from, else the session brand's. */
export function zoneForTask(scope: WorkScope, task: Pick<WorkTask, "brandId" | "addedFrom">): string {
  return (brandIn(scope, task.brandId) ?? brandIn(scope, task.addedFrom) ?? scope.session).timeZone;
}

/** A region as people read it: "Europe". */
export function regionName(region: Region): string {
  return REGION_CONFIGS[region].displayName;
}

/**
 * The name Work's screens and get_work give the person: the organisation's in the organisation
 * view, the session brand's in the brand view (Plan and usage's rule: a member who sees one brand
 * of several never gets the organisation's name), and the brand's for a brand on its own.
 */
export function workNameOf(scope: Pick<WorkScope, "view" | "organisationName" | "session">): string {
  return scope.view === "brand" ? scope.session.name : (scope.organisationName ?? scope.session.name);
}
