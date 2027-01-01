import { randomBytes } from "node:crypto";
import { z } from "zod";
import { builderOfSignInHost, isClosedConnection } from "@/lib/connect/builders/signIn";
import { createWorkKey, getOrganisation, listWorkKeysByBrands, listWorkKeysByUser } from "@/lib/tenant";
import { noteClientUsed } from "@/lib/tenant/oauthClients";
import { createOAuthCode, getOAuthCode, takeOAuthCode } from "@/lib/tenant/oauthCodes";
import { findSignInConnection, widenSignInConnection } from "@/lib/tenant/workKeys";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { workScopeFor, type WorkScope } from "@/lib/work/scope";
import { forgetWorkKey } from "@/lib/work/keys/auth";
import { brandMayWriteBack } from "@/lib/work/keys/service";
import { newWorkKey, workKeyHash } from "@/lib/work/keys/token";
import { isLiveWorkKey, isSignInConnection, keyOpens, WORK_KEY_ACCESS, WORK_KEY_LIMITS, type WorkKey } from "@/lib/work/keys/types";
import { backTo, builderSigningIn, productsBuilderOf } from "./authorize";
import { cleanAppName, findClient, type AppPageFetcher } from "./clientMetadata";
import { redirectHost } from "./redirects";
import { isSignInServerOn } from "./resources";
import { CODE_PREFIX, REQUEST_PREFIX, SIGN_IN_LIMITS, fingerprint, isSecretShape, newSecret, type OAuthClient, type OAuthCode } from "./types";
import { ALLOW_WORDS, APP_ERRORS, type AllowRefusal } from "./words";

/**
 * Allow and Cancel on Sign in with YouGrow's page, POST /oauth/consent (website builder 9). The
 * route checks the origin and reads the session; this reads the page's one time request, which
 * must be this person's, unused and in its 10 minutes, then either sends the app its error (Cancel)
 * or makes or widens the person's connection for that app and brand and sends the app a one time
 * code. The request is taken only once Allow is sure, so a refusal the person can fix (another
 * brand, a connection to free) leaves it for a second try.
 *
 * A connection is a Work key record with `signIn` (src/lib/work/keys/types.ts): one app, one
 * person, one brand, opening the servers it was allowed on, with the access a key with the same
 * choices would have: Read only when the person picks it or the brand's plan has no keys that
 * write back. Its hash is of a secret nobody was given, so no key can ever match it. Connections
 * have their own caps, 20 a person and 200 an organisation, apart from keys'.
 *
 * An app builder's AI signing in (Work task 85, builderSigningIn) makes a connection marked as that
 * builder's, and only its next sign in joins it. So every code for it went to that builder's own address,
 * and it can open Products when the person ticks it. Any other app is refused Products, whatever it calls
 * itself. While the builder's switch is off, its sign in is refused (isForBuilderOff).
 */

export const ConsentBodySchema = z
  .object({
    request: z.string().refine((s) => isSecretShape(s, REQUEST_PREFIX), { message: "request" }),
    brandId: z.string().min(1).max(128).optional(),
    access: z.enum(WORK_KEY_ACCESS).optional(),
    /** The Products tick, sent only by a page that shows it. Left out, a connection keeps what it has. */
    products: z.boolean().optional(),
    deny: z.literal(true).optional(),
  })
  .strict()
  .refine((b) => b.deny === true || (b.brandId !== undefined && b.access !== undefined), { message: "brand and access" });
export type ConsentBody = z.infer<typeof ConsentBodySchema>;

/** The session as the route read it (adminContextForBrand). */
export interface ConsentSession {
  home: TenantContext;
  ctx: TenantContext | null;
  signedInAt: Date;
}

export interface ConsentDeps {
  db?: FirestoreLike;
  now?: () => Date;
  fetchPage?: AppPageFetcher;
  pageReadsFull?: () => Promise<boolean>;
  log?: (line: Record<string, unknown>) => void;
  /** Work's scope for the brand (tests pass their own). */
  scopeFor?: (ctx: TenantContext) => ReturnType<typeof workScopeFor>;
}

export type ConsentResult = { ok: true; redirect: string } | { ok: false; status: 400 | 401 | 403 | 409; error: AllowRefusal };

const refuse = (status: 400 | 401 | 403 | 409, error: AllowRefusal): ConsentResult => ({ ok: false, status, error });

/** A connection's name on Work keys: the app's own name, else its checked host, else words. */
export function connectionName(client: Pick<OAuthClient, "name" | "host">): string {
  return cleanAppName(client.name) || client.host || ALLOW_WORDS.unnamed;
}

/** The brands of the person's organisation as its record lists them now, as the keys service counts them. */
async function organisationBrands(scope: WorkScope, deps: ConsentDeps): Promise<string[]> {
  if (scope.standalone) return [scope.session.id];
  const org = await getOrganisation(scope.organisationId, deps.db);
  return org ? [...org.brandIds] : scope.brands.map((b) => b.id);
}

/** Refused when the person or the organisation already has the most live connections. */
async function connectionsFull(scope: WorkScope, now: Date, deps: ConsentDeps): Promise<AllowRefusal | null> {
  const brands = await organisationBrands(scope, deps);
  const takesPlace = (k: WorkKey) => isSignInConnection(k) && isLiveWorkKey(k, now) && !isClosedConnection(k);
  const mine = (await listWorkKeysByUser(scope.userId, deps.db)).filter((k) => takesPlace(k) && brands.includes(k.brandId));
  if (mine.length >= SIGN_IN_LIMITS.perPerson) return "connections_full_person";
  const all = (await listWorkKeysByBrands(brands, deps.db)).filter(takesPlace);
  if (all.length >= SIGN_IN_LIMITS.perOrganisation) return "connections_full_organisation";
  return null;
}

function newConnection(scope: WorkScope, client: OAuthClient, code: OAuthCode, access: WorkKey["access"], products: boolean, now: Date): WorkKey {
  const id = newWorkKey().keyId;
  const builder = builderSigningIn(code);
  return {
    id,
    userId: scope.userId,
    brandId: scope.session.id,
    name: connectionName(client),
    app: "mcp_other",
    access,
    // A secret nobody was given: no key can match it, and an empty hash would read as revoked.
    hash: workKeyHash(id, randomBytes(32).toString("base64url")),
    hint: "none",
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SIGN_IN_LIMITS.connectionMs).toISOString(),
    lastUsedAt: null,
    lastTool: null,
    today: null,
    revokedAt: null,
    revokedBy: null,
    revokedWhy: null,
    revokedMark: null,
    sessions: false,
    transcripts: false,
    permissions: products ? [code.server, "products"] : [code.server],
    signIn: { client: client.clientId, host: client.host, back: redirectHost(code.redirectUri), ...(builder ? { builder: builder.id } : {}) },
  };
}

/**
 * Allow or Cancel, for the person whose session the route read. `issuer` is the address every
 * answer to the app names.
 */
export async function consent(body: ConsentBody, session: ConsentSession, issuer: string, deps: ConsentDeps = {}): Promise<ConsentResult> {
  const now = (deps.now ?? (() => new Date()))();
  const log = deps.log ?? ((line) => console.info(JSON.stringify(line)));

  // The request works once, for the person who saw the page, within its 10 minutes.
  const id = fingerprint(body.request);
  const request = await getOAuthCode(id, deps.db);
  if (!request || request.kind !== "request" || request.usedAt !== null || Date.parse(request.expiresAt) <= now.getTime() || request.userId !== session.home.userId) {
    return refuse(400, "request_gone");
  }
  const back = (params: Record<string, string>) => backTo(request.redirectUri, params, request.state, issuer);
  /** Take the request now: false when another click took it first. */
  const take = async () => (await takeOAuthCode(id, "request", now, deps.db)).ok;

  if (body.deny) {
    if (!(await take())) return refuse(400, "request_gone");
    log({ severity: "INFO", message: "[oauth] cancelled", event: "oauth_cancelled", server: request.server });
    return { ok: true, redirect: back({ error: "access_denied", error_description: APP_ERRORS.denied }) };
  }

  // The page opened on a sign in from the last 10 minutes; Allow takes that sign in, or a later one.
  if (session.signedInAt.getTime() < Date.parse(request.createdAt) - WORK_KEY_LIMITS.freshSignInMs) return refuse(401, "sign_in_again");
  if (!session.ctx || session.ctx.tenantId !== body.brandId) return refuse(403, "not_your_brand");
  if (!isSignInServerOn(request.server)) return refuse(400, "request_gone");
  // A page opened before YouGrow stopped taking sign ins from this builder: it can only be cancelled now.
  if (builderOfSignInHost(redirectHost(request.redirectUri))) return refuse(400, "builder_off");
  // Only the page for a builder's own sign in shows the tick, so anything else that asks didn't come from it.
  if (body.products && !productsBuilderOf(request)) return refuse(400, "invalid_input");
  const found = await findClient(request.clientId, deps);
  if (!found.ok) return refuse(400, "request_gone");
  const client = found.client;

  const scoped = await (deps.scopeFor ?? ((ctx) => workScopeFor(ctx, { controlDb: deps.db })))(session.ctx);
  if (!scoped.ok) return scoped.why === "no_organisation" ? refuse(409, "no_organisation") : scoped.why === "signed_out" ? refuse(401, "sign_in_again") : refuse(403, "not_your_brand");
  const scope = scoped.scope;
  const access: WorkKey["access"] = body.access === "read_write" && (await brandMayWriteBack(scope.session.id, { controlDb: deps.db })) ? "read_write" : "read";

  let connection: WorkKey | null = null;
  const existing = await findSignInConnection(scope.userId, client.clientId, scope.session.id, now, deps.db, builderSigningIn(request)?.id ?? null);
  if (!existing) {
    const full = await connectionsFull(scope, now, deps);
    if (full) return refuse(409, full);
  }
  if (!(await take())) return refuse(400, "request_gone");
  if (existing) {
    connection = await widenSignInConnection(existing.id, { server: request.server, access, products: body.products }, deps.db);
    // This instance forgets the old record at once, so the new server's token works here now.
    forgetWorkKey(existing.id);
  }
  if (!connection) {
    // The connection found was disconnected meanwhile: a new one, still within the caps.
    if (existing) {
      const full = await connectionsFull(scope, now, deps);
      if (full) return refuse(409, full);
    }
    connection = newConnection(scope, client, request, access, body.products === true, now);
    await createWorkKey(connection, deps.db);
  }

  const code = newSecret(CODE_PREFIX);
  await createOAuthCode(
    fingerprint(code),
    { ...request, kind: "code", grantId: connection.id, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + SIGN_IN_LIMITS.codeMs).toISOString(), usedAt: null },
    deps.db,
  );
  await noteClientUsed(client.clientId, now, deps.db).catch(() => {});
  log({
    severity: "INFO",
    message: "[oauth] allowed",
    event: "oauth_allowed",
    keyId: connection.id,
    organisationId: scope.organisationId,
    server: request.server,
    app: client.kind === "document" ? client.host : "registered",
    access: connection.access,
    joined: existing !== null,
    ...(connection.signIn?.builder ? { builder: connection.signIn.builder, products: keyOpens(connection, "products") } : {}),
  });
  return { ok: true, redirect: back({ code }) };
}
