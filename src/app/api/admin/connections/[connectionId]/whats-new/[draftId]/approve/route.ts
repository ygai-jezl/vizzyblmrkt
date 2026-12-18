import { lifecycleAdmin, respond } from "@/lib/connect/admin";
import { approve, whatsNewGate } from "@/lib/whatsNew/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ connectionId: string; draftId: string }> };

/** Approve a What's new draft: its section can then go into a newsletter. */
export async function POST(req: Request, { params }: Params) {
  const off = whatsNewGate();
  if (off) return respond(off);
  const gate = await lifecycleAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { connectionId, draftId } = await params;
  return respond(await approve(gate.ctx, connectionId, draftId));
}
