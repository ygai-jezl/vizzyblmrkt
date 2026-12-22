import { preflight, withCors } from "@/lib/oauth/cors";
import { authorizationServerDocument, issuerOf } from "@/lib/oauth/metadata";
import { isMcpSignInEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * YouGrow's sign in, described for apps (MCP_SIGN_IN_ENABLED, website builder 9): where to sign in,
 * register and get tokens, with this copy's address as the issuer. The switch off answers 404.
 */
export async function GET(req: Request) {
  const issuer = issuerOf(req);
  if (!isMcpSignInEnabled() || !issuer) return notFound();
  return withCors(Response.json(authorizationServerDocument(issuer), { headers: { "cache-control": "no-store" } }), "GET");
}

export async function OPTIONS() {
  return isMcpSignInEnabled() ? preflight("GET") : notFound();
}

function notFound(): Response {
  return Response.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
}
