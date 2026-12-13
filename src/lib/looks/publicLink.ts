import { fixedWindowExceeded } from "@/lib/analytics/viewIngest";
import { clientIp } from "@/lib/http/clientIp";
import { loadThemeInput, type ThemeDeps } from "@/lib/raise/docs/theme";
import { isSitesLooksEnabled } from "@/lib/sites/flags";
import { getTenantById } from "@/lib/tenant";
import { isLocalOrigin, isVerifiedOrigin, normaliseOrigin } from "@/lib/sites/origins";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { lookCss } from "./css";
import { DESIGN_TOKENS_TYPE, lookTokens } from "./designTokens";
import { brandLookKey, pageLookOf } from "./looks";
import { pageTokens } from "./tokens";

/**
 * The public look links (SITES_LOOKS_ENABLED): GET /looks/<brand id>/look.css and
 * /looks/<brand id>/look.tokens.json, for any page, build tool or editor to read.
 *
 * Only a brand that has picked a look answers. With the switch off, before a look is picked, for
 * a brand that doesn't exist, a malformed id or any other file, the answer is the same 404, so
 * the links can't be used to find out which brands use YouGrow. What goes out is only colours,
 * font names and the brand's own font files (allowlisted in css.test.ts). Kept built in the instance
 * for a minute (LOOK_MEMO_MS), then cached for 4 more (LOOK_CACHE), so a change shows within 5
 * minutes. Open to any site, no cookies.
 *
 * Font addresses in look.css are relative (/api/brand-font/...): a url() in a stylesheet resolves
 * against the stylesheet's own address, so fonts load from the YouGrow that served it. Never the
 * request's own URL (behind App Hosting that is the container's 0.0.0.0:8080) and never a header a
 * caller sets, since the answer is cached for everyone.
 */

export const LOOK_FILES = ["look.css", "look.tokens.json"] as const;
export type LookFile = (typeof LOOK_FILES)[number];

const TENANT_ID = /^ten_[a-z0-9][a-z0-9_-]{0,62}$/;
/** Calls a minute from one address, kept in the instance like the view beacon's. */
export const LOOK_READS_PER_MINUTE = 120;
/** How long a brand's built answer (or its 404) is kept in the instance, and how many brands are. */
export const LOOK_MEMO_MS = 60_000;
export const LOOK_MEMO_MAX = 1_000;
const LOOK_CACHE = "public, max-age=240, s-maxage=240";

type Built = { css: string; tokens: string } | null;
const memo = new Map<string, { at: number; built: Built }>();

/** For tests: forget every kept answer. */
export function forgetLookMemo(): void {
  memo.clear();
}

function remember(tenantId: string, at: number, built: Built): void {
  memo.delete(tenantId);
  memo.set(tenantId, { at, built });
  // The oldest kept brand goes first once the instance keeps LOOK_MEMO_MAX.
  while (memo.size > LOOK_MEMO_MAX) memo.delete(memo.keys().next().value!);
}

const notFound = () =>
  new Response(JSON.stringify({ error: "not_found" }), {
    status: 404,
    headers: { "content-type": "application/json", "cache-control": "public, max-age=60", "access-control-allow-origin": "*" },
  });

export interface LookLinkDeps extends ThemeDeps {
  nowMs?: number;
}

/** Both files for a brand, or null when it doesn't answer (none, suspended, no look picked). */
async function build(tenantId: string, deps: LookLinkDeps): Promise<Built> {
  const tenant = await (deps.loadTenant ?? getTenantById)(tenantId).catch(() => null);
  // A suspended brand answers like one that doesn't exist.
  const key = tenant && tenant.status !== "suspended" ? brandLookKey(tenant) : null;
  if (!tenant || !key) return null;
  const ctx: TenantContext = { tenantId: tenant.id, region: tenant.region, source: "system" };
  const { tenant: _t, ...input } = await loadThemeInput(ctx, { ...deps, loadTenant: async () => tenant });
  const tokens = pageTokens(input, key);
  if (!tokens) return null;
  const label = pageLookOf(key)!.label;
  return { css: lookCss(tokens, label), tokens: JSON.stringify(lookTokens(tokens, label), null, 2) };
}

/** The answer for one look link. */
export async function serveLook(req: Request, tenantId: string, file: string, deps: LookLinkDeps = {}): Promise<Response> {
  if (!isSitesLooksEnabled()) return notFound();
  if (!TENANT_ID.test(tenantId) || !(LOOK_FILES as readonly string[]).includes(file)) return notFound();
  const now = deps.nowMs ?? Date.now();
  const kept = memo.get(tenantId);
  let built: Built;
  if (kept && now - kept.at < LOOK_MEMO_MS) {
    built = kept.built;
  } else {
    if (fixedWindowExceeded(`sites_look:${clientIp(req.headers)}`, now, LOOK_READS_PER_MINUTE)) {
      return new Response(JSON.stringify({ error: "too_many" }), { status: 429, headers: { "content-type": "application/json", "retry-after": "60" } });
    }
    built = await build(tenantId, deps);
    remember(tenantId, now, built);
  }
  if (!built) return notFound();
  const shared = { "cache-control": LOOK_CACHE, "access-control-allow-origin": "*", "x-content-type-options": "nosniff" };
  if (file === "look.css") return new Response(built.css, { status: 200, headers: { ...shared, "content-type": "text/css; charset=utf-8" } });
  return new Response(built.tokens, { status: 200, headers: { ...shared, "content-type": `${DESIGN_TOKENS_TYPE}; charset=utf-8` } });
}

/**
 * Whether a brand font may load on the page asking (the `Origin` of an `@font-face` request): with
 * the look links on, on the brand's verified origins and on a person's own computer. A font is a
 * brand asset that may be licensed for the brand's own sites only, so never for any site.
 */
export function fontOriginAllowed(originHeader: string | null, tenant: Pick<Tenant, "allowedOrigins"> | null): string | null {
  if (!isSitesLooksEnabled() || !tenant) return null;
  const origin = normaliseOrigin(originHeader);
  if (!origin) return null;
  return isLocalOrigin(origin) || isVerifiedOrigin(origin, tenant.allowedOrigins ?? []) ? origin : null;
}
