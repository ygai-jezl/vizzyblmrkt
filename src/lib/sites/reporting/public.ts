import { NextResponse } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { originFromHeaders } from "@/lib/http/origin";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { tenantParamFromUrl } from "@/lib/http/tenantParam";
import { verifyRecaptcha } from "@/lib/security/recaptcha";
import { isRateLimited, resolveTenantForRequest, type RateLimitConfig } from "@/lib/tenant";
import { isSitesPublishEnabled } from "../flags";
import { ReportInputSchema, sendPageReport, type ReportDeps } from "./service";

/**
 * POST /api/report (SITES_PUBLISH_ENABLED): Report this page, from the report form on this same
 * address. The brand comes from `?t=` or the address, as for a sign-up (routing only). Limited per
 * visitor (the counter keeps a hash, never an address), then reCAPTCHA (action "report"), then per
 * page, then kept with no name, address or IP. 410 while the page is taken down. The page's counter
 * comes after reCAPTCHA, so requests that fail it can't use up the page's reports and keep real
 * visitors from reporting it.
 */

/** Per visitor: a few a minute, a dozen an hour. */
export const REPORT_VISITOR_LIMIT: RateLimitConfig = { prefix: "page_report_visitor", burstLimit: 3, hourlyLimit: 12 };
/** Per page, from everyone: enough for a real problem, not a flood. */
export const REPORT_PAGE_LIMIT: RateLimitConfig = { prefix: "page_report_page", burstLimit: 10, hourlyLimit: 60 };

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function handleReport(req: Request, deps: ReportDeps & { limited?: (subject: string, config: RateLimitConfig) => Promise<boolean> } = {}): Promise<Response> {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isSitesPublishEnabled()) return json(404, { error: "not_found" });
  const ctx = await resolveTenantForRequest({ tenantId: tenantParamFromUrl(req.url), origin: originFromHeaders(req.headers) }, deps.controlDb).catch(() => null);
  if (!ctx) return json(404, { error: "unknown_page" });
  const body = ReportInputSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return json(400, { error: "invalid_input" });
  const limited = deps.limited ?? ((subject: string, config: RateLimitConfig) => isRateLimited(subject, config));
  if (await limited(`ip:${clientIp(req.headers)}`, REPORT_VISITOR_LIMIT)) return json(429, { error: "too_many" });
  const captcha = await verifyRecaptcha(body.data.recaptchaToken, "report");
  if (!captcha.ok) return json(400, { error: "captcha_failed" });
  if (await limited(`page:${ctx.tenantId}:${body.data.idea}`, REPORT_PAGE_LIMIT)) return json(429, { error: "too_many" });
  const sent = await sendPageReport(ctx, body.data.idea, { reason: body.data.reason, details: body.data.details }, deps);
  if (!sent.ok) return json(sent.status, { error: sent.error });
  return json(201, { ok: true });
}
