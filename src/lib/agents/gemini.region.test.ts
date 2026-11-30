import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_USAGE } from "./gemini";

/**
 * Voice chat insights run in the brand's region (ADR-0032, decision 23): generateJsonWithSchema
 * with a `region` uses a Vertex client in that region's location, falls back to the one client
 * when the model isn't served there, and a call without `region` doesn't move. The SDK is stubbed
 * so each client records its location; the clients memoize at module scope, so each case imports
 * a fresh module.
 */
const calls: Array<{ location: string | undefined }> = [];
const behaviour = { refuse: new Set<string>() };
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    location: string | undefined;
    constructor(opts: { location?: string }) {
      this.location = opts.location;
    }
    models = {
      generateContent: async () => {
        calls.push({ location: this.location });
        if (this.location && behaviour.refuse.has(this.location)) throw Object.assign(new Error("404 NOT_FOUND: model not found in this location"), { status: 404 });
        return { text: "{}", usageMetadata: { totalTokenCount: 10 } };
      },
    };
  },
  Modality: { TEXT: "TEXT", IMAGE: "IMAGE" },
}));

async function fresh() {
  vi.resetModules();
  return import("./gemini");
}

beforeEach(() => {
  calls.length = 0;
  behaviour.refuse.clear();
  vi.stubEnv("GOOGLE_GENAI_USE_VERTEXAI", "true");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "test-project");
  vi.stubEnv("GOOGLE_CLOUD_LOCATION", "global");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

const ask = async (region?: "us" | "eu" | "asia") => {
  const { generateJsonWithSchema } = await fresh();
  return generateJsonWithSchema("read", { schema: {}, timeoutMs: 1000, usage: NO_USAGE, ...(region ? { region } : {}) });
};

describe("a regional call (voice chat insights)", () => {
  it("goes to the brand's region: europe-west4 for an EU brand, and so on", async () => {
    expect(await ask("eu")).toBe("{}");
    expect(await ask("us")).toBe("{}");
    expect(await ask("asia")).toBe("{}");
    expect(calls.map((c) => c.location)).toEqual(["europe-west4", "us-central1", "asia-southeast1"]);
  });

  it("stays on today's location without a region", async () => {
    await ask();
    expect(calls.map((c) => c.location)).toEqual(["global"]);
  });

  it("asks on the global endpoint when the model isn't served in the region", async () => {
    behaviour.refuse.add("europe-west4");
    expect(await ask("eu")).toBe("{}");
    expect(calls.map((c) => c.location)).toEqual(["europe-west4", "global"]);
  });

  it("follows a location set for the region, and keeps the one client with an express key", async () => {
    vi.stubEnv("GEMINI_TEXT_LOCATION_EU", "global");
    await ask("eu");
    vi.stubEnv("GEMINI_TEXT_LOCATION_EU", "");
    vi.stubEnv("GEMINI_API_KEY", "AQ.test-not-a-real-key");
    await ask("eu");
    expect(calls.map((c) => c.location)).toEqual(["global", undefined]);
  });
});
