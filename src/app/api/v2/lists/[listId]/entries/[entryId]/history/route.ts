import { isListsApiEnabled } from "@/lib/lists/flags";
import { handleWorkRead } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notFound = () => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** API v2, a person's Work key (LISTS_API_ENABLED): one entry's joins, stage moves and removals, newest first. Off: 404. */
export async function GET(req: Request, { params }: { params: Promise<{ listId: string; entryId: string }> }) {
  if (!isListsApiEnabled()) return notFound();
  const { listId, entryId } = await params;
  return handleWorkRead(req, "entry_history", { list_id: listId, entry_id: entryId });
}
