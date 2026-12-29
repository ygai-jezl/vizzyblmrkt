import { agentLocation, deleteAgentSession, getAccessToken, listBrandChats } from "@/lib/agents/agentRuntime";
import { deleteBrandMemory, listBrandMemories, memoryBankId } from "@/lib/agents/memoryBank";
import { brandViewsStore, type BrandViewsStore } from "@/lib/analytics/brandViews";
import { accountsOfBrand, rehomeAccount, type NextHome } from "@/lib/auth/brandAccounts";
import { clearOrganisationIdForReuse } from "@/lib/connectors/organisation";
import { organisationPurgeLines, purgeConnections, purgeLines, purgeOrganisations } from "@/lib/connectors/purge";
import { isShareAccessConfigured, type ShareDeps } from "@/lib/connectors/shareAccess";
import { normalizeHost } from "@/lib/domains/registrableDomain";
import {
  builtPageStoreOf,
  closeOrganisation,
  countBrandKeys,
  countBrandWork,
  eraseBrandHistory,
  eraseBrandKeys,
  eraseOrganisationTraces,
  forgetFormerBrand,
  forgetWorkShipPaths,
  forTenant,
  getTenantById,
  getTenantsForUser,
  isStoppedBrand,
  livePageStoreOf,
  livePagesOf,
  logDomainGrant,
  moveBrandToNewOrganisation,
  organisationIdFor,
  organisationMembership,
  organisationRows,
  organisationsOfBrand,
  organisationsOwnedBy,
  removeBrandRecord,
  repointBrandWork,
  workLeftBehindIn,
  type AuditObjectSink,
  type BrandOrganisations,
  type BrandRows,
  type BuiltPageStores,
  type LivePageStores,
  type TenantContext,
  type TranscriptStores,
} from "@/lib/tenant";
import type { bucketsElsewhere } from "@/lib/tenant/builtPageStore";
import { searchStoreFor } from "@/lib/tenant/searchIndex";
import type { Tenant } from "@/lib/types/tenant";
import { brandOf } from "@/lib/work/scope";
import { shipRepoKey, type ShipRepo } from "@/lib/work/shipPath/types";
import { brandFolderStore, type BrandFolderStore } from "@/lib/workspace/assetStore";
import { foldersOf, placesThat, rowsPlace, type DeleteStep } from "./deletePlan";

/**
 * How each kind of thing in ./deletePlan.ts is counted and removed, for Delete a brand (./delete.ts).
 * STEPS is also the order they run in. Each finds what it takes by the brand's id alone, so a run
 * that stopped half way is carried on by running them all again: what has gone is simply not found.
 */

/** What this reaches outside Firestore. Left out, each is the copy's own, as its settings name it. */
export interface DeleteStores extends BuiltPageStores, LivePageStores, TranscriptStores, Pick<ShareDeps, "transport" | "appToken" | "sleep"> {
  audit?: AuditObjectSink;
  files?: BrandFolderStore;
  views?: BrandViewsStore;
  /** Google's Agent Engine, which keeps Vizzy's chats and memories. */
  google?: { fetch: typeof fetch; token: () => Promise<string> };
  /** Which of these buckets aren't this copy's own. */
  bucketsElsewhere?: typeof bucketsElsewhere;
}

/** A brand being looked at, or deleted. */
export interface DeleteRun {
  ctx: TenantContext;
  /** Its record, as it was when this run began. Null when an earlier run got as far as that. */
  brand: Tenant | null;
  /** The label of whoever runs this, and the same as the change log keeps it. */
  by: string;
  actor: string;
  rows: BrandRows;
  stores: DeleteStores;
  /** So much went from a place. */
  gone(place: string, n: number): void;
}

/** How much of the brand's is in a place, by its name in ./deletePlan.ts. */
export type Found = readonly [place: string, n: number];

interface Step {
  /** What it takes, in words for whoever reads that it stopped here. */
  what: string;
  /** Reads only. What an earlier step takes along isn't counted here. */
  count(run: DeleteRun): Promise<Found[]>;
  remove(run: DeleteRun): Promise<void>;
}

/** Something is left that running this again takes, or that whoever runs it can put right. The message says which. */
class SomeLeftError extends Error {
  constructor(
    /** For the audit log, which holds no words. */
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const nothing = async (): Promise<Found[]> => [];

/** Do the same for each, ten at a time. */
async function inTens<A, B>(all: readonly A[], work: (one: A) => Promise<B>): Promise<B[]> {
  const out: B[] = [];
  for (let i = 0; i < all.length; i += 10) out.push(...(await Promise.all(all.slice(i, i + 10).map(work))));
  return out;
}

// --- Rows and files -------------------------------------------------------------------------------

const rowsThat = (goes: "rows" | "under", what: string): Step => ({
  what,
  count: (run) => inTens(placesThat(goes), async (place) => [place, await run.rows.count(rowsPlace(place))]),
  async remove(run) {
    for (const place of placesThat(goes)) run.gone(place, await run.rows.deleteAll(rowsPlace(place)));
  },
});

const filesOf = (run: DeleteRun) => run.stores.files ?? brandFolderStore;
/** A folder as a place: the folder's name with `{tenantId}` in it, which starts the name of each place in it. */
const folderPlace = (run: DeleteRun, folder: string) => `gcs:${folder.replace(run.ctx.tenantId, "{tenantId}")}`;

const files: Step = {
  what: "its files",
  count: async (run) => (filesOf(run).ready() ? inTens(foldersOf(run.ctx.tenantId), async (folder) => [folderPlace(run, folder), await filesOf(run).count(folder)]) : []),
  async remove(run) {
    for (const folder of filesOf(run).ready() ? foldersOf(run.ctx.tenantId) : []) {
      const n = await filesOf(run).count(folder);
      if (n) await filesOf(run).deleteAll(folder);
      run.gone(folderPlace(run, folder), n);
    }
  },
};

const LIVE_PAGES = "gcs:live pages";
const livePages: Step = {
  what: "the pages at its own address",
  count: async (run) => (livePageStoreOf(run.stores).ready() ? [[LIVE_PAGES, (await livePagesOf(run.ctx.tenantId, run.stores)).count]] : []),
  async remove(run) {
    if (!livePageStoreOf(run.stores).ready()) return;
    const its = await livePagesOf(run.ctx.tenantId, run.stores);
    await its.deleteAll();
    run.gone(LIVE_PAGES, its.count);
  },
};

const BUILT_PAGES = "gcs:built page drafts";
const builtPages: Step = {
  what: "the files of pages built in an editor",
  count: async (run) => (builtPageStoreOf(run.stores).ready(run.ctx.region) ? [[BUILT_PAGES, await builtPageStoreOf(run.stores).countForBrand(run.ctx)]] : []),
  async remove(run) {
    const store = builtPageStoreOf(run.stores);
    if (!store.ready(run.ctx.region)) return;
    const n = await store.countForBrand(run.ctx);
    if (n) await store.removeForBrand(run.ctx);
    run.gone(BUILT_PAGES, n);
  },
};

const SEARCH_DOCS = "search:brands/{tenantId}/search_docs";
/** A copy whose region has no search database never put anything in one. */
async function ifThereIsOne<T>(none: T, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === 5) return none;
    throw err;
  }
}
const search: Step = {
  what: "its search index",
  count: (run) => ifThereIsOne<Found[]>([], async () => [[SEARCH_DOCS, (await searchStoreFor(run.ctx).listManifests()).reduce((sum, m) => sum + m.chunks, 0)]]),
  async remove(run) {
    run.gone(SEARCH_DOCS, await ifThereIsOne(0, () => searchStoreFor(run.ctx).clear()));
  },
};

const VIEWS = "bigquery:widget_views";
const views: Step = {
  what: "the views of its forms",
  async count(run) {
    const store = run.stores.views ?? brandViewsStore;
    return store.ready(run.ctx.region) ? [[VIEWS, await store.count(run.ctx)]] : [];
  },
  async remove(run) {
    const store = run.stores.views ?? brandViewsStore;
    if (!store.ready(run.ctx.region)) return;
    const n = await store.count(run.ctx);
    await store.deleteAll(run.ctx);
    run.gone(VIEWS, n);
  },
};

// --- What Google keeps of Vizzy -------------------------------------------------------------------

/** Google limits these calls by the minute, so a busy answer is asked again for about that long. */
const BUSY_WAITS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000];
/** It deletes in the background: how often to look whether it has finished, and how long between. */
const LOOKS = 10;
const LOOK_WAIT_MS = 2_000;

const sleepOf = (run: DeleteRun) => run.stores.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));

function googleOf(run: DeleteRun): { fetch: typeof fetch; token: () => Promise<string> } {
  const google = run.stores.google ?? { fetch: globalThis.fetch, token: getAccessToken };
  const patient: typeof fetch = async (input, init) => {
    for (let i = 0; ; i++) {
      const res = await google.fetch(input, init);
      const wait = res.status === 429 || res.status === 503 ? BUSY_WAITS_MS[i] : undefined;
      if (wait === undefined) return res;
      await res.body?.cancel().catch(() => undefined);
      await sleepOf(run)(wait);
    }
  };
  return { token: google.token, fetch: patient };
}

type Google = ReturnType<typeof googleOf>;

const googleKeeps = (what: string, place: string, setting: string, isSet: () => boolean, list: (tenantId: string, io: Google) => Promise<string[]>, remove: (id: string, io: Google) => Promise<void>): Step => {
  /** Google says 404 of a whole agent when it isn't where the settings say, which its code alone wouldn't tell anyone. */
  const listed = (run: DeleteRun, io: Google) =>
    list(run.ctx.tenantId, io).catch((err: unknown) => {
      const code = (err as Error | null)?.message ?? "";
      if (!code.endsWith("_404")) throw err;
      throw new SomeLeftError(code, `Google has nothing by the id in ${setting} in ${agentLocation()}. Set it, and ROOT_AGENT_LOCATION, as the copy has them.`);
    });
  return {
    what,
    count: async (run) => (isSet() ? [[place, (await listed(run, googleOf(run))).length]] : []),
    async remove(run) {
      if (!isSet()) return;
      const io = googleOf(run);
      const all = await listed(run, io);
      for (const id of all) await remove(id, io);
      for (let look = 1; all.length && (await listed(run, io)).length; look++) {
        if (look === LOOKS) throw new SomeLeftError("google_still_deleting", `Google hasn't finished deleting ${what}. Give it a few minutes.`);
        await sleepOf(run)(LOOK_WAIT_MS);
      }
      run.gone(place, all.length);
    },
  };
};

/** Whether this copy says where Vizzy runs. */
export const keepsChats = () => Boolean(process.env.ROOT_AGENT_RESOURCE_ID?.trim());

// --- Its people -----------------------------------------------------------------------------------

/**
 * Where somebody whose own brand goes is next: another brand they are in, an open one first, and of
 * those the one they joined first. Null when they are in no other.
 */
async function nextHome(uid: string, tenantId: string): Promise<NextHome | null> {
  const homes: Array<NextHome & { open: boolean }> = [];
  const member = (await getTenantsForUser(uid)).filter((row) => row.tenantId !== tenantId).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  for (const { tenantId: id, role } of member) {
    const brand = await getTenantById(id);
    if (brand && !brand.deletingAt) homes.push({ tenantId: id, region: brand.region, role, open: !isStoppedBrand(brand) });
  }
  const to = homes.find((home) => home.open) ?? homes[0];
  return to ? { tenantId: to.tenantId, region: to.region, role: to.role } : null;
}

/** What becomes of the people in a brand when it is deleted. */
export interface PeopleLeaving {
  /** Organisations that stay, and whose only owners' accounts go. */
  ownerless: string[];
  /** In no other brand, so their account goes. */
  deleted: number;
  /** In another brand, which becomes their own. */
  moved: number;
  /** Their own brand is another one: this one only leaves their list. */
  leaving: number;
}

/** Reads only. */
export async function peopleOf(run: DeleteRun): Promise<PeopleLeaving> {
  const { tenantId } = run.ctx;
  const own = await accountsOfBrand(tenantId);
  const homes = await inTens(own, (uid) => nextHome(uid, tenantId));
  const members = await forTenant(run.ctx).members.find();
  const going = new Set(own.filter((_, i) => !homes[i]));
  const its = new Set((await organisationsOfBrand(tenantId)).own);
  const owned = (await inTens([...going], (uid) => organisationsOwnedBy(uid))).flat();
  const ownerless = new Set(owned.filter((o) => !its.has(o.id) && o.ownerIds.every((uid) => going.has(uid))).map((o) => o.id));
  return { deleted: going.size, moved: own.length - going.size, leaving: members.filter((m) => !own.includes(m.userId)).length, ownerless: [...ownerless].sort() };
}

const MEMBERS = "control:tenant_users";
/** The audit log's name for sign-in accounts, which are in no database of ours. */
export const ACCOUNTS = "firebase_auth:accounts";
const signIns: Step = {
  what: "its people's accounts",
  count: async (run) => [[MEMBERS, await run.rows.count(rowsPlace(MEMBERS))]],
  async remove(run) {
    const { tenantId } = run.ctx;
    // Where each one goes is read just before, so a brand they joined a moment ago keeps them.
    for (const uid of await accountsOfBrand(tenantId)) {
      if ((await rehomeAccount(uid, tenantId, await nextHome(uid, tenantId))) === "deleted") run.gone(ACCOUNTS, 1);
    }
    run.gone(MEMBERS, await run.rows.deleteAll(rowsPlace(MEMBERS)));
  },
};

const keys: Step = {
  what: "its Work keys",
  async count(run) {
    const its = await countBrandKeys(run.ctx.tenantId);
    return [["control:work_keys", its.keys], ["control:oauth_tokens", its.tokens]];
  },
  async remove(run) {
    const its = await eraseBrandKeys(run.ctx.tenantId);
    run.gone("control:oauth_tokens", its.tokens);
    run.gone("control:work_keys", its.keys);
  },
};

const history: Step = {
  what: "its history",
  count: (run) => inTens(placesThat("history"), async (place) => [place, await run.rows.count(rowsPlace(place))]),
  async remove(run) {
    const its = await eraseBrandHistory(run.ctx);
    run.gone("regional:ontology_events", its.events);
    run.gone("regional:agent_actions", its.agentActions);
  },
};

// --- What it connected, and its organisation ------------------------------------------------------

/** How a purge runs from here. */
const purgeWith = (run: DeleteRun) => ({ apply: true, by: run.by, transport: run.stores.transport, appToken: run.stores.appToken });

/** A purge says so when it couldn't look for Google addresses. Only a copy that has none may be passed over. */
const addressesUnread = (report: { shareSkipped: string | null }) => report.shareSkipped !== null && isShareAccessConfigured();

/** End what it connected while its keys are still here, and delete the Google addresses made for it. */
const connections: Step = {
  what: "what it connected",
  count: nothing,
  async remove(run) {
    const report = await purgeConnections(run.ctx, { ...purgeWith(run), partsMustEnd: true }).catch((err: unknown) => {
      if ((err as Error | null)?.message !== "part_still_listed") throw err;
      throw new SomeLeftError("part_still_listed", "An organisation that gave it part of a connection still lists that part. Run this again once that organisation's region answers.");
    });
    const sum = (of: "activityDeleted" | "snapshotsDeleted" | "signalsDeleted") => report.removed.reduce((n, x) => n + x[of], 0);
    run.gone("regional:data_connection_activity", sum("activityDeleted"));
    run.gone("regional:metric_snapshots", sum("snapshotsDeleted"));
    run.gone("regional:data_signals", sum("signalsDeleted"));
    if (addressesUnread(report) || report.removed.some((x) => x.addressDeleted === false) || report.orphans.some((x) => x.deleted === false)) {
      throw new SomeLeftError("connections_left", `Not all of it could be ended:\n${purgeLines(report).join("\n")}`);
    }
  },
};

/** What is wrong with an organisation that would go with the brand, in words for whoever can put it right. */
export function tangledWords({ organisationId, others }: BrandOrganisations["tangled"][number]): string {
  if (!others.length) return `The record of its organisation, ${organisationId}, can't be read, so this can't tell who else is in it. Put its list of brands right first.`;
  const are = others.length === 1 ? "is" : "are";
  return `Its organisation, ${organisationId}, isn't in order: ${others.join(", ")} ${are} in it by ${others.length === 1 ? "its own record" : "their own records"}, and not on its list, so what is theirs would go too. Put ${others.length === 1 ? "it" : "each"} back on the list first, with scripts/move-brand.ts --tenant ${others[0]} --to ${organisationId}.`;
}

/** Its organisations, once it is certain which are its alone. */
async function organisationsOf(run: DeleteRun): Promise<BrandOrganisations> {
  const its = await organisationsOfBrand(run.ctx.tenantId);
  if (its.tangled.length) throw new SomeLeftError("organisation_tangled", its.tangled.map(tangledWords).join("\n"));
  return its;
}

/** Work another brand left in an organisation of its own when it moved out, as a move that stopped part way does. */
export interface LeftBehind {
  organisationId: string;
  /** Whose it is, and where that brand is now. */
  brand: Tenant;
  n: number;
}

/** Reads only. What a brand that was deleted left there is nobody's, and goes. */
export async function leftBehindByOthers(run: DeleteRun, own: readonly string[]): Promise<LeftBehind[]> {
  const found: LeftBehind[] = [];
  for (const organisationId of own) {
    for (const [id, n] of await workLeftBehindIn(organisationId, run.ctx.tenantId, run.stores)) {
      const brand = await getTenantById(id);
      if (brand) found.push({ organisationId, brand, n });
    }
  }
  return found;
}

/** Its repos that no other brand in an organisation has: what was learned there of how they ship is its own. */
async function onlyItsRepos(run: DeleteRun, organisationId: string): Promise<ShipRepo[]> {
  const reposOf = (brand: Tenant | null) => (brand ? brandOf(brand).repos.map(({ provider, fullPath }) => ({ provider, repo: fullPath })) : []);
  const theirs = new Set<string>();
  for (const id of (await organisationMembership(organisationId)).brandIds) {
    if (id !== run.ctx.tenantId) for (const repo of reposOf(await getTenantById(id))) theirs.add(shipRepoKey(repo));
  }
  return reposOf(run.brand).filter((repo) => !theirs.has(shipRepoKey(repo)));
}

/**
 * Leave an organisation it shares, for one of its own, with its Work: what its people put on the
 * team's list for this brand goes with it, and the other brands keep theirs. Does the same for what
 * it left behind in any it was in before. Then nobody can join the ones that go with it, and what
 * another brand left in those is taken to where that brand is now.
 */
const leave: Step = {
  what: "its place in any organisation it shares",
  count: nothing,
  async remove(run) {
    const { tenantId, region } = run.ctx;
    const { shared, left } = await organisationsOf(run);
    if (shared) await moveBrandToNewOrganisation(tenantId, { plan: "free", actor: run.actor, takeUp: null, toDelete: true });
    const home = (await getTenantById(tenantId))?.organisationId ?? organisationIdFor(tenantId);
    for (const from of [...left, ...(shared ? [shared] : [])]) {
      await repointBrandWork({ tenantId, region }, from, home, run.actor, run.stores);
      const stayed = await countBrandWork({ tenantId, region }, from, run.stores);
      run.gone("regional:work_ship_paths", await forgetWorkShipPaths(region, from, await onlyItsRepos(run, from)));
      if (stayed) throw new SomeLeftError("tasks_unread", `${stayed} of its tasks couldn't be taken out of ${from}: this copy of the code can't read them. Run this from the version the copy itself runs, or have somebody there delete them.`);
      await forgetFormerBrand(from, tenantId);
    }
    for (const id of (await organisationsOf(run)).own) {
      if (!(await closeOrganisation(id, tenantId))) throw new SomeLeftError("organisation_joined", `Another brand joined ${id} just now. Run this again, and that one is left first.`);
    }
    // Looked at again now that nobody can join.
    const { own } = await organisationsOf(run);
    for (const { organisationId, brand } of await leftBehindByOthers(run, own)) {
      await repointBrandWork({ tenantId: brand.id, region: brand.region }, organisationId, brand.organisationId ?? organisationIdFor(brand.id), run.actor, run.stores);
    }
    const still = await leftBehindByOthers(run, own);
    if (still.length) throw new SomeLeftError("others_work_left", `Work of ${[...new Set(still.map((x) => x.brand.id))].join(", ")} is still in its organisation, and couldn't be taken to where it belongs. This copy of the code may not be able to read it: run this from the version the copy itself runs.`);
  },
};

/** What an organisation keeps in each region, by its id. */
const ORGANISATION_ROWS = placesThat("organisation").filter((place) => place.startsWith("regional:"));

const organisation: Step = {
  what: "its organisation",
  async count(run) {
    // One that isn't in order counts as nobody's here: what is wrong with it is said by itself (./delete.ts).
    const { own } = await organisationsOfBrand(run.ctx.tenantId);
    const all = own.flatMap((id) => ORGANISATION_ROWS.map((place) => ({ id, place })));
    return inTens(all, async ({ id, place }) => [place, await organisationRows(id).count(rowsPlace(place).collection)]);
  },
  async remove(run) {
    const { own } = await organisationsOf(run);
    const there = await organisation.count(run);
    for (const id of own) {
      const report = await purgeOrganisations(id, purgeWith(run));
      if (addressesUnread(report) || report.removed.some((x) => x.partsLeft || x.addressDeleted === false) || report.orphans.some((x) => x.deleted === false)) {
        throw new SomeLeftError("organisation_connections_left", `Not all its organisation connected could be ended:\n${organisationPurgeLines(report).join("\n")}`);
      }
      await clearOrganisationIdForReuse(id, run.actor, run.stores);
      for (const place of ORGANISATION_ROWS) await organisationRows(id).deleteAll(rowsPlace(place).collection);
    }
    for (const [place, n] of there) run.gone(place, n);
    run.gone("control:loop_lane", await eraseOrganisationTraces(run.ctx.tenantId, own));
  },
};

/**
 * Say on the log of domain grants, which stays, that the brand gave up each domain it had, so the
 * next one to ask for it has to prove it. The times come from when the deletion began, so a run
 * again writes the same rows, and one name used three ways gets a row for each.
 */
const domains: Step = {
  what: "its hold on its domains",
  count: nothing,
  async remove(run) {
    const { brand } = run;
    const began = Date.parse(brand?.deletingAt ?? "");
    if (!brand || !Number.isFinite(began)) return;
    const gaveUp = (names: readonly string[], ms: number, as: { use?: "sending"; method?: string }) =>
      inTens(names.map(normalizeHost).filter(Boolean), (host) => logDomainGrant({ tenantId: brand.id, host, action: "revoke", ...as, createdAt: new Date(began + ms).toISOString() }));
    await gaveUp((brand.emailSenderConfig?.domains ?? []).map((d) => d.domain), 0, { use: "sending" });
    await gaveUp(brand.allowedOrigins, 1, {});
    await gaveUp(brand.pageTagOrigins ?? [], 2, { method: "page_tag" });
  },
};

const RECORD = "control:tenants";
const record: Step = {
  what: "its own record",
  count: async (run) => [[RECORD, run.brand ? 1 : 0]],
  async remove(run) {
    const { own } = await organisationsOf(run);
    if ((await removeBrandRecord(run.ctx.tenantId, { own, actor: run.actor })) === "removed") run.gone(RECORD, 1);
  },
};

// --- In order -------------------------------------------------------------------------------------

/**
 * What anyone can see goes first, then what it holds the keys to, then what it keeps, and its own
 * record last. Typecheck fails while a kind of line in ./deletePlan.ts has no step here.
 */
export const STEPS = {
  live_pages: livePages,
  connections,
  leave,
  under: rowsThat("under", "what is in its ideas and programmes"),
  rows: rowsThat("rows", "its records"),
  files,
  search,
  built_pages: builtPages,
  views,
  memories: googleKeeps("what Vizzy remembers", "memory_bank:edit memories", "VIZZY_MEMORY_BANK_ID", () => memoryBankId() !== null, listBrandMemories, (id, io) => deleteBrandMemory(id, io)),
  chats: googleKeeps("its people's chats with Vizzy", "agent_sessions:sessions", "ROOT_AGENT_RESOURCE_ID", keepsChats, listBrandChats, (name, io) => deleteAgentSession(name, io)),
  keys,
  history,
  sign_ins: signIns,
  organisation,
  domains,
  record,
} satisfies Record<DeleteStep | "under" | "rows" | "files" | "connections" | "leave" | "domains", Step>;

export type StepName = keyof typeof STEPS;

/** What to look through once more when the record has gone: something could have arrived meanwhile, such as a bounce. */
export const LAST_LOOK: readonly StepName[] = ["live_pages", "under", "rows", "history", "sign_ins"];
