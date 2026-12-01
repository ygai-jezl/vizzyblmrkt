import { handleWorkRead, queryArgs } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Work's REST read for a person's Work key: get_plan, a step's plan (`plan` or `build`), with `?version=2` and `?part=2`. */
export async function GET(req: Request, { params }: { params: Promise<{ ref: string; step: string }> }) {
  const { ref, step } = await params;
  return handleWorkRead(req, "get_plan", { ref, step, ...queryArgs(req.url, { numbers: ["version", "part"] }) });
}
