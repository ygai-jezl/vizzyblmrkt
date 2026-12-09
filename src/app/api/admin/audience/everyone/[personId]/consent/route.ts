import { NextResponse } from "next/server";
import { addPersonAdmin, consentAdmin } from "@/lib/audience/admin";
import { recordHandConsent } from "@/lib/audience/addPerson";
import { recordAgreed } from "@/lib/audience/consentActions";
import { isConsentRecordEnabled } from "@/lib/consent/flags";
import { TenantIsolationError } from "@/lib/tenant";
import { loadConsentProof } from "@/lib/consent/load";
import { parseAgreed } from "@/lib/audience/newPerson";
import { isPersonId } from "@/lib/audience/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * Record how someone added by hand agreed to marketing email (AUDIENCE_ADD_PERSON_ENABLED),
 * admins only: PATCH `{ how, note? }`. Anyone not added by hand answers 409 consent_elsewhere:
 * their consent comes from their launch or product. Recorded already: 200, nothing written.
 *
 * With the consent record on (CONSENT_RECORD_ENABLED), an admin records that anyone agreed, to
 * all of the brand's marketing email, through the record's one writer (recordForAnyone).
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ personId: string }> }) {
  if (isConsentRecordEnabled()) return recordForAnyone(req, params);
  const gate = await addPersonAdmin(req);
  if (!gate.ok) return gate.response;
  const { personId } = await params;
  if (!isPersonId(personId)) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  const agreed = parseAgreed(await req.json().catch(() => null));
  if (!agreed.ok) return NextResponse.json({ error: agreed.error }, { status: 400, headers: noStore });
  const r = await recordHandConsent(gate.ctx, personId, agreed.value);
  if (r.outcome === "rejected") {
    const status = r.error === "not_found" ? 404 : r.error === "consent_elsewhere" ? 409 : 403;
    return NextResponse.json({ error: r.error === "no_user" ? "forbidden" : r.error }, { status, headers: noStore });
  }
  return NextResponse.json({ consent: r.consent, recorded: r.outcome === "recorded" }, { headers: noStore });
}

/**
 * The consent record's PATCH (CONSENT_RECORD_ENABLED): same origin, the switch, a session, the
 * admin role, then `{ how, note?, overrideStop? }`. Anyone in this brand, added by hand or not;
 * another brand's person and nobody answer 404. Over a stop the person made themselves (their own
 * unsubscribe from everything, a spam report) it answers 409 person_stopped with the stop, unless
 * `overrideStop` confirms they told the admin they want email again. Recorded already: 200.
 */
async function recordForAnyone(req: Request, params: Promise<{ personId: string }>): Promise<Response> {
  const gate = await consentAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { personId } = await params;
  if (!isPersonId(personId)) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  const agreed = parseAgreed(await req.json().catch(() => null));
  if (!agreed.ok) return NextResponse.json({ error: agreed.error }, { status: 400, headers: noStore });
  const r = await recordAgreed(gate.ctx, personId, agreed.value).catch((err: unknown) => {
    if (err instanceof TenantIsolationError) return { outcome: "rejected" as const, error: "not_found" as const };
    throw err;
  });
  if (r.outcome === "rejected") {
    // Their own stop stands: the admin confirms they told them they want email again (overrideStop).
    if (r.error === "person_stopped") return NextResponse.json({ error: "person_stopped", stop: r.stop }, { status: 409, headers: noStore });
    return NextResponse.json({ error: r.error === "no_user" ? "forbidden" : "not_found" }, { status: r.error === "no_user" ? 403 : 404, headers: noStore });
  }
  return NextResponse.json({ consent: r.item, recorded: r.outcome === "recorded" }, { headers: noStore });
}

/**
 * One row's Proof (CONSENT_RECORD_ENABLED): GET `?key=<purpose>|<place>`. Off, the route has no
 * GET, as before: 405. On: same origin, a session: anyone on the team reads it. Who, when, how,
 * where, the words and version when known, and the history. Nobody here, another brand's person or
 * a key that isn't a place: 404.
 */
export async function GET(req: Request, { params }: { params: Promise<{ personId: string }> }) {
  if (!isConsentRecordEnabled()) return new Response(null, { status: 405, headers: { allow: "PATCH", "cache-control": "no-store" } });
  const gate = await consentAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { personId } = await params;
  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!isPersonId(personId) || !/^[a-z_]{1,40}\|[A-Za-z0-9_:-]{1,140}$/.test(key)) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  const proof = await loadConsentProof(gate.ctx, personId, key).catch((err: unknown) => {
    if (err instanceof TenantIsolationError) return null;
    throw err;
  });
  if (!proof) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  return NextResponse.json({ proof }, { headers: noStore });
}
