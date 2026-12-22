import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authorizationServerDocument,
  copyOrigins,
  issuerOf,
  protectedResourceDocument,
  requestOrigin,
  signInHere,
  resourceDocumentUrl,
  serverOfDocumentPath,
  signInChallenge,
} from "./metadata";
import { isSignInServerOn, resourceUrl, serverOfPath, serverOfResource, serversOfScope } from "./resources";

// Sign in with YouGrow's public documents and servers (website builder 9). Made up addresses.
const req = (headers: Record<string, string>) => new Request("http://internal/x", { headers });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the two servers", () => {
  it("are known by their exact path", () => {
    expect(serverOfPath("/api/mcp/sites")).toBe("sites");
    expect(serverOfPath("/api/mcp/work")).toBe("work");
    expect(serverOfPath("/api/mcp/sites/")).toBeNull();
    expect(serverOfPath("/api/mcp")).toBeNull();
  });

  it("are named by an address on this copy only, exactly", () => {
    const origins = ["https://app.example.test", "https://hosted.example.test"];
    expect(serverOfResource("https://app.example.test/api/mcp/sites", origins)).toBe("sites");
    expect(serverOfResource("https://hosted.example.test/api/mcp/work", origins)).toBe("work");
    expect(serverOfResource("https://APP.example.test:443/api/mcp/work", origins)).toBe("work");
    expect(serverOfResource("https://evil.example.test/api/mcp/sites", origins)).toBeNull();
    expect(serverOfResource("https://app.example.test/api/mcp/sites/", origins)).toBeNull();
    expect(serverOfResource("https://app.example.test/api/mcp/sites?x=1", origins)).toBeNull();
    expect(serverOfResource("https://app.example.test/api/mcp/sites#x", origins)).toBeNull();
    expect(serverOfResource("http://app.example.test/api/mcp/sites", origins)).toBeNull();
    expect(serverOfResource("not a url", origins)).toBeNull();
    expect(serverOfResource("https://app.example.test/api/mcp/sites", [""])).toBeNull();
  });

  it("are asked for by their own scope, leaving others out", () => {
    expect(serversOfScope("sites")).toEqual(["sites"]);
    expect(serversOfScope("offline_access work openid")).toEqual(["work"]);
    expect(serversOfScope("work sites")).toEqual(["sites", "work"]);
    expect(serversOfScope("")).toEqual([]);
    expect(serversOfScope(null)).toEqual([]);
  });

  it("take sign ins only with the switch and their own switch on", () => {
    expect(isSignInServerOn("sites")).toBe(false);
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    expect(isSignInServerOn("work")).toBe(true);
    expect(isSignInServerOn("sites")).toBe(false);
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    expect(isSignInServerOn("sites")).toBe(true);
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "false");
    expect(isSignInServerOn("work")).toBe(false);
    expect(isSignInServerOn("sites")).toBe(false);
  });
});

describe("where sign in is offered", () => {
  it("anywhere on a copy with no address of its own, else that address only", () => {
    const hosted = req({ "x-forwarded-host": "hosted.example.test", "x-forwarded-proto": "https" });
    const own = req({ "x-forwarded-host": "app.example.test", "x-forwarded-proto": "https" });
    expect(signInHere(hosted)).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.example.test/");
    expect(signInHere(own)).toBe(true);
    expect(signInHere(hosted)).toBe(false);
  });
});

describe("this copy's addresses", () => {
  it("names this copy's own address as the issuer, or where the request came", () => {
    const r = req({ "x-forwarded-host": "hosted.example.test", "x-forwarded-proto": "https" });
    expect(requestOrigin(r)).toBe("https://hosted.example.test");
    expect(issuerOf(r)).toBe("https://hosted.example.test");
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.example.test/");
    expect(issuerOf(r)).toBe("https://app.example.test");
    expect(copyOrigins(r)).toEqual(["https://app.example.test", "https://hosted.example.test"]);
  });

  it("reads this computer as plain http, and gives nothing for a host that isn't one", () => {
    expect(requestOrigin(req({ host: "localhost:3002" }))).toBe("http://localhost:3002");
    expect(requestOrigin(req({ host: 'bad"host' }))).toBe("");
    expect(requestOrigin(req({ host: "app.example.test", "x-forwarded-proto": "https://evil.example.test#" }))).toBe("");
    expect(requestOrigin(req({ host: "evil.example.test#", "x-forwarded-proto": "https" }))).toBe("");
    expect(requestOrigin(req({ host: "evil.example.test?", "x-forwarded-proto": "https" }))).toBe("");
    expect(copyOrigins(req({ host: 'bad"host' }))).toEqual([]);
  });
});

describe("the public documents", () => {
  it("each server's names its exact address and asks only its own scope", () => {
    expect(protectedResourceDocument("work", "https://app.example.test", "https://app.example.test")).toEqual({
      resource: "https://app.example.test/api/mcp/work",
      authorization_servers: ["https://app.example.test"],
      scopes_supported: ["work"],
      bearer_methods_supported: ["header"],
      resource_name: "YouGrow Work",
    });
    expect(resourceUrl("https://app.example.test", "sites")).toBe("https://app.example.test/api/mcp/sites");
  });

  it("the root names Sites, and other paths none", () => {
    expect(serverOfDocumentPath([])).toBe("sites");
    expect(serverOfDocumentPath(["api", "mcp", "sites"])).toBe("sites");
    expect(serverOfDocumentPath(["api", "mcp", "work"])).toBe("work");
    expect(serverOfDocumentPath(["api", "mcp"])).toBeNull();
    expect(serverOfDocumentPath(["api", "v2", "work"])).toBeNull();
  });

  it("YouGrow's says apps need no secret, PKCE S256 only, both ways an app says who it is, and the issuer", () => {
    const doc = authorizationServerDocument("https://app.example.test");
    expect(doc).toMatchObject({
      issuer: "https://app.example.test",
      authorization_endpoint: "https://app.example.test/oauth/authorize",
      token_endpoint: "https://app.example.test/oauth/token",
      registration_endpoint: "https://app.example.test/oauth/register",
      revocation_endpoint: "https://app.example.test/oauth/revoke",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["sites", "work", "offline_access"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });

  it("the 401 says where the server's document is and which scope to ask", () => {
    expect(signInChallenge("sites", "YouGrow Work", "https://app.example.test")).toBe(
      'Bearer realm="YouGrow Work", resource_metadata="https://app.example.test/.well-known/oauth-protected-resource/api/mcp/sites", scope="sites"',
    );
    expect(signInChallenge("work", "YouGrow Work", "https://app.example.test", "invalid_token")).toBe(
      'Bearer realm="YouGrow Work", error="invalid_token", resource_metadata="https://app.example.test/.well-known/oauth-protected-resource/api/mcp/work", scope="work"',
    );
    expect(resourceDocumentUrl("http://localhost:3002", "work")).toBe("http://localhost:3002/.well-known/oauth-protected-resource/api/mcp/work");
  });
});
