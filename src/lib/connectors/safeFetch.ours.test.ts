import { describe, expect, it, vi } from "vitest";

// Every name resolves to a private address, so our connect time check refuses it without any network.
vi.mock("node:dns", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:dns")>();
  const lookup = (_host: string, _opts: unknown, cb: (err: Error | null, list: Array<{ address: string; family: number }>) => void) => cb(null, [{ address: "10.0.0.7", family: 4 }]);
  return { ...real, lookup, default: { ...real, lookup } };
});

import { codeForThrow } from "./safeFetch";
import { countsAsFailure } from "./health";
import { CONNECTOR_ERRORS } from "./messages";
import { safeFetch } from "@/lib/security/ssrf";

describe("codeForThrow tells our own refusals from the network", () => {
  it("reads a listed host that resolves to a private address as address_private, a failure with its own words", async () => {
    const err = await safeFetch("https://api.example.test/v1", { method: "GET" }, { maxRedirects: 0, allowedPorts: [443], timeoutMs: 3000 }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(((err as Error & { cause?: Error }).cause)?.message).toMatch(/^ssrf_blocked:/);
    expect(codeForThrow(err)).toBe("address_private");
    expect(codeForThrow(new TypeError("fetch failed", { cause: new Error("connect", { cause: new Error("ssrf_blocked:192.168.1.1") }) }))).toBe("address_private");
    expect(codeForThrow(new Error("ssrf_blocked:10.0.0.1"))).toBe("address_private");
    // It counts toward health and Stopped exactly as the network did before.
    expect(countsAsFailure("address_private")).toBe(countsAsFailure("network"));
    expect(countsAsFailure("address_private")).toBe(true);
    expect(CONNECTOR_ERRORS.address_private).toBe("This connector's address leads to a private network, so YouGrow won't call it. Ask whoever runs your copy of YouGrow.");
  });

  it("keeps every other code as it was before: our URL checks host_not_allowed, the rest the network", () => {
    for (const message of ["invalid_url", "scheme_not_https", "host_blocked", "port_blocked"]) expect(codeForThrow(new Error(message))).toBe("host_not_allowed");
    expect(codeForThrow(new Error("origin_blocked"))).toBe("network");
    expect(codeForThrow(new TypeError("fetch failed"))).toBe("network");
    expect(codeForThrow(new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 203.0.113.9:443"), { code: "ECONNREFUSED" }) }))).toBe("network");
    expect(codeForThrow(new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND api.example.test") }))).toBe("network");
    expect(codeForThrow(new TypeError("fetch failed", { cause: new Error("host_unresolved") }))).toBe("network");
    expect(codeForThrow(new Error("too_many_redirects"))).toBe("redirect_refused");
    expect(codeForThrow(Object.assign(new Error("aborted"), { name: "TimeoutError" }))).toBe("timeout");
  });
});
