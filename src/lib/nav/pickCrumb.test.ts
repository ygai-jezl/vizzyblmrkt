import { describe, expect, it, vi } from "vitest";

// The repo's manifests plus a made-up one that signs in to its MCP server and picks a company (ADR-0046).
vi.mock("@/lib/connectors/manifests", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/connectors/manifests")>();
  const { testMcpOAuthManifest, soloMcpOAuthManifest } = await import("@/lib/connectors/testing/oauthServer");
  return { ...actual, MANIFESTS: [...actual.MANIFESTS, testMcpOAuthManifest, soloMcpOAuthManifest] };
});

const { breadcrumbsFor } = await import("./model");

describe("the picker's breadcrumb", () => {
  const last = (path: string) => breadcrumbsFor(path, { launches: {}, workspaces: {} }, { phase3: true }).at(-1)?.label;

  it("names what a sign in to an MCP server picks in the tool's word, and Google's as a property", () => {
    expect(last("/admin/account/connections/acme-signin/pick")).toBe("Choose a company");
    expect(last("/admin/account/connections/google-analytics/pick")).toBe("Choose a property");
    expect(last("/admin/account/connections/search-console/pick")).toBe("Choose a property");
  });
});
