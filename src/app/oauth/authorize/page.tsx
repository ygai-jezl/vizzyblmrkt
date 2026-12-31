import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AllowScreen, RefusedScreen, SignInAgainScreen } from "@/components/oauth/AllowScreen";
import { adminContextForBrand } from "@/lib/auth/session";
import { clientIp } from "@/lib/http/clientIp";
import { checkAuthorizeRequest, isFreshSignIn, openAllow, type AuthorizeQuery } from "@/lib/oauth/authorize";
import { clientPagePath } from "@/lib/oauth/clientMetadata";
import { copyOrigins, issuerOf } from "@/lib/oauth/metadata";
import { isLoopbackHost, redirectHost } from "@/lib/oauth/redirects";
import { resourceUrl } from "@/lib/oauth/resources";
import { SIGN_IN_LIMITS } from "@/lib/oauth/types";
import { isRateLimited } from "@/lib/tenant";
import { isMcpSignInEnabled, isWorkRulesEnabled } from "@/lib/work/flags";

export const dynamic = "force-dynamic";

/**
 * Sign in with YouGrow's page (MCP_SIGN_IN_ENABLED, website builder 9), opened in the browser by an
 * AI app. In order: the request is checked (src/lib/oauth/authorize.ts) before anything else, then
 * the person signs in, fresh within 10 minutes, then picks a brand and allows. The switch off
 * answers 404.
 */

/** The page's own path and query, for coming back after a sign in. */
function herePath(q: AuthorizeQuery): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (Array.isArray(v)) for (const one of v) params.append(k, one);
    else if (typeof v === "string") params.append(k, v);
  }
  const query = params.toString();
  return query ? `/oauth/authorize?${query}` : "/oauth/authorize";
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<AuthorizeQuery> }) {
  if (!isMcpSignInEnabled()) notFound();
  const q = await searchParams;
  const h = await headers();
  const asked = { headers: h };

  // One address, then everyone, since an address can be made up.
  if (
    (await isRateLimited(clientIp(h), { prefix: "oauth_authorize", burstLimit: SIGN_IN_LIMITS.authorizeMinute, hourlyLimit: SIGN_IN_LIMITS.authorizeMinute * 10 })) ||
    (await isRateLimited("everyone", { prefix: "oauth_authorize_all", burstLimit: SIGN_IN_LIMITS.authorizeAllMinute, hourlyLimit: SIGN_IN_LIMITS.authorizeAllMinute * 10 }))
  ) {
    return <RefusedScreen why="too_many" />;
  }

  let check: Awaited<ReturnType<typeof checkAuthorizeRequest>>;
  try {
    check = await checkAuthorizeRequest(q, { origins: copyOrigins(asked), issuer: issuerOf(asked) });
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[oauth] authorize check failed", error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return <RefusedScreen why="unavailable" />;
  }
  if (!check.ok) {
    if ("page" in check) return <RefusedScreen why={check.page} detail={check.detail} />;
    redirect(check.back);
  }

  const here = herePath(q);
  const session = await adminContextForBrand(null);
  if (!session || !session.home.userId) redirect(`/login?next=${encodeURIComponent(here)}`);
  if (!isFreshSignIn(session.signedInAt, new Date())) return <SignInAgainScreen here={here} />;

  const { request } = check;
  // Each Allow page keeps a request and reads the person's brands, so a person opens only so many.
  if (await isRateLimited(`user:${session.home.userId}`, { prefix: "oauth_allow_page", burstLimit: SIGN_IN_LIMITS.allowPageMinute, hourlyLimit: SIGN_IN_LIMITS.allowPageMinute * 10 })) {
    return <RefusedScreen why="too_many" />;
  }
  let page: Awaited<ReturnType<typeof openAllow>>;
  try {
    page = await openAllow(request, session.home);
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[oauth] allow page failed", error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return <RefusedScreen why="unavailable" />;
  }
  const backHost = redirectHost(request.redirectUri);
  return (
    <AllowScreen
      app={{ name: request.client.name, host: request.client.host, path: request.client.host ? clientPagePath(request.client.clientId) : null }}
      back={{ host: backHost, local: isLoopbackHost(backHost) }}
      server={request.server}
      rules={isWorkRulesEnabled()}
      products={page.products}
      address={resourceUrl(issuerOf(asked), request.server)}
      brands={page.brands}
      request={page.request}
      signedInAs={session.home.email ?? session.home.userId}
      here={here}
    />
  );
}
