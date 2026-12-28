import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { base44AiFor } from "@/lib/connect/base44Ai";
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

  it("offers a key for its AI to Base44 alone, and only while that is on", () => {
    expect(builderOffers(asked).map((o) => o.ai)).toEqual([null, null, null]);
    for (const name of ["BASE44_MCP_ENABLED", "SITES_MCP_ENABLED", "WORK_KEYS_ENABLED", "WORK_ENABLED"]) vi.stubEnv(name, "true");
    expect(base44AiFor(asked)).not.toBeNull();
    expect(builderOffers(asked).map((o) => o.ai)).toEqual([base44AiFor(asked), null, null]);
  });
});
