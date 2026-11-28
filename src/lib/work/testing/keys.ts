import { createWorkKey } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { newWorkKey, workKeyHash, workKeyHint } from "../keys/token";
import type { WorkKey } from "../keys/types";
import type { TenantContext } from "@/lib/tenant/types";
import { workScopeFor, type WorkScope } from "../scope";
import type { WorkKeyApp } from "../types";
import { T0, type World } from "./world";

/**
 * A made up Work key for tests, stored as the store keeps it, with the header that carries it. The
 * key is made by the code (newWorkKey), so no whole key is ever written out in a file.
 */
export async function storedKey(
  db: FirestoreLike,
  userId: string,
  brandId: string,
  over: Partial<WorkKey> = {},
): Promise<{ header: string; key: WorkKey; token: string }> {
  const made = newWorkKey();
  const key = await createWorkKey(
    {
      id: made.keyId,
      userId,
      brandId,
      name: "Laptop",
      app: "claude_code",
      access: "read_write",
      hash: workKeyHash(made.keyId, made.secret),
      hint: workKeyHint(made.secret),
      createdAt: T0,
      expiresAt: "2027-02-18T09:00:00.000Z",
      lastUsedAt: null,
      lastTool: null,
      today: null,
      revokedAt: null,
      revokedBy: null,
      revokedWhy: null,
      revokedMark: null,
      sessions: true,
      transcripts: false,
      ...over,
    },
    db,
  );
  return { header: `Bearer ${made.token}`, key, token: made.token };
}

/** A made up key id for a coding agent's scope in tests (no key record behind it). */
export const NINA_LAPTOP = "wk_ninalaptopaaaaaaaaaa";
export const SAM_DESK = "wk_samdeskaaaaaaaaaaaaa";

/**
 * A coding agent's Work scope, as the key path makes it: its person's context with the work_key
 * source and no address, and the agent as the actor, with the key's id, app and session.
 */
export async function agentScope(w: World, person: TenantContext, o: { keyId?: string; app?: WorkKeyApp; session?: string | null } = {}): Promise<WorkScope> {
  const ctx: TenantContext = { tenantId: person.tenantId, region: person.region, userId: person.userId, role: person.role, source: "work_key" };
  const r = await workScopeFor(ctx, w.deps, { actor: { kind: "coding_agent", keyId: o.keyId ?? NINA_LAPTOP, app: o.app ?? "claude_code", session: o.session ?? null } });
  if (!r.ok) throw new Error(`no scope: ${r.why}`);
  return r.scope;
}
