import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builderAis } from "./ai";
import { builderOffers } from "./offers";

// What Connect a product offers for each app builder (Work tasks 34 and 85).

const asked = new Headers({ host: "app.example.com", "x-forwarded-proto": "https" });
const ON = ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED", "N8N_CONNECT_ENABLED", "DEVELOPERS_DOCS_ENABLED"];

beforeEach(() => ON.forEach((name) => vi.stubEnv(name, "true")));
afterEach(() => vi.unstubAllEnvs());

describe("what Connect a product offers", () => {
  it("is each builder that is on, in the list's order, with its guide", () => {
    expect(builderOffers(asked).map((o) => [o.id, o.guideUrl])).toEqual([
      ["base44", "/developers/base44"],
      ["lovable", "/developers/lovable"],
      ["n8n", "/developers/n8n"],
    ]);
    vi.stubEnv("BASE44_CONNECT_ENABLED", "");
    expect(builderOffers(asked).map((o) => o.id)).toEqual(["lovable", "n8n"]);
    vi.stubEnv("N8N_CONNECT_ENABLED", "");
    expect(builderOffers(asked).map((o) => o.id)).toEqual(["lovable"]);
  });

  it("is nothing with no builder on, which leaves the screen as it was", () => {
    for (const name of ["BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED", "N8N_CONNECT_ENABLED"]) vi.stubEnv(name, "");
    expect(builderOffers(asked)).toEqual([]);
  });

  it("links no guide while this copy publishes no developer docs", () => {
    vi.stubEnv("DEVELOPERS_DOCS_ENABLED", "");
    expect(builderOffers(asked).map((o) => o.guideUrl)).toEqual([null, null, null]);
  });

  it("offers a key for a builder's AI only while that builder's own switch is on", () => {
    const ais = () => builderOffers(asked).map((o) => Boolean(o.ai));
    expect(ais()).toEqual([false, false, false]);
    for (const name of ["SITES_MCP_ENABLED", "WORK_KEYS_ENABLED", "WORK_ENABLED"]) vi.stubEnv(name, "true");
    expect(ais()).toEqual([false, false, false]);
    expect(builderAis(asked)).toEqual({});
    vi.stubEnv("BASE44_MCP_ENABLED", "true");
    expect(ais()).toEqual([true, false, false]);
    vi.stubEnv("LOVABLE_MCP_ENABLED", "true");
    expect(ais()).toEqual([true, true, false]);
    vi.stubEnv("BASE44_MCP_ENABLED", "");
    expect(ais()).toEqual([false, true, false]);
    expect(Object.keys(builderAis(asked))).toEqual(["lovable"]);
  });

  it("gives this copy's own address for the settings, however the page was opened", () => {
    for (const name of ["SITES_MCP_ENABLED", "WORK_KEYS_ENABLED", "WORK_ENABLED", "LOVABLE_MCP_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
    expect(builderAis(asked).lovable!.urls.mcp).toBe("https://app.example.com/api/mcp/work");
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://grow.example.com");
    expect(builderAis(asked).lovable!.urls.mcp).toBe("https://grow.example.com/api/mcp/work");
  });
});
