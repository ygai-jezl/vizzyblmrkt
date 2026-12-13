import { NextResponse } from "next/server";
import { applicationsAgentGate, applicationsAgentRead } from "@/lib/raise/applications/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/**
 * For Vizzy's get_raise_application (RAISE_APPLICATIONS_ENABLED with VIZZY_RAISE_ENABLED): an
 * application's questions and answers with the figures an answer may use, or the list without
 * `applicationId`. The brand comes from the signed canvas token in `X-Canvas-Context`, never the
 * request. Vizzy's answers go through the canvas endpoint (kind raise_application).
 */
export async function GET(req: Request) {
  const gate = await applicationsAgentGate(req);
  if (!gate.ok) return send(gate.result);
  const id = new URL(req.url).searchParams.get("applicationId");
  return send(await applicationsAgentRead(gate.ctx, id && id.trim() ? id.trim() : null));
}
