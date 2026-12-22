import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, OPTIONS } from "./route";

// YouGrow's own sign in document (website builder 9). Made up addresses.
const call = (host = "app.example.test") => GET(new Request(`https://${host}/.well-known/oauth-authorization-server`, { headers: { host, "x-forwarded-proto": "https" } }));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /.well-known/oauth-authorization-server", () => {
  it("answers 404 with the switch off", async () => {
    expect((await call()).status).toBe(404);
    expect((await OPTIONS()).status).toBe(404);
  });

  it("describes YouGrow's sign in with this copy's address as the issuer", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.example.test");
    const r = await call("hosted.example.test");
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(await r.json()).toMatchObject({
      issuer: "https://app.example.test",
      authorization_endpoint: "https://app.example.test/oauth/authorize",
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
    });
  });

  it("uses the address the request came to on a copy that sets none", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    expect(await (await call()).json()).toMatchObject({ issuer: "https://app.example.test" });
  });
});
