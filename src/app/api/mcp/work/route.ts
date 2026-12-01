import { handleWorkMcp } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The Work MCP server for a person's Work key (WORK_KEYS_ENABLED, K's Work slice): Streamable HTTP,
 * stateless, JSON answers only. Auth: the key as a Bearer token; the brand and the person come from
 * the key, read live, never from the request. GET and DELETE answer 405: it opens no event stream
 * and keeps no session to end.
 */
export async function POST(req: Request) {
  return handleWorkMcp(req);
}

export async function GET(req: Request) {
  return handleWorkMcp(req);
}

export async function DELETE(req: Request) {
  return handleWorkMcp(req);
}
