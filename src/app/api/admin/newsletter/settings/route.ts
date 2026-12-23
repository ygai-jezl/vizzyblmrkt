import { readJson, respond } from "@/lib/connect/admin";
import { putNewsletterSettings } from "@/lib/newsletter/adminApi";
import { newsletterAdmin } from "@/lib/newsletter/adminGate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Save the newsletter's name and Settings: who gets it and what goes in each issue. */
export async function PUT(req: Request) {
  const gate = await newsletterAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return respond(await putNewsletterSettings(gate.ctx, await readJson(req)));
}
