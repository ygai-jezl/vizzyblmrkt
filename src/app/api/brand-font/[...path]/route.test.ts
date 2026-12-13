import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A brand font loads cross-site only on the brand's own verified sites, with the look links on.
const fonts = vi.hoisted(() => ({ readBrandFont: vi.fn() }));
vi.mock("@/lib/tenant/brandFontStore", () => fonts);
const tenants = vi.hoisted(() => ({ getTenantById: vi.fn() }));
vi.mock("@/lib/tenant", () => tenants);

const { GET } = await import("./route");

const at = (path: string[]) => ({ params: Promise.resolve({ path }) });
const get = (origin?: string) =>
  GET(new Request("https://grow.example.com/api/brand-font/ten_fernhill/fraunces.woff2", { headers: origin ? { origin } : {} }), at(["ten_fernhill", "fraunces.woff2"]));

beforeEach(() => {
  vi.clearAllMocks();
  fonts.readBrandFont.mockResolvedValue({ bytes: Buffer.from("font"), contentType: "font/woff2" });
  tenants.getTenantById.mockResolvedValue({ id: "ten_fernhill", allowedOrigins: ["https://fernhill.example.com"] });
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/brand-font", () => {
  it("serves as before with the switch off: no cross-site header and no brand read", async () => {
    const res = await get("https://fernhill.example.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("vary")).toBeNull();
    expect(tenants.getTenantById).not.toHaveBeenCalled();
  });

  it("names a verified origin with the switch on, and never another site", async () => {
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    const ok = await get("https://fernhill.example.com");
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://fernhill.example.com");
    expect(ok.headers.get("vary")).toBe("Origin");
    const other = await get("https://evil.example.com");
    expect(other.status).toBe(200);
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    const none = await get();
    expect(none.headers.get("access-control-allow-origin")).toBeNull();
  });
});
