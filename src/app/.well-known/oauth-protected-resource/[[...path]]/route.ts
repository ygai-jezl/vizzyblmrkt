import { preflight, withCors } from "@/lib/oauth/cors";
import { issuerOf, protectedResourceDocument, requestOrigin, serverOfDocumentPath } from "@/lib/oauth/metadata";
import { isSignInServerOn } from "@/lib/oauth/resources";
import { isMcpSignInEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A server's own public document for Sign in with YouGrow (MCP_SIGN_IN_ENABLED, website builder 9):
 * `/.well-known/oauth-protected-resource/api/mcp/sites` and `.../api/mcp/work`, each naming the
 * exact address the app called and who signs people in for it. The bare root names Sites. Any other
 * path, a server that's off, or the switch off answers 404.
 */
export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const { path } = await params;
  const server = serverOfDocumentPath(path ?? []);
  const origin = requestOrigin(req);
  if (!server || !isSignInServerOn(server) || !origin) return notFound();
  return withCors(Response.json(protectedResourceDocument(server, origin, issuerOf(req)), { headers: { "cache-control": "no-store" } }), "GET");
}

export async function OPTIONS() {
  return isMcpSignInEnabled() ? preflight("GET") : notFound();
}

function notFound(): Response {
  return Response.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
}
