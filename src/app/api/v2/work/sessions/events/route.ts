import { handleWorkSessionEvent } from "@/lib/work/keys/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The hook's door for a person's Work key (K's Work slice, plan section 6b): one coding session
 * event, start, stop, compact or end, from the work-hook command on their own computer. It takes
 * session events and nothing else: no task, plan or decision is written through REST.
 */
export async function POST(req: Request) {
  return handleWorkSessionEvent(req);
}
