import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { KeyAccess, KeyToolCall, KeyToolDeps } from "../keyTools";
import type { WorkKey } from "../keys/types";
import { workScopeFor } from "../scope";
import { storedKey } from "./keys";
import type { World } from "./world";

/**
 * A call through a made up Work key, as the gate (src/lib/work/keys/http.ts) makes it: the key
 * stored as the store keeps it, its person's Work scope with the coding agent as actor, its brand,
 * and what it may write. The limiter never limits unless a test passes its own.
 */
export async function keyCall(
  w: World,
  person: TenantContext,
  o: { key?: Partial<WorkKey>; access?: KeyAccess; limit?: KeyToolDeps["limit"]; session?: string | null } = {},
): Promise<KeyToolCall & { token: string }> {
  const { key, token } = await storedKey(w.control, person.userId!, person.tenantId, o.key);
  const ctx: TenantContext = { tenantId: person.tenantId, region: person.region, userId: person.userId, role: person.role, source: "work_key" };
  const r = await workScopeFor(ctx, w.deps, { actor: { kind: "coding_agent", keyId: key.id, app: key.app, session: o.session ?? null } });
  if (!r.ok) throw new Error(`no scope: ${r.why}`);
  const brand = await getTenantById(person.tenantId, w.control);
  if (!brand) throw new Error("no brand");
  return { scope: r.scope, key, brand, access: async () => o.access ?? "write", deps: { ...w.deps, limit: o.limit ?? (async () => false) }, token };
}
