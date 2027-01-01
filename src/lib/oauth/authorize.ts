import type { Builder } from "@/lib/connect/builders";
import { isBuilderAiOn } from "@/lib/connect/builders/on";
import { getTenantById, getTenantsForUser } from "@/lib/tenant";
import { createOAuthCode } from "@/lib/tenant/oauthCodes";
import { findSignInConnection } from "@/lib/tenant/workKeys";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { brandMayWriteBack } from "@/lib/work/keys/service";
import { keyOpens, keyPermissions, WORK_KEY_LIMITS } from "@/lib/work/keys/types";
import { findClient, isClientDocumentId, type AppPageFetcher } from "./clientMetadata";
import { builderOfReturn, builderSiteOfReturn, isLoopbackHost, redirectHost, redirectMatches } from "./redirects";
import { isSignInServerOn, serverOfResource, serversOfScope } from "./resources";
import { REQUEST_PREFIX, SIGN_IN_LIMITS, SIGN_IN_SERVERS, fingerprint, newSecret, type OAuthClient, type SignInServer } from "./types";
import { APP_ERRORS, type PageRefusal } from "./words";

/**
 * Sign in with YouGrow's page, /oauth/authorize (website builder 9). It checks the request before
 * anything else: the app first, then its return address. Until both are good, nothing is sent back
 * to any address and the page shows why. After that, a request YouGrow won't do goes back to the
 * app's address with the error, the app's state untouched, and the issuer (RFC 9207), but only when
 * that address is on this computer, where the app that opened the page waits for it. Any other
 * address gets the error on the page instead: anyone can register an app, so sending a person on to
 * its address before they have seen anything would make YouGrow an open redirect (RFC 9700 section
 * 4.11.2).
 *
 * PKCE with S256 is required, a plain or missing challenge refused. Each request is for one server,
 * named by its address on this copy (the resource, RFC 8707) or by its one scope.
 */

/** The page's query as Next hands it over. */
export type AuthorizeQuery = Record<string, string | string[] | undefined>;

export interface CheckedRequest {
  client: OAuthClient;
  redirectUri: string;
  challenge: string;
  server: SignInServer;
  /** Whether the app named that server by its address (the resource), not by its scope alone. */
  byAddress: boolean;
  state: string | null;
}

export type AuthorizeCheck =
  | { ok: true; request: CheckedRequest }
  /** The error page; `detail` is what the app's maker is told, for a request YouGrow won't do. */
  | { ok: false; page: PageRefusal; detail?: string }
  | { ok: false; back: string };

export interface AuthorizeDeps {
  db?: FirestoreLike;
  now?: () => Date;
  fetchPage?: AppPageFetcher;
  pageReadsFull?: () => Promise<boolean>;
}

/** Whether an app id is a page on one of this copy's own addresses: never an app's, whatever it says. */
function onThisCopy(clientId: string, origins: readonly string[]): boolean {
  if (!isClientDocumentId(clientId)) return false;
  const host = new URL(clientId).hostname.toLowerCase();
  return origins.some((o) => {
    try {
      return new URL(o).hostname.toLowerCase() === host;
    } catch {
      return false;
    }
  });
}

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/** A parameter sent once; a repeated one counts as missing and bad (RFC 6749 section 3.1). */
function once(q: AuthorizeQuery, name: string): { value: string | null; repeated: boolean } {
  const v = q[name];
  if (Array.isArray(v)) return { value: null, repeated: v.length > 1 };
  return { value: typeof v === "string" ? v : null, repeated: false };
}

/** The app's return address with these parameters, its state as sent, and the issuer. */
export function backTo(redirectUri: string, params: Record<string, string>, state: string | null, issuer: string): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (state !== null) url.searchParams.set("state", state);
  url.searchParams.set("iss", issuer);
  return url.href;
}

/**
 * Check a sign in request. `origins` are this copy's addresses a resource may be named by; `issuer`
 * is the address every answer names.
 */
export async function checkAuthorizeRequest(q: AuthorizeQuery, o: { origins: readonly string[]; issuer: string }, deps: AuthorizeDeps = {}): Promise<AuthorizeCheck> {
  const clientId = once(q, "client_id");
  if (clientId.repeated || !clientId.value || onThisCopy(clientId.value, o.origins)) return { ok: false, page: "unknown_app" };
  const found = await findClient(clientId.value, deps);
  if (!found.ok) return { ok: false, page: found.why };
  const client = found.client;

  const asked = once(q, "redirect_uri");
  if (asked.repeated) return { ok: false, page: "bad_return" };
  const redirectUri = asked.value ?? (client.redirectUris.length === 1 ? client.redirectUris[0]! : null);
  if (!redirectUri || !redirectMatches(client.redirectUris, redirectUri)) return { ok: false, page: "bad_return" };
  if (isForBuilderOff(redirectUri)) return { ok: false, page: "builder_off" };

  const stateParam = once(q, "state");
  if (stateParam.repeated) return { ok: false, page: "bad_state" };
  const state = stateParam.value;
  if (state !== null && state.length > SIGN_IN_LIMITS.stateChars) return { ok: false, page: "bad_state" };

  const local = isLoopbackHost(redirectHost(redirectUri));
  const back = (error: string, description: string): AuthorizeCheck =>
    local ? { ok: false, back: backTo(redirectUri, { error, error_description: description }, state, o.issuer) } : { ok: false, page: "bad_request", detail: description };

  const responseType = once(q, "response_type");
  if (responseType.repeated || responseType.value !== "code") return back("unsupported_response_type", APP_ERRORS.response_type);

  const challenge = once(q, "code_challenge");
  const method = once(q, "code_challenge_method");
  if (challenge.repeated || method.repeated || method.value !== "S256" || !challenge.value || !CHALLENGE.test(challenge.value)) return back("invalid_request", APP_ERRORS.pkce);

  const resource = once(q, "resource");
  const scope = once(q, "scope");
  if (resource.repeated) return back("invalid_target", APP_ERRORS.target);
  if (scope.repeated) return back("invalid_scope", APP_ERRORS.scope);
  const scoped = serversOfScope(scope.value);
  let server: SignInServer | null;
  if (resource.value !== null) {
    server = serverOfResource(resource.value, o.origins);
    if (!server) return back("invalid_target", APP_ERRORS.target);
    if (scoped.length > 0 && !scoped.includes(server)) return back("invalid_scope", APP_ERRORS.scope);
  } else {
    if (scoped.length !== 1) return back("invalid_scope", APP_ERRORS.scope);
    server = scoped[0]!;
  }
  if (!isSignInServerOn(server)) return back("invalid_target", APP_ERRORS.server_off);

  return { ok: true, request: { client, redirectUri, challenge: challenge.value, server, byAddress: resource.value !== null, state } };
}

/**
 * Whether a sign in goes back to an app builder whose AI YouGrow doesn't work inside now (Work task 85). It
 * is refused, for either server, and never taken as an ordinary app's.
 */
export function isForBuilderOff(redirectUri: string): boolean {
  const builder = builderSiteOfReturn(redirectUri);
  return builder !== null && !isBuilderAiOn(builder.id);
}

/** What says whose sign in a request is, checked or kept. */
type SignInOf = Pick<CheckedRequest, "redirectUri" | "server"> & { byAddress?: boolean };

/**
 * The app builder whose AI is signing in (Work task 85): the sign in goes back to that builder's own
 * address, and YouGrow works inside its AI now. Null for every other sign in, which is an ordinary app's.
 * Its connection is marked with the builder when it's made, and found by that mark again.
 *
 * It must name YouGrow's server by its address too, as MCP asks of every app. A stranger could get someone to
 * add their server to the builder, which sends people here to sign in, and be handed the token. When that
 * sign in names the stranger's address it's refused, and when it names none it's an ordinary app's. When it
 * borrows YouGrow's sign in address with the server already named, nothing here tells it apart, so the Allow
 * page names the address the person should have added (ALLOW_WORDS.addedAddress, ADR-0061).
 */
export function builderSigningIn(request: SignInOf): Builder | null {
  const builder = request.byAddress ? builderOfReturn(request.redirectUri) : null;
  return builder && isBuilderAiOn(builder.id) ? builder : null;
}

/**
 * The app builder this sign in may open Products for: the one signing in, on the Sites server. Null for
 * every other sign in, which is never offered Products and is refused if it asks.
 */
export function productsBuilderOf(request: SignInOf): Builder | null {
  return request.server === "sites" ? builderSigningIn(request) : null;
}

/** Whether a sign in is fresh enough to connect an app: this person's, in the last 10 minutes, as for making a key. */
export function isFreshSignIn(signedInAt: Date, now: Date): boolean {
  const age = now.getTime() - signedInAt.getTime();
  return age <= WORK_KEY_LIMITS.freshSignInMs && age >= -60_000;
}

/** A brand the person may pick on the Allow screen. */
export interface AllowBrand {
  id: string;
  name: string;
  /** Its plan has no keys that write back, so the connection is Read only. */
  readOnly: boolean;
  /** The servers this app is already connected to in this brand, for this person. */
  connected: SignInServer[];
  /** That connection's access, which Allow starts from: one access covers all its servers. Null with none. */
  access: "read" | "read_write" | null;
  /** Whether that connection opens Products, which its tick starts from; null while it isn't on Sites, and the tick then starts on. */
  products: boolean | null;
}

/** What the Allow screen shows: the brands to pick from, and the one time request its Allow sends. */
export interface AllowPage {
  request: string;
  brands: AllowBrand[];
  /** The app builder whose products the screen's tick lets this app help with, by name; null shows no tick. */
  products: string | null;
}

/**
 * The brands the person may connect an app to: their home brand and each brand they are a member
 * of, as the brand switcher lists them, without suspended ones. Each says whether it may write back
 * and what this app is already connected to there. `builder` is the app builder signing in, as
 * findSignInConnection takes it.
 */
export async function allowBrands(home: TenantContext, clientId: string, now: Date, deps: AuthorizeDeps = {}, builder: string | null = null): Promise<AllowBrand[]> {
  const userId = home.userId!;
  const memberships = await getTenantsForUser(userId, deps.db).catch(() => []);
  const ids = [...new Set([home.tenantId, ...memberships.map((m) => m.tenantId)])];
  const out: AllowBrand[] = [];
  for (const id of ids) {
    const t = await getTenantById(id, deps.db).catch(() => null);
    if (!t || t.status === "suspended") continue;
    const [writes, connection] = await Promise.all([brandMayWriteBack(id, { controlDb: deps.db }).catch(() => false), findSignInConnection(userId, clientId, id, now, deps.db, builder)]);
    out.push({
      id,
      name: t.tenantName,
      readOnly: !writes,
      connected: connection ? SIGN_IN_SERVERS.filter((s) => keyPermissions(connection).includes(s)) : [],
      access: connection ? connection.access : null,
      products: connection && keyOpens(connection, "sites") ? keyOpens(connection, "products") : null,
    });
  }
  return out;
}

/**
 * Open the Allow screen for a checked request: keep a one time request tied to this person for 10
 * minutes, which only their Allow or Cancel can use, and list their brands.
 */
export async function openAllow(request: CheckedRequest, home: TenantContext, deps: AuthorizeDeps = {}): Promise<AllowPage> {
  const now = (deps.now ?? (() => new Date()))();
  const secret = newSecret(REQUEST_PREFIX);
  await createOAuthCode(
    fingerprint(secret),
    {
      kind: "request",
      clientId: request.client.clientId,
      redirectUri: request.redirectUri,
      challenge: request.challenge,
      server: request.server,
      byAddress: request.byAddress,
      state: request.state,
      userId: home.userId!,
      grantId: null,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + SIGN_IN_LIMITS.requestMs).toISOString(),
      usedAt: null,
    },
    deps.db,
  );
  return {
    request: secret,
    brands: await allowBrands(home, request.client.clientId, now, deps, builderSigningIn(request)?.id ?? null),
    products: productsBuilderOf(request)?.label ?? null,
  };
}
