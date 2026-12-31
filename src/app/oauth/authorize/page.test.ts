import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sign in with YouGrow's page (website builder 9), with what's behind it stubbed:
// src/lib/oauth/authorize.test.ts covers the checks. Made up people and apps.
const notFound = vi.hoisted(() => vi.fn(() => { throw new Error("NOT_FOUND"); }));
const redirect = vi.hoisted(() => vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }));
const adminContextForBrand = vi.hoisted(() => vi.fn());
const checkAuthorizeRequest = vi.hoisted(() => vi.fn());
const openAllow = vi.hoisted(() => vi.fn());
const isRateLimited = vi.hoisted(() => vi.fn(async (_subject: string, _config?: unknown) => false));
vi.mock("next/navigation", () => ({ notFound, redirect, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.example.test", "x-forwarded-proto": "https" }) }));
vi.mock("@/lib/auth/session", () => ({ adminContextForBrand }));
vi.mock("@/lib/oauth/authorize", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/oauth/authorize")>()), checkAuthorizeRequest, openAllow }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited }));
vi.mock("firebase/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: vi.fn() }));

const { default: AuthorizePage } = await import("./page");
const { AllowScreen, RefusedScreen, SignInAgainScreen } = await import("@/components/oauth/AllowScreen");

const home = { tenantId: "ten_lumen", region: "us", userId: "uid_nina", role: "admin", source: "idtoken", email: "nina@lumen.example" };
const request = {
  client: { clientId: "https://editor.example.test/c.json", kind: "document", name: "Example Editor", redirectUris: ["http://localhost/cb"], host: "editor.example.test", createdAt: "2026-12-22T10:00:00.000Z", usedAt: null },
  redirectUri: "http://localhost:5000/cb",
  challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  server: "sites",
  state: "st",
};
const page = (q: Record<string, string | string[]> = { client_id: "https://editor.example.test/c.json", state: "a b" }) => AuthorizePage({ searchParams: Promise.resolve(q) });

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
  checkAuthorizeRequest.mockReset();
  checkAuthorizeRequest.mockResolvedValue({ ok: true, request });
  adminContextForBrand.mockReset();
  adminContextForBrand.mockResolvedValue({ home, ctx: null, signedInAt: new Date(Date.now() - 60_000) });
  openAllow.mockReset();
  openAllow.mockResolvedValue({ request: `ygq_${"a".repeat(43)}`, brands: [{ id: "ten_lumen", name: "Lumen Notes", readOnly: false, connected: [] }] });
  isRateLimited.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("/oauth/authorize", () => {
  it("answers 404 with the switch off", async () => {
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "false");
    await expect(page()).rejects.toThrow("NOT_FOUND");
    expect(checkAuthorizeRequest).not.toHaveBeenCalled();
  });

  it("checks the request first, against this copy's addresses, and shows why it can't be used", async () => {
    checkAuthorizeRequest.mockResolvedValue({ ok: false, page: "bad_return" });
    const el = (await page()) as { type: unknown; props: { why: string } };
    expect(el.type).toBe(RefusedScreen);
    expect(el.props.why).toBe("bad_return");
    expect(checkAuthorizeRequest).toHaveBeenCalledWith(expect.anything(), { origins: ["https://app.example.test"], issuer: "https://app.example.test" });
    expect(adminContextForBrand).not.toHaveBeenCalled();
  });

  it("shows an app's error on the page, with the line for its maker", async () => {
    checkAuthorizeRequest.mockResolvedValue({ ok: false, page: "bad_request", detail: "Send a code_challenge with code_challenge_method S256." });
    const el = (await page()) as { type: unknown; props: { why: string; detail?: string } };
    expect(el.type).toBe(RefusedScreen);
    expect(el.props).toEqual({ why: "bad_request", detail: "Send a code_challenge with code_challenge_method S256." });
    expect(adminContextForBrand).not.toHaveBeenCalled();
  });

  it("sends an app's error back to its address on this computer, before any sign in", async () => {
    checkAuthorizeRequest.mockResolvedValue({ ok: false, back: "http://localhost:5000/cb?error=invalid_request&iss=x" });
    await expect(page()).rejects.toThrow("REDIRECT http://localhost:5000/cb?error=invalid_request&iss=x");
    expect(adminContextForBrand).not.toHaveBeenCalled();
  });

  it("sends a signed out person to sign in, keeping the request", async () => {
    adminContextForBrand.mockResolvedValue(null);
    await expect(page({ client_id: "https://editor.example.test/c.json", state: "a b" })).rejects.toThrow(
      `REDIRECT /login?next=${encodeURIComponent("/oauth/authorize?client_id=https%3A%2F%2Feditor.example.test%2Fc.json&state=a+b")}`,
    );
    expect(openAllow).not.toHaveBeenCalled();
  });

  it("asks for a fresh sign in when the last is older than 10 minutes", async () => {
    adminContextForBrand.mockResolvedValue({ home, ctx: null, signedInAt: new Date(Date.now() - 11 * 60_000) });
    const el = (await page()) as { type: unknown };
    expect(el.type).toBe(SignInAgainScreen);
    expect(openAllow).not.toHaveBeenCalled();
  });

  it("opens Allow for a fresh sign in, with the app, where it sends you back and the brands", async () => {
    const el = (await page()) as { type: unknown; props: Record<string, unknown> };
    expect(el.type).toBe(AllowScreen);
    expect(el.props).toMatchObject({ app: { name: "Example Editor", host: "editor.example.test", path: "/c.json" }, back: { host: "localhost", local: true }, server: "sites", signedInAs: "nina@lumen.example" });
    expect(openAllow).toHaveBeenCalledWith(request, home);
  });

  it("shows the Products tick only when the request may open them (Work task 85)", async () => {
    openAllow.mockResolvedValue({ request: `ygq_${"a".repeat(43)}`, brands: [], products: "Lovable" });
    expect(((await page()) as { props: Record<string, unknown> }).props.products).toBe("Lovable");
    openAllow.mockResolvedValue({ request: `ygq_${"a".repeat(43)}`, brands: [], products: null });
    expect(((await page()) as { props: Record<string, unknown> }).props.products).toBeNull();
  });

  it("names the server's address as a product's Integration guide gives it to add (Work task 85)", async () => {
    for (const k of ["LOVABLE_CONNECT_ENABLED", "LOVABLE_MCP_ENABLED", "API_V2_ENABLED", "LIFECYCLE_ENABLED", "SITES_MCP_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"]) vi.stubEnv(k, "true");
    const { builderSignIn } = await import("@/lib/connect/builders/signIn");
    const { headers } = await import("next/headers");
    // Where the request came to, then the address of its own that a copy sets.
    for (const own of ["", "https://grow.example.test"]) {
      vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", own);
      const { address } = ((await page()) as { props: Record<string, unknown> }).props;
      expect(address).toBe(`${own || "https://app.example.test"}/api/mcp/sites`);
      expect(builderSignIn(await headers()).lovable).toBe(address);
    }
  });

  it("limits how often the page opens from one address, and from everyone", async () => {
    isRateLimited.mockResolvedValueOnce(true);
    const el = (await page()) as { type: unknown; props: { why: string } };
    expect(el.props.why).toBe("too_many");
    expect(checkAuthorizeRequest).not.toHaveBeenCalled();
    isRateLimited.mockImplementation(async (subject: string) => subject === "everyone");
    expect(((await page()) as { props: { why: string } }).props.why).toBe("too_many");
    expect(checkAuthorizeRequest).not.toHaveBeenCalled();
    isRateLimited.mockImplementation(async () => false);
  });

  it("limits how many Allow pages one person opens", async () => {
    isRateLimited.mockImplementation(async (subject: string) => subject.startsWith("user:"));
    const el = (await page()) as { type: unknown; props: { why: string } };
    expect(el.type).toBe(RefusedScreen);
    expect(el.props.why).toBe("too_many");
    expect(openAllow).not.toHaveBeenCalled();
    isRateLimited.mockImplementation(async () => false);
  });
});
