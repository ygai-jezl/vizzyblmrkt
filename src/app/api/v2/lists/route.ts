import { isListsApiEnabled } from "@/lib/lists/flags";
import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notFound = () => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/**
 * API v2, a person's Work key (LISTS_API_ENABLED): the lists in the key's brand with their stage
 * counts, or one with `?list_id=`. Never a name. Off: 404.
 */
export async function GET(req: Request) {
  if (!isListsApiEnabled()) return notFound();
  return handleWorkRead(req, "list_lists", queryArgs(req.url, { text: ["list_id"] }));
}
