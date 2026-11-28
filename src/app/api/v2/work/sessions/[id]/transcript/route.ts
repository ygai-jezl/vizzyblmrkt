import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Work's REST read for a person's Work key: read_transcript, one page of a coding session's
 * transcript (`?part=2&page=3`, `include=tool_calls,tool_results`, `find=cut-off`), for the people
 * who may open it only.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { include, ...args } = queryArgs(req.url, { text: ["find", "include"], numbers: ["part", "page"] });
  const list = typeof include === "string" ? include.split(",").map((x) => x.trim()).filter(Boolean) : undefined;
  return handleWorkRead(req, "read_transcript", { id, ...args, ...(list ? { include: list } : {}) });
}
