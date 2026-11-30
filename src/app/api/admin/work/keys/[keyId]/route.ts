import { badInput, jsonBody, TOO_BIG, workAdmin } from "@/lib/work/http";
import { keysOff, respondKeyChanged } from "@/lib/work/keys/respond";
import { revokeWorkKey, RevokeWorkKeyBodySchema } from "@/lib/work/keys/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ keyId: string }> };

/**
 * Revoke a Work key (WORK_KEYS_ENABLED), with why: its own person, its brand's admins and the
 * organisation's owners may. It stops working at once here and within a minute everywhere; the
 * record is kept. A key the person can't see answers not found.
 */
export async function DELETE(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { keyId } = await params;
  const body = await jsonBody(req, 1_000);
  const parsed = RevokeWorkKeyBodySchema.safeParse(body === TOO_BIG ? undefined : body);
  if (!parsed.success) return badInput(parsed.error);
  return respondKeyChanged(gate.scope, await revokeWorkKey(gate.scope, keyId, parsed.data.why));
}
