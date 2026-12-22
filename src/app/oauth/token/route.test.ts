import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The doors to tokens and revoke (website builder 9); src/lib/oauth/tokens.test.ts covers what's
// behind them.
const tokenAnswer = vi.hoisted(() => vi.fn(async () => Response.json({ access_token: "x" })));
const revokeAnswer = vi.hoisted(() => vi.fn(async () => Response.json({})));
vi.mock("@/lib/oauth/tokens", () => ({ tokenAnswer, revokeAnswer }));

const token = await import("./route");
const revoke = await import("../revoke/route");

const post = (path: string) => new Request(`https://app.example.test/oauth/${path}`, { method: "POST", body: "grant_type=refresh_token" });

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  tokenAnswer.mockClear();
  revokeAnswer.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /oauth/token and /oauth/revoke", () => {
  it("answer 404 with the switch off, doing nothing", async () => {
    expect((await token.POST(post("token"))).status).toBe(404);
    expect((await revoke.POST(post("revoke"))).status).toBe(404);
    expect((await token.OPTIONS()).status).toBe(404);
    expect((await revoke.OPTIONS()).status).toBe(404);
    expect(tokenAnswer).not.toHaveBeenCalled();
    expect(revokeAnswer).not.toHaveBeenCalled();
  });

  it("answer from any origin once on, with no credentials", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    const t = await token.POST(post("token"));
    expect(t.status).toBe(200);
    expect(t.headers.get("access-control-allow-origin")).toBe("*");
    expect(t.headers.get("access-control-allow-credentials")).toBeNull();
    expect((await revoke.POST(post("revoke"))).status).toBe(200);
    expect(tokenAnswer).toHaveBeenCalledTimes(1);
    expect(revokeAnswer).toHaveBeenCalledTimes(1);
    expect((await token.OPTIONS()).status).toBe(204);
  });
});
