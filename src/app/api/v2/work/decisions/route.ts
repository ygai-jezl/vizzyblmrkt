import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Work's REST read for a person's Work key: list_decisions, one task's with `?ref=76`, else the organisation's last 14 days. */
export async function GET(req: Request) {
  return handleWorkRead(req, "list_decisions", queryArgs(req.url, { text: ["ref"] }));
}
