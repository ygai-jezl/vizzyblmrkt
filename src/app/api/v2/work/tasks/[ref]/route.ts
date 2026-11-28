import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Work's REST read for a person's Work key: get_task, one task by its number (`?include=other_keys` adds other keys' log entries, quoted). */
export async function GET(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  return handleWorkRead(req, "get_task", { ref, ...queryArgs(req.url, { text: ["include"] }) });
}
