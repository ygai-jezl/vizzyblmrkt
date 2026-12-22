import { describe, expect, it } from "vitest";
import { isAllowedRedirectUri, keptRedirectUris, redirectHost, redirectMatches } from "./redirects";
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
