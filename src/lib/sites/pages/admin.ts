import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant, getPageTakedown, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { PageCheck, SitePage } from "@/lib/types/sitePage";
import type { Tenant } from "@/lib/types/tenant";
import type { PagePictures } from "../blocks/pictures";
import type { PageDraft } from "../blocks/schema";
import { isSitesEditorEnabled, isSitesFullEditorEnabled, isSitesPublishEnabled } from "../flags";
import { runPageChecks } from "./checkRunner";
import { lookUpPagePictures } from "./pictures";
import { getSitePage, getSitePageVersion, listSitePageVersions, makeSitePage, publishSitePage, restoreSitePage, saveSitePageDraft, type PageDeps, type VersionLine } from "./service";

/**
 * The admin APIs behind an idea's page (SITES_PUBLISH_ENABLED; Make a page and saving the draft
 * also need SITES_EDITOR_ENABLED): read it with its checks and versions, make it, save its draft,
 * publish it, restore a version, and look at one version (SITES_FULL_EDITOR_ENABLED). Gate: origin,
 * switch (404 while off), sign-in, then admin for
 * anything that changes it; the idea must be this brand's, and a link only list never has a page.
 */

export interface PageAdminDeps {
  db?: FirestoreLike;
  controlDb?: FirestoreLike;
  nowMs?: number;
  tenant?: Tenant | null;
  check?: PageDeps["check"];
}

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

type Gate = { ok: true; ctx: TenantContext; campaign: Campaign } | { ok: false; response: Response };

async function gate(req: Request, campaignId: string, opts: { write: boolean; editor?: boolean; full?: boolean }, deps: PageAdminDeps): Promise<Gate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesPublishEnabled() || (opts.editor && !isSitesEditorEnabled()) || (opts.full && !isSitesFullEditorEnabled())) return { ok: false, response: json(404, { error: "not_found" }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (opts.write && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  const campaign = await forTenant(ctx, deps.db).campaigns.getById(campaignId);
  if (!campaign) return { ok: false, response: json(404, { error: "not_found" }) };
  if (campaign.linkOnly) return { ok: false, response: json(409, { error: "link_only" }) };
  return { ok: true, ctx, campaign };
}

export { pageAddress, previewAddress } from "./paths";

/** What the page view and the page card read. */
export interface SitePageView {
  campaignId: string;
  look: PageDraft["look"];
  draft: PageDraft;
  checks: PageCheck[];
  draftChanged: boolean;
  /** When the draft last changed: the editor sends it back with each save, so a change since is caught. */
  updatedAt: string;
  liveVersion: number | null;
  liveSince: string | null;
  versions: VersionLine[];
  /** An exploring idea moves to Testing when its page is first published. */
  exploring: boolean;
  /** Taken down after a report by the people who run this copy: Publish and Restore are refused. */
  takenDown: boolean;
  /** The brand's page pictures the draft holds, by id, so the editor draws them (always sent; none before slice 7). */
  pictures?: PagePictures;
  /** Pictures the draft holds that were surely deleted (a read that failed isn't counted), so the editor says so. */
  gonePictures?: string[];
}

/** The page as the screens show it. */
export async function sitePageView(ctx: TenantContext, campaign: Campaign, page: SitePage, deps: Pick<PageAdminDeps, "db" | "controlDb"> = {}): Promise<SitePageView> {
  const [takedown, looked] = await Promise.all([
    getPageTakedown(ctx.tenantId, campaign.id, deps.controlDb).catch(() => null),
    lookUpPagePictures(ctx, [page.draft], deps).catch(() => ({ pictures: {} as PagePictures, gone: [] as string[] })),
  ]);
  return {
    campaignId: campaign.id,
    look: page.draft.look,
    draft: page.draft,
    checks: page.draftChecks ?? [],
    draftChanged: page.draftChanged,
    updatedAt: page.updatedAt,
    liveVersion: page.liveVersion,
    liveSince: page.liveSince,
    versions: await listSitePageVersions(ctx, campaign.id, deps),
    exploring: campaign.idea?.status === "exploring",
    takenDown: takedown !== null,
    pictures: looked.pictures,
    gonePictures: looked.gone,
  };
}

function pageDeps(ctx: TenantContext, deps: PageAdminDeps): PageDeps {
  return {
    db: deps.db,
    controlDb: deps.controlDb,
    nowMs: deps.nowMs,
    tenant: deps.tenant,
    check: deps.check ?? ((draft, campaign, tenant) => runPageChecks(ctx, draft, campaign, tenant, { db: deps.db })),
  };
}

/** GET: the idea's page with its checks and versions, or null before Make a page. Members may look. */
export async function handleGetSitePage(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: false }, deps);
  if (!g.ok) return g.response;
  const page = await getSitePage(g.ctx, campaignId, deps);
  return json(200, { page: page ? await sitePageView(g.ctx, g.campaign, page, deps) : null });
}

/** One published version, as View draws it: its words and look, and the pictures it holds that are still there. */
export interface SitePageVersionView {
  number: number;
  publishedAt: string;
  restoredFrom: number | null;
  draftedByVizzy: boolean;
  draft: PageDraft;
  pictures: PagePictures;
  /** How many of its pictures were surely deleted since (a read that failed isn't counted): a restore draws the page without them. */
  gonePictures: number;
}

/**
 * GET: one version of the idea's page, to look at before restoring it (SITES_FULL_EDITOR_ENABLED).
 * Members may look. A number that isn't a version of this brand's idea is 404.
 */
export async function handleGetSitePageVersion(req: Request, campaignId: string, number: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: false, full: true }, deps);
  if (!g.ok) return g.response;
  const version = /^[1-9][0-9]{0,8}$/.test(number) ? await getSitePageVersion(g.ctx, campaignId, Number(number), deps) : null;
  if (!version) return json(404, { error: "version_not_found" });
  const { pictures, gone } = await lookUpPagePictures(g.ctx, [version.draft], deps).catch(() => ({ pictures: {} as PagePictures, gone: [] as string[] }));
  const view: SitePageVersionView = {
    number: version.number,
    publishedAt: version.publishedAt,
    restoredFrom: version.restoredFrom ?? null,
    draftedByVizzy: version.draftedBy === "vizzy",
    draft: version.draft,
    pictures,
    // Only pictures visitors would see: a hidden Image band's isn't missed.
    gonePictures: gone.filter((id) => shownPictureIds(version.draft).has(id)).length,
  };
  return json(200, { version: view });
}

/** The pictures a draft shows visitors: the Hero's, and a shown Image band's. */
function shownPictureIds(draft: PageDraft): Set<string> {
  return new Set(draft.blocks.flatMap((b) => ((b.kind === "hero" || (b.kind === "image_band" && !b.hidden)) && b.picture ? [b.picture.id] : [])));
}

/** POST: Make a page from the idea's own words. Admins only. */
export async function handleMakeSitePage(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: true, editor: true }, deps);
  if (!g.ok) return g.response;
  const tenant = deps.tenant !== undefined ? deps.tenant : await getTenantById(g.ctx.tenantId).catch(() => null);
  const made = await makeSitePage(g.ctx, campaignId, { ...pageDeps(g.ctx, deps), tenant });
  if (!made.ok) return json(made.status, { error: made.error });
  return json(201, { page: await sitePageView(g.ctx, g.campaign, made.value, deps) });
}

// expectUpdatedAt: the draft the person saw, so a draft changed since answers 409 draft_changed.
const expectUpdatedAt = z.string().min(1).max(40).optional();
const PublishSchema = z.object({ expectVersion: z.number().int().min(0), expectUpdatedAt }).strict();
const RestoreSchema = z.object({ version: z.number().int().min(1), expectVersion: z.number().int().min(0), expectUpdatedAt }).strict();

/** POST: publish the draft. `expectVersion` is the live version the person saw (0 for none). Admins only. */
export async function handlePublishSitePage(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: true }, deps);
  if (!g.ok) return g.response;
  const body = PublishSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return json(400, { error: "invalid_input" });
  const done = await publishSitePage(g.ctx, campaignId, { ...pageDeps(g.ctx, deps), expectVersion: body.data.expectVersion, expectUpdatedAt: body.data.expectUpdatedAt });
  if (!done.ok) return json(done.status, { error: done.error, ...(done.error === "checks_failed" ? { checks: done.detail } : {}) });
  const campaign = done.value.movedToTesting ? { ...g.campaign, idea: { ...g.campaign.idea, status: "testing" as const } } : g.campaign;
  return json(200, { page: await sitePageView(g.ctx, campaign, done.value.page, deps), version: done.value.version.number, movedToTesting: done.value.movedToTesting });
}

/** POST: make an earlier version live again, as a new version, and the draft. Admins only. */
export async function handleRestoreSitePage(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: true }, deps);
  if (!g.ok) return g.response;
  const body = RestoreSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return json(400, { error: "invalid_input" });
  const done = await restoreSitePage(g.ctx, campaignId, body.data.version, { ...pageDeps(g.ctx, deps), expectVersion: body.data.expectVersion, expectUpdatedAt: body.data.expectUpdatedAt });
  if (!done.ok) return json(done.status, { error: done.error, ...(done.error === "checks_failed" ? { checks: done.detail } : {}) });
  return json(200, { page: await sitePageView(g.ctx, g.campaign, done.value.page, deps), version: done.value.version.number });
}

/** The most a draft save's body may weigh: six blocks at their limits come to well under half of it. */
export const DRAFT_BODY_LIMIT = 64_000;

const DraftBodySchema = z.object({ draft: z.unknown(), expectUpdatedAt: z.string().min(1).max(40) }).strict();

/**
 * PUT: save the draft the editor holds, with `expectUpdatedAt` from the person's last read or save.
 * Answers when it saved, the checks and whether it differs from live; 409 draft_changed when it
 * changed since; 400 invalid_draft with where. Admins only, with the editor on.
 */
export async function handleSaveSitePageDraft(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: true, editor: true }, deps);
  if (!g.ok) return g.response;
  const text = await req.text().catch(() => "");
  if (text.length > DRAFT_BODY_LIMIT) return json(413, { error: "too_large" });
  let raw: unknown = null;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  const body = DraftBodySchema.safeParse(raw);
  if (!body.success) return json(400, { error: "invalid_input" });
  const saved = await saveSitePageDraft(g.ctx, campaignId, body.data.draft, { ...pageDeps(g.ctx, deps), expectUpdatedAt: body.data.expectUpdatedAt });
  if (!saved.ok) return json(saved.status, { error: saved.error, ...(saved.error === "invalid_draft" ? { issues: saved.detail } : {}) });
  return json(200, { saved: { updatedAt: saved.value.updatedAt, checks: saved.value.draftChecks, draftChanged: saved.value.draftChanged } });
}
