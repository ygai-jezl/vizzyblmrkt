import { createHash } from "node:crypto";
import type { ConnectorManifestInput } from "../manifest";
import type { Transport } from "../safeFetch";
import { fakeMcpServer, MCP_TEST_URL, testMcpManifest, type FakeMcpOptions } from "./mcpServer";

/**
 * A made-up OAuth authorization server in front of the made-up MCP server (ADR-0046), for tests,
 * answering through the connectors' transport stub so nothing reaches the network:
 *
 * - The MCP server answers 401 without a valid access token, naming its protected resource
 *   metadata in WWW-Authenticate, and serves that metadata.
 * - The authorization server serves its RFC 8414 metadata, registers clients (or refuses), checks
 *   PKCE S256 at its token endpoint, issues and rotates tokens, and records what was revoked.
 * - `approve(url)` plays the person on the server's screen: it reads the authorize address, checks
 *   it, and gives back the query the callback receives.
 */

export const OAUTH_ISSUER = "https://auth.example.test";
export const PRM_URL = "https://mcp.example.test/.well-known/oauth-protected-resource/v1/mcp";

export interface FakeOAuthOptions {
  mcp: FakeMcpOptions;
  /** Its issuer (OAUTH_ISSUER by default): its endpoints are on this origin. */
  issuer?: string;
  /** The MCP server in front of it (MCP_TEST_URL by default). */
  mcpUrl?: string;
  /** Its metadata says it always names itself as `iss` on the way back. */
  issSupported?: boolean;
  /** For a client id that is a client metadata document's URL: the document, to check redirect addresses against. */
  cimdDocument?: (clientId: string) => { redirect_uris: string[] } | null;
  /**
   * Registration: answer with a client id, refuse it, list no registration endpoint, or answer
   * with a secret (with a method that needs it, with "none", or with no method at all).
   */
  registration?: "ok" | "refuse" | "none" | "secret" | "secret_public" | "secret_no_method";
  /** Say it takes a client metadata document. */
  cimd?: boolean;
  /** List a revocation endpoint (on by default). */
  revocation?: boolean;
  /** The issuer the metadata names (another one is a wrong issuer). */
  declaredIssuer?: string;
  /** The PKCE methods it lists. */
  pkce?: string[];
  /** A refresh is refused with invalid_grant. */
  refreshRefused?: boolean;
  /** A refresh is answered with this status and body instead. */
  refreshAnswer?: { status: number; body: unknown };
  /** The code swap is answered with this status and body instead. */
  exchangeAnswer?: { status: number; body: unknown };
  /** Seconds an access token lasts; null leaves expires_in out. */
  expiresIn?: number | null;
  /** The code swap gives no refresh token. */
  noRefreshToken?: boolean;
  /** The scope the token endpoint says it granted. */
  grantedScope?: string;
  /** The authorization server's metadata redirects. */
  metadataRedirect?: boolean;
  /** Its metadata names a token endpoint longer than a grant keeps (with a long query string). */
  longTokenEndpoint?: boolean;
}

interface IssuedCode {
  clientId: string;
  redirectUri: string;
  challenge: string;
  resource: string | null;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** A fake OAuth plus MCP server: its transport, the person's approval, and what it saw. */
export function fakeOAuthServer(opts: FakeOAuthOptions) {
  const issuer = opts.issuer ?? OAUTH_ISSUER;
  const mcpUrl = new URL(opts.mcpUrl ?? MCP_TEST_URL);
  const prmUrl = `${mcpUrl.origin}/.well-known/oauth-protected-resource${mcpUrl.pathname}`;
  const authorizeUrl = `${issuer}/authorize`;
  const mcp = fakeMcpServer(opts.mcp);
  const codes = new Map<string, IssuedCode>();
  const access = new Map<string, string>();
  const refresh = new Map<string, string>();
  /** The redirect addresses each client registered on the spot listed. */
  const clientRedirects = new Map<string, string[]>();
  const seen: { url: string; method: string; form: Record<string, string>; json: unknown; headers: Record<string, string> }[] = [];
  const revoked: string[] = [];
  const registered: string[] = [];
  let n = 0;
  const next = (prefix: string) => `${prefix}-${++n}`;

  const issue = (clientId: string, withRefresh = true) => {
    const a = next("made-up-access");
    const r = next("made-up-refresh");
    access.set(a, clientId);
    if (withRefresh) refresh.set(r, clientId);
    return {
      access_token: a,
      ...(withRefresh ? { refresh_token: r } : {}),
      token_type: "Bearer",
      ...(opts.expiresIn === null ? {} : { expires_in: opts.expiresIn ?? 3600 }),
      ...(opts.grantedScope !== undefined ? { scope: opts.grantedScope } : {}),
    };
  };

  const transport: Transport = async (url, init, limits) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const raw = init.body ? String(init.body) : "";
    const form = headers["content-type"]?.includes("x-www-form-urlencoded") ? Object.fromEntries(new URLSearchParams(raw)) : {};
    const body = headers["content-type"]?.includes("json") && raw ? JSON.parse(raw) : null;
    seen.push({ url, method: String(init.method ?? "GET"), form, json: body, headers });
    const u = new URL(url);

    if (u.origin === mcpUrl.origin) {
      if (u.pathname.startsWith("/.well-known/oauth-protected-resource")) return json({ resource: mcpUrl.toString(), authorization_servers: [issuer], scopes_supported: ["read"] });
      const bearer = /^Bearer (.+)$/.exec(headers.authorization ?? "")?.[1];
      if (!bearer || !access.has(bearer)) return json({ error: "invalid_token" }, 401, { "www-authenticate": `Bearer resource_metadata="${prmUrl}"` });
      return mcp.transport(url, init, limits);
    }
    if (u.origin !== issuer) return json({ error: "not_found" }, 404);
    if (u.pathname === "/.well-known/oauth-authorization-server") {
      if (opts.metadataRedirect) return new Response(null, { status: 302, headers: { location: "https://elsewhere.example.test/meta" } });
      return json({
        issuer: opts.declaredIssuer ?? issuer,
        authorization_endpoint: authorizeUrl,
        token_endpoint: opts.longTokenEndpoint ? `${issuer}/token?pad=${"a".repeat(600)}` : `${issuer}/token`,
        ...(opts.registration === "none" ? {} : { registration_endpoint: `${issuer}/register` }),
        ...(opts.revocation === false ? {} : { revocation_endpoint: `${issuer}/revoke` }),
        code_challenge_methods_supported: opts.pkce ?? ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
        ...(opts.cimd ? { client_id_metadata_document_supported: true } : {}),
        ...(opts.issSupported ? { authorization_response_iss_parameter_supported: true } : {}),
      });
    }
    if (u.pathname === "/register" && init.method === "POST") {
      if (opts.registration === "refuse") return json({ error: "invalid_client_metadata" }, 400);
      const id = next("dcr-client");
      registered.push(id);
      clientRedirects.set(id, Array.isArray((body as { redirect_uris?: unknown })?.redirect_uris) ? (body as { redirect_uris: string[] }).redirect_uris : []);
      const answer =
        opts.registration === "secret"
          ? { client_secret: "made-up-secret", token_endpoint_auth_method: "client_secret_basic" }
          : opts.registration === "secret_public"
            ? { client_secret: "made-up-secret", token_endpoint_auth_method: "none" }
            : opts.registration === "secret_no_method"
              ? { client_secret: "made-up-secret" }
              : { token_endpoint_auth_method: "none" };
      return json({ client_id: id, ...answer }, 201);
    }
    if (u.pathname === "/token" && init.method === "POST") {
      if (form.grant_type === "authorization_code") {
        if (opts.exchangeAnswer) return json(opts.exchangeAnswer.body, opts.exchangeAnswer.status);
        const issued = codes.get(form.code ?? "");
        codes.delete(form.code ?? "");
        if (!issued || issued.clientId !== form.client_id || issued.redirectUri !== form.redirect_uri) return json({ error: "invalid_grant" }, 400);
        const challenge = createHash("sha256").update(form.code_verifier ?? "").digest("base64url");
        if (challenge !== issued.challenge || form.resource !== issued.resource) return json({ error: "invalid_grant" }, 400);
        return json(issue(issued.clientId, !opts.noRefreshToken));
      }
      if (form.grant_type === "refresh_token") {
        if (opts.refreshAnswer) return json(opts.refreshAnswer.body, opts.refreshAnswer.status);
        const clientId = refresh.get(form.refresh_token ?? "");
        if (opts.refreshRefused || !clientId || clientId !== form.client_id) return json({ error: "invalid_grant" }, 400);
        refresh.delete(form.refresh_token!);
        return json(issue(clientId));
      }
      return json({ error: "unsupported_grant_type" }, 400);
    }
    if (u.pathname === "/revoke" && init.method === "POST") {
      revoked.push(form.token ?? "");
      access.delete(form.token ?? "");
      refresh.delete(form.token ?? "");
      return new Response(null, { status: 200 });
    }
    return json({ error: "not_found" }, 404);
  };

  /**
   * The person allows access on the server's screen: the query the callback gets, with the issuer
   * named. Like a real server, it never sends a code to an address the client didn't list: it
   * throws instead (the person would see an error on its screen).
   */
  function approve(authorizeAddress: string, over: { iss?: string | null; error?: string } = {}): URLSearchParams {
    const u = new URL(authorizeAddress);
    if (u.origin + u.pathname !== authorizeUrl) throw new Error("not this server's authorize address");
    if (u.searchParams.get("code_challenge_method") !== "S256" || u.searchParams.get("response_type") !== "code") throw new Error("PKCE S256 and a code, or nothing");
    const clientId = u.searchParams.get("client_id") ?? "";
    const redirectUri = u.searchParams.get("redirect_uri") ?? "";
    const listed = clientRedirects.get(clientId) ?? opts.cimdDocument?.(clientId)?.redirect_uris ?? null;
    if (listed && !listed.includes(redirectUri)) throw new Error("this client didn't list that redirect address");
    const state = u.searchParams.get("state") ?? "";
    if (over.error) return new URLSearchParams({ error: over.error, state });
    const code = next("made-up-code");
    codes.set(code, { clientId, redirectUri, challenge: u.searchParams.get("code_challenge") ?? "", resource: u.searchParams.get("resource") });
    const iss = over.iss === undefined ? issuer : over.iss;
    return new URLSearchParams({ code, state, ...(iss === null ? {} : { iss }) });
  }

  /** Every token the server would still take. */
  const live = () => ({ access: [...access.keys()], refresh: [...refresh.keys()] });
  /** The server forgets every access token it gave (they ran out early, or were turned off there). */
  const dropAccess = () => access.clear();

  return { transport, approve, seen, revoked, registered, live, dropAccess, mcpRequests: mcp.requests, issuer, authorizeUrl };
}

/** The made-up MCP connector, signing in with OAuth instead of a key, reading one of several companies. */
export const testMcpOAuthManifest = {
  ...testMcpManifest,
  id: "acme-signin",
  name: "Acme Sign In",
  switch: "CONNECTOR_ACME_ANSWERS_ENABLED",
  connect: [
    {
      method: "mcp",
      url: MCP_TEST_URL,
      auth: {
        kind: "oauth",
        scopes: ["read"],
        issuer: OAUTH_ISSUER,
        client: { idEnv: "CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", secretEnv: "CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_SECRET", issuer: OAUTH_ISSUER },
        accounts: { tool: "list_companies", rows: "companies", id: "id", label: "name", noun: "company" },
        remove: "In Acme, open Settings, then Apps, and remove YouGrow.",
      },
      verify: { tool: "who_am_i" },
      permissions: ["Read only"],
      steps: ["Press Sign in, then allow YouGrow on Acme's screen."],
    },
  ],
  shares: [
    { what: "Daily numbers", direction: "read", where: "Read live when you ask.", needs: ["Read only", "read"] },
    { what: "Anything else", direction: "never", where: "Nothing is ever written." },
  ],
  // The company picked is filled into every call as `account`.
  produces: (testMcpManifest.produces as unknown as ConnectorManifestInput["produces"]).map((p) => (p.mcp ? { ...p, mcp: { ...p.mcp, fill: { ...p.mcp.fill, company: "account" as const } } } : p)),
  hooks: { ...testMcpManifest.hooks, accounts: "mcp.accounts" },
  disconnect: "Disconnecting deletes the sign in YouGrow keeps.",
} satisfies ConnectorManifestInput;

/** A second made-up vendor, on its own MCP server and authorization server: for the mix-up tests. */
export const OTHER_MCP_URL = "https://mcp2.example.test/v1/mcp";
export const OTHER_ISSUER = "https://auth2.example.test";
export const otherMcpOAuthManifest = {
  ...testMcpOAuthManifest,
  id: "beta-signin",
  name: "Beta Sign In",
  connect: [
    {
      method: "mcp",
      url: OTHER_MCP_URL,
      auth: {
        kind: "oauth",
        scopes: ["read"],
        issuer: OTHER_ISSUER,
        accounts: { tool: "list_companies", rows: "companies", id: "id", label: "name" },
        remove: "In Beta, open Settings, then Apps, and remove YouGrow.",
      },
      verify: { tool: "who_am_i" },
      permissions: ["Read only"],
      steps: ["Press Sign in, then allow YouGrow on Beta's screen."],
    },
  ],
  api: { ...testMcpOAuthManifest.api, hosts: ["mcp2.example.test"] },
  verify: { ...testMcpOAuthManifest.verify, url: OTHER_MCP_URL },
} satisfies ConnectorManifestInput;

/** A made-up vendor whose sign in reads one account it names itself (its team), with nothing to pick. */
export const soloMcpOAuthManifest = {
  ...testMcpManifest,
  id: "solo-signin",
  name: "Solo Sign In",
  switch: "CONNECTOR_ACME_ANSWERS_ENABLED",
  connect: [
    {
      method: "mcp",
      url: MCP_TEST_URL,
      auth: {
        kind: "oauth",
        scopes: ["read"],
        issuer: OAUTH_ISSUER,
        remove: "In Solo, open Settings, then Apps, and remove YouGrow.",
      },
      verify: { tool: "who_am_i", account: "team", label: "team" },
      permissions: ["Read only"],
      steps: ["Press Sign in, then allow YouGrow on Solo's screen."],
    },
  ],
  shares: testMcpOAuthManifest.shares,
  produces: testMcpManifest.produces as unknown as ConnectorManifestInput["produces"],
  disconnect: "Disconnecting deletes the sign in YouGrow keeps.",
} satisfies ConnectorManifestInput;
