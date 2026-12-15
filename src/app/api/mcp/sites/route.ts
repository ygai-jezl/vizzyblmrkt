import { handleSitesMcp } from "@/lib/sites/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * YouGrow's Sites server for an AI editor (SITES_MCP_ENABLED, slice 4): Streamable HTTP,
 * stateless, JSON answers only. Auth: a Work key with Sites ticked, as a Bearer token; the brand
 * and the person come from the key, read live, never from the request. GET and DELETE answer 405:
 * it opens no event stream and keeps no session to end.
 */
export async function POST(req: Request) {
  return handleSitesMcp(req);
}

export async function GET(req: Request) {
  return handleSitesMcp(req);
}

export async function DELETE(req: Request) {
  return handleSitesMcp(req);
}
