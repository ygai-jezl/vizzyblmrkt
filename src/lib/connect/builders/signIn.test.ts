import { describe, expect, it } from "vitest";
import { BUILDER_LIST, BUILDERS } from "./index";
import { builderOfSignInHost, isClosedConnection } from "./signIn";

// Which sign ins and connections are closed (Work task 85). What that refuses is in src/lib/oauth/builderSignIn.test.ts.

describe("whose site a host is on", () => {
  it("is Lovable's for its site and every part of it, and nobody's for any other", () => {
    for (const host of ["lovable.dev", "api.lovable.dev", "a.b.lovable.dev", "API.LOVABLE.DEV", "api.lovable.dev."]) expect(builderOfSignInHost(host), host).toBe(BUILDERS.lovable);
    for (const host of ["", "localhost", "127.0.0.1", "lovable.app", "fernhill.lovable.app", "notlovable.dev", "lovable.dev.example.test", "base44.app", "dev", ".dev"]) expect(builderOfSignInHost(host), host).toBeNull();
    // Anyone can publish an app on a builder's app host, so a site on it would be anyone's.
    for (const b of BUILDER_LIST) if (b.signInSite) expect(b.appHost === b.signInSite || b.appHost?.endsWith(`.${b.signInSite}`), b.id).toBe(false);
  });

  it("closes no key, whatever it is for", () => {
    expect(isClosedConnection({})).toBe(false);
    expect(isClosedConnection({ signIn: { client: "https://api.lovable.dev/x", host: "api.lovable.dev", back: "localhost" } })).toBe(false);
  });
});
