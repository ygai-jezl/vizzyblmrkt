import { NextResponse } from "next/server";
import { z } from "zod";
import { isSignupLinksEnabled } from "@/lib/auth/flags";
import { getAdminContext } from "@/lib/auth/session";
import { startBrand, stopBrand } from "@/lib/brands/stop";
import { originFromHeaders } from "@/lib/http/origin";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { isLoopsOperator } from "@/lib/loops/operators";
import { isPlansEnabled } from "@/lib/plans/flags";
import { platformOrigin } from "@/lib/platform/origin";
import { endSignupLink, getTenantById, isStoppedBrand, listSignupBrandIds, listSignupLinks, makeSignupLink } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { NewSignupLinkSchema, SIGNUP_LINK_ID, signupLinkState, signupLinkToken, type SignupBrandRow, type SignupLink, type SignupLinkLists, type SignupLinkRow } from "./types";

/**
 * Sign-up links for the people who run this copy (Work task 81, SIGNUP_LINKS_ENABLED,
 * LOOPS_OPERATOR_EMAILS): make a link and end it, see the brands made with one, and stop a brand or
 * start it again. Not found for anyone else and while the switch is off, so the screen's existence says
 * nothing. Of a brand it shows its name, its days, its link and whether it is stopped, never anything
 * inside it.
 */

/** Whether this person sees sign-up links: the switch on, and named in LOOPS_OPERATOR_EMAILS with a verified address. */
export function seesSignupLinks(ctx: Pick<TenantContext, "email" | "emailVerified"> | null): boolean {
  return Boolean(ctx) && isSignupLinksEnabled() && isLoopsOperator(ctx!);
}

/** Brands made with a link have every feature here: this copy has no plans to put them on. */
export const signupBrandsGetEverything = (): boolean => !isPlansEnabled();

/** The links, newest first, and the brands made with one. */
export async function signupLinkLists(origin: string, now: number = Date.now()): Promise<SignupLinkLists> {
  const [{ links, more: olderLinks }, { ids, more: olderBrands }] = await Promise.all([listSignupLinks(), listSignupBrandIds()]);
  const linkNames = new Map(links.map((link) => [link.id, link.name]));
  const linkRow = (link: SignupLink): SignupLinkRow => {
    const state = signupLinkState(link, now);
    return { id: link.id, name: link.name, state, used: link.used, places: link.places, ends: link.endedAt ?? link.endsAt, address: state === "open" ? `${origin}/start/${signupLinkToken(link)}` : null };
  };
  const brandRow = async (id: string): Promise<SignupBrandRow | null> => {
    // One that can't be read says so, and never hides the others. One taken away by hand is gone.
    const brand = await getTenantById(id).catch(() => undefined);
    if (brand === null) return null;
    if (brand === undefined) return { id, name: id, link: null, state: "unread", madeAt: "", openedAt: null, stoppedAt: null };
    const state = brand.deletingAt ? "deleting" : isStoppedBrand(brand) ? "stopped" : "open";
    return { id, name: brand.tenantName, link: linkNames.get(brand.signupLink?.id ?? "") ?? null, state, madeAt: brand.createdAt, openedAt: brand.lastAdminVisitAt ?? null, stoppedAt: brand.stoppedAt ?? null };
  };
  const brands = (await Promise.all(ids.map(brandRow))).filter((b): b is SignupBrandRow => b !== null);
  return { links: links.map(linkRow), brands, more: { links: olderLinks, brands: olderBrands }, now: new Date(now).toISOString() };
}

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

async function gate(req: Request): Promise<{ ok: true; userId: string } | { ok: false; response: Response }> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSignupLinksEnabled()) return { ok: false, response: json(404, { error: "not_found" }) };
  const ctx = await getAdminContext();
  if (!ctx?.userId) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (!isLoopsOperator(ctx)) return { ok: false, response: json(404, { error: "not_found" }) };
  return { ok: true, userId: ctx.userId };
}

/** GET: the links, and the brands made with them. */
export async function handleListSignupLinks(req: Request): Promise<Response> {
  const g = await gate(req);
  if (!g.ok) return g.response;
  return json(200, await signupLinkLists(platformOrigin() || originFromHeaders(req.headers)));
}

const ChangeSchema = z.discriminatedUnion("action", [
  NewSignupLinkSchema.extend({ action: z.literal("make") }),
  z.object({ action: z.literal("end"), linkId: z.string().regex(SIGNUP_LINK_ID) }).strict(),
  z.object({ action: z.literal("stop"), brandId: z.string().min(1).max(128) }).strict(),
  z.object({ action: z.literal("start"), brandId: z.string().min(1).max(128) }).strict(),
]);

/**
 * POST: make a link, end one, stop a brand made with one, or start it again. A stop or a start that
 * left something undone answers 200 with `left`: the brand is closed or open all the same.
 */
export async function handleChangeSignupLinks(req: Request): Promise<Response> {
  const g = await gate(req);
  if (!g.ok) return g.response;
  const body = ChangeSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return json(400, { error: "invalid_input" });
  const ask = body.data;
  switch (ask.action) {
    case "make": {
      const { action: _action, ...input } = ask;
      return json(201, { id: (await makeSignupLink(input, g.userId)).id });
    }
    case "end":
      return (await endSignupLink(ask.linkId, g.userId)) === "missing" ? json(404, { error: "not_found" }) : json(200, {});
    default:
      return changeBrand(ask.action, ask.brandId, g.userId);
  }
}

async function changeBrand(action: "stop" | "start", brandId: string, actor: string): Promise<Response> {
  // Only a brand somebody made with a link: this tab says nothing of any other.
  if (!(await getTenantById(brandId))?.signupLink) return json(404, { error: "not_found" });
  if (action === "stop") {
    const done = await stopBrand(brandId, { actor });
    if (done.ok) return json(200, { left: done.left !== 0 ? "people_left" : done.pages === "later" ? "pages_left" : null });
    if (done.why === "no_brand") return json(404, { error: "not_found" });
    // This server's own clock: nothing to do about it here, and a minute later another one answers.
    if (done.why === "clock_off") return json(503, { error: "failed" });
    return json(409, { error: done.why === "main_brand" ? "main_brand" : "main_brand_unknown" });
  }
  try {
    const done = await startBrand(brandId, { actor });
    if (done.ok) return json(200, { left: done.pages === "later" ? "pages_not_back" : null });
    // Somebody else started it a moment ago.
    if (done.why === "open") return json(200, { left: null });
    return done.why === "deleting" ? json(409, { error: "deleting" }) : json(404, { error: "not_found" });
  } catch (err) {
    // What came due while it was stopped couldn't all be held back, so it stays stopped.
    const cause = (err as { cause?: { code?: unknown } | null } | null)?.cause;
    console.error("[signup_links] a brand couldn't be started", { tenantId: brandId, code: String(cause?.code ?? "unknown") });
    return json(503, { error: "not_started" });
  }
}
