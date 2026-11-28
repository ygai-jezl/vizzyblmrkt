import { badInput, jsonBody, TOO_BIG, workAdmin } from "@/lib/work/http";
import { keysOff, respondKey, respondKeyChanged } from "@/lib/work/keys/respond";
import { listWorkKeys, makeWorkKey, MakeWorkKeyBodySchema } from "@/lib/work/keys/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A make dialog's body: a name, an app, access and an expiry. */
const MAKE_BODY_MAX = 4_000;

/**
 * Work keys (WORK_KEYS_ENABLED, K's Work slice): GET lists the person's own keys and the keys of
 * others they may see and revoke; POST makes a key in the brand the person is in, after a sign in in
 * the last 10 minutes, and answers the whole key once. The brand, the organisation and who may see
 * which key are worked out on the server, never read from the request.
 */
export async function GET(req: Request) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  return respondKey(await listWorkKeys(gate.scope));
}

export async function POST(req: Request) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const body = await jsonBody(req, MAKE_BODY_MAX);
  const parsed = MakeWorkKeyBodySchema.safeParse(body === TOO_BIG ? undefined : body);
  if (!parsed.success) return badInput(parsed.error);
  return respondKeyChanged(gate.scope, await makeWorkKey(gate.scope, parsed.data));
}
