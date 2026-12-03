import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import type { AdminGate } from "@/lib/connect/admin";
import { siteOf } from "@/lib/knowledge/site";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isRateLimited } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { isStoredSite } from "@/lib/types/pressSignals";
import { isPublisherSuggestEnabled } from "./flags";
import { dismissSuggestion, suggestionsForScreen, type PressSignalDeps } from "./pressSignals";

/**
 * The APIs behind Suggested on Brand › Who we watch › Publishers (PUBLISHER_SUGGEST_ENABLED): origin,
 * switch, sign-in, admin (to dismiss) and the brand's access to Publishers, in that order, as the
 * Publishers APIs are. Members read the suggestions; admins dismiss one. Watch is the Publishers
 * API's own (its limits and messages). Nothing here reads or writes a competitor or the strategy.
 */

async function gate(req: Request, admin: boolean): Promise<AdminGate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isPublisherSuggestEnabled()) return { ok: false, response: NextResponse.json({ error: "publisher_suggest_disabled" }, { status: 503 }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (admin && ctx.role !== "admin") return { ok: false, response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  if (!(await brandCanUse(ctx, "publishers"))) return { ok: false, response: NextResponse.json({ error: "not_included" }, { status: 403 }) };
  return { ok: true, ctx };
}

export const suggestionsAdmin = (req: Request) => gate(req, true);
export const suggestionsReader = (req: Request) => gate(req, false);

/** Dismiss: twenty an hour per brand. */
export const DISMISS_LIMIT = { prefix: "publishers_dismiss", burstLimit: 10, hourlyLimit: 20 };

export type SuggestApiDeps = PressSignalDeps & { limit?: typeof isRateLimited };

const noStore = { "cache-control": "no-store" };

/** The suggestions as the tab shows them: none dismissed, none watched now. */
export async function suggestionsFromRequest(ctx: TenantContext, deps: SuggestApiDeps = {}): Promise<Response> {
  return NextResponse.json({ suggestions: await suggestionsForScreen(ctx, deps) }, { headers: noStore });
}

const DismissBody = z.object({ action: z.literal("dismiss"), site: z.string().trim().min(3).max(253) });

/** Dismiss a suggested site for good: it leaves the list and is never suggested again. Answers the list as it now stands. */
export async function dismissFromRequest(ctx: TenantContext, body: unknown, deps: SuggestApiDeps = {}): Promise<Response> {
  const parsed = DismissBody.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  // "www.health-desk.example" or "https://news.health-desk.example/a" are the site "health-desk.example".
  const site = siteOf(parsed.data.site);
  if (!isStoredSite(site)) return NextResponse.json({ error: "site_invalid" }, { status: 400 });
  if (await (deps.limit ?? isRateLimited)(`tenant:${ctx.tenantId}`, DISMISS_LIMIT, { db: deps.db })) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  await dismissSuggestion(ctx, site, deps);
  return suggestionsFromRequest(ctx, deps);
}
