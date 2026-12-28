import { NextResponse } from "next/server";
import { z } from "zod";
import { integrationsAdmin } from "@/lib/integrations/admin";
import { isMailchimpConnectEnabled } from "@/lib/mailchimp/flags";
import { disconnectMailchimp, mailchimpAudiences, mailchimpConnection, mailchimpWebhookOrigin } from "@/lib/mailchimp/connection";
import { isMailchimpConnectable } from "@/lib/mailchimp/connectable";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The Mailchimp row on Settings › Connections (MAILCHIMP_CONNECT_ENABLED). GET says whether the
 * brand's own account is connected and still works (members may look), POST lists the audiences a
 * key can see so an admin can pick one, and DELETE disconnects. Connecting itself is
 * PUT /api/admin/settings/mailchimp. No answer ever holds the key.
 */
const off = () => NextResponse.json({ error: "mailchimp_connect_disabled" }, { status: 503 });

export async function GET(req: Request) {
  const gate = await integrationsAdmin(req, { adminOnly: false });
  if (!gate.ok) return gate.response;
  if (!isMailchimpConnectEnabled()) return off();
  return NextResponse.json(await mailchimpConnection(gate.ctx, mailchimpWebhookOrigin(req)));
}

const FindSchema = z.object({ apiKey: z.string().max(200).optional() }).strict();

export async function POST(req: Request) {
  const gate = await integrationsAdmin(req, { adminOnly: true });
  if (!gate.ok) return gate.response;
  if (!isMailchimpConnectEnabled()) return off();
  if (!isMailchimpConnectable()) return NextResponse.json({ error: "mailchimp_key_sealing_unconfigured" }, { status: 503 });
  const parsed = FindSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const r = await mailchimpAudiences(gate.ctx, parsed.data.apiKey);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ audiences: r.audiences, serverPrefix: r.serverPrefix });
}

export async function DELETE(req: Request) {
  const gate = await integrationsAdmin(req, { adminOnly: true });
  if (!gate.ok) return gate.response;
  if (!isMailchimpConnectEnabled()) return off();
  const r = await disconnectMailchimp(gate.ctx, mailchimpWebhookOrigin(req));
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "tenant_not_found" }, { status: 404 });
}
