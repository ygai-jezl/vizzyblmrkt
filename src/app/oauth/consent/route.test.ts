import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The door to Allow and Cancel (website builder 9); src/lib/oauth/consent.test.ts covers what's
// behind it. Made up people and brands.
const adminContextForBrand = vi.hoisted(() => vi.fn());
const consent = vi.hoisted(() => vi.fn());
const isRateLimited = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/lib/auth/session", () => ({ adminContextForBrand }));
vi.mock("@/lib/oauth/consent", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/oauth/consent")>()), consent }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited }));

const { POST } = await import("./route");
const { newSecret, REQUEST_PREFIX } = await import("@/lib/oauth/types");

const REQUEST = newSecret(REQUEST_PREFIX);
const home = { tenantId: "ten_lumen", region: "us", userId: "uid_nina", role: "admin", source: "idtoken" };

function post(body: unknown, headers: Record<string, string> = { origin: "https://app.example.test", host: "app.example.test" }): Request {
  return new Request("https://app.example.test/oauth/consent", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
}

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
  adminContextForBrand.mockReset();
  adminContextForBrand.mockResolvedValue({ home, ctx: home, signedInAt: new Date() });
  consent.mockReset();
  consent.mockResolvedValue({ ok: true, redirect: "http://localhost:5000/cb?code=ygo_x" });
  isRateLimited.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /oauth/consent", () => {
  it("answers 404 with the switch off, before reading the session", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "false");
    expect((await POST(post({ request: REQUEST, deny: true }))).status).toBe(404);
    expect(adminContextForBrand).not.toHaveBeenCalled();
  });

  it("takes only the page's own origin", async () => {
    expect((await POST(post({ request: REQUEST, deny: true }, { origin: "https://evil.example.test", host: "app.example.test" }))).status).toBe(403);
    expect((await POST(post({ request: REQUEST, deny: true }, { host: "app.example.test" }))).status).toBe(403);
    expect((await POST(post({ request: REQUEST, deny: true }, { origin: "https://app.example.test", host: "app.example.test", "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect(consent).not.toHaveBeenCalled();
  });

  it("refuses a body that isn't an Allow or a Cancel", async () => {
    for (const body of ["not json", { request: REQUEST }, { request: "ygq_short", deny: true }, { request: REQUEST, deny: true, tenantId: "ten_x" }]) {
      const r = await POST(post(body));
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({ error: "invalid_input" });
    }
    expect(adminContextForBrand).not.toHaveBeenCalled();
  });

  it("needs a session, read for the brand picked", async () => {
    adminContextForBrand.mockResolvedValue(null);
    const r = await POST(post({ request: REQUEST, brandId: "ten_lumen", access: "read" }));
    expect(r.status).toBe(401);
    expect(await r.json()).toMatchObject({ error: "sign_in_again" });
    expect(adminContextForBrand).toHaveBeenCalledWith("ten_lumen");
    await POST(post({ request: REQUEST, deny: true }));
    expect(adminContextForBrand).toHaveBeenLastCalledWith(null);
  });

  it("limits a person's clicks", async () => {
    isRateLimited.mockResolvedValueOnce(true);
    const r = await POST(post({ request: REQUEST, deny: true }));
    expect(r.status).toBe(429);
    expect(isRateLimited).toHaveBeenCalledWith("user:uid_nina", expect.objectContaining({ prefix: "oauth_allow" }));
  });

  it("answers the app's address, or why not, with the issuer passed on", async () => {
    const r = await POST(post({ request: REQUEST, brandId: "ten_lumen", access: "read_write" }));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ redirect: "http://localhost:5000/cb?code=ygo_x" });
    expect(consent).toHaveBeenCalledWith({ request: REQUEST, brandId: "ten_lumen", access: "read_write" }, expect.objectContaining({ home }), "https://app.example.test");
    consent.mockResolvedValue({ ok: false, status: 409, error: "connections_full_person" });
    const full = await POST(post({ request: REQUEST, brandId: "ten_lumen", access: "read" }));
    expect(full.status).toBe(409);
    expect(await full.json()).toMatchObject({ error: "connections_full_person" });
  });
});
