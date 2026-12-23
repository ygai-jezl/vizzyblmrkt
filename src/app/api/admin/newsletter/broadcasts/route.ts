import { readJson, respond } from "@/lib/connect/admin";
import { createIssueBroadcast } from "@/lib/newsletter/broadcastApi";
import { newsletterAdmin } from "@/lib/newsletter/adminGate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Make the broadcast for an issue of the brand's newsletter, from its ready Newsletter hub. Admins only. */
export async function POST(req: Request) {
  const gate = await newsletterAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return respond(await createIssueBroadcast(gate.ctx, await readJson(req)));
}
