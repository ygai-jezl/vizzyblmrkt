import { preflight, withCors } from "@/lib/oauth/cors";
import { revokeAnswer } from "@/lib/oauth/tokens";
import { isMcpSignInEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * An app hands a Sign in with YouGrow token back (MCP_SIGN_IN_ENABLED, website builder 9, RFC 7009).
 * Always 200 once on: see src/lib/oauth/tokens.ts. The switch off answers 404.
 */
export async function POST(req: Request) {
  if (!isMcpSignInEnabled()) return notFound();
  return withCors(await revokeAnswer(req), "POST");
}

export async function OPTIONS() {
  return isMcpSignInEnabled() ? preflight("POST") : notFound();
}

function notFound(): Response {
  return Response.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
}
