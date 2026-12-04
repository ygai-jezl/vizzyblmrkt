import { isListsApiEnabled } from "@/lib/lists/flags";
import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notFound = () => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/**
 * API v2, a person's Work key (LISTS_API_ENABLED): a page of 50 of one list's entries (`?stage=` one
 * stage's, `?cursor=` the next page): ids, record type and id, stage, stageAt, addedAt and only the
 * values Vizzy may read. Never a name or an address. Off: 404.
 */
export async function GET(req: Request, { params }: { params: Promise<{ listId: string }> }) {
  if (!isListsApiEnabled()) return notFound();
  const { listId } = await params;
  return handleWorkRead(req, "list_entries", { ...queryArgs(req.url, { text: ["stage", "cursor"] }), list_id: listId });
}
