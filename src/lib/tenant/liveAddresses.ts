import { PREVIEW_NAME_PREFIX, siteAddressOf } from "@/lib/types/siteAddress";
import type { BuiltPage } from "@/lib/types/builtPage";
import { liveIdsOf, livePageStoreOf, previewNamesOf, randomName, type LiveHost, type LivePageStores } from "./livePageStore";
import { getPageTakedown } from "./pageTakedowns";
import { getTenantById, isStoppedBrand } from "./registry";
import { forTenant } from "./repository";
import { siteAddressNamesOf } from "./siteAddresses";
import type { FirestoreLike, TenantContext } from "./types";

/**
 * Keeps what is live at a brand's address in step with its records (Work task 28,
 * SITES_HOSTING_ENABLED). The records say what is live; the address's host file is built from them,
 * whole, after every change to them: a publish, a restore, taking a page offline, a take down by the
 * people who run the copy, a new name, an idea deleted. The pages server rereads host files every 30
 * seconds, so a change shows within a minute.
 *
 * The host file is read before the records, and written only over the one read. So of two changes at
 * once, the one that read older records can't write last: it finds the file changed and starts again.
 * That is why it is written even when it says the right thing already: a publish may have read the
 * records before a take down and be about to write, and only a write stops it.
 */

type Who = Pick<TenantContext, "tenantId" | "region">;

export interface LiveDeps extends LivePageStores {
  /** The brand's regional database (tests). */
  db?: FirestoreLike;
  /** The control plane database (tests). */
  controlDb?: FirestoreLike;
}

const TRIES = 8;

export const contextOf = (who: Who): TenantContext => ({ tenantId: who.tenantId, region: who.region, source: "system" });
export const previewName = (id: string): string => `${PREVIEW_NAME_PREFIX}${id}`;

/** What should be live at one of the brand's names now, or null when the name isn't the brand's. */
async function hostNow(who: Who, name: string, deps: LiveDeps): Promise<LiveHost | null> {
  const brand = await getTenantById(who.tenantId, deps.controlDb);
  const address = siteAddressOf(brand);
  if (!brand || !address) return null;
  if (name !== address.name) return address.old.includes(name) ? { v: 1, tenant: who.tenantId, movedTo: address.name, pages: {} } : null;
  const pages: LiveHost["pages"] = {};
  // A brand that was suspended has nothing live.
  if (brand.status !== "suspended") {
    const live = await forTenant(contextOf(who), deps.db).builtPages.findFields(["live"], { where: [["isLive", "==", true]] });
    const down = await Promise.all(live.map((p) => getPageTakedown(who.tenantId, p.id, deps.controlDb)));
    live.forEach((p, i) => {
      if (p.live && !down[i]) pages[p.id] = { live: p.live.liveId };
    });
  }
  return { v: 1, tenant: who.tenantId, pages: Object.fromEntries(Object.entries(pages).sort(([a], [b]) => (a < b ? -1 : 1))) };
}

/** Write one name's host file from the records. Whether it said something else before. */
async function rebuildName(who: Who, name: string, deps: LiveDeps): Promise<boolean> {
  const store = livePageStoreOf(deps);
  for (let i = 0; i < TRIES; i++) {
    const read = await store.readHost(name);
    const host = await hostNow(who, name, deps);
    // Never written over another brand's: a name belongs to one brand for good, so this can't be.
    if (!host || (read.host && read.host.tenant !== who.tenantId)) return false;
    if (await store.writeHost(name, host, read.generation)) return JSON.stringify(read.host) !== JSON.stringify(host);
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 60 * (i + 1)));
  }
  throw new Error("address_busy");
}

/**
 * Make the brand's address, and the names it had before, say what its records say. How many changed;
 * none when nothing differed or the brand has no address. Throws when it couldn't be done: whoever
 * asked is told, and the daily pass tries again.
 */
export async function rebuildAddress(who: Who, deps: LiveDeps = {}): Promise<number> {
  const address = siteAddressOf(await getTenantById(who.tenantId, deps.controlDb));
  if (!address) return 0;
  let changed = 0;
  for (const name of [address.name, ...address.old]) if (await rebuildName(who, name, deps)) changed += 1;
  return changed;
}

/** Whether a page has anything public, or a change that didn't finish. */
const hasPublic = (page: Pick<BuiltPage, "live" | "preview" | "behind">): boolean => Boolean(page.live || page.preview || page.behind);

/**
 * Take what an idea has public away for good: its page off the brand's address, its preview, and the
 * copies of their files, in that order, so nothing points at files that are gone. The record keeps
 * its draft and versions. Throws when any of it couldn't be done, with the record still saying what
 * is left; doing it again finishes it. False when there was nothing public. With `unfinished`, only
 * what an earlier one left: a page that is live, published since, stays.
 */
export async function clearLivePage(who: Who, campaignId: string, deps: LiveDeps = {}, o: { unfinished?: boolean } = {}): Promise<boolean> {
  const store = livePageStoreOf(deps);
  const pages = forTenant(contextOf(who), deps.db).builtPages;
  const change = randomName();
  // Read inside the write, so a page published a moment ago is cleared too.
  const page = await pages.claim(campaignId, (current) => {
    if (!hasPublic(current) || (o.unfinished && current.isLive)) return null;
    if (!store.ready()) throw new Error("live_page_storage_not_set");
    return { isLive: false, behind: change };
  });
  if (!page) return false;
  await rebuildAddress(who, deps);
  if (page.preview) await store.removeHost(previewName(page.preview.id));
  for (const id of [page.live?.liveId, page.preview?.liveId]) if (id) await store.removeFiles(id);
  const closed = new Set([...(await clearPreviewsOf(who, campaignId, deps)), ...(page.preview ? [previewName(page.preview.id)] : [])]);
  await pages.claim(campaignId, (current) => {
    const left: Partial<BuiltPage> = {
      ...(current.behind === change ? { behind: null } : {}),
      // Something published or previewed in the meantime stays.
      ...(current.live && !current.isLive && current.live.liveId === page.live?.liveId ? { live: null } : {}),
      ...(current.preview && closed.has(previewName(current.preview.id)) ? { preview: null } : {}),
    };
    // Nothing left to say, as when two of these end together: an empty write is refused.
    return Object.keys(left).length ? left : null;
  });
  return true;
}

/**
 * Close an idea's preview, when it is still the one named: its address first, then its files. False
 * when it has another or none. Throws when it couldn't be done, with the record still naming it.
 */
export async function clearPreview(who: Who, campaignId: string, previewId: string, deps: LiveDeps = {}): Promise<boolean> {
  const store = livePageStoreOf(deps);
  const pages = forTenant(contextOf(who), deps.db).builtPages;
  const preview = (await pages.getById(campaignId))?.preview;
  if (preview?.id !== previewId) return false;
  await store.removeHost(previewName(previewId));
  await store.removeFiles(preview.liveId);
  return Boolean(await pages.claim(campaignId, (current) => (current.preview?.id === previewId ? { preview: null } : null)));
}

/** An idea's previews as they are in storage, whatever its record names: one that couldn't be closed when a newer took its place is still open. */
export async function previewsOf(who: Who, campaignId: string, deps: LiveDeps = {}): Promise<Array<{ name: string; liveId: string; expiresAt: string }>> {
  const store = livePageStoreOf(deps);
  if (!store.ready()) return [];
  const found = [];
  for (const name of await store.listHosts(previewNamesOf(who.tenantId))) {
    const { host } = await store.readHost(name);
    const page = host && host.tenant === who.tenantId && Object.hasOwn(host.pages, campaignId) ? host.pages[campaignId] : null;
    if (page) found.push({ name, liveId: page.live, expiresAt: host?.expiresAt ?? "" });
  }
  return found;
}

/** Close every preview of an idea that storage holds, and say which. The record isn't touched. Throws when it couldn't be done. */
export async function clearPreviewsOf(who: Who, campaignId: string, deps: LiveDeps = {}): Promise<string[]> {
  const store = livePageStoreOf(deps);
  const open = await previewsOf(who, campaignId, deps);
  for (const p of open) {
    await store.removeHost(p.name);
    await store.removeFiles(p.liveId);
  }
  return open.map((p) => p.name);
}

/** Files nothing points at are kept this long: a publish on its way has put them and not yet said so. */
const LEFT_OVER_MS = 2 * 24 * 60 * 60_000;

export interface AddressUpkeep {
  /** Host files that said something other than the records. */
  rebuilt: number;
  /** Changes and previews that were finished or closed. */
  finished: number;
  /** Copies of files, and previews' addresses, that nothing named. */
  cleared: number;
}

/**
 * What the daily pass does for one brand: finish what a failed publish or take down left, close
 * previews past their day and of a page taken down, build the address from the records again, and clear what nothing names.
 * A stopped brand has nothing public, so every preview it has closes too (Work task 81). Stop a brand
 * does this at once, and the next pass finishes it when that failed.
 * Everything is found by the brand's own records and ids, so another brand's is never touched.
 */
export async function keepAddress(who: Who, nowMs: number, deps: LiveDeps = {}): Promise<AddressUpkeep> {
  const store = livePageStoreOf(deps);
  const pages = forTenant(contextOf(who), deps.db).builtPages;
  // Listed before the records are read, so what is put meanwhile isn't taken for left over.
  const [copies, previews] = await Promise.all([store.listFiles(liveIdsOf(who.tenantId)), store.listHosts(previewNamesOf(who.tenantId))]);
  const stopped = isStoppedBrand((await getTenantById(who.tenantId, deps.controlDb)) ?? {});
  const done: AddressUpkeep = { rebuilt: 0, finished: 0, cleared: 0 };
  const all = () => pages.findFields(["live", "isLive", "behind", "preview"], {});
  // What this pass took away itself, so it isn't counted twice.
  const gone = new Set<string>();
  for (const p of await all()) {
    const unfinished = !p.isLive && Boolean(p.live || p.behind);
    // Past its day, or its page was taken down or its brand stopped, and it couldn't be closed then.
    const over = p.preview && (stopped || Date.parse(p.preview.expiresAt) <= nowMs || (await getPageTakedown(who.tenantId, p.id, deps.controlDb))) ? p.preview : null;
    if (!(unfinished ? await clearLivePage(who, p.id, deps, { unfinished: true }) : over && (await clearPreview(who, p.id, over.id, deps)))) continue;
    done.finished += 1;
    for (const x of [p.preview?.liveId, p.preview && previewName(p.preview.id), unfinished ? p.live?.liveId : null]) if (x) gone.add(x);
  }
  const behind = (await all()).filter((p) => p.behind);
  done.rebuilt = await rebuildAddress(who, deps);
  for (const p of behind) done.finished += (await pages.claim(p.id, (current) => (current.behind === p.behind ? { behind: null } : null))) ? 1 : 0;

  const now = await all();
  const used = new Set(now.flatMap((p) => [p.live?.liveId, p.preview?.liveId]));
  const open = new Set(now.flatMap((p) => (p.preview ? [previewName(p.preview.id)] : [])));
  for (const name of previews.filter((n) => !open.has(n) && !gone.has(n))) {
    await store.removeHost(name);
    done.cleared += 1;
  }
  // While a change made since is on its way, the address may still name the files it takes the place
  // of: they wait for the next pass.
  const settled = !now.some((p) => p.behind);
  for (const c of copies.filter((f) => settled && !used.has(f.liveId) && !gone.has(f.liveId) && nowMs - f.at >= LEFT_OVER_MS)) {
    await store.removeFiles(c.liveId);
    done.cleared += 1;
  }
  return done;
}

/** Whether anything of a brand's is public at its own address or in a preview, by its records. */
export async function hasLivePages(who: Who, deps: LiveDeps = {}): Promise<boolean> {
  return (await forTenant(contextOf(who), deps.db).builtPages.findFields(["live", "preview", "behind"], {})).some(hasPublic);
}

/**
 * Everything the pages server holds for a brand, for Delete a brand (src/lib/brands/delete.ts): what
 * its addresses say, its previews, and every copy of its pages' files. Found by the brand's id and
 * the names it ever had, never by its records, so what a failed publish left goes too, and it can be
 * asked again once the brand's record is gone.
 */
export async function livePagesOf(tenantId: string, deps: LiveDeps = {}): Promise<{ count: number; deleteAll(): Promise<void> }> {
  const store = livePageStoreOf(deps);
  const [names, previews, copies] = await Promise.all([siteAddressNamesOf(tenantId, deps.controlDb), store.listHosts(previewNamesOf(tenantId)), store.listFiles(liveIdsOf(tenantId))]);
  const hosts = [...previews];
  for (const name of names) {
    const { host, generation } = await store.readHost(name);
    // One that can't be read is still at a name only this brand ever had.
    if (generation !== "0" && (!host || host.tenant === tenantId)) hosts.push(name);
  }
  return {
    count: hosts.length + copies.length,
    // What points at files first, so nothing is served half there.
    async deleteAll() {
      for (const name of hosts) await store.removeHost(name);
      for (const { liveId } of copies) await store.removeFiles(liveId);
    },
  };
}
