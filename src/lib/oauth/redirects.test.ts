import { describe, expect, it } from "vitest";
import { BUILDER_LIST, BUILDERS } from "@/lib/connect/builders";
import { builderOfReturn, builderSiteOfReturn, isAllowedRedirectUri, keptRedirectUris, redirectHost, redirectMatches } from "./redirects";
import { SIGN_IN_LIMITS } from "./types";

// Where Sign in with YouGrow may send a person back (website builder 9). Made up addresses only.
describe("return addresses YouGrow would use", () => {
  it("takes https anywhere and http only on this computer", () => {
    expect(isAllowedRedirectUri("https://editor.example.test/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:33418/")).toBe(true);
    expect(isAllowedRedirectUri("http://127.0.0.1/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://[::1]:8787/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://editor.example.test/callback")).toBe(false);
    expect(isAllowedRedirectUri("http://localhost.example.test/callback")).toBe(false);
  });

  it("drops other schemes, fragments, user names and junk", () => {
    for (const bad of [
      "cursor://anysphere.cursor-mcp/oauth/callback",
      "vscode://vscode.github-authentication/did-authenticate",
      "javascript:alert(1)",
      "data:text/html,hi",
      "https://editor.example.test/callback#frag",
      "https://editor.example.test/callback#",
      "https://user:pass@editor.example.test/callback",
      "https://editor.example.test/call back",
      "https://editor.example.test/\ncallback",
      "",
      42,
      null,
      `https://editor.example.test/${"a".repeat(SIGN_IN_LIMITS.uriChars)}`,
    ]) {
      expect(isAllowedRedirectUri(bad), String(bad)).toBe(false);
    }
  });

  it("keeps the allowed ones once each, in order, up to the most an app may have", () => {
    expect(keptRedirectUris(["cursor://x/cb", "http://localhost:8787/cb", "http://localhost:8787/cb", "https://a.example.test/cb"])).toEqual([
      "http://localhost:8787/cb",
      "https://a.example.test/cb",
    ]);
    const many = Array.from({ length: 15 }, (_, i) => `https://a.example.test/cb${i}`);
    expect(keptRedirectUris(many)).toHaveLength(SIGN_IN_LIMITS.redirectUris);
    expect(keptRedirectUris("https://a.example.test/cb")).toEqual([]);
    expect(keptRedirectUris(undefined)).toEqual([]);
  });
});

describe("a request's return address against its app's", () => {
  const app = ["https://editor.example.test/callback", "http://localhost/callback", "http://127.0.0.1/callback"];

  it("matches https exactly", () => {
    expect(redirectMatches(app, "https://editor.example.test/callback")).toBe(true);
    expect(redirectMatches(app, "https://editor.example.test/callback/")).toBe(false);
    expect(redirectMatches(app, "https://editor.example.test/callback?x=1")).toBe(false);
    expect(redirectMatches(app, "https://editor.example.test:8443/callback")).toBe(false);
    expect(redirectMatches(app, "https://EDITOR.example.test/callback")).toBe(false);
    expect(redirectMatches(app, "https://evil.example.test/callback")).toBe(false);
  });

  it("matches this computer on any port, with the same host, path and query", () => {
    expect(redirectMatches(app, "http://localhost:54321/callback")).toBe(true);
    expect(redirectMatches(app, "http://127.0.0.1:1/callback")).toBe(true);
    expect(redirectMatches(app, "http://localhost:54321/other")).toBe(false);
    expect(redirectMatches(app, "http://localhost:54321/callback?next=x")).toBe(false);
    expect(redirectMatches(app, "https://localhost:54321/callback")).toBe(false);
    expect(redirectMatches(app, "http://[::1]:54321/callback")).toBe(false);
    expect(redirectMatches(["http://localhost:8787/callback"], "http://localhost:9999/callback")).toBe(true);
  });

  it("never matches an address YouGrow wouldn't use, even if the app listed it", () => {
    expect(redirectMatches(["cursor://x/cb"], "cursor://x/cb")).toBe(false);
    expect(redirectMatches(["http://localhost/cb"], "http://localhost:1/cb#x")).toBe(false);
    expect(redirectMatches(app, undefined)).toBe(false);
  });

  it("names where it sends people", () => {
    expect(redirectHost("https://Editor.example.test/callback")).toBe("editor.example.test");
    expect(redirectHost("http://127.0.0.1:5000/cb")).toBe("127.0.0.1");
  });
});

describe("the app builder a return address belongs to (Work task 85)", () => {
  const LOVABLE_RETURN = BUILDERS.lovable.signInReturn!;

  it("is the builder's own, for its whole address and nothing else", () => {
    expect(builderOfReturn(LOVABLE_RETURN)).toBe(BUILDERS.lovable);
    for (const other of [
      `${LOVABLE_RETURN}/`,
      `${LOVABLE_RETURN}2`,
      `${LOVABLE_RETURN}?next=x`,
      `${LOVABLE_RETURN}#x`,
      ` ${LOVABLE_RETURN}`,
      LOVABLE_RETURN.toUpperCase(),
      LOVABLE_RETURN.replace("https:", "http:"),
      LOVABLE_RETURN.replace("lovable.dev", "lovable.dev:444"),
      LOVABLE_RETURN.replace("lovable.dev", "lovable.dev."),
      LOVABLE_RETURN.replace("api.lovable.dev", "lovable.dev"),
      LOVABLE_RETURN.replace("lovable.dev", "lovable.dev.example.test"),
      LOVABLE_RETURN.replace("lovable.dev", "l0vable.dev"),
      LOVABLE_RETURN.replace("lovable.dev", "lovable.app"),
      LOVABLE_RETURN.replace("lovable.dev", "fernhill.lovable.app"),
      "https://api.lovable.dev/",
      "http://localhost/workspaces/connectors/mcp/oauth/callback",
      "",
    ]) {
      expect(builderOfReturn(other), other).toBeNull();
    }
  });

  it("is an address YouGrow would use, on a host no app built there gets, and no two builders share one", () => {
    const returns = BUILDER_LIST.flatMap((b) => (b.signInReturn ? [{ b, uri: b.signInReturn }] : []));
    expect(returns.map((r) => r.b.id)).toEqual(["lovable"]);
    for (const { b, uri } of returns) {
      expect(isAllowedRedirectUri(uri)).toBe(true);
      expect(new URL(uri).href).toBe(uri);
      expect(new URL(uri).protocol).toBe("https:");
      // Anyone can publish an app there, so an address on it would be anyone's.
      expect(new URL(uri).hostname === b.appHost || new URL(uri).hostname.endsWith(`.${b.appHost}`)).toBe(false);
    }
    expect(new Set(returns.map((r) => r.uri)).size).toBe(returns.length);
  });

  it("knows a builder's site by its host alone, and no look alike", () => {
    for (const on of [LOVABLE_RETURN, "https://lovable.dev/x", "https://API.Lovable.dev/x", LOVABLE_RETURN.replace("lovable.dev", "lovable.dev.")]) expect(builderSiteOfReturn(on), on).toBe(BUILDERS.lovable);
    for (const off of ["https://lovable.dev.example.test/x", "https://notlovable.dev/x", "https://fernhill.lovable.app/x", "https://example.test/lovable.dev", "http://localhost/x", ""]) expect(builderSiteOfReturn(off), off).toBeNull();
    // A builder whose AI signs in names both, and its address is on its site.
    for (const b of BUILDER_LIST) expect(b.signInReturn ? builderSiteOfReturn(b.signInReturn) : null, b.id).toBe(b.signInSite ? b : null);
  });
});
