import { lifecycleAdmin, readJson, respond } from "@/lib/connect/admin";
import { patchDraft, whatsNewGate } from "@/lib/whatsNew/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ connectionId: string; draftId: string }> };

/** Change a What's new draft while it is a draft: ticks, kinds, lines, heading or its Markdown. */
export async function PATCH(req: Request, { params }: Params) {
  const off = whatsNewGate();
  if (off) return respond(off);
  const gate = await lifecycleAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { connectionId, draftId } = await params;
  return respond(await patchDraft(gate.ctx, connectionId, draftId, await readJson(req)));
}
