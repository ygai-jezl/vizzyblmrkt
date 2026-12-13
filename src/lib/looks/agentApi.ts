import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { BRAND_KIT_LOOK_ROUTE } from "@/lib/content/brandKit";
import type { ThemeDeps } from "@/lib/raise/docs/theme";
import type { TenantContext } from "@/lib/tenant/types";
import { isSitesLooksEnabled } from "@/lib/sites/flags";
import { pageLookOf } from "./looks";
import { lookView } from "./view";
import { NO_LOOK_YET } from "./words";

/**
 * For Vizzy (SITES_LOOKS_ENABLED): the brand's look, so it can answer "what's our look?" and say
 * what each look is like. The look and its line (or that none is picked yet), the six looks,
 * whether new decks start in it, the colour and fonts every look starts from, and the two public
 * links once a look is picked. Brand-wide; no person's data. Read only: a person picks the look on
 * Brand › Look. Auth is the signed canvas capability token (the tenant comes from it).
 */

export type ApiResult = { status: number; body: unknown; refs?: string[] };

const NOTE = "Vizzy only reads the look. A person picks it on Brand › Look, and pages, the waitlist on the brand's own pages and new decks follow.";

export function looksAgentGate(req: Request): { ok: true; ctx: TenantContext } | { ok: false; result: ApiResult } {
  if (!isSitesLooksEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  return { ok: true, ctx: tenantContextFromCanvasToken(verified.claims) };
}

export async function agentLook(ctx: TenantContext, deps: ThemeDeps = {}, origin?: string): Promise<ApiResult> {
  const view = await lookView(ctx, deps, origin);
  const picked = view.key ? pageLookOf(view.key)! : null;
  return {
    status: 200,
    body: {
      // null = no look picked yet: pages and the waitlist keep their own styles, decks start in Clean.
      look: picked ? { key: picked.key, label: picked.label, line: picked.line, decks: view.decks } : null,
      ...(picked ? {} : { noLook: NO_LOOK_YET }),
      looks: view.choices.map((c) => ({ key: c.key, label: c.label, line: c.line, decks: c.deck })),
      colour: view.colour,
      fonts: view.fonts,
      links: view.links,
      canPick: ctx.role === "admin",
      url: BRAND_KIT_LOOK_ROUTE,
      note: NOTE,
    },
  };
}
