import { badInput, jsonBody, respond, TOO_BIG, workAdmin } from "@/lib/work/http";
import { checkDeliveryNow } from "@/lib/work/delivery/checkNow";
import { CHECK_NOW_BODY_MAX, CheckNowBodySchema, deliveryOff } from "@/lib/work/delivery/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Check now (WORK_DELIVERY_ENABLED, ADR-0038): reads one task's pull requests on GitHub straight
 * away, instead of at the delivery lane's next run, and answers with the task's narrow delivery
 * line. Anyone who sees the task may press it; the service limits it to once a minute per task and
 * 30 an hour per organisation (429), and waits while GitHub has asked YouGrow to slow down. The
 * switch comes first (404 while off), then Work's gate, then the body: a ref only.
 */
export async function POST(req: Request) {
  const off = deliveryOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const body = await jsonBody(req, CHECK_NOW_BODY_MAX);
  const parsed = CheckNowBodySchema.safeParse(body === TOO_BIG ? undefined : body);
  if (!parsed.success) return badInput(parsed.error);
  return respond(await checkDeliveryNow(gate.scope, parsed.data.ref));
}
