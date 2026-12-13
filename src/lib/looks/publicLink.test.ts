import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import { fontOriginAllowed, forgetLookMemo, LOOK_MEMO_MS, LOOK_READS_PER_MINUTE, serveLook } from "./publicLink";

// The public look links: one 404 for every way of not answering, and only allowlisted values out.

const ORIGIN = "https://grow.example.com";
const brand = (over: Partial<Tenant> = {}): Tenant =>
  ({
    id: "ten_fernhill",
    tenantName: "Fernhill Plants",
    status: "active",
    region: "eu",
    allowedOrigins: ["https://fernhill.example.com"],
    brandKit: { palette: [{ hex: "#2F5D46", role: "primary", name: "Fern" }] },
    brandTypography: { styles: [{ role: "heading", fontFamily: "Fraunces" }] },
    look: { key: "friendly", by: "usr_1", at: "2026-12-13T10:00:00.000Z" },
    ...over,
  }) as unknown as Tenant;

let ip = 0;
const req = () => new Request(`${ORIGIN}/looks/ten_fernhill/look.css`, { headers: { "x-forwarded-for": `203.0.113.${(ip += 1) % 250}` } });
const deps = (tenant: Tenant | null) => ({
  loadTenant: vi.fn(async (id: string) => (tenant && id === tenant.id ? tenant : null)),
  logos: async () => [{ filename: "logo.png", isPrimary: true }] as never,
  fonts: async () => [{ family: "Fraunces", filename: "fraunces.woff2" }] as never,
});

beforeEach(() => {
  forgetLookMemo();
  vi.stubEnv("SITES_LOOKS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

async function notFoundBody(res: Response) {
  expect(res.status).toBe(404);
  return res.text();
}

describe("the public look links", () => {
  it("answer the same 404 with the switch off, before a look is picked, for an unknown or suspended brand, a bad id and any other file", async () => {
    const answers: string[] = [];
    vi.stubEnv("SITES_LOOKS_ENABLED", "");
    answers.push(await notFoundBody(await serveLook(req(), "ten_fernhill", "look.css", deps(brand()))));
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    answers.push(await notFoundBody(await serveLook(req(), "ten_fernhill", "look.css", deps(brand({ look: undefined })))));
    answers.push(await notFoundBody(await serveLook(req(), "ten_fernhill", "look.css", deps(brand({ look: { key: "neon" } } as never)))));
    answers.push(await notFoundBody(await serveLook(req(), "ten_nobody", "look.css", deps(brand()))));
    answers.push(await notFoundBody(await serveLook(req(), "ten_fernhill", "look.css", deps(brand({ status: "suspended" })))));
    answers.push(await notFoundBody(await serveLook(req(), "../ten_fernhill", "look.css", deps(brand()))));
    answers.push(await notFoundBody(await serveLook(req(), "ten_fernhill", "logo.png", deps(brand()))));
    expect(new Set(answers).size).toBe(1);
  });

  it("serve the CSS, cached for 4 minutes and open to any site, with the brand's font beside the file", async () => {
    const res = await serveLook(req(), "ten_fernhill", "look.css", deps(brand()));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=240, s-maxage=240");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("set-cookie")).toBeNull();
    const css = await res.text();
    expect(css).toContain("/* Friendly, your brand's look from YouGrow.");
    expect(css).toContain('src: url("/api/brand-font/ten_fernhill/fraunces.woff2")');
    // Never the request's own address or a header a caller sets: the answer is cached for everyone.
    expect(css).not.toContain("grow.example.com");
    expect(css).toContain("--yg-button-radius: 999px;");
    expect(css).not.toContain("Fernhill");
    expect(css).not.toContain("logo");
  });

  it("serve the design tokens in their own media type, naming nothing about the brand", async () => {
    const res = await serveLook(req(), "ten_fernhill", "look.tokens.json", deps(brand()));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/design-tokens+json; charset=utf-8");
    const text = await res.text();
    const json = JSON.parse(text);
    expect(json.color.$type).toBe("color");
    expect(json.radius.button.$value).toEqual({ value: 999, unit: "px" });
    expect(text).not.toContain("Fernhill");
    expect(text).not.toContain("ten_");
    expect(text).not.toContain("usr_1");
  });

  it("slow one address that asks for too many brands", async () => {
    const one = () => new Request(`${ORIGIN}/looks/ten_fernhill/look.css`, { headers: { "x-forwarded-for": "198.51.100.9" } });
    const d = deps(brand());
    let last = 0;
    for (let i = 0; i <= LOOK_READS_PER_MINUTE; i += 1) last = (await serveLook(one(), `ten_probe${i}`, "look.css", { ...d, nowMs: 1_000 })).status;
    expect(last).toBe(429);
  });

  it("keep a brand's answer, or its 404, for a minute, so repeated reads read nothing", async () => {
    const d = deps(brand());
    expect((await serveLook(req(), "ten_fernhill", "look.css", { ...d, nowMs: 1_000 })).status).toBe(200);
    expect((await serveLook(req(), "ten_fernhill", "look.tokens.json", { ...d, nowMs: 2_000 })).status).toBe(200);
    expect((await serveLook(req(), "ten_nobody", "look.css", { ...d, nowMs: 2_000 })).status).toBe(404);
    expect((await serveLook(req(), "ten_nobody", "look.css", { ...d, nowMs: 3_000 })).status).toBe(404);
    expect(d.loadTenant).toHaveBeenCalledTimes(2);
    // A minute on, the brand is read again; with the switch off nothing kept is served.
    expect((await serveLook(req(), "ten_fernhill", "look.css", { ...d, nowMs: 1_000 + LOOK_MEMO_MS })).status).toBe(200);
    expect(d.loadTenant).toHaveBeenCalledTimes(3);
    vi.stubEnv("SITES_LOOKS_ENABLED", "");
    expect((await serveLook(req(), "ten_fernhill", "look.css", { ...d, nowMs: 2_000 + LOOK_MEMO_MS })).status).toBe(404);
  });
});

describe("brand fonts on the brand's own sites", () => {
  it("load on a verified origin and on a person's own computer, never any site, and not with the switch off", () => {
    const t = brand();
    expect(fontOriginAllowed("https://fernhill.example.com", t)).toBe("https://fernhill.example.com");
    expect(fontOriginAllowed("http://localhost:5500", t)).toBe("http://localhost:5500");
    expect(fontOriginAllowed("https://evil.example.com", t)).toBeNull();
    expect(fontOriginAllowed("https://fernhill.example.com.evil.example", t)).toBeNull();
    expect(fontOriginAllowed(null, t)).toBeNull();
    expect(fontOriginAllowed("https://fernhill.example.com", null)).toBeNull();
    vi.stubEnv("SITES_LOOKS_ENABLED", "");
    expect(fontOriginAllowed("https://fernhill.example.com", t)).toBeNull();
  });
});
