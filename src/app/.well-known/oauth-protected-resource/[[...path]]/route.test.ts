import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, OPTIONS } from "./route";

// Each server's public document for Sign in with YouGrow (website builder 9). Made up addresses.
const call = (path: string[] | undefined, host = "app.example.test") =>
  GET(new Request(`https://${host}/.well-known/oauth-protected-resource/${(path ?? []).join("/")}`, { headers: { host, "x-forwarded-proto": "https" } }), {
    params: Promise.resolve(path ? { path } : {}),
  });

function on(): void {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_MCP_ENABLED", "true");
  vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", ""));
afterEach(() => vi.unstubAllEnvs());

describe("GET /.well-known/oauth-protected-resource", () => {
  it("answers 404 with the switch off, for every path", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    for (const path of [undefined, ["api", "mcp", "sites"], ["api", "mcp", "work"]]) {
      expect((await call(path)).status).toBe(404);
    }
    expect((await OPTIONS()).status).toBe(404);
  });

  it("names each server's exact address, and the root names Sites", async () => {
    on();
    const work = await call(["api", "mcp", "work"]);
    expect(work.status).toBe(200);
    expect(work.headers.get("access-control-allow-origin")).toBe("*");
    expect(work.headers.get("cache-control")).toBe("no-store");
    expect(await work.json()).toMatchObject({ resource: "https://app.example.test/api/mcp/work", authorization_servers: ["https://app.example.test"], scopes_supported: ["work"] });
    expect(await (await call(["api", "mcp", "sites"])).json()).toMatchObject({ resource: "https://app.example.test/api/mcp/sites", scopes_supported: ["sites"] });
    expect(await (await call(undefined)).json()).toMatchObject({ resource: "https://app.example.test/api/mcp/sites" });
  });

  it("on a copy with its own address, answers there only, naming it as the server and who signs people in", async () => {
    on();
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.example.test");
    const doc = await (await call(["api", "mcp", "work"], "app.example.test")).json();
    expect(doc).toMatchObject({ resource: "https://app.example.test/api/mcp/work", authorization_servers: ["https://app.example.test"] });
    expect((await call(["api", "mcp", "work"], "hosted.example.test")).status).toBe(404);
  });

  it("answers 404 for other paths, and for Sites while the Sites tools are off", async () => {
    on();
    expect((await call(["api", "mcp"])).status).toBe(404);
    expect((await call(["api", "mcp", "sites", "x"])).status).toBe(404);
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    expect((await call(["api", "mcp", "sites"])).status).toBe(404);
    expect((await call(undefined)).status).toBe(404);
    expect((await call(["api", "mcp", "work"])).status).toBe(200);
  });

  it("answers a browser's preflight once on", async () => {
    on();
    const r = await OPTIONS();
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(r.headers.get("access-control-allow-credentials")).toBeNull();
  });
});
