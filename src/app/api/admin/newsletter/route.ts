import { readJson, respond } from "@/lib/connect/admin";
import { getNewsletter, postNewsletter } from "@/lib/newsletter/adminApi";
import { newsletterAdmin } from "@/lib/newsletter/adminGate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The brand's one newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED): its Settings, the launches and
 * products it can name with each list's count, and, while there is none, the programmes that
 * already have newsletter hubs.
 */
export async function GET(req: Request) {
  const gate = await newsletterAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  return respond(await getNewsletter(gate.ctx));
}

/** Make the newsletter ({ kind: "new", name? }) or pick a programme for it ({ kind: "pick", workspaceId }). */
export async function POST(req: Request) {
  const gate = await newsletterAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return respond(await postNewsletter(gate.ctx, await readJson(req)));
}
