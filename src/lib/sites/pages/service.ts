import { setIdea } from "@/lib/ideas/service";
import { resolveCampaignLocale } from "@/lib/i18n/locale";
import { forTenant, getPageTakedown, getTenantById, TenantIsolationError } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { sitePageVersionId, type PageCheck, type SitePage, type SitePageVersion } from "@/lib/types/sitePage";
import { firstDraft } from "../blocks/firstDraft";
import { indexPageAfterPublish } from "./search";
import type { PageDraft } from "../blocks/schema";

/**
 * An idea's page made from blocks (SITES_PUBLISH_ENABLED): make it from the idea's own words,
 * publish the draft as a numbered version that never changes, and restore an earlier one. Every
 * read and write goes through forTenant, so one brand never reaches another's page.
 */

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; detail?: unknown };

const ok = <T>(value: T): ServiceResult<T> => ({ ok: true, value });
const fail = (status: number, error: string, detail?: unknown): ServiceResult<never> => ({ ok: false, status, error, detail });

export interface PageDeps {
  db?: FirestoreLike;
  /** The control plane database, for take downs (tests). */
  controlDb?: FirestoreLike;
  nowMs?: number;
  /** The brand's record; read when not given. */
  tenant?: Tenant | null;
  /** The checks for a draft (src/lib/sites/pages/checks.ts); none when not given. */
  check?: (draft: PageDraft, campaign: Campaign, tenant: Tenant | null) => Promise<PageCheck[]>;
}

/** The most versions a page lists. */
export const VERSIONS_LISTED = 50;

const userOf = (ctx: TenantContext): string | null => ctx.userId ?? null;

async function loadCampaign(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<ServiceResult<Campaign>> {
  const campaign = await forTenant(ctx, db).campaigns.getById(campaignId);
  if (!campaign) return fail(404, "not_found");
  // A link only list keeps its address private, so it gets no page.
  if (campaign.linkOnly) return fail(409, "link_only");
  return ok(campaign);
}

async function tenantOf(ctx: TenantContext, deps: PageDeps): Promise<Tenant | null> {
  return deps.tenant !== undefined ? deps.tenant : getTenantById(ctx.tenantId);
}

async function checksFor(draft: PageDraft, campaign: Campaign, tenant: Tenant | null, deps: PageDeps): Promise<PageCheck[]> {
  return deps.check ? deps.check(draft, campaign, tenant) : [];
}

/** The idea's page, or null when it has none. */
export async function getSitePage(ctx: TenantContext, campaignId: string, deps: Pick<PageDeps, "db"> = {}): Promise<SitePage | null> {
  return forTenant(ctx, deps.db).sitePages.getById(campaignId);
}

/** One version of the idea's page, or null. */
export async function getSitePageVersion(ctx: TenantContext, campaignId: string, number: number, deps: Pick<PageDeps, "db"> = {}): Promise<SitePageVersion | null> {
  if (!Number.isInteger(number) || number < 1) return null;
  const version = await forTenant(ctx, deps.db).sitePageVersions.getById(sitePageVersionId(campaignId, number));
  return version && version.campaignId === campaignId ? version : null;
}

/** The idea's live version: what its address draws. Null before the first publish. */
export async function liveSitePageVersion(ctx: TenantContext, campaignId: string, deps: Pick<PageDeps, "db"> = {}): Promise<SitePageVersion | null> {
  const page = await getSitePage(ctx, campaignId, deps);
  if (!page?.liveVersion) return null;
  return getSitePageVersion(ctx, campaignId, page.liveVersion, deps);
}

/** A version as the Versions list shows it: no words, just when and by whom. */
export interface VersionLine {
  number: number;
  publishedAt: string;
  publishedBy: string | null;
  restoredFrom: number | null;
}

/** The page's versions, newest first, at most VERSIONS_LISTED. Sorted here, so no index is needed. */
export async function listSitePageVersions(ctx: TenantContext, campaignId: string, deps: Pick<PageDeps, "db"> = {}): Promise<VersionLine[]> {
  const rows = await forTenant(ctx, deps.db).sitePageVersions.find({ where: [["campaignId", "==", campaignId]] });
  return rows
    .sort((a, b) => b.number - a.number)
    .slice(0, VERSIONS_LISTED)
    .map((v) => ({ number: v.number, publishedAt: v.publishedAt, publishedBy: v.publishedBy ?? null, restoredFrom: v.restoredFrom ?? null }));
}

/** Make a page for the idea from its own words (learning line page_first_draft). One per idea. */
export async function makeSitePage(ctx: TenantContext, campaignId: string, deps: PageDeps = {}): Promise<ServiceResult<SitePage>> {
  const loaded = await loadCampaign(ctx, campaignId, deps.db);
  if (!loaded.ok) return loaded;
  const campaign = loaded.value;
  const tenant = await tenantOf(ctx, deps);
  const draft = firstDraft(campaign, tenant, resolveCampaignLocale(campaign, tenant));
  const draftChecks = await checksFor(draft, campaign, tenant, deps);
  const now = new Date(deps.nowMs ?? Date.now()).toISOString();
  try {
    const page = await forTenant(ctx, deps.db).sitePages.create(campaignId, {
      campaignId,
      draft,
      draftChecks,
      draftChanged: true,
      liveVersion: null,
      liveSince: null,
      createdAt: now,
      createdBy: userOf(ctx),
      updatedAt: now,
      updatedBy: userOf(ctx),
    });
    return ok(page);
  } catch (err) {
    if (err instanceof TenantIsolationError) return fail(409, "page_exists");
    throw err;
  }
}

export interface Published {
  page: SitePage;
  version: SitePageVersion;
  /** An exploring idea moved to Testing as it went live. */
  movedToTesting: boolean;
}

/**
 * Publish the draft as the next version and make it live. `expectVersion` is the live version the
 * person saw (0 for none): if someone published since, it is 409 publish_conflict, as it is when
 * two publishes race for the same number. A check that stops Publish is 422 checks_failed, with
 * the checks. An exploring idea moves to Testing once it is live.
 */
export async function publishSitePage(ctx: TenantContext, campaignId: string, deps: PageDeps & { expectVersion?: number } = {}): Promise<ServiceResult<Published>> {
  const loaded = await loadCampaign(ctx, campaignId, deps.db);
  if (!loaded.ok) return loaded;
  const campaign = loaded.value;
  const page = await getSitePage(ctx, campaignId, deps);
  if (!page) return fail(404, "no_page");
  return goLive(ctx, campaign, page, page.draft, null, deps);
}

/**
 * Make an earlier version live again, as a new version, and make it the draft. The draft's changes
 * since the live version are lost, which the Restore dialog says first. The checks run again, since
 * the brand's privacy link or consent words may have changed since.
 */
export async function restoreSitePage(ctx: TenantContext, campaignId: string, number: number, deps: PageDeps & { expectVersion?: number } = {}): Promise<ServiceResult<Published>> {
  const loaded = await loadCampaign(ctx, campaignId, deps.db);
  if (!loaded.ok) return loaded;
  const page = await getSitePage(ctx, campaignId, deps);
  if (!page) return fail(404, "no_page");
  const version = await getSitePageVersion(ctx, campaignId, number, deps);
  if (!version) return fail(404, "version_not_found");
  if (version.number === page.liveVersion) return fail(409, "already_live");
  return goLive(ctx, loaded.value, page, version.draft, version.number, deps);
}

async function goLive(
  ctx: TenantContext,
  campaign: Campaign,
  page: SitePage,
  draft: PageDraft,
  restoredFrom: number | null,
  deps: PageDeps & { expectVersion?: number },
): Promise<ServiceResult<Published>> {
  const live = page.liveVersion ?? 0;
  if (deps.expectVersion !== undefined && deps.expectVersion !== live) return fail(409, "publish_conflict");
  // A page taken down after a report stays down until the people who run the copy restore it.
  if (await getPageTakedown(ctx.tenantId, campaign.id, deps.controlDb)) return fail(409, "taken_down");
  const tenant = await tenantOf(ctx, deps);
  const checks = await checksFor(draft, campaign, tenant, deps);
  if (checks.some((c) => c.stops)) return fail(422, "checks_failed", checks);

  const repo = forTenant(ctx, deps.db);
  const now = new Date(deps.nowMs ?? Date.now()).toISOString();
  const number = live + 1;
  let version: SitePageVersion;
  try {
    version = await repo.sitePageVersions.create(sitePageVersionId(campaign.id, number), {
      campaignId: campaign.id,
      number,
      draft,
      checks,
      publishedAt: now,
      publishedBy: userOf(ctx),
      restoredFrom,
    });
  } catch (err) {
    // Two publishes raced for the same version number.
    if (err instanceof TenantIsolationError) return fail(409, "publish_conflict");
    throw err;
  }
  const patch = {
    draft,
    draftChecks: checks,
    draftChanged: false,
    liveVersion: number,
    liveSince: page.liveSince ?? now,
    updatedAt: now,
    updatedBy: userOf(ctx),
  };
  await repo.sitePages.update(campaign.id, patch);

  let movedToTesting = false;
  if (campaign.idea?.status === "exploring") {
    const moved = await setIdea(ctx, campaign.id, { status: "testing" }, { db: deps.db, nowIso: now }).catch((err) => {
      console.warn(`[sites] moving ${campaign.id} to testing: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      return null;
    });
    movedToTesting = !!moved?.ok && moved.changed;
  }
  // The live words in brand search, after the response (SITES_BLOCKS_ENABLED and the index).
  indexPageAfterPublish(ctx, version);
  return ok({ page: { ...page, ...patch }, version, movedToTesting });
}
