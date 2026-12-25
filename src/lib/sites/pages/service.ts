import { setIdea } from "@/lib/ideas/service";
import { resolveCampaignLocale } from "@/lib/i18n/locale";
import { forTenant, getPageTakedown, getTenantById, TenantIsolationError } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { sitePageVersionId, type LookChosen, type PageCheck, type SitePage, type SitePageVersion } from "@/lib/types/sitePage";
import { firstDraft } from "../blocks/firstDraft";
import { orderChange } from "../blocks/order";
import { isSitesFullEditorEnabled } from "../flags";
import { indexPageAfterPublish } from "./search";
import { PageDraftSchema, type PageDraft } from "../blocks/schema";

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

/** A draft Vizzy wrote (VIZZY_SITES_ENABLED), saved in place of Make a page's or the page's own. */
export interface VizzyDraft {
  draft: PageDraft;
  by: "vizzy";
  /** The looks dealt and the one it is written in (PICKS_KEPT_ENABLED). */
  lookChosen?: LookChosen;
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
  /** Whether it began as Vizzy's draft. */
  draftedByVizzy: boolean;
}

/** The page's versions, newest first, at most VERSIONS_LISTED. Sorted here, so no index is needed. */
export async function listSitePageVersions(ctx: TenantContext, campaignId: string, deps: Pick<PageDeps, "db"> = {}): Promise<VersionLine[]> {
  const rows = await forTenant(ctx, deps.db).sitePageVersions.find({ where: [["campaignId", "==", campaignId]] });
  return rows
    .sort((a, b) => b.number - a.number)
    .slice(0, VERSIONS_LISTED)
    .map((v) => ({ number: v.number, publishedAt: v.publishedAt, publishedBy: v.publishedBy ?? null, restoredFrom: v.restoredFrom ?? null, draftedByVizzy: v.draftedBy === "vizzy" }));
}

/**
 * Make a page for the idea from its own words (learning line page_first_draft), or from a draft
 * Vizzy wrote (`vizzy`, VIZZY_SITES_ENABLED). One per idea.
 */
export async function makeSitePage(ctx: TenantContext, campaignId: string, deps: PageDeps & { vizzy?: VizzyDraft } = {}): Promise<ServiceResult<SitePage>> {
  const loaded = await loadCampaign(ctx, campaignId, deps.db);
  if (!loaded.ok) return loaded;
  const campaign = loaded.value;
  const tenant = await tenantOf(ctx, deps);
  const draft = deps.vizzy ? PageDraftSchema.parse(deps.vizzy.draft) : firstDraft(campaign, tenant, resolveCampaignLocale(campaign, tenant));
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
      ...(deps.vizzy ? { draftBy: "vizzy" as const, ...(deps.vizzy.lookChosen ? { lookChosen: deps.vizzy.lookChosen } : {}) } : {}),
    });
    return ok(page);
  } catch (err) {
    if (err instanceof TenantIsolationError) return fail(409, "page_exists");
    throw err;
  }
}

/** A value as JSON with its keys sorted, so two drafts compare the same however they were stored. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Whether two drafts hold the same blocks, words and look. */
export function sameDraft(a: PageDraft, b: PageDraft): boolean {
  return stableJson(a) === stableJson(b);
}

/** Where a draft that won't save goes wrong: the field's path and what is wrong with it. */
export type DraftIssue = { path: string; problem: string };

/** What the editor needs back after a save: no words, just when, what the checks found, and whether it differs from live. */
export interface SavedDraft {
  updatedAt: string;
  draftChecks: PageCheck[];
  draftChanged: boolean;
}

/**
 * Save the draft the editor holds (SITES_EDITOR_ENABLED): its words, which blocks show, and its
 * look. Every field is cleaned and held to its limit by the schema, so nothing a brand types is
 * kept as markup. `expectUpdatedAt` is the draft the person last saw: checked inside the write, so
 * a draft changed since, by another tab, another person or a publish, answers 409 draft_changed and
 * nothing is written. The blocks keep their ids. The checks run on every save. `by` "vizzy" marks a
 * draft Vizzy wrote or changed; a person's save leaves the mark as it was.
 */
export async function saveSitePageDraft(
  ctx: TenantContext,
  campaignId: string,
  input: unknown,
  deps: PageDeps & { expectUpdatedAt: string; by?: "vizzy"; lookChosen?: LookChosen },
): Promise<ServiceResult<SavedDraft>> {
  const parsed = PageDraftSchema.safeParse(input);
  if (!parsed.success) {
    const issues: DraftIssue[] = parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), problem: i.code === "custom" ? i.message : i.code }));
    return fail(400, "invalid_draft", issues);
  }
  const draft = parsed.data;
  const loaded = await loadCampaign(ctx, campaignId, deps.db);
  if (!loaded.ok) return loaded;
  const page = await getSitePage(ctx, campaignId, deps);
  if (!page) return fail(404, "no_page");
  // With the full editor, moves, adds and removes save as the schema's rules allow. Without it the
  // blocks stay as they are stored, so a page arranged while it was on still saves its words.
  if (!isSitesFullEditorEnabled() && orderChange(page.draft, draft) !== "words") return fail(400, "invalid_draft", [{ path: "blocks", problem: "block_ids_changed" }]);

  const tenant = await tenantOf(ctx, deps);
  const draftChecks = await checksFor(draft, loaded.value, tenant, deps);
  const live = page.liveVersion ? await getSitePageVersion(ctx, campaignId, page.liveVersion, deps) : null;
  const draftChanged = !live || !sameDraft(live.draft, draft);
  const updatedAt = new Date(deps.nowMs ?? Date.now()).toISOString();

  let changed = false;
  const saved = await forTenant(ctx, deps.db).sitePages.claim(campaignId, (current) => {
    // A retried transaction runs this again on the fresher page.
    changed = false;
    // Saved since by someone else, or published or restored since (which changes the live version
    // draftChanged was worked out against): either way the person's view is out of date.
    if (current.updatedAt !== deps.expectUpdatedAt || (current.liveVersion ?? null) !== (page.liveVersion ?? null)) {
      changed = true;
      return null;
    }
    const patch = { draft, draftChecks, draftChanged, updatedAt, updatedBy: userOf(ctx) };
    if (deps.by !== "vizzy") return patch;
    // The looks kept with Vizzy's draft are that draft's, so one written with none kept clears them.
    const looks = deps.lookChosen ? { lookChosen: deps.lookChosen } : current.lookChosen ? { lookChosen: null } : {};
    return { ...patch, draftBy: "vizzy" as const, ...looks };
  });
  if (changed) return fail(409, "draft_changed");
  if (!saved) return fail(404, "no_page");
  return ok({ updatedAt, draftChecks, draftChanged });
}

export interface Published {
  page: SitePage;
  version: SitePageVersion;
  /** An exploring idea moved to Testing as it went live. */
  movedToTesting: boolean;
}

/** What the person saw when they pressed Publish or Restore. */
export interface GoLiveExpect {
  /** The live version they saw (0 for none): someone published since is 409 publish_conflict. */
  expectVersion?: number;
  /** The draft they saw (its updatedAt): someone saved, published or restored since is 409 draft_changed. */
  expectUpdatedAt?: string;
}

/**
 * Publish the draft as the next version and make it live. `expectVersion` is the live version the
 * person saw (0 for none): if someone published since, it is 409 publish_conflict, as it is when
 * two publishes race for the same number. `expectUpdatedAt` is the draft they saw: if it changed
 * since, it is 409 draft_changed, so nobody publishes words they haven't seen. A check that stops
 * Publish is 422 checks_failed, with the checks. An exploring idea moves to Testing once it is live.
 */
export async function publishSitePage(ctx: TenantContext, campaignId: string, deps: PageDeps & GoLiveExpect = {}): Promise<ServiceResult<Published>> {
  const loaded = await loadCampaign(ctx, campaignId, deps.db);
  if (!loaded.ok) return loaded;
  const campaign = loaded.value;
  const page = await getSitePage(ctx, campaignId, deps);
  if (!page) return fail(404, "no_page");
  return goLive(ctx, campaign, page, page.draft, null, deps, page.draftBy ?? null);
}

/**
 * Make an earlier version live again, as a new version, and make it the draft. The draft's changes
 * since the live version are lost, which the Restore dialog says first. The checks run again, since
 * the brand's privacy link or consent words may have changed since.
 */
export async function restoreSitePage(ctx: TenantContext, campaignId: string, number: number, deps: PageDeps & GoLiveExpect = {}): Promise<ServiceResult<Published>> {
  const loaded = await loadCampaign(ctx, campaignId, deps.db);
  if (!loaded.ok) return loaded;
  const page = await getSitePage(ctx, campaignId, deps);
  if (!page) return fail(404, "no_page");
  const version = await getSitePageVersion(ctx, campaignId, number, deps);
  if (!version) return fail(404, "version_not_found");
  if (version.number === page.liveVersion) return fail(409, "already_live");
  return goLive(ctx, loaded.value, page, version.draft, version.number, deps, version.draftedBy ?? null);
}

async function goLive(
  ctx: TenantContext,
  campaign: Campaign,
  page: SitePage,
  draft: PageDraft,
  restoredFrom: number | null,
  deps: PageDeps & GoLiveExpect,
  draftedBy: "vizzy" | null,
): Promise<ServiceResult<Published>> {
  const live = page.liveVersion ?? 0;
  if (deps.expectVersion !== undefined && deps.expectVersion !== live) return fail(409, "publish_conflict");
  if (deps.expectUpdatedAt !== undefined && deps.expectUpdatedAt !== page.updatedAt) return fail(409, "draft_changed");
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
      ...(draftedBy ? { draftedBy } : {}),
    });
  } catch (err) {
    // Two publishes raced for the same version number.
    if (err instanceof TenantIsolationError) return fail(409, "publish_conflict");
    throw err;
  }
  // The version is kept; now point the page at it. A draft saved since this read (another tab,
  // mid publish) stays the draft, and differs from live; a restore always makes its words the draft.
  const updated = await repo.sitePages.claim(campaign.id, (current) => {
    const keepNewer = restoredFrom === null && current.updatedAt !== page.updatedAt;
    return {
      ...(keepNewer ? { draftChanged: true } : { draft, draftChecks: checks, draftChanged: false }),
      // A restore makes the version's words the draft, so its mark comes too.
      ...(restoredFrom !== null ? { draftBy: draftedBy } : {}),
      liveVersion: number,
      liveSince: current.liveSince ?? now,
      updatedAt: now,
      updatedBy: userOf(ctx),
    };
  });
  if (!updated) return fail(404, "no_page");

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
  return ok({ page: updated, version, movedToTesting });
}
