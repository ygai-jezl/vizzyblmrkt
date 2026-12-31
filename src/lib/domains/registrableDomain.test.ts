import { describe, it, expect } from "vitest";
import {
  normalizeHost,
  registrableDomain,
  heldDomain,
  sameHolder,
  isPublicEmailProvider,
} from "./registrableDomain";

describe("normalizeHost", () => {
  it("strips scheme, path, port, trailing dot and lowercases", () => {
    expect(normalizeHost("HTTPS://Acme.com/path?x=1")).toBe("acme.com");
    expect(normalizeHost("acme.com:8080")).toBe("acme.com");
    expect(normalizeHost("acme.com.")).toBe("acme.com");
    expect(normalizeHost("  ACME.COM  ")).toBe("acme.com");
  });
  it("returns empty for unusable input", () => {
    expect(normalizeHost("")).toBe("");
  });
});

describe("registrableDomain (eTLD+1)", () => {
  it("collapses subdomains to the registrable domain", () => {
    expect(registrableDomain("a.b.acme.co.uk")).toBe("acme.co.uk");
    expect(registrableDomain("www.acme.com")).toBe("acme.com");
    expect(registrableDomain("yougrow.ai")).toBe("yougrow.ai");
  });
  it("returns null for IPs and localhost", () => {
    expect(registrableDomain("localhost")).toBeNull();
    expect(registrableDomain("127.0.0.1")).toBeNull();
  });
});

describe("whose a domain is", () => {
  it("is the registrable domain, or the name below a domain that is shared out", () => {
    for (const [host, held] of [
      ["mail.acme.com", "acme.com"],
      ["a.b.acme.co.uk", "acme.co.uk"],
      ["mail.fernhill.uk.com", "fernhill.uk.com"],
      ["fernhill.com.de", "fernhill.com.de"],
      ["www.harbour.github.io", "harbour.github.io"],
    ] as const) expect(heldDomain(host), host).toBe(held);
    for (const nobodys of ["uk.com", "com.de", "github.io", "co.uk", "localhost", "127.0.0.1", ""]) expect(heldDomain(nobodys), nobodys).toBeNull();
  });
  it("is the same across subdomains, and never across two holders", () => {
    expect(sameHolder("mail.acme.com", "acme.com")).toBe(true);
    expect(sameHolder("acme.com", "evil.com")).toBe(false);
    expect(sameHolder("acme.co.uk", "evil.acme.co.uk.evil.com")).toBe(false);
    expect(sameHolder("mail.fernhill.uk.com", "fernhill.uk.com")).toBe(true);
    expect(sameHolder("stranger.uk.com", "fernhill.uk.com")).toBe(false);
    expect(sameHolder("uk.com", "uk.com")).toBe(false);
  });
});

describe("isPublicEmailProvider", () => {
  it("flags free providers and clears brand domains", () => {
    expect(isPublicEmailProvider("gmail.com")).toBe(true);
    expect(isPublicEmailProvider("outlook.com")).toBe(true);
    expect(isPublicEmailProvider("acme.com")).toBe(false);
    expect(isPublicEmailProvider("yougrow.ai")).toBe(false);
  });
});
