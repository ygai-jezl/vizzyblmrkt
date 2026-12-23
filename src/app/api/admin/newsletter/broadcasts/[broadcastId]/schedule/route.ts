import { readJson, respond } from "@/lib/connect/admin";
import { scheduleIssueBroadcast, unscheduleIssueBroadcast } from "@/lib/newsletter/broadcastApi";
import { newsletterAdmin } from "@/lib/newsletter/adminGate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ broadcastId: string }> };

/** Schedule an issue of the brand's newsletter, or move its time. Admins only. */
export async function POST(req: Request, { params }: RouteParams) {
  const gate = await newsletterAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { broadcastId } = await params;
  return respond(await scheduleIssueBroadcast(gate.ctx, broadcastId, await readJson(req)));
}

/** Cancel a scheduled issue; it goes back to a draft. Admins only. */
export async function DELETE(req: Request, { params }: RouteParams) {
  const gate = await newsletterAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { broadcastId } = await params;
  return respond(await unscheduleIssueBroadcast(gate.ctx, broadcastId));
}
