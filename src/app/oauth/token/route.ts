import { preflight, withCors } from "@/lib/oauth/cors";
import { tokenAnswer } from "@/lib/oauth/tokens";
import { isMcpSignInEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Tokens for Sign in with YouGrow (MCP_SIGN_IN_ENABLED, website builder 9): a one time code and its
 * PKCE secret for a pair, or a refresh token for the next pair, as a form or JSON. No session and no
 * app secret: see src/lib/oauth/tokens.ts. The switch off answers 404.
 */
export async function POST(req: Request) {
  if (!isMcpSignInEnabled()) return notFound();
  return withCors(await tokenAnswer(req), "POST");
}

export async function OPTIONS() {
  return isMcpSignInEnabled() ? preflight("POST") : notFound();
}

function notFound(): Response {
  return Response.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
}
