import { afterEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET, POST } from "./route";

// The route is the Sites server's door; src/lib/sites/mcp/server.test.ts covers what's behind it.

afterEach(() => vi.unstubAllEnvs());

describe("POST, GET and DELETE /api/mcp/sites", () => {
  it("answer 404 while the Sites tools are off, before any key is read", async () => {
    for (const [handler, method] of [[POST, "POST"], [GET, "GET"], [DELETE, "DELETE"]] as const) {
      const r = await handler(new Request("https://app.example.test/api/mcp/sites", { method, ...(method === "POST" ? { body: "{}" } : {}) }));
      expect(r.status, method).toBe(404);
      expect(await r.json()).toMatchObject({ error: "sites_off" });
    }
  });

  it("answer GET and DELETE with 405 once on", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    expect((await GET(new Request("https://app.example.test/api/mcp/sites"))).status).toBe(405);
    expect((await DELETE(new Request("https://app.example.test/api/mcp/sites", { method: "DELETE" }))).status).toBe(405);
  });
});
