import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";
import { SITES_KIT_JS } from "@/lib/sites/kit/generated";

afterEach(() => vi.unstubAllEnvs());

describe("GET /sites.js", () => {
  it("is 404 while SITES_COMPONENTS_ENABLED is off", async () => {
    const res = GET();
    expect(res.status).toBe(404);
  });

  it("serves the built parts as JavaScript any page may load", async () => {
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = await res.text();
    expect(body).toBe(SITES_KIT_JS);
    expect(body).toContain('customElements.define("yg-waitlist"');
  });
});
