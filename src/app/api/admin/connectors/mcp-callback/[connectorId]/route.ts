import { NextResponse } from "next/server";
import { integrationsHopAdmin } from "@/lib/integrations/admin";
import { isConnectorsEnabled } from "@/lib/connectors/flags";
import { humanActor } from "@/lib/connectors/grants";
import { connectorsOff } from "@/lib/connectors/http";
import { finishMcpSignIn } from "@/lib/connectors/oauth/signIn";
import { mcpCallbackPath } from "@/lib/connectors/oauth/paths";
import { isMcpSignInConnector } from "@/lib/connectors/oauth/signIn";
import { signInReturnPath } from "@/lib/connectors/signIn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Where a vendor's authorization server sends the browser back after a sign in to one connector's
 * MCP server (ADR-0046). Each connector has its own address, which its client lists as its only
 * redirect address, so a code meant for one connector's sign in never lands in another's. The
 * redirect is cross-site, so there is no origin check here: the state the vendor hands back is only
 * the attempt's random nonce, and this attempt's cookie (path scoped to this address) holds the
 * signed state, which must name this address's connector. The cookie, the single use server record,
 * the admin match, the issuer and PKCE do that job (src/lib/connectors/oauth/signIn.ts).
 * Admins only. Every answer is a redirect into the app by path (never built from the request's
 * host), with no code or token in it, and clears this attempt's cookie when the state names it.
 */
function redirect(path: string, cookieName: string | null, connectorId: string | null): NextResponse {
  const res = new NextResponse(null, { status: 303, headers: { location: path, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  if (cookieName && connectorId) res.cookies.delete({ name: cookieName, path: mcpCallbackPath(connectorId) });
  return res;
}

export async function GET(req: Request, { params }: { params: Promise<{ connectorId: string }> }) {
  if (!isConnectorsEnabled()) return connectorsOff();
  const { connectorId } = await params;
  // Only a connector that signs in to its MCP server has a callback here.
  const known = isMcpSignInConnector(connectorId) ? connectorId : null;
  const gate = await integrationsHopAdmin();
  if (!gate.ok && gate.why === "signed_out") return redirect("/login", null, null);
  if (!gate.ok) return redirect(signInReturnPath(null, { status: "error", reason: "forbidden" }), null, null);
  if (!known) return redirect(signInReturnPath(null, { status: "error", reason: "bad_state" }), null, null);
  const done = await finishMcpSignIn(gate.ctx, humanActor(gate.ctx), { connectorId: known, query: new URL(req.url).searchParams, cookieHeader: req.headers.get("cookie") });
  if (!done.ok) return redirect(signInReturnPath(done.connectorId, { status: "error", reason: done.reason }), done.cookieName, known);
  return redirect(signInReturnPath(done.connectorId, { status: "connected", connection: done.connectionId, ...(done.reconnected ? { reconnected: "1" } : {}) }), done.cookieName, known);
}
