import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { appendTenantParam } from "@/lib/http/tenantParam";
import { forTenant, getPageTakedown, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { PageCheck, SitePage } from "@/lib/types/sitePage";
import type { Tenant } from "@/lib/types/tenant";
import type { PageDraft } from "../blocks/schema";
import { isSitesEditorEnabled, isSitesPublishEnabled } from "../flags";
import { runPageChecks } from "./checkRunner";
import { getSitePage, listSitePageVersions, makeSitePage, publishSitePage, restoreSitePage, type PageDeps, type VersionLine } from "./service";

/**
 * The admin APIs behind an idea's page (SITES_PUBLISH_ENABLED; Make a page also needs
 * SITES_EDITOR_ENABLED): read it with its checks and versions, make it, publish it, restore a
 * version. Gate: origin, switch (404 while off), sign-in, then admin for anything that changes it;
 * the idea must be this brand's, and a link only list never has a page.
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

async function gate(req: Request, campaignId: string, opts: { write: boolean; make?: boolean }, deps: PageAdminDeps): Promise<Gate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesPublishEnabled() || (opts.make && !isSitesEditorEnabled())) return { ok: false, response: json(404, { error: "not_found" }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (opts.write && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  const campaign = await forTenant(ctx, deps.db).campaigns.getById(campaignId);
  if (!campaign) return { ok: false, response: json(404, { error: "not_found" }) };
  if (campaign.linkOnly) return { ok: false, response: json(409, { error: "link_only" }) };
  return { ok: true, ctx, campaign };
}

/** The idea's address on YouGrow, with ?t= so it resolves the brand on the shared host. */
export function pageAddress(origin: string, tenantId: string, campaignId: string): string {
  return appendTenantParam(`${origin.replace(/\/+$/, "")}/waitlist/${encodeURIComponent(campaignId)}`, tenantId);
}

/** The draft's preview, for signed in members of the brand only. */
export function previewAddress(origin: string, tenantId: string, campaignId: string): string {
  return appendTenantParam(`${origin.replace(/\/+$/, "")}/waitlist/${encodeURIComponent(campaignId)}/preview`, tenantId);
}

/** What the page view and the page card read. */
export interface SitePageView {
  campaignId: string;
  look: PageDraft["look"];
  draft: PageDraft;
  checks: PageCheck[];
  draftChanged: boolean;
  liveVersion: number | null;
  liveSince: string | null;
  versions: VersionLine[];
  /** An exploring idea moves to Testing when its page is first published. */
  exploring: boolean;
  /** Taken down after a report by the people who run this copy: Publish and Restore are refused. */
  takenDown: boolean;
}

/** The page as the screens show it. */
export async function sitePageView(ctx: TenantContext, campaign: Campaign, page: SitePage, deps: Pick<PageAdminDeps, "db" | "controlDb"> = {}): Promise<SitePageView> {
  const takedown = await getPageTakedown(ctx.tenantId, campaign.id, deps.controlDb).catch(() => null);
  return {
    campaignId: campaign.id,
    look: page.draft.look,
    draft: page.draft,
    checks: page.draftChecks ?? [],
    draftChanged: page.draftChanged,
    liveVersion: page.liveVersion,
    liveSince: page.liveSince,
    versions: await listSitePageVersions(ctx, campaign.id, deps),
    exploring: campaign.idea?.status === "exploring",
    takenDown: takedown !== null,
  };
}

function pageDeps(ctx: TenantContext, deps: PageAdminDeps): PageDeps {
  return {
    db: deps.db,
    controlDb: deps.controlDb,
    nowMs: deps.nowMs,
    tenant: deps.tenant,
    check: deps.check ?? ((draft, campaign, tenant) => runPageChecks(ctx, draft, campaign, tenant)),
  };
}

/** GET: the idea's page with its checks and versions, or null before Make a page. Members may look. */
export async function handleGetSitePage(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: false }, deps);
  if (!g.ok) return g.response;
  const page = await getSitePage(g.ctx, campaignId, deps);
  return json(200, { page: page ? await sitePageView(g.ctx, g.campaign, page, deps) : null });
}

/** POST: Make a page from the idea's own words. Admins only. */
export async function handleMakeSitePage(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: true, make: true }, deps);
  if (!g.ok) return g.response;
  const tenant = deps.tenant !== undefined ? deps.tenant : await getTenantById(g.ctx.tenantId).catch(() => null);
  const made = await makeSitePage(g.ctx, campaignId, { ...pageDeps(g.ctx, deps), tenant });
  if (!made.ok) return json(made.status, { error: made.error });
  return json(201, { page: await sitePageView(g.ctx, g.campaign, made.value, deps) });
}

const PublishSchema = z.object({ expectVersion: z.number().int().min(0) }).strict();
const RestoreSchema = z.object({ version: z.number().int().min(1), expectVersion: z.number().int().min(0) }).strict();

/** POST: publish the draft. `expectVersion` is the live version the person saw (0 for none). Admins only. */
export async function handlePublishSitePage(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, { write: true }, deps);
  if (!g.ok) return g.response;
  const body = PublishSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return json(400, { error: "invalid_input" });
  const done = await publishSitePage(g.ctx, campaignId, { ...pageDeps(g.ctx, deps), expectVersion: body.data.expectVersion });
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
  const done = await restoreSitePage(g.ctx, campaignId, body.data.version, { ...pageDeps(g.ctx, deps), expectVersion: body.data.expectVersion });
  if (!done.ok) return json(done.status, { error: done.error, ...(done.error === "checks_failed" ? { checks: done.detail } : {}) });
  return json(200, { page: await sitePageView(g.ctx, g.campaign, done.value.page, deps), version: done.value.version.number });
}
