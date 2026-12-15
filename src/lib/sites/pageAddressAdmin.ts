import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { TAG_ORIGIN_RE } from "@/lib/types/pageTag";
import { isSitesTagVerifyEnabled } from "./flags";
import {
  addPageAddress,
  checkPageAddress,
  isPageTagCallLimited,
  listPageAddresses,
  removePageAddress,
  type AddPageAddressRefusal,
  type PageAddressDeps,
} from "./pageAddresses";

/**
 * The admin APIs behind Page addresses on a launch's Page & widget tab (SITES_TAG_VERIFY_ENABLED):
 * list the brand's addresses (anyone on the team), add one, check its tag and remove it (admins).
 * Gate: origin, switch, sign-in, then admin for anything that changes. The brand comes from the
 * session, never the request, and adding and checking each have a per-brand limit, since a check
 * makes YouGrow read a page on the open web.
 */

export type PageAddressAdminDeps = PageAddressDeps & { db?: FirestoreLike };

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

type Gate = { ok: true; ctx: TenantContext } | { ok: false; response: Response };

async function gate(req: Request, write: boolean): Promise<Gate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesTagVerifyEnabled()) return { ok: false, response: json(503, { error: "sites_tag_verify_disabled" }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (write && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  return { ok: true, ctx };
}

const AddSchema = z.object({ address: z.string().trim().min(1).max(300) }).strict();
const OriginSchema = z.object({ origin: z.string().max(270).regex(TAG_ORIGIN_RE) }).strict();

const ADD_STATUS: Record<AddPageAddressRefusal, number> = {
  invalid_address: 400,
  not_https: 400,
  has_port: 400,
  reserved: 400,
  already_verified: 409,
  taken: 409,
  too_many: 409,
  no_brand: 404,
};

/** GET: the brand's page addresses. Members may look. */
export async function handleListPageAddresses(req: Request, deps: PageAddressAdminDeps = {}): Promise<Response> {
  const g = await gate(req, false);
  if (!g.ok) return g.response;
  return json(200, { addresses: await listPageAddresses(g.ctx, deps) });
}

/** POST: add an address from what a person typed. It starts waiting for its tag. */
export async function handleAddPageAddress(req: Request, deps: PageAddressAdminDeps = {}): Promise<Response> {
  const g = await gate(req, true);
  if (!g.ok) return g.response;
  const parsed = AddSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "invalid_address" });
  if (await isPageTagCallLimited(g.ctx, "add", deps.db)) return json(429, { error: "too_many_calls" });
  const r = await addPageAddress(g.ctx, parsed.data.address, deps);
  if (!r.ok) return json(ADD_STATUS[r.error], { error: r.error });
  return json(r.added ? 201 : 200, { address: r.address, addresses: await listPageAddresses(g.ctx, deps) });
}

/** POST …/check: read the address's home page for its tag now. */
export async function handleCheckPageAddress(req: Request, deps: PageAddressAdminDeps = {}): Promise<Response> {
  const g = await gate(req, true);
  if (!g.ok) return g.response;
  const parsed = OriginSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "invalid_address" });
  if (await isPageTagCallLimited(g.ctx, "check", deps.db)) return json(429, { error: "too_many_calls" });
  const r = await checkPageAddress(g.ctx, parsed.data.origin, deps);
  if (!r.ok) return json(404, { error: r.error });
  return json(200, { address: r.address, result: r.result, addresses: await listPageAddresses(g.ctx, deps) });
}

/** DELETE: remove an address. Pages there stop taking sign-ups. */
export async function handleRemovePageAddress(req: Request, deps: PageAddressAdminDeps = {}): Promise<Response> {
  const g = await gate(req, true);
  if (!g.ok) return g.response;
  const parsed = OriginSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "invalid_address" });
  const r = await removePageAddress(g.ctx, parsed.data.origin, deps);
  if (!r.ok) return json(404, { error: r.error });
  return json(200, { addresses: await listPageAddresses(g.ctx, deps) });
}
