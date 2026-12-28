import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { originFromHeaders } from "@/lib/http/origin";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { platformOrigin } from "@/lib/platform/origin";
import { forTenant, getTenantById, logDomainGrant, rebuildAddress, takeSiteAddress } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { cleanSiteAddress, siteAddressProblem } from "@/lib/types/siteAddress";
import type { Campaign } from "@/lib/types/campaign";
import { forgetBrandOrigins } from "../cors";
import { isSitesHostingEnabled } from "../flags";
import type { ServiceResult } from "../pages/service";
import { tenantMayHost } from "./access";
import { builtCardOf } from "./card";
import { addressOrigin, pagesHost } from "./hosts";
import { closePreview, openPreview } from "./preview";
import { finishBuiltPage, publishBuiltPage, restoreBuiltPage, takeBuiltPageOffline, type PublishDeps, type WentLive } from "./publish";

/**
 * The admin APIs behind Page from your editor (Work task 28, SITES_HOSTING_ENABLED): read the card,
 * publish the draft, restore a version, take the page offline, finish a change its address didn't
 * catch up with, open and close a preview, and pick the brand's address. Gate: origin, switch (404 while off), sign-in, then
 * admin for anything that changes it; the idea must be this brand's, and a link only list never has
 * a page. The editor's own tools can save a draft and never reach these.
 */

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

type Gate<T> = ({ ok: true; ctx: TenantContext } & T) | { ok: false; response: Response };

async function signedIn(req: Request, write: boolean): Promise<Gate<unknown>> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesHostingEnabled()) return { ok: false, response: json(404, { error: "not_found" }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (write && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  return { ok: true, ctx };
}

async function gate(req: Request, campaignId: string, write: boolean, deps: PublishDeps): Promise<Gate<{ campaign: Campaign }>> {
  const g = await signedIn(req, write);
  if (!g.ok) return g;
  const campaign = await forTenant(g.ctx, deps.db).campaigns.getById(campaignId);
  if (!campaign) return { ok: false, response: json(404, { error: "not_found" }) };
  if (campaign.linkOnly) return { ok: false, response: json(409, { error: "link_only" }) };
  return { ok: true, ctx: g.ctx, campaign };
}

const originOf = (req: Request) => platformOrigin() || originFromHeaders(req.headers);

/** GET: the card as it is now, or null where there is none. Members may look. */
export async function handleGetBuiltPage(req: Request, campaignId: string, deps: PublishDeps = {}): Promise<Response> {
  const g = await gate(req, campaignId, false, deps);
  if (!g.ok) return g.response;
  return json(200, { card: await builtCardOf(g.ctx, g.campaign, originOf(req), deps) });
}

/** One admin action on the idea's page, and the card after it. A refusal says why, with the checks when one stopped it. */
async function act<T, V extends object | null>(req: Request, campaignId: string, body: z.ZodType<T>, deps: PublishDeps, run: (ctx: TenantContext, input: T) => Promise<ServiceResult<V>>, say: (done: V) => { movedToTesting?: boolean; [more: string]: unknown }): Promise<Response> {
  const g = await gate(req, campaignId, true, deps);
  if (!g.ok) return g.response;
  const input = body.safeParse(await req.json().catch(() => null));
  if (!input.success) return json(400, { error: "invalid_input" });
  const done = await run(g.ctx, input.data);
  if (!done.ok) return json(done.status, { error: done.error, ...(done.error === "checks_failed" ? { checks: done.detail } : {}) });
  const said = say(done.value);
  const campaign = said.movedToTesting ? { ...g.campaign, idea: { ...g.campaign.idea, status: "testing" as const } } : g.campaign;
  return json(200, { ...said, card: await builtCardOf(g.ctx, campaign, originOf(req), deps) });
}

const wentLive = ({ number, behind, movedToTesting }: WentLive) => ({ number, behind, movedToTesting });

const seen = z.number().int().min(0).max(1_000_000);
const PublishSchema = z.object({ draft: z.string().min(1).max(60), expectVersion: seen }).strict();
const RestoreSchema = z.object({ version: seen.min(1), expectVersion: seen }).strict();
const NothingSchema = z.object({}).strict();

/** POST: publish the draft the person saw, over the live version they saw (0 for none). Admins only. */
export const handlePublishBuiltPage = (req: Request, campaignId: string, deps: PublishDeps = {}) =>
  act(req, campaignId, PublishSchema, deps, (ctx, o) => publishBuiltPage(ctx, campaignId, { ...o, origin: originOf(req) }, deps), wentLive);

/** POST: make an earlier version live again, as a new version. Admins only. */
export const handleRestoreBuiltPage = (req: Request, campaignId: string, deps: PublishDeps = {}) =>
  act(req, campaignId, RestoreSchema, deps, (ctx, o) => restoreBuiltPage(ctx, campaignId, { ...o, origin: originOf(req) }, deps), wentLive);

/** POST: take the page offline. Admins only, and for a brand that may no longer host too. */
export const handleTakeBuiltPageOffline = (req: Request, campaignId: string, deps: PublishDeps = {}) =>
  act(req, campaignId, NothingSchema, deps, (ctx) => takeBuiltPageOffline(ctx, campaignId, deps), wentLive);

/** POST: finish a change the page's address didn't catch up with. Admins only. */
export const handleFinishBuiltPage = (req: Request, campaignId: string, deps: PublishDeps = {}) =>
  act(req, campaignId, NothingSchema, deps, (ctx) => finishBuiltPage(ctx, campaignId, deps), wentLive);

const PreviewSchema = z.object({ draft: z.string().min(1).max(60) }).strict();

/** POST: open a preview of the draft the person saw, for a day. Admins only. */
export const handleOpenPreview = (req: Request, campaignId: string, deps: PublishDeps = {}) =>
  act(req, campaignId, PreviewSchema, deps, (ctx, o) => openPreview(ctx, campaignId, { ...o, origin: originOf(req) }, deps), (preview) => ({ preview }));

/** POST: close the preview now. Admins only. */
export const handleClosePreview = (req: Request, campaignId: string, deps: PublishDeps = {}) =>
  act(req, campaignId, NothingSchema, deps, (ctx) => closePreview(ctx, campaignId, deps), () => ({}));

// `expect` is the name the person saw in use, null for none, so a change since answers 409.
const AddressSchema = z.object({ name: z.string().max(200), expect: z.string().max(60).nullable() }).strict();

/**
 * POST: give the brand the name it picked for its address. Sending the name it has again builds the
 * address once more, which is what Try again does. Admins only.
 */
export async function handleTakeSiteAddress(req: Request, deps: PublishDeps = {}): Promise<Response> {
  const g = await signedIn(req, true);
  if (!g.ok) return g.response;
  const input = AddressSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return json(400, { error: "invalid_input" });
  if (!pagesHost()) return json(503, { error: "no_hosting" });
  const { tenantId } = g.ctx;
  if (!tenantMayHost(await (deps.loadTenant ?? ((id) => getTenantById(id, deps.controlDb)))(tenantId))) return json(403, { error: "not_allowed" });
  const name = cleanSiteAddress(input.data.name);
  const problem = siteAddressProblem(name);
  if (problem) return json(400, { error: problem });
  const now = (deps.now?.() ?? new Date()).toISOString();
  const taken = await takeSiteAddress(tenantId, { name, expect: input.data.expect, now }, deps.controlDb);
  if (!taken.ok) return json(taken.error === "no_brand" ? 404 : 409, { error: taken.error });
  const origin = addressOrigin(name);
  if (taken.changed) {
    forgetBrandOrigins(tenantId);
    // The name is the brand's by now, so a line that couldn't be written is said in the logs instead.
    await logDomainGrant({ tenantId, host: new URL(origin!).hostname, action: "grant", method: "site_address", ...(g.ctx.userId ? { actorUid: g.ctx.userId } : {}), createdAt: now }, deps.controlDb).catch((err: unknown) =>
      console.error(JSON.stringify({ severity: "ERROR", message: "[site_addresses] a grant wasn't written down", tenantId, name, error: err instanceof Error ? err.message.slice(0, 200) : "error" })),
    );
  }
  let behind = false;
  try {
    await rebuildAddress(g.ctx, deps);
  } catch (err) {
    behind = true;
    console.error(JSON.stringify({ severity: "ERROR", message: "[live_pages] an address is behind its new name", tenantId, name, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
  return json(200, { address: { name, origin }, behind });
}
