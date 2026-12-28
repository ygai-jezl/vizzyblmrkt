import {
  builtPageStoreOf,
  clearLivePage,
  forTenant,
  getPageTakedown,
  getTenantById,
  livePageStoreOf,
  newLiveId,
  randomName,
  rebuildAddress,
  type LiveDeps,
  type LiveFile,
  type TenantContext,
} from "@/lib/tenant";
import { setIdea } from "@/lib/ideas/service";
import { BUILT_PAGE_LIMITS, type BuiltPage, type BuiltPageVersion } from "@/lib/types/builtPage";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { siteAddressOf } from "@/lib/types/siteAddress";
import type { ServiceResult } from "../pages/service";
import { tenantMayHost } from "./access";
import { checkPage, dropZip, getBuiltPage, ideaGone, ownerOf, type BuiltDeps, type Checked } from "./drafts";
import { builtPageUrl, pagesHost } from "./hosts";
import { takeRoom } from "./room";
import { indexBuiltPage, forgetBuiltPage } from "./search";
import { extensionOf, PAGE_FILE_TYPES, unpackPage } from "./unpack";

/**
 * Publish a page someone built in their editor, and undo it (Work task 28, SITES_HOSTING_ENABLED):
 * the draft goes live as the next version, an earlier version comes back as a new one, and the page
 * is taken offline. Only the brand's admins do these, from the card (./admin.ts).
 *
 * A version's files never change: they are the draft's own zip, kept while a version uses it. Going
 * live is one write to the record, checked against what the person saw, so of two people publishing
 * at once one goes live and the other is told. A copy of the files is put where the pages server
 * reads them before that write, and the brand's address is built from the records after it
 * (src/lib/tenant/liveAddresses.ts). When that last part can't be done, the record says it is behind,
 * the person is told, and Try again or the daily pass finishes it.
 */

export interface PublishDeps extends BuiltDeps, LiveDeps {
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** Runs the checks on a page (tests pass their own). */
  check?: typeof checkPage;
}

/** What a publish, a restore or a take offline did. */
export interface WentLive {
  page: BuiltPage;
  /** The version that is live now, or null when none is. */
  number: number | null;
  /** The address hasn't caught up yet: what visitors see may still be the page before. */
  behind: boolean;
  /** An exploring idea moved to Testing as it went live. */
  movedToTesting: boolean;
}

const ok = <T>(value: T): ServiceResult<T> => ({ ok: true, value });
const fail = (status: number, error: string, detail?: unknown): ServiceResult<never> => ({ ok: false, status, error, ...(detail === undefined ? {} : { detail }) });
const words = (err: unknown) => (err instanceof Error ? err.message.slice(0, 200) : "error");

/** The live version's number, or 0 when none is live. */
export const liveNumber = (page: Pick<BuiltPage, "live" | "isLive"> | null): number => (page?.isLive ? (page.live?.number ?? 0) : 0);
export const versionsOf = (page: Pick<BuiltPage, "versions"> | null): BuiltPageVersion[] => page?.versions ?? [];

/** Whether this copy has somewhere to publish pages to. */
export function canPublishHere(deps: LiveDeps = {}): boolean {
  return pagesHost() !== "" && livePageStoreOf(deps).ready();
}

/** Where an idea's page is live at its brand's address, or null when it isn't. */
export async function livePageUrl(ctx: TenantContext, brand: Pick<Tenant, "siteAddress"> | null, campaignId: string, deps: Pick<PublishDeps, "db"> = {}): Promise<string | null> {
  const address = siteAddressOf(brand);
  if (!address || !(await getBuiltPage(ctx, campaignId, deps))?.isLive) return null;
  return builtPageUrl(address.name, campaignId);
}

type Ready = { campaign: Campaign; brand: Tenant; page: BuiltPage };

/** What every way of going live needs: the idea, a brand that may host, somewhere to publish, and no take down. */
export async function readyToOpen(ctx: TenantContext, campaignId: string, deps: PublishDeps): Promise<ServiceResult<Ready>> {
  const campaign = await forTenant(ctx, deps.db).campaigns.getById(campaignId);
  if (!campaign) return fail(404, "not_found");
  if (campaign.linkOnly) return fail(409, "link_only");
  const brand = await (deps.loadTenant ?? ((id) => getTenantById(id, deps.controlDb)))(ctx.tenantId);
  if (!brand || !tenantMayHost(brand)) return fail(403, "not_allowed");
  if (!canPublishHere(deps)) return fail(503, "no_hosting");
  // A page taken down after a report stays down until the people who run the copy restore it.
  if (await getPageTakedown(ctx.tenantId, campaignId, deps.controlDb)) return fail(409, "taken_down");
  const page = await getBuiltPage(ctx, campaignId, deps);
  if (!page) return fail(404, "no_draft");
  return ok({ campaign, brand, page });
}

/** A zip's files with the checks on them as they are now, or why they can't go anywhere. */
export async function openForLive(ctx: TenantContext, brand: Tenant, campaignId: string, zip: string, origin: string, deps: PublishDeps): Promise<ServiceResult<{ files: Map<string, Uint8Array>; checked: Checked }>> {
  const packed = await builtPageStoreOf(deps).read(ownerOf(ctx, campaignId), zip);
  const opened = packed ? await unpackPage(packed) : null;
  if (!opened?.ok) {
    // An editor that saved meanwhile took this draft's place, and its files away.
    const after = await getBuiltPage(ctx, campaignId, deps);
    return fail(409, after?.draft?.id === zip || versionsOf(after).some((v) => v.zip === zip) ? "files_gone" : "draft_changed");
  }
  const checked = await (deps.check ?? checkPage)(ctx, brand, campaignId, opened.page.files, origin, deps);
  return ok({ files: opened.page.files, checked });
}

/** The files as the pages server gives them out. */
export function liveFiles(files: ReadonlyMap<string, Uint8Array>): Map<string, LiveFile> {
  return new Map([...files].map(([path, data]) => [path, { data, type: PAGE_FILE_TYPES[extensionOf(path)] ?? "application/octet-stream" }]));
}

/** Put a copy of a page's files where the pages server reads them. A copy that didn't arrive whole is taken away again. */
export async function putLive(ctx: Pick<TenantContext, "tenantId">, files: ReadonlyMap<string, Uint8Array>, deps: LiveDeps): Promise<string> {
  const liveId = newLiveId(ctx.tenantId);
  try {
    await livePageStoreOf(deps).putFiles(liveId, liveFiles(files));
  } catch (err) {
    await dropLive(liveId, deps);
    throw err;
  }
  return liveId;
}

export async function dropLive(liveId: string, deps: LiveDeps): Promise<void> {
  try {
    await livePageStoreOf(deps).removeFiles(liveId);
  } catch (err) {
    // Nothing points at them, and the daily pass clears them.
    console.warn(JSON.stringify({ severity: "WARNING", message: "[live_pages] a copy wasn't deleted", liveId, error: words(err) }));
  }
}

/**
 * Publish the draft the person saw (`draft`, its id), over the live version they saw (`expectVersion`,
 * 0 for none). 409 draft_changed or publish_conflict when either changed since; 422 checks_failed,
 * with the checks, when one stops it.
 */
export async function publishBuiltPage(ctx: TenantContext, campaignId: string, o: { draft: string; expectVersion: number; origin: string }, deps: PublishDeps = {}): Promise<ServiceResult<WentLive>> {
  const ready = await readyToOpen(ctx, campaignId, deps);
  if (!ready.ok) return ready;
  const { draft } = ready.value.page;
  if (!draft) return fail(404, "no_draft");
  if (draft.id !== o.draft) return fail(409, "draft_changed");
  return goLive(ctx, ready.value, { zip: draft.id, files: draft.files.length, bytes: draft.bytes, savedWith: draft.savedWith, savedByApp: draft.savedByApp }, null, o, deps);
}

/** Make an earlier version live again, as a new version with the same files. The draft stays as it is. */
export async function restoreBuiltPage(ctx: TenantContext, campaignId: string, o: { version: number; expectVersion: number; origin: string }, deps: PublishDeps = {}): Promise<ServiceResult<WentLive>> {
  const ready = await readyToOpen(ctx, campaignId, deps);
  if (!ready.ok) return ready;
  const version = versionsOf(ready.value.page).find((v) => v.number === o.version);
  if (!version) return fail(404, "version_not_found");
  if (version.number === liveNumber(ready.value.page)) return fail(409, "already_live");
  return goLive(ctx, ready.value, version, version.number, o, deps);
}

async function goLive(
  ctx: TenantContext,
  { campaign, brand, page }: Ready,
  from: Pick<BuiltPageVersion, "zip" | "files" | "bytes" | "savedWith" | "savedByApp">,
  restoredFrom: number | null,
  o: { expectVersion: number; origin: string },
  deps: PublishDeps,
): Promise<ServiceResult<WentLive>> {
  if (o.expectVersion !== liveNumber(page)) return fail(409, "publish_conflict");
  if (!siteAddressOf(brand)) return fail(409, "no_address");
  const giveBack = takeRoom(ctx.tenantId);
  if (!giveBack) return fail(503, "busy");
  let liveId: string;
  let checked: Checked;
  let files: Map<string, Uint8Array>;
  try {
    const opened = await openForLive(ctx, brand, campaign.id, from.zip, o.origin, deps);
    // An earlier version only goes as newer ones are published.
    if (!opened.ok) return restoredFrom !== null && opened.error === "draft_changed" ? fail(409, "publish_conflict") : opened;
    ({ checked, files } = opened.value);
    if (checked.checks.some((c) => c.result === "stops")) return fail(422, "checks_failed", checked.checks);
    liveId = await putLive(ctx, files, deps);
  } finally {
    giveBack();
  }

  const now = (deps.now?.() ?? new Date()).toISOString();
  const change = randomName();
  let refused: ServiceResult<never> | null = null;
  let dropped: string[] = [];
  let kept: BuiltPage | null = null;
  try {
    kept = await forTenant(ctx, deps.db).builtPages.claim(campaign.id, (current) => {
      const versions = versionsOf(current);
      // The database runs this again when the answer to its write was lost too. The version is there
      // then, so it went in: refusing it now would delete the files of the page that just went live.
      if (versions.some((v) => v.liveId === liveId)) return { updatedAt: now };
      // Someone else wrote first: all of it again, on the fresher record.
      refused = null;
      dropped = [];
      if (liveNumber(current) !== o.expectVersion) refused = fail(409, "publish_conflict");
      else if (restoredFrom === null && current.draft?.id !== from.zip) refused = fail(409, "draft_changed");
      else if (restoredFrom !== null && !versions.some((v) => v.number === restoredFrom)) refused = fail(404, "version_not_found");
      if (refused) return null;
      const number = (current.lastNumber ?? 0) + 1;
      const version: BuiltPageVersion = { number, zip: from.zip, files: from.files, bytes: from.bytes, title: checked.title, savedWith: from.savedWith, ...(from.savedByApp ? { savedByApp: from.savedByApp } : {}), publishedAt: now, publishedBy: ctx.userId ?? null, restoredFrom, liveId };
      const next = [version, ...versions].slice(0, BUILT_PAGE_LIMITS.versions);
      const used = new Set([current.draft?.id, ...next.map((v) => v.zip)]);
      dropped = [...new Set(versions.map((v) => v.zip))].filter((zip) => !used.has(zip));
      return {
        versions: next,
        lastNumber: number,
        live: { number, liveId, since: current.isLive ? (current.live?.since ?? now) : now },
        isLive: true,
        behind: change,
        ...(current.draft?.id === from.zip ? { draft: { ...current.draft, ...checked } } : {}),
        updatedAt: now,
      };
    });
  } catch (err) {
    // The write may have gone in with its answer lost, so the record is asked. While it can't be
    // read the copy stays: a live page with no files would be worse than files nothing points at.
    const after = await getBuiltPage(ctx, campaign.id, deps).catch(() => undefined);
    if (after?.live?.liveId !== liveId) {
      if (after !== undefined) await dropLive(liveId, deps);
      throw err;
    }
    kept = after;
  }
  if (!kept) {
    await dropLive(liveId, deps);
    return refused ?? fail(404, "not_found");
  }
  // The idea may have been deleted while this ran: then everything of it goes, and nothing is live.
  if (await ideaGone(ctx, campaign.id, deps)) {
    await dropLive(liveId, deps);
    return fail(404, "not_found");
  }
  const behind = !(await catchUp(ctx, campaign.id, change, deps));
  for (const zip of dropped) await dropZip(deps, ownerOf(ctx, campaign.id), zip);
  // Taken offline, or published over, before the address followed.
  const shown = await getBuiltPage(ctx, campaign.id, deps);
  if (!shown?.isLive || shown.live?.liveId !== liveId) return fail(409, "publish_conflict");
  // Taken down while it went live: it isn't there for anyone, and is once it's restored.
  if (await getPageTakedown(ctx.tenantId, campaign.id, deps.controlDb)) return fail(409, "taken_down");

  let movedToTesting = false;
  if (campaign.idea?.status === "exploring") {
    const moved = await setIdea(ctx, campaign.id, { status: "testing" }, { db: deps.db, nowIso: now }).catch((err) => {
      console.warn(JSON.stringify({ severity: "WARNING", message: "[built_pages] an idea wasn't moved to testing", tenantId: ctx.tenantId, campaignId: campaign.id, error: words(err) }));
      return null;
    });
    movedToTesting = Boolean(moved?.ok && moved.changed);
  }
  indexBuiltPage(ctx, campaign.id, shown.live.number, checked.title, files);
  return ok({ page: shown, number: shown.live.number, behind, movedToTesting });
}

/** Build the brand's address from its records, and say on the page's record that it caught up. False when it couldn't. */
async function catchUp(ctx: TenantContext, campaignId: string, change: string, deps: PublishDeps): Promise<boolean> {
  try {
    await rebuildAddress(ctx, deps);
    // A change made since has its own to catch up with.
    await forTenant(ctx, deps.db).builtPages.claim(campaignId, (current) => (current.behind === change ? { behind: null } : null));
    return true;
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[live_pages] an address is behind", tenantId: ctx.tenantId, campaignId, error: words(err) }));
    return false;
  }
}

/**
 * Take the page offline: off the address and its preview closed, with every version kept. It works
 * for a brand that may no longer host too, since what it has live is still its own to take away.
 * When it couldn't be finished, `behind` says so and visitors may still see the page.
 */
export async function takeBuiltPageOffline(ctx: TenantContext, campaignId: string, deps: PublishDeps = {}, o: { unfinished?: boolean } = {}): Promise<ServiceResult<WentLive>> {
  const page = await getBuiltPage(ctx, campaignId, deps);
  if (!page) return fail(404, "not_found");
  if (!page.live && !page.preview && !page.behind) return fail(409, "not_live");
  let behind = false;
  try {
    await clearLivePage(ctx, campaignId, deps, o);
  } catch (err) {
    behind = true;
    console.error(JSON.stringify({ severity: "ERROR", message: "[live_pages] a page wasn't taken offline", tenantId: ctx.tenantId, campaignId, error: words(err) }));
  }
  const now = (await getBuiltPage(ctx, campaignId, deps)) ?? page;
  if (!behind && !now.isLive) forgetBuiltPage(ctx, campaignId);
  return ok({ page: now, number: liveNumber(now) || null, behind, movedToTesting: false });
}

/** Finish a change the address didn't catch up with: what Try again does. */
export async function finishBuiltPage(ctx: TenantContext, campaignId: string, deps: PublishDeps = {}): Promise<ServiceResult<WentLive>> {
  const page = await getBuiltPage(ctx, campaignId, deps);
  if (!page) return fail(404, "not_found");
  if (!page.isLive && page.behind) return takeBuiltPageOffline(ctx, campaignId, deps, { unfinished: true });
  const behind = page.behind ? !(await catchUp(ctx, campaignId, page.behind, deps)) : false;
  return ok({ page: { ...page, behind: behind ? page.behind : null }, number: liveNumber(page) || null, behind, movedToTesting: false });
}
