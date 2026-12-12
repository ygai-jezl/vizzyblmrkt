import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isSitesPageKeysEnabled } from "./flags";
import { pageOrigins } from "./origins";
import { currentPageKey, invalidatePageKeyCaches, makePageKey, pageKeyView, replacePageKey } from "./pageKeys";

/**
 * The admin APIs behind Put it on any page on a launch's Page & widget tab
 * (SITES_PAGE_KEYS_ENABLED): the launch's page key, the verified domains it works on and the
 * script to load; Make a page key; Replace the key. Gate: origin, switch, sign-in, then admin for
 * anything that changes; the launch must be this brand's, and a link only list never gets a key,
 * so a private list never takes sign-ups from another site.
 */

export interface PageKeyAdminDeps {
  db?: FirestoreLike;
  nowMs?: number;
}

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

type Gate = { ok: true; ctx: TenantContext } | { ok: false; response: Response };

async function gate(req: Request, campaignId: string, write: boolean, deps: PageKeyAdminDeps): Promise<Gate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesPageKeysEnabled()) return { ok: false, response: json(503, { error: "sites_page_keys_disabled" }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (write && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  const campaign = await forTenant(ctx, deps.db).campaigns.getById(campaignId);
  if (!campaign) return { ok: false, response: json(404, { error: "launch_not_found" }) };
  if (campaign.linkOnly) return { ok: false, response: json(409, { error: "link_only_list" }) };
  return { ok: true, ctx };
}

/** YouGrow's own address: the platform's, else this request's. */
function appOrigin(req: Request): string {
  return platformOrigin() || originFromHeaders(req.headers);
}

/** The brand's verified domains a page may use, without YouGrow's own addresses. */
async function verifiedOrigins(req: Request, ctx: TenantContext, deps: PageKeyAdminDeps): Promise<string[]> {
  const tenant = await getTenantById(ctx.tenantId, deps.db).catch(() => null);
  return pageOrigins(tenant?.allowedOrigins ?? [], [platformOrigin(), originFromHeaders(req.headers)]);
}

/** GET: the launch's page key, the verified domains it works on, and the script to load. Members may look. */
export async function handleGetPageKey(req: Request, campaignId: string, deps: PageKeyAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, false, deps);
  if (!g.ok) return g.response;
  const key = await currentPageKey(g.ctx, campaignId, deps);
  return json(200, {
    key: key ? pageKeyView(key) : null,
    origins: await verifiedOrigins(req, g.ctx, deps),
    scriptUrl: `${appOrigin(req)}/sites.js`,
  });
}

/** POST: Make a page key. */
export async function handleMakePageKey(req: Request, campaignId: string, deps: PageKeyAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, true, deps);
  if (!g.ok) return g.response;
  const r = await makePageKey(g.ctx, campaignId, { createdBy: g.ctx.userId ?? null, db: deps.db, nowMs: deps.nowMs });
  if ("error" in r) return json(409, { error: "key_exists" });
  return json(201, { key: pageKeyView(r.key) });
}

/** POST …/rotate: Replace the key. Pages still using the old key stop working. */
export async function handleReplacePageKey(req: Request, campaignId: string, deps: PageKeyAdminDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, true, deps);
  if (!g.ok) return g.response;
  const r = await replacePageKey(g.ctx, campaignId, { replacedBy: g.ctx.userId ?? null, db: deps.db, nowMs: deps.nowMs });
  if (!r) return json(404, { error: "no_key" });
  invalidatePageKeyCaches(r.previousKeyId, g.ctx.tenantId, campaignId);
  return json(200, { key: pageKeyView(r.key) });
}
