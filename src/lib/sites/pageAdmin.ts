import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { fixedWindowExceeded, normalizePageUrl } from "@/lib/analytics/viewIngest";
import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { LaunchPage } from "@/lib/types/launchPage";
import { isSitesPagesEnabled } from "./flags";
import { connectPage, getLaunchPage, listPages, pageStatus, removePage, saveCheck } from "./launchPages";
import { checkPage, readPage, type PageReader } from "./pageCheck";

/**
 * The admin APIs behind Your pages on a launch's Page & widget tab (SITES_PAGES_ENABLED): the list,
 * Connect a page, Check again and Remove. Gate: origin, switch, sign-in, then admin for anything
 * that changes or reads a page; the launch must be this brand's and never a link only list. A check
 * reads only pages on the brand's verified domains (src/lib/sites/pageCheck.ts), and a brand's
 * checks are limited, since each one reads a page.
 */

export interface PageAdminDeps {
  db?: FirestoreLike;
  nowMs?: number;
  read?: PageReader;
}

/** Checks a brand may start a minute (Connect a page and Check again). */
export const CHECKS_PER_MINUTE = 20;

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

type Gate = { ok: true; ctx: TenantContext } | { ok: false; response: Response };

async function gate(req: Request, campaignId: string, write: boolean, deps: PageAdminDeps): Promise<Gate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesPagesEnabled()) return { ok: false, response: json(503, { error: "sites_pages_disabled" }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (write && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  const campaign = await forTenant(ctx, deps.db).campaigns.getById(campaignId);
  if (!campaign) return { ok: false, response: json(404, { error: "launch_not_found" }) };
  if (campaign.linkOnly) return { ok: false, response: json(409, { error: "link_only_list" }) };
  return { ok: true, ctx };
}

/** A page as Your pages shows it. */
export function pageView(page: LaunchPage, nowMs: number) {
  return {
    id: page.id,
    url: page.url,
    found: page.found,
    connected: page.connected,
    status: pageStatus(page, nowMs),
    lastVisitAt: page.lastVisitAt ?? null,
    lastCheck: page.lastCheck ?? null,
  };
}

async function runCheck(ctx: TenantContext, campaignId: string, url: string, deps: PageAdminDeps) {
  const [tenant, key] = await Promise.all([
    getTenantById(ctx.tenantId, deps.db).catch(() => null),
    forTenant(ctx, deps.db).pageKeys.getById(campaignId).catch(() => null),
  ]);
  return checkPage({ url, campaignId, pageKeyId: key?.keyId ?? null, allowedOrigins: tenant?.allowedOrigins ?? [] }, deps.read ?? readPage);
}

const limited = (ctx: TenantContext, nowMs: number) => fixedWindowExceeded(`sites_page_check:${ctx.tenantId}`, nowMs, CHECKS_PER_MINUTE);

/** GET: the launch's pages with what each shows. Members may look. */
export async function handleListPages(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, false, deps);
  if (!g.ok) return g.response;
  const nowMs = deps.nowMs ?? Date.now();
  const pages = await listPages(g.ctx, campaignId, deps);
  return json(200, { pages: pages.map((p) => pageView(p, nowMs)) });
}

const ConnectSchema = z.object({ url: z.string().trim().min(1).max(2000) }).strict();

/** POST: Connect a page by its address, checked now. */
export async function handleConnectPage(req: Request, campaignId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, true, deps);
  if (!g.ok) return g.response;
  const parsed = ConnectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "invalid_input" });
  const raw = /^[a-z][a-z0-9+.-]*:\/\//i.test(parsed.data.url) ? parsed.data.url : `https://${parsed.data.url}`;
  const url = normalizePageUrl(raw);
  if (!url) return json(400, { error: "invalid_address" });
  if (!url.startsWith("https://")) return json(400, { error: "https_only" });
  const nowMs = deps.nowMs ?? Date.now();
  if (limited(g.ctx, nowMs)) return json(429, { error: "too_many_checks" });
  const result = await runCheck(g.ctx, campaignId, url, deps);
  const out = await connectPage(g.ctx, campaignId, url, result, deps);
  if (!out.ok) return json(409, { error: out.error });
  return json(201, { page: pageView(out.page, nowMs) });
}

/** POST …/pages/[pageId]: Check again. */
export async function handleCheckPage(req: Request, campaignId: string, pageId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, true, deps);
  if (!g.ok) return g.response;
  const page = await getLaunchPage(g.ctx, campaignId, pageId, deps);
  if (!page) return json(404, { error: "page_not_found" });
  const nowMs = deps.nowMs ?? Date.now();
  if (limited(g.ctx, nowMs)) return json(429, { error: "too_many_checks" });
  const result = await runCheck(g.ctx, campaignId, page.url, deps);
  const saved = await saveCheck(g.ctx, page, result, deps);
  return json(200, { page: pageView(saved, nowMs) });
}

/** DELETE …/pages/[pageId]: take a page off the list. */
export async function handleRemovePage(req: Request, campaignId: string, pageId: string, deps: PageAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, true, deps);
  if (!g.ok) return g.response;
  const page = await getLaunchPage(g.ctx, campaignId, pageId, deps);
  if (!page) return json(404, { error: "page_not_found" });
  await removePage(g.ctx, page, deps);
  return json(200, { ok: true });
}
