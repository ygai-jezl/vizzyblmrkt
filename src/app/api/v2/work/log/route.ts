import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Work's REST read for a person's Work key: get_log, today unless `?day=YYYY-MM-DD`. */
export async function GET(req: Request) {
  return handleWorkRead(req, "get_log", queryArgs(req.url, { text: ["day"] }));
}
