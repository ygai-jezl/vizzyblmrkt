import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInAddresses } from "@/lib/work/keys/screen";
import { builderSignIn } from "./signIn";

// The address a product's Integration guide gives for a builder's AI (Work task 85, LOVABLE_MCP_ENABLED).
// builtWithClicks.test.ts follows it from the product's page to the guide.

const ON = ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "BASE44_MCP_ENABLED", "LOVABLE_CONNECT_ENABLED", "LOVABLE_MCP_ENABLED", "SITES_MCP_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED", "MCP_SIGN_IN_ENABLED", "LIFECYCLE_ENABLED"];
const asked = new Headers({ host: "app.example.com", "x-forwarded-proto": "https" });

beforeEach(() => {
  ON.forEach((name) => vi.stubEnv(name, "true"));
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("where a builder's AI signs in", () => {
  it("is this copy's Sites address, for Lovable alone: Base44's AI calls with a key", () => {
    expect(builderSignIn(asked)).toEqual({ lovable: "https://app.example.com/api/mcp/sites" });
    // The one Work keys lists for every app that signs in.
    expect(builderSignIn(asked).lovable).toBe(signInAddresses("https://app.example.com").find((a) => a.label === "Sites")!.url);
  });

  it("is at this copy's own main address, the only one apps sign in at, however the page was opened", () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://grow.example.com");
    expect(builderSignIn(asked)).toEqual({ lovable: "https://grow.example.com/api/mcp/sites" });
  });

  it("is nothing while any switch it needs is off, so the guide is as it was", () => {
    for (const name of ON.filter((n) => !n.startsWith("BASE44"))) {
      vi.stubEnv(name, "");
      expect(builderSignIn(asked), name).toEqual({});
      vi.stubEnv(name, "true");
    }
    // Base44's own have no say in it.
    for (const name of ON.filter((n) => n.startsWith("BASE44"))) vi.stubEnv(name, "");
    expect(Object.keys(builderSignIn(asked))).toEqual(["lovable"]);
  });
});
