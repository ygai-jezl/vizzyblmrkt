import { agentLocation, deleteAgentSession, getAccessToken, listBrandChats } from "@/lib/agents/agentRuntime";
import { deleteBrandMemory, listBrandMemories, memoryBankId } from "@/lib/agents/memoryBank";
import { brandViewsStore, type BrandViewsStore } from "@/lib/analytics/brandViews";
import { accountsOfBrand, rehomeAccount, type BrandOfAccounts, type NextHome } from "@/lib/auth/brandAccounts";
import { clearOrganisation } from "@/lib/connectors/organisation";
import { organisationPurgeLines, purgeConnections, purgeLines, purgeOrganisations } from "@/lib/connectors/purge";
import { brandTag, copyTag, deleteShareAccount, identitiesProject, isShareAccessConfigured, listShareAccounts, orgTag, type ShareAccount, type ShareDeps } from "@/lib/connectors/shareAccess";
import { normalizeHost } from "@/lib/domains/registrableDomain";
import {
  brandWorkHome,
  builtPageStoreOf,
  closeOrganisation,
  countBrandKeys,
  countBrandWork,
  eraseBrandHistory,
  eraseBrandKeys,
  eraseOrganisationTraces,
  forgetBrandIn,
  forgetWorkShipPaths,
  forTenant,
  getTenantById,
  getTenantsForUser,
  isStoppedBrand,
  livePageStoreOf,
  livePagesOf,
  logDomainGrant,
  makeOrganisationToLeaveFor,
  moveBrandToNewOrganisation,
  organisationMembership,
  organisationRows,
  organisationsOfBrand,
  organisationsOwnedBy,
  removeBrandRecord,
  repointBrandWork,
  reposOfWork,
  sendAfterTasks,
  whoseWorkIn,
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

/** How much there is in each place, all that was found there added up. */
export function byPlace(found: readonly Found[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const [place, n] of found) sums.set(place, (sums.get(place) ?? 0) + n);
  return sums;
}

/**
 * Do `work`, and say how much of what `count` finds went with it, going by what is there after. So what
 * the audit log says of each run adds up, also when one stops part way or leaves some for a later step.
 */
async function take(run: DeleteRun, count: Step["count"], work: () => Promise<unknown>): Promise<void> {
  const there = byPlace(await count(run));
  let done = false;
  try {
    await work();
    done = true;
  } finally {
    // When it can't be counted again, what finished took it all, and what stopped took nothing for certain.
    const left = await count(run).then(byPlace, () => (done ? new Map<string, number>() : there));
    for (const [place, n] of there) run.gone(place, Math.max(0, n - (left.get(place) ?? 0)));
  }
}

// --- Rows and files -------------------------------------------------------------------------------

const rowsThat = (goes: "rows" | "under", what: string): Step => ({
  what,
  count: (run) => inTens(placesThat(goes), async (place) => [place, await run.rows.count(rowsPlace(place))]),
  async remove(run) {
    for (const place of placesThat(goes)) await run.rows.deleteAll(rowsPlace(place), (n) => run.gone(place, n));
  },
});

const filesOf = (run: DeleteRun) => run.stores.files ?? brandFolderStore;
/** A folder as a place: the folder's name with `{tenantId}` in it, which starts the name of each place in it. */
const folderPlace = (run: DeleteRun, folder: string) => `gcs:${folder.replace(run.ctx.tenantId, "{tenantId}")}`;

const files: Step = {
  what: "its files",
  count: async (run) => (filesOf(run).ready() ? inTens(foldersOf(run.ctx.tenantId), async (folder) => [folderPlace(run, folder), await filesOf(run).count(folder)]) : []),
  remove: (run) =>
    take(run, files.count, async () => {
      for (const folder of filesOf(run).ready() ? foldersOf(run.ctx.tenantId) : []) await filesOf(run).deleteAll(folder);
    }),
};

const LIVE_PAGES = "gcs:live pages";
const livePages: Step = {
  what: "the pages at its own address",
  count: async (run) => (livePageStoreOf(run.stores).ready() ? [[LIVE_PAGES, (await livePagesOf(run.ctx.tenantId, run.stores)).count]] : []),
  remove: (run) =>
    take(run, livePages.count, async () => {
      if (livePageStoreOf(run.stores).ready()) await (await livePagesOf(run.ctx.tenantId, run.stores)).deleteAll();
    }),
};

const BUILT_PAGES = "gcs:built page drafts";
const builtPages: Step = {
  what: "the files of pages built in an editor",
  count: async (run) => (builtPageStoreOf(run.stores).ready(run.ctx.region) ? [[BUILT_PAGES, await builtPageStoreOf(run.stores).countForBrand(run.ctx)]] : []),
  remove: (run) =>
    take(run, builtPages.count, async () => {
      if (builtPageStoreOf(run.stores).ready(run.ctx.region)) await builtPageStoreOf(run.stores).removeForBrand(run.ctx);
    }),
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
  count: (run) => ifThereIsOne<Found[]>([], async () => [[SEARCH_DOCS, await searchStoreFor(run.ctx).size()]]),
  remove: (run) => take(run, search.count, () => ifThereIsOne(0, () => searchStoreFor(run.ctx).clear())),
};

const VIEWS = "bigquery:widget_views";
const viewsOf = (run: DeleteRun) => run.stores.views ?? brandViewsStore;
const views: Step = {
  what: "the views of its forms",
  count: async (run) => (viewsOf(run).ready(run.ctx.region) ? [[VIEWS, await viewsOf(run).count(run.ctx)]] : []),
  remove: (run) =>
    take(run, views.count, async () => {
      if (viewsOf(run).ready(run.ctx.region)) await viewsOf(run).deleteAll(run.ctx);
    }),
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
      for (const id of all) {
        await remove(id, io);
        // Google has it in hand from here, however long that takes, so it counts for this run.
        run.gone(place, 1);
      }
      for (let look = 1; all.length && (await listed(run, io)).length; look++) {
        if (look === LOOKS) throw new SomeLeftError("google_still_deleting", `Google hasn't finished deleting ${what}. Give it a few minutes.`);
        await sleepOf(run)(LOOK_WAIT_MS);
      }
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

const whose = (run: DeleteRun): BrandOfAccounts => run.brand ?? { id: run.ctx.tenantId };

/** Reads only. */
export async function peopleOf(run: DeleteRun): Promise<PeopleLeaving> {
  const { tenantId } = run.ctx;
  const own = await accountsOfBrand(whose(run));
  const homes = await inTens(own, (uid) => nextHome(uid, tenantId));
  const members = await forTenant(run.ctx).members.find();
  const going = new Set(own.filter((_, i) => !homes[i]));
  const its = new Set((await organisationsOfBrand(tenantId)).own);
  const owned = (await inTens([...going], (uid) => organisationsOwnedBy(uid))).flat();
  const ownerless = new Set(owned.filter((o) => !its.has(o.id) && o.ownerIds.every((uid) => going.has(uid))).map((o) => o.id));
  return { deleted: going.size, moved: own.length - going.size, leaving: members.filter((m) => !own.includes(m.userId)).length, ownerless: [...ownerless].sort() };
}

const MEMBERS = "control:tenant_users";
/** The audit log's name for sign-in accounts. */
export const ACCOUNTS = "firebase_auth:accounts";
const signIns: Step = {
  what: "its people's accounts",
  count: async (run) => [[MEMBERS, await run.rows.count(rowsPlace(MEMBERS))]],
  async remove(run) {
    const { tenantId } = run.ctx;
    // Where each one goes is read just before, so a brand they joined a moment ago keeps them.
    for (const uid of await accountsOfBrand(whose(run))) {
      if ((await rehomeAccount(uid, whose(run), await nextHome(uid, tenantId))) === "deleted") run.gone(ACCOUNTS, 1);
    }
    await run.rows.deleteAll(rowsPlace(MEMBERS), (n) => run.gone(MEMBERS, n));
  },
};

const keys: Step = {
  what: "its Work keys",
  async count(run) {
    const its = await countBrandKeys(run.ctx.tenantId);
    return [["control:work_keys", its.keys], ["control:oauth_tokens", its.tokens]];
  },
  remove: (run) => take(run, keys.count, () => eraseBrandKeys(run.ctx.tenantId)),
};

const HISTORY = { ontologyEvents: "regional:ontology_events", agentActions: "regional:agent_actions" } as const;
const history: Step = {
  what: "its history",
  count: (run) => inTens(placesThat("history"), async (place) => [place, await run.rows.count(rowsPlace(place))]),
  remove: (run) => eraseBrandHistory(run.ctx, (from, n) => run.gone(HISTORY[from], n)),
};

// --- What it connected, and its organisation ------------------------------------------------------

/** How a purge runs from here. */
const purgeWith = (run: DeleteRun) => ({ apply: true, by: run.by, transport: run.stores.transport, appToken: run.stores.appToken });

/** A purge says so when it couldn't look for Google addresses. Only a copy that has none may be passed over. */
const addressesUnread = (report: { shareSkipped: string | null }) => report.shareSkipped !== null && isShareAccessConfigured();

/** The audit log's name for the Google addresses made for connections. */
export const ADDRESSES = "iam:service_accounts";

/**
 * The Google addresses made for what it connected (`brand`), and for what the organisations that go with
 * it did (`organisation`), by the tags they carry at Google. No record is asked, so this finds one that
 * was never saved with its connection, and whatever is there once the records have gone.
 */
async function addressesIn(project: string, run: DeleteRun, whose?: "brand" | "organisation"): Promise<ShareAccount[]> {
  const listed = await listShareAccounts(project, run.stores);
  if (!listed.ok || !listed.complete) {
    throw new SomeLeftError("addresses_unread", `Google didn't list all the service accounts in ${project}, the project in CONNECTORS_IDENTITIES_PROJECT${listed.ok ? "" : ` (${listed.code})`}. Whoever runs this has to be able to list and delete them.`);
  }
  const [copy, brand] = [copyTag(), brandTag(run.ctx.tenantId)];
  const its = new Set((await organisationsOfBrand(run.ctx.tenantId)).own.map(orgTag));
  return listed.accounts.filter(
    ({ owner, orgOwner }) => (whose !== "organisation" && owner?.brand === brand && owner.copy === copy) || (whose !== "brand" && orgOwner && its.has(orgOwner.org) && orgOwner.copy === copy),
  );
}

async function countAddresses(run: DeleteRun, whose?: "brand" | "organisation"): Promise<Found[]> {
  const project = identitiesProject();
  return project ? [[ADDRESSES, (await addressesIn(project, run, whose)).length]] : [];
}

/** Ending a connection deletes its own address (below), so this takes the ones no connection has. */
const addresses: Step = {
  what: "the Google addresses made for what it connected",
  count: (run) => countAddresses(run),
  async remove(run) {
    const project = identitiesProject();
    if (!project) return;
    for (const { email, uniqueId } of await addressesIn(project, run)) {
      const went = await deleteShareAccount(project, uniqueId, run.stores);
      if (!went.ok) throw new SomeLeftError("addresses_left", `Google didn't delete ${email} (${went.code}).`);
      run.gone(ADDRESSES, 1);
    }
  },
};

/** What a purge of its connections deletes itself. What is left in these goes with its other records. */
const PURGED = ["regional:data_connection_activity", "regional:metric_snapshots", "regional:data_signals"] as const;

/** End what it connected while its keys are still here, and delete the Google addresses made for it. */
const connections: Step = {
  what: "what it connected",
  // Its rows and its addresses are counted with all the others.
  count: nothing,
  remove: (run) =>
    take(run, async () => [...(await inTens(PURGED, async (place): Promise<Found> => [place, await run.rows.count(rowsPlace(place))])), ...(await countAddresses(run, "brand"))], async () => {
      const report = await purgeConnections(run.ctx, { ...purgeWith(run), partsMustEnd: true }).catch((err: unknown) => {
        if ((err as Error | null)?.message !== "part_still_listed") throw err;
        throw new SomeLeftError("part_still_listed", "An organisation that gave it part of a connection still lists that part. Run this again once that organisation's region answers.");
      });
      if (addressesUnread(report) || report.removed.some((x) => x.addressDeleted === false) || report.orphans.some((x) => x.deleted === false)) {
        throw new SomeLeftError("connections_left", `Not all of it could be ended:\n${purgeLines(report).join("\n")}`);
      }
    }),
};

/** What is wrong with an organisation that would go with the brand, in words for whoever can put it right. */
export function tangledWords({ organisationId, others, reads }: BrandOrganisations["tangled"][number]): string {
  // Never move-brand.ts --to new here: what a brand that is moved like that has in this one would stay, and go.
  const byHand = `Put that record right first, by hand: organisations/${organisationId} of the control database, with every brand that is in it in brandIds.`;
  if (!others.length) return `The record of its organisation, ${organisationId}, has no list of brands that can be read, so this can't tell who else is in it. ${byHand}`;
  const one = others.length === 1;
  const byTheirs = `${others.join(", ")} ${one ? "is in it by its own record" : "are in it by their own records"}`;
  if (!reads) return `Its organisation, ${organisationId}, has no record that can be read, and ${byTheirs}, so what is theirs would go too. ${byHand}`;
  return `Its organisation, ${organisationId}, isn't in order: ${byTheirs}, and not on its list, so what is theirs would go too. Put ${one ? "it" : "each"} back on the list first, with scripts/move-brand.ts --tenant ${others[0]} --to ${organisationId}.`;
}

/** Its organisations, once it is certain which are its alone. */
async function organisationsOf(run: DeleteRun): Promise<BrandOrganisations> {
  const its = await organisationsOfBrand(run.ctx.tenantId);
  if (its.tangled.length) throw new SomeLeftError("organisation_tangled", its.tangled.map(tangledWords).join("\n"));
  return its;
}

/** Work of somebody else's in an organisation of its own, as a brand that moved out leaves some when its move stops part way. */
export interface LeftBehind {
  organisationId: string;
  /** Whose it is. Null when it is about a whole business task that is in another organisation now. */
  brand: Tenant | null;
  /** The organisation it belongs in now. Null when its brand has none to take it to. */
  to: string | null;
  n: number;
}

/** Reads only. What a brand that was deleted left there is nobody's, and goes. */
export async function leftBehindByOthers(run: DeleteRun, own: readonly string[]): Promise<LeftBehind[]> {
  const found: LeftBehind[] = [];
  for (const organisationId of own) {
    const { brands, organisations } = await whoseWorkIn(organisationId, run.stores);
    for (const [id, n] of brands) {
      const brand = id === run.ctx.tenantId ? null : await getTenantById(id);
      if (brand) found.push({ organisationId, brand, to: await brandWorkHome(brand), n });
    }
    for (const [to, n] of organisations) if (!own.includes(to)) found.push({ organisationId, brand: null, to, n });
  }
  return found;
}

/** What another brand left that has nowhere to go, in words for whoever can give it somewhere. */
export const homelessWords = ({ organisationId, brand, to }: LeftBehind): string[] =>
  brand && !to ? [`${brand.id} left some of its Work in ${organisationId}, and has no organisation to take it to. Give it one first, with scripts/move-brand.ts --tenant ${brand.id} --to new --plan <plan>.`] : [];

/**
 * The repos only it had in an organisation it leaves: what was learned there of how they ship is its
 * own. A brand's repos are the ones it connected and the ones its tasks have pull requests in, which
 * for this brand are all in `home` by now.
 */
async function onlyItsRepos(run: DeleteRun, organisationId: string, home: string): Promise<ShipRepo[]> {
  const { tenantId, region } = run.ctx;
  const connected = (brand: Tenant | null) => (brand ? brandOf(brand).repos.map(({ provider, fullPath }) => ({ provider, repo: fullPath })) : []);
  const others = (await organisationMembership(organisationId)).brandIds.filter((id) => id !== tenantId);
  const its = new Map([...connected(run.brand), ...(await reposOfWork(home, region, run.stores))].map((repo) => [shipRepoKey(repo), repo]));
  const theirs = [...(await inTens(others, async (id) => connected(await getTenantById(id)))).flat(), ...(await reposOfWork(organisationId, region, run.stores))];
  for (const repo of theirs) its.delete(shipRepoKey(repo));
  return [...its.values()];
}

/** Keep everybody else out of the ones that go with it, from before anything is put there or goes. */
async function closeOwn(run: DeleteRun, own: readonly string[]): Promise<void> {
  for (const id of own) {
    if (!(await closeOrganisation(id, run.ctx.tenantId))) throw new SomeLeftError("organisation_joined", `Another brand joined ${id} just now. Run this again, and that one is left first.`);
  }
}

/**
 * Take its Work out of every organisation that stays, the one it shares and any it was in before, to
 * one of its own: what its people put on the team's list for this brand goes with it, and the other
 * brands keep theirs. Only then does it leave the one it shares. While it is there Work hides what is
 * for it, as it is stopped, so the people it leaves behind are never shown any of it.
 */
async function leaveOthers(run: DeleteRun, { own, shared, left }: BrandOrganisations): Promise<void> {
  const { tenantId, region } = run.ctx;
  const staying = [...left, ...(shared ? [shared] : [])];
  if (!staying.length) return;
  const home = own[0] ?? (await makeOrganisationToLeaveFor(tenantId, run.actor));
  for (const from of [...own, ...staying]) await repointBrandWork({ tenantId, region }, from, home, run.actor, run.stores);
  for (const from of staying) {
    const [tasks, all] = [await countBrandWork({ tenantId, region }, from, run.stores), (await whoseWorkIn(from, run.stores)).brands.get(tenantId)];
    if (tasks) throw new SomeLeftError("tasks_unread", `${tasks} of its tasks couldn't be taken out of ${from}: this copy of the code can't read them. Run this from the version the copy itself runs.`);
    if (all) throw new SomeLeftError("work_left", `Some of its Work came into ${from} just now. Run this again to take it along.`);
    for (const repo of await onlyItsRepos(run, from, home)) run.gone("regional:work_ship_paths", await forgetWorkShipPaths(region, from, [repo]));
  }
  if (shared) await moveBrandToNewOrganisation(tenantId, { plan: "free", actor: run.actor, takeUp: home, toDelete: true });
  for (const from of staying) await forgetBrandIn(from, tenantId);
}

/** Take what others left in the ones that go with it to where that belongs now. */
async function giveBack(run: DeleteRun, own: readonly string[]): Promise<void> {
  const theirs = await leftBehindByOthers(run, own);
  const homeless = theirs.flatMap(homelessWords);
  if (homeless.length) throw new SomeLeftError("others_work_left", homeless.join("\n"));
  for (const id of own) await sendAfterTasks(id, run.stores);
  for (const { organisationId, brand, to } of theirs) if (brand && to) await repointBrandWork({ tenantId: brand.id, region: brand.region }, organisationId, to, run.actor, run.stores);
  const still = new Set((await leftBehindByOthers(run, own)).map(({ brand, to }) => brand?.id ?? to));
  if (still.size) throw new SomeLeftError("others_work_left", `Work of ${[...still].join(", ")} is still in its organisation, and couldn't be taken to where it belongs. This copy of the code may not be able to read it: run this from the version the copy itself runs.`);
}

/**
 * Take the brand out of every organisation that stays, and what is anybody else's out of the ones that
 * go with it, which nobody can join any more. Answers which those are.
 */
async function partWays(run: DeleteRun): Promise<string[]> {
  const its = await organisationsOf(run);
  await closeOwn(run, its.own);
  await leaveOthers(run, its);
  await giveBack(run, its.own);
  return its.own;
}

const leave: Step = {
  what: "its place in any organisation it shares",
  count: nothing,
  remove: async (run) => void (await partWays(run)),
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
    // All of it once more. The last other brand in the first one it had may have left that since, and a
    // move of this one that was still going may have put its Work in another.
    const own = await partWays(run);
    await take(run, async () => [...(await organisation.count(run)), ...(await countAddresses(run, "organisation"))], async () => {
      for (const id of own) {
        const report = await purgeOrganisations(id, purgeWith(run));
        if (addressesUnread(report) || report.removed.some((x) => x.partsLeft || x.addressDeleted === false) || report.orphans.some((x) => x.deleted === false)) {
          throw new SomeLeftError("organisation_connections_left", `Not all its organisation connected could be ended:\n${organisationPurgeLines(report).join("\n")}`);
        }
        await clearOrganisation(id, run.actor, run.stores);
        for (const place of ORGANISATION_ROWS) await organisationRows(id).deleteAll(rowsPlace(place).collection);
      }
    });
    await eraseOrganisationTraces(run.ctx.tenantId, own, () => run.gone("control:loop_lane", 1));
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
    const went = await removeBrandRecord(run.ctx.tenantId, { own, actor: run.actor });
    if (went === "another") throw new SomeLeftError("organisation_emptied", "The last other brand in an organisation it was in left just now, so that one is its own too. Run this again to take it along.");
    if (went === "removed") run.gone(RECORD, 1);
  },
};

/** What goes that is in no database of ours, so the data map has no name for it. */
export const OUTSIDE: Readonly<Record<string, string>> = { [ACCOUNTS]: "Sign-in account", [ADDRESSES]: "Google address for a connection" };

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
  addresses,
  domains,
  record,
} satisfies Record<DeleteStep | "under" | "rows" | "files" | "connections" | "leave" | "addresses" | "domains", Step>;

export type StepName = keyof typeof STEPS;

/**
 * What to look through once more when the record has gone: all that is found by its id, or its organisation's, alone.
 * Something could have arrived meanwhile, such as a bounce, or an earlier run was told wrongly that the
 * copy doesn't have one of these places.
 */
export const LAST_LOOK: readonly StepName[] = ["live_pages", "under", "rows", "files", "search", "built_pages", "views", "memories", "chats", "keys", "history", "sign_ins", "addresses"];
