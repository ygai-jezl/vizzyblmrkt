import { respond } from "@/lib/connect/admin";
import { sendIssueBroadcast } from "@/lib/newsletter/broadcastApi";
import { newsletterAdmin } from "@/lib/newsletter/adminGate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ broadcastId: string }> };

/** Send an issue of the brand's newsletter now. Admins only; sending twice is a no-op. */
export async function POST(req: Request, { params }: RouteParams) {
  const gate = await newsletterAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { broadcastId } = await params;
  return respond(await sendIssueBroadcast(gate.ctx, broadcastId));
}
