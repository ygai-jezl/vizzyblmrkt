import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Work's REST read for a person's Work key: list_tasks, with its filters from the query. */
export async function GET(req: Request) {
  return handleWorkRead(req, "list_tasks", queryArgs(req.url, { text: ["status", "stage", "brand"], flags: ["must_have", "checks_due", "ready", "agent_can_build", "plan_waiting"] }));
}
