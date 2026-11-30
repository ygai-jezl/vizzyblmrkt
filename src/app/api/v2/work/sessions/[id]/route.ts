import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Work's REST read for a person's Work key: get_session, one coding session with its notes (`?part=2` for the next part). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleWorkRead(req, "get_session", { id, ...queryArgs(req.url, { numbers: ["part"] }) });
}
