import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The door to self registration (website builder 9); src/lib/oauth/register.test.ts covers what's
// behind it.
const registerApp = vi.hoisted(() => vi.fn(async () => Response.json({ client_id: "ygc_abcdefghijklmnopqrst" }, { status: 201 })));
vi.mock("@/lib/oauth/register", () => ({ registerApp }));

import { OPTIONS, POST } from "./route";

const post = () => new Request("https://app.example.test/oauth/register", { method: "POST", body: JSON.stringify({ redirect_uris: ["http://localhost/cb"] }) });

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  registerApp.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /oauth/register", () => {
  it("answers 404 with the switch off, registering nothing", async () => {
    expect((await POST(post())).status).toBe(404);
    expect((await OPTIONS()).status).toBe(404);
    expect(registerApp).not.toHaveBeenCalled();
  });

  it("registers once on, and any origin may call it", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    const r = await POST(post());
    expect(r.status).toBe(201);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(registerApp).toHaveBeenCalledTimes(1);
    expect((await OPTIONS()).headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
  });
});
