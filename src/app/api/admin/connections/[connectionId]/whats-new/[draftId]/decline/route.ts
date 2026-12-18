import { lifecycleAdmin, respond } from "@/lib/connect/admin";
import { decline, whatsNewGate } from "@/lib/whatsNew/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ connectionId: string; draftId: string }> };

/** Decline a What's new draft. */
export async function POST(req: Request, { params }: Params) {
  const off = whatsNewGate();
  if (off) return respond(off);
  const gate = await lifecycleAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { connectionId, draftId } = await params;
  return respond(await decline(gate.ctx, connectionId, draftId));
}
