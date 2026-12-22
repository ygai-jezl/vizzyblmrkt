import { preflight, withCors } from "@/lib/oauth/cors";
import { registerApp } from "@/lib/oauth/register";
import { isMcpSignInEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Self registration for Sign in with YouGrow (MCP_SIGN_IN_ENABLED, website builder 9), for apps
 * that don't publish a page about themselves. No session and no secret: see src/lib/oauth/register.ts.
 * The switch off answers 404.
 */
export async function POST(req: Request) {
  if (!isMcpSignInEnabled()) return notFound();
  return withCors(await registerApp(req), "POST");
}

export async function OPTIONS() {
  return isMcpSignInEnabled() ? preflight("POST") : notFound();
}

function notFound(): Response {
  return Response.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
}
