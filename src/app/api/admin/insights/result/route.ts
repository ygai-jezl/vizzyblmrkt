import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { isBrandResultEnabled } from "@/lib/results/flags";
import { lastWeekInWords } from "@/lib/results/lastWeek";
import { optionFor, resultOptions, type ResultOption } from "@/lib/results/options";
import { siteActions, type AccountActions } from "@/lib/results/siteActions";
import { getTenantById } from "@/lib/tenant";
import { setTenantResultPick } from "@/lib/tenant/control";
import type { TenantContext } from "@/lib/tenant/types";
import { numberKey } from "@/lib/types/brandResult";

/**
 * Insights › Overview › What do you want more of? (BRAND_RESULT_ENABLED), for this brand. Admins.
 *
 * GET ?number= says what one of the numbers it can pick came to last week. The page asks for each as
 * it is chosen, so opening it never calls a tool. GET ?actions=1 lists what the brand's site marks,
 * account by account, with what each came to last week. PUT { number } picks one. A number is named by
 * its key (numberKey) and must be one the brand can pick now, which for something on its site is asked
 * of the tool that sees it: what it is called and where it comes from are ours to say, never the
 * request's.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The longest is an action on a site: 100 characters of its own, each up to two of these. */
const KeySchema = z.string().min(1).max(300);
const SaveSchema = z.object({ number: KeySchema }).strict();
const NO_STORE = { headers: { "cache-control": "no-store" } };
const failed = (error: string, status: number) => NextResponse.json({ error }, { status });

async function adminOnly(): Promise<TenantContext | NextResponse> {
  if (!isBrandResultEnabled()) return failed("brand_result_disabled", 503);
  const ctx = await getAdminContext();
  if (!ctx) return failed("unauthorized", 401);
  return ctx.role === "admin" ? ctx : failed("forbidden", 403);
}

/** What the brand's site marks, from every account that sees it, or from the one named. */
async function onSite(ctx: TenantContext, connectionId?: string): Promise<AccountActions[] | NextResponse> {
  const [{ site }, brand] = await Promise.all([resultOptions(ctx), getTenantById(ctx.tenantId)]);
  if (!brand) return failed("not_found", 404);
  if (site?.state === "unread") return failed("unread", 503);
  const accounts = site?.state === "ready" ? site.accounts.filter((a) => connectionId === undefined || a.connectionId === connectionId) : [];
  return accounts.length ? siteActions(ctx, brand, accounts) : failed("not_offered", 400);
}

/** The number this key names, among those the brand can pick now. A list that couldn't be read is never "you can't pick that". */
async function offered(ctx: TenantContext, key: string): Promise<ResultOption | NextResponse> {
  if (key.startsWith("action|")) {
    const found = await onSite(ctx, key.split("|")[1]);
    if (found instanceof NextResponse) return found;
    const option = found.flatMap((a) => a.actions).find((x) => numberKey(x.number) === key);
    return option ?? (found.some((a) => a.problem) ? failed("unread", 503) : failed("not_offered", 400));
  }
  const options = await resultOptions(ctx);
  const option = optionFor(options, key);
  if (option) return option;
  const list = key.startsWith("payments|") ? options.payments : options.app;
  return list?.state === "unread" ? failed("unread", 503) : failed("not_offered", 400);
}

/** Our own records couldn't be read: said as that, and never as nothing there. */
function unread(what: string, err: unknown): NextResponse {
  console.warn(`[results] ${what}:`, err instanceof Error ? err.message : err);
  return failed("unread", 503);
}

export async function GET(req: Request) {
  const ctx = await adminOnly();
  if (ctx instanceof NextResponse) return ctx;
  const asked = new URL(req.url).searchParams;
  if (asked.get("actions") === "1") {
    const accounts = await onSite(ctx).catch((err) => unread("what the site marks couldn't be listed", err));
    return accounts instanceof NextResponse ? accounts : NextResponse.json({ accounts }, NO_STORE);
  }
  const key = KeySchema.safeParse(asked.get("number"));
  if (!key.success) return failed("invalid_input", 400);
  try {
    const [option, brand] = await Promise.all([offered(ctx, key.data), getTenantById(ctx.tenantId)]);
    if (option instanceof NextResponse) return option;
    if (!brand) return failed("not_found", 404);
    return NextResponse.json({ said: await lastWeekInWords(ctx, brand, option) }, NO_STORE);
  } catch (err) {
    return unread("last week couldn't be counted", err);
  }
}

export async function PUT(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await adminOnly();
  if (ctx instanceof NextResponse) return ctx;
  const parsed = SaveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return failed("invalid_input", 400);
  try {
    const option = await offered(ctx, parsed.data.number);
    if (option instanceof NextResponse) return option;
    if (!(await setTenantResultPick(ctx.tenantId, { ...option, by: ctx.userId ?? null }))) return failed("not_found", 404);
    return NextResponse.json({ number: parsed.data.number }, NO_STORE);
  } catch (err) {
    return unread("the number couldn't be saved", err);
  }
}
