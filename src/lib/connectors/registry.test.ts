import { afterEach, describe, expect, it, vi } from "vitest";
import { isConnectorInvestorsEnabled, isFundMomentumConnectorEnabled } from "./flags";
import { parseManifest } from "./manifest";
import { cloudflareManifest } from "./manifests/cloudflare";
import { testFirmsManifest, testMcpManifest } from "./testing/mcpServer";
import { allConnectors, BUILT_METHODS, CONNECTOR_SWITCHES, getConnector, knownConnector, listConnectors, METHOD_SWITCHES, readyMethods, refusals, STREAM_SWITCHES, streamOffered, withOfferedStreams } from "./registry";

afterEach(() => vi.unstubAllEnvs());

const cf = () => parseManifest(cloudflareManifest);

describe("the connector registry", () => {
  it("offers nothing with every switch off", () => {
    expect(listConnectors()).toEqual([]);
    expect(getConnector("cloudflare")).toBeNull();
    expect(knownConnector("cloudflare")?.name).toBe("Cloudflare");
  });

  it("offers a connector only when the core and its own switch are both exactly true", () => {
    vi.stubEnv("CONNECTOR_CLOUDFLARE_ENABLED", "true");
    expect(getConnector("cloudflare")).toBeNull();
    vi.stubEnv("CONNECTORS_ENABLED", "TRUE");
    expect(getConnector("cloudflare")).toBeNull();
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    expect(getConnector("cloudflare")?.id).toBe("cloudflare");
    expect(listConnectors().map((m) => m.id)).toEqual(["cloudflare"]);
    expect(getConnector("browse")).toBeNull();
  });

  it("has a switch reader for every manifest, and each reads the manifest's own variable", () => {
    for (const m of allConnectors()) {
      const read = CONNECTOR_SWITCHES[m.switch];
      expect(read, m.switch).toBeDefined();
      vi.stubEnv("CONNECTORS_ENABLED", "true");
      vi.stubEnv(m.switch, "false");
      expect(read!()).toBe(false);
      vi.stubEnv(m.switch, "true");
      expect(read!()).toBe(true);
    }
  });

  it("reads finding investors and Fund Momentum only when each is exactly true, with the core", () => {
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_FUND_MOMENTUM_ENABLED", "true");
    expect([isConnectorInvestorsEnabled(), isFundMomentumConnectorEnabled()]).toEqual([false, false]);
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    expect([isConnectorInvestorsEnabled(), isFundMomentumConnectorEnabled()]).toEqual([true, true]);
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "TRUE");
    vi.stubEnv("CONNECTOR_FUND_MOMENTUM_ENABLED", "1");
    expect([isConnectorInvestorsEnabled(), isFundMomentumConnectorEnabled()]).toEqual([false, false]);
  });

  it("refuses no manifest in the repo", () => {
    for (const m of allConnectors()) expect(refusals(m), m.id).toEqual([]);
  });

  it("builds every sign-in method, and refuses one a piece hasn't built", () => {
    expect([...BUILT_METHODS]).toEqual(["token_fields", "oauth_pkce", "share_access", "mcp"]);
    const sc = knownConnector("search-console")!;
    expect(refusals(sc, ["token_fields", "oauth_pkce"])).toEqual(["search-console: the share_access sign-in is not built yet"]);
    vi.stubEnv("CONNECTORS_IDENTITIES_PROJECT", "made-up-identities");
    expect(readyMethods(sc, ["token_fields", "oauth_pkce"])).toEqual([]);
    expect(readyMethods(sc)).toEqual(["share_access"]);
  });

  it("offers Search Console only with its switch, the core and a Google client", () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_SEARCH_CONSOLE_ENABLED", "true");
    expect(getConnector("search-console")).toBeNull();
    expect(readyMethods(knownConnector("search-console")!)).toEqual([]);
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
    expect(getConnector("search-console")?.name).toBe("Google Search Console");
    expect(readyMethods(knownConnector("search-console")!)).toEqual(["oauth_pkce"]);
    vi.stubEnv("CONNECTOR_SEARCH_CONSOLE_ENABLED", "false");
    expect(getConnector("search-console")).toBeNull();
  });

  it("offers Sign in in production only with CONNECTORS_OAUTH_ORIGIN, since a sign in without it is refused", () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_SEARCH_CONSOLE_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
    vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", "");
    vi.stubEnv("NODE_ENV", "production");
    const sc = knownConnector("search-console")!;
    expect(readyMethods(sc)).toEqual([]);
    expect(getConnector("search-console")).toBeNull();
    // Share access still offers it.
    vi.stubEnv("CONNECTORS_IDENTITIES_PROJECT", "made-up-identities");
    expect(readyMethods(sc)).toEqual(["share_access"]);
    vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", "not an origin");
    expect(readyMethods(sc)).toEqual(["share_access"]);
    vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", "https://app.example.test/");
    expect(readyMethods(sc)).toEqual(["oauth_pkce", "share_access"]);
    // Outside production a local run uses the request's own origin.
    vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(readyMethods(sc)).toEqual(["oauth_pkce", "share_access"]);
  });

  it("offers Google Analytics only with its switch, the core and one way to connect", () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GA4_ENABLED", "true");
    expect(getConnector("google-analytics")).toBeNull();
    vi.stubEnv("CONNECTORS_IDENTITIES_PROJECT", "made-up-identities");
    expect(readyMethods(knownConnector("google-analytics")!)).toEqual(["share_access"]);
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
    // The client that Search Console's Sign in uses doesn't bring GA4's Sign in with it.
    expect(readyMethods(knownConnector("google-analytics")!)).toEqual(["share_access"]);
    vi.stubEnv("CONNECTOR_GA4_SIGNIN_ENABLED", "true");
    expect(readyMethods(knownConnector("google-analytics")!)).toEqual(["oauth_pkce", "share_access"]);
    expect(getConnector("google-analytics")?.name).toBe("Google Analytics 4");
    vi.stubEnv("CONNECTOR_GA4_ENABLED", "1");
    expect(getConnector("google-analytics")).toBeNull();
  });

  it("holds GA4's Sign in back behind its own switch until Google reviews its sensitive scope", () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GA4_ENABLED", "true");
    vi.stubEnv("CONNECTOR_SEARCH_CONSOLE_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
    // Search Console's Sign in is on; GA4 has no ready method, so it isn't offered.
    expect(readyMethods(knownConnector("search-console")!)).toEqual(["oauth_pkce"]);
    expect(getConnector("google-analytics")).toBeNull();
    vi.stubEnv("CONNECTOR_GA4_SIGNIN_ENABLED", "TRUE");
    expect(getConnector("google-analytics")).toBeNull();
    vi.stubEnv("CONNECTOR_GA4_SIGNIN_ENABLED", "true");
    expect(readyMethods(getConnector("google-analytics")!)).toEqual(["oauth_pkce"]);
    // Every switch a manifest's sign in names has a reader.
    for (const m of allConnectors()) for (const c of m.connect) if (c.method === "oauth_pkce" && c.switch) expect(METHOD_SWITCHES[c.switch], c.switch).toBeDefined();
  });

  it("never refuses a connector for a personal stream, only an unknown switch", () => {
    const m = cf();
    expect(refusals({ ...m, produces: [{ ...m.produces[0]!, personal: true }] })).toEqual([]);
    expect(refusals({ ...m, switch: "CONNECTOR_NOBODY_ENABLED" })).toEqual(["cloudflare: no switch reads CONNECTOR_NOBODY_ENABLED"]);
    const ga = knownConnector("google-analytics")!;
    const unread = { ...ga, connect: ga.connect.map((c) => (c.method === "oauth_pkce" ? { ...c, switch: "CONNECTOR_NOBODY_SIGNIN_ENABLED" } : c)) };
    expect(refusals(unread)).toEqual(["google-analytics: no switch reads CONNECTOR_NOBODY_SIGNIN_ENABLED"]);
  });

  it("holds back personal streams and their shares lines until CONNECTOR_PERSONAL_DATA_ENABLED, keeping the rest", () => {
    const m = cf();
    const people = {
      ...m,
      produces: [...m.produces, { ...m.produces[0]!, stream: "visitors", personal: true }],
      shares: [...m.shares, { what: "Who visited", direction: "read" as const, where: "Read live.", needs: [], personal: true as const }],
    };
    expect(streamOffered({ liveBy: ["day"], personal: true })).toBe(false);
    const off = withOfferedStreams(people);
    expect(off.produces.map((p) => p.stream)).toEqual(m.produces.map((p) => p.stream));
    expect(off.shares).toEqual(m.shares);
    // The core is needed too: the exact "true" alone isn't enough.
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    expect(withOfferedStreams(people).produces).toHaveLength(m.produces.length);
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "TRUE");
    expect(withOfferedStreams(people).produces).toHaveLength(m.produces.length);
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    expect(withOfferedStreams(people)).toBe(people);
    // A manifest with nothing about people comes back as it is either way.
    expect(withOfferedStreams(m)).toBe(m);
  });

  it("offers GA4's actions, and the line that says what they read, only with their own switch, GA4's and the core", () => {
    const m = knownConnector("google-analytics")!;
    const names = () => withOfferedStreams(m).produces.map((p) => p.stream);
    const line = () => withOfferedStreams(m).shares.some((s) => s.stream === "site_actions");
    expect([names(), line()]).toEqual([["site_traffic"], false]);
    vi.stubEnv("CONNECTOR_GA4_ACTIONS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GA4_ENABLED", "true");
    expect([names(), line()]).toEqual([["site_traffic"], false]);
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    expect(withOfferedStreams(m)).toBe(m);
    expect([names(), line()]).toEqual([["site_traffic", "site_actions"], true]);
    vi.stubEnv("CONNECTOR_GA4_ACTIONS_ENABLED", "TRUE");
    expect([names(), line()]).toEqual([["site_traffic"], false]);
    vi.stubEnv("CONNECTOR_GA4_ACTIONS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GA4_ENABLED", "false");
    expect([names(), line()]).toEqual([["site_traffic"], false]);
    // Its other lines, and every other connector's, are as they were.
    expect(withOfferedStreams(m).shares).toEqual(m.shares.filter((s) => !s.stream));
    for (const other of allConnectors()) if (other.id !== m.id) expect(other.produces.some((p) => p.switch) || other.shares.some((s) => s.stream), other.id).toBe(false);
  });

  it("has a reader for every switch a stream names, and refuses a connector that names one nobody reads", () => {
    for (const m of allConnectors()) for (const p of m.produces) if (p.switch) expect(STREAM_SWITCHES[p.switch], p.switch).toBeDefined();
    const ga = knownConnector("google-analytics")!;
    const unread = { ...ga, produces: ga.produces.map((p) => (p.switch ? { ...p, switch: "CONNECTOR_NOBODY_ENABLED" } : p)) };
    expect(refusals(unread)).toEqual(["google-analytics: no switch reads CONNECTOR_NOBODY_ENABLED"]);
    // One nobody reads is never offered either.
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_NOBODY_ENABLED", "true");
    expect(streamOffered({ liveBy: ["day"], personal: false, switch: "CONNECTOR_NOBODY_ENABLED" })).toBe(false);
    expect(streamOffered({ liveBy: ["day"], personal: false })).toBe(true);
  });

  it("offers a stream of firms only with CONNECTOR_INVESTORS_ENABLED and the core", () => {
    const m = parseManifest(testFirmsManifest);
    expect(withOfferedStreams(m).produces).toEqual([]);
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "true");
    expect(withOfferedStreams(m).produces).toEqual([]);
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    expect(withOfferedStreams(m)).toBe(m);
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "TRUE");
    expect(withOfferedStreams(m).produces).toEqual([]);
  });

  it("offers an MCP server's key only with CONNECTOR_MCP_ENABLED and the core (ADR-0019)", () => {
    const m = parseManifest(testMcpManifest);
    expect(readyMethods(m)).toEqual([]);
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
    expect(readyMethods(m)).toEqual([]);
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    expect(readyMethods(m)).toEqual(["mcp"]);
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "TRUE");
    expect(readyMethods(m)).toEqual([]);
    expect(refusals(m, ["token_fields", "oauth_pkce", "share_access"])).toContain("acme-answers: the mcp sign-in is not built yet");
  });
});
