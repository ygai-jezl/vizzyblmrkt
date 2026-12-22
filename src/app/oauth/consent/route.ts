import { adminContextForBrand } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { readRequestTextCapped } from "@/lib/http/readBody";
import { consent, ConsentBodySchema } from "@/lib/oauth/consent";
import { issuerOf } from "@/lib/oauth/metadata";
import { SIGN_IN_LIMITS } from "@/lib/oauth/types";
import { ALLOW_REFUSALS, type AllowRefusal } from "@/lib/oauth/words";
import { isRateLimited } from "@/lib/tenant";
import { isMcpSignInEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** An Allow's body: the request, a brand id and the access. */
const BODY_MAX = 2_000;

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

const refused = (status: number, error: AllowRefusal) => json(status, { error, message: ALLOW_REFUSALS[error] });

/**
 * Allow or Cancel on Sign in with YouGrow's page (MCP_SIGN_IN_ENABLED, website builder 9). Only
 * from the page itself: the request must come from this copy's own origin, with the person's
 * session, and carry the page's one time request, which is theirs and unused
 * (src/lib/oauth/consent.ts). The answer names the app's address; the page goes there. The switch
 * off answers 404.
 */
export async function POST(req: Request) {
  if (!isMcpSignInEnabled()) return json(404, { error: "not_found" });
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  // The page's fetch always sends its origin; a request without one didn't come from it.
  if (!req.headers.get("origin")) return json(403, { error: "bad_origin" });
  const text = await readRequestTextCapped(req, BODY_MAX);
  let raw: unknown = null;
  try {
    raw = text === null ? null : JSON.parse(text);
  } catch {
    raw = null;
  }
  const parsed = ConsentBodySchema.safeParse(raw);
  if (!parsed.success) return refused(400, "invalid_input");
  const body = parsed.data;
  const session = await adminContextForBrand(body.deny ? null : (body.brandId ?? null));
  if (!session || !session.home.userId) return refused(401, "sign_in_again");
  if (await isRateLimited(`user:${session.home.userId}`, { prefix: "oauth_allow", burstLimit: SIGN_IN_LIMITS.allowMinute, hourlyLimit: SIGN_IN_LIMITS.allowMinute * 10 })) {
    return refused(429, "too_many");
  }
  const r = await consent(body, session, issuerOf(req));
  return r.ok ? json(200, { redirect: r.redirect }) : refused(r.status, r.error);
}
