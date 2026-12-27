import { randomBytes } from "node:crypto";
import { createWorkKey } from "@/lib/tenant";
import { saveOAuthTokens } from "@/lib/tenant/oauthTokens";
import type { FirestoreLike } from "@/lib/tenant/types";
import { ACCESS_TOKEN_PREFIX, fingerprint, newSecret, type OAuthToken, type SignInServer } from "@/lib/oauth/types";
import { newWorkKey, workKeyHash, workKeyHint } from "../keys/token";
import type { WorkKey } from "../keys/types";
import type { TenantContext } from "@/lib/tenant/types";
import { workScopeFor, type WorkScope } from "../scope";
import type { WorkKeyApp } from "../types";
import { T0, type World } from "./world";

/**
 * When a made up key or connection ends: far off, because the HTTP doors read the real clock, so an
 * end date near today fails every test that calls one once that day comes. A test about when a key
 * ends gives its own date.
 */
const FAR_OFF = "2099-12-31T09:00:00.000Z";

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
      expiresAt: FAR_OFF,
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

/** The made up app every test connection signed in from. */
export const TEST_APP_ID = "https://editor.example.test/oauth/client.json";

/**
 * A made up connection an app made by signing in (website builder 9), stored as consent makes it,
 * with a token to call one server and the header that carries it. Tokens are made by the code.
 */
export async function storedConnection(
  db: FirestoreLike,
  userId: string,
  brandId: string,
  server: SignInServer,
  o: { key?: Partial<WorkKey>; token?: Partial<OAuthToken> } = {},
): Promise<{ header: string; key: WorkKey; token: string }> {
  const id = newWorkKey().keyId;
  const key = await createWorkKey(
    {
      id,
      userId,
      brandId,
      name: "Example Editor",
      app: "mcp_other",
      access: "read_write",
      hash: workKeyHash(id, randomBytes(32).toString("base64url")),
      hint: "none",
      createdAt: T0,
      expiresAt: FAR_OFF,
      lastUsedAt: null,
      lastTool: null,
      today: null,
      revokedAt: null,
      revokedBy: null,
      revokedWhy: null,
      revokedMark: null,
      sessions: false,
      transcripts: false,
      permissions: [server],
      signIn: { client: TEST_APP_ID, host: "editor.example.test", back: "localhost" },
      ...o.key,
    },
    db,
  );
  const token = await storedToken(db, key.id, server, o.token);
  return { header: `Bearer ${token}`, key, token };
}

/** A token to call `server` with, for a connection, kept as the token answer keeps it. */
export async function storedToken(db: FirestoreLike, grantId: string, server: SignInServer, over: Partial<OAuthToken> = {}): Promise<string> {
  const token = newSecret(ACCESS_TOKEN_PREFIX);
  const at = Date.parse(T0);
  await saveOAuthTokens([{ id: fingerprint(token), token: { kind: "access", grantId, clientId: TEST_APP_ID, server, createdAt: T0, expiresAt: new Date(at + 3_600_000).toISOString(), usedAt: null, ...over } }], db);
  return token;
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
