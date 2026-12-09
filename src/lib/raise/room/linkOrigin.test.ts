import { afterEach, describe, expect, it, vi } from "vitest";
import { linkOrigin, linkOriginFromHeaders } from "./sendApi";

// A room link is made on a POST. Behind App Hosting the request's own URL is the container's
// (https://0.0.0.0:8080/...), so the link must come from the host the admin used, as the page does.
const post = (headers: Record<string, string>) =>
  new Request("https://0.0.0.0:8080/api/admin/raise/room/links", { method: "POST", headers });

describe("the address a room link is made on", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses the platform's own address when it is set", () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.example.test/");
    expect(linkOrigin(post({ "x-forwarded-host": "other.example.test" }))).toBe("https://app.example.test");
  });

  it("uses the forwarded host, never the container's address, when the platform's address is unset", () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
    const req = post({ "x-forwarded-host": "dev.example.test", "x-forwarded-proto": "https", host: "0.0.0.0:8080" });
    expect(linkOrigin(req)).toBe("https://dev.example.test");
    expect(linkOrigin(req)).toBe(linkOriginFromHeaders(req.headers));
  });

  it("takes the first of several forwarded values", () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
    expect(linkOrigin(post({ "x-forwarded-host": "dev.example.test, proxy.example.test", "x-forwarded-proto": "https,http" }))).toBe(
      "https://dev.example.test",
    );
  });

  it("falls back to the request's host header, as on a local run", () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
    const req = new Request("http://localhost:3002/api/admin/raise/room/links", { method: "POST", headers: { host: "localhost:3002", "x-forwarded-proto": "http" } });
    expect(linkOrigin(req)).toBe("http://localhost:3002");
  });
});
