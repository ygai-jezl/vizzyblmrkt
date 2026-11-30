import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Work's REST read for a person's Work key: read_transcript, one page of a coding session's
 * transcript (`?part=2&page=3`, `find=cut-off`), for the people who may open it only. `include`
 * takes tool_calls and tool_results repeated (`include=tool_calls&include=tool_results`, as the
 * OpenAPI spec's array is sent) or in one value with commas.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleWorkRead(req, "read_transcript", { id, ...queryArgs(req.url, { text: ["find"], numbers: ["part", "page"], lists: ["include"] }) });
}
