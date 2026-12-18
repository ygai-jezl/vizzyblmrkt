import { lifecycleAdmin, readJson, respond } from "@/lib/connect/admin";
import { addToNewsletter, whatsNewGate } from "@/lib/whatsNew/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ connectionId: string; draftId: string }> };

/** Put an approved What's new section into a ready newsletter ({ workspaceId, planId }), after its opener. */
export async function POST(req: Request, { params }: Params) {
  const off = whatsNewGate();
  if (off) return respond(off);
  const gate = await lifecycleAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { connectionId, draftId } = await params;
  return respond(await addToNewsletter(gate.ctx, connectionId, draftId, await readJson(req)));
}
