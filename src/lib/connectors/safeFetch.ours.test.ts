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

  it("walks the whole cause chain, each error once and at most 16, so a refusal however deep is still ours", () => {
    const wrapped = (depth: number, inner: Error) => {
      let e = inner;
      for (let i = 0; i < depth; i++) e = new Error(`layer ${i}`, { cause: e });
      return e;
    };
    // 5 deep, and the 16th error in the chain: ours.
    expect(codeForThrow(wrapped(5, new Error("ssrf_blocked:10.0.0.1")))).toBe("address_private");
    expect(codeForThrow(wrapped(15, new Error("ssrf_blocked:10.0.0.1")))).toBe("address_private");
    // An error in the chain whose message isn't text is passed over, never thrown on, and the walk goes on below it.
    const odd = new Error("connect", { cause: new Error("ssrf_blocked:10.0.0.1") });
    Object.assign(odd, { message: { code: 7 } });
    expect(codeForThrow(new TypeError("fetch failed", { cause: odd }))).toBe("address_private");
    const oddOnly = new Error("connect");
    Object.assign(oddOnly, { message: undefined });
    expect(codeForThrow(new TypeError("fetch failed", { cause: oddOnly }))).toBe("network");
    // Past 16 the walk stops, and it is the network as before.
    expect(codeForThrow(wrapped(16, new Error("ssrf_blocked:10.0.0.1")))).toBe("network");
    // A cause that loops back ends the walk instead of going round it.
    const self = new Error("fetch failed");
    Object.assign(self, { cause: self });
    expect(codeForThrow(self)).toBe("network");
    const a = new Error("fetch failed");
    const b = new Error("connect", { cause: a });
    Object.assign(a, { cause: b });
    expect(codeForThrow(a)).toBe("network");
    // A loop below a refusal still finds it.
    const ours = new Error("ssrf_blocked:10.0.0.1");
    const top = new Error("fetch failed", { cause: new Error("connect", { cause: ours }) });
    Object.assign(ours, { cause: top });
    expect(codeForThrow(top)).toBe("address_private");
  });

  it("reads an origin our own list refuses as host_not_allowed, ours, so it fails closed", async () => {
    expect(codeForThrow(new Error("origin_blocked"))).toBe("host_not_allowed");
    const err = await safeFetch("https://other.example.test/v1", { method: "GET" }, { maxRedirects: 0, allowedPorts: [443], allowedOrigins: ["https://api.example.test"], timeoutMs: 3000 }).then(() => null, (e: unknown) => e);
    expect((err as Error).message).toBe("origin_blocked");
    expect(codeForThrow(err)).toBe("host_not_allowed");
  });

  it("keeps every other code as it was before: our URL checks host_not_allowed, the rest the network", () => {
    for (const message of ["invalid_url", "scheme_not_https", "host_blocked", "port_blocked"]) expect(codeForThrow(new Error(message))).toBe("host_not_allowed");
    expect(codeForThrow(new TypeError("fetch failed"))).toBe("network");
    expect(codeForThrow(new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 203.0.113.9:443"), { code: "ECONNREFUSED" }) }))).toBe("network");
    expect(codeForThrow(new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND api.example.test") }))).toBe("network");
    expect(codeForThrow(new TypeError("fetch failed", { cause: new Error("host_unresolved") }))).toBe("network");
    expect(codeForThrow(new Error("too_many_redirects"))).toBe("redirect_refused");
    expect(codeForThrow(Object.assign(new Error("aborted"), { name: "TimeoutError" }))).toBe("timeout");
  });
});
