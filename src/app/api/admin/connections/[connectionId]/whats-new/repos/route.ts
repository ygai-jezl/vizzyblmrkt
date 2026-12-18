import { lifecycleAdmin, respond } from "@/lib/connect/admin";
import { getRepos, whatsNewGate } from "@/lib/whatsNew/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ connectionId: string }> };

/** The brand's GitHub App repositories a product's What's new may read, with Learn from repo's picks first. */
export async function GET(req: Request, { params }: Params) {
  const off = whatsNewGate();
  if (off) return respond(off);
  const gate = await lifecycleAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  return respond(await getRepos(gate.ctx, (await params).connectionId));
}
