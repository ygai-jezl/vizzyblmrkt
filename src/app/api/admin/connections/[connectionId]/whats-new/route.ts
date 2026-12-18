import { lifecycleAdmin, readJson, respond } from "@/lib/connect/admin";
import { getWhatsNew, postDraft, whatsNewGate } from "@/lib/whatsNew/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** A draft reads GitHub (15s at most), then sorts, writes and checks with the model: about two minutes at worst. */
export const maxDuration = 180;

type Params = { params: Promise<{ connectionId: string }> };

/**
 * A product's What's new (NEWSLETTER_WHATS_NEW_ENABLED): its setting, newest drafts and the latest in
 * full. `?preview=1` adds what a fresh read finds now, sorted by fixed rules only (no AI).
 */
export async function GET(req: Request, { params }: Params) {
  const off = whatsNewGate();
  if (off) return respond(off);
  const gate = await lifecycleAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const preview = new URL(req.url).searchParams.get("preview") === "1";
  return respond(await getWhatsNew(gate.ctx, (await params).connectionId, { preview }));
}

/** Draft What's new from the pull requests merged since the last approved draft ({ from?, ticks?, kinds? }). */
export async function POST(req: Request, { params }: Params) {
  const off = whatsNewGate();
  if (off) return respond(off);
  const gate = await lifecycleAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return respond(await postDraft(gate.ctx, (await params).connectionId, await readJson(req)));
}
