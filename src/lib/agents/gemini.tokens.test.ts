import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiUsage, ModelTokens } from "./gemini";

/**
 * Token kinds (USAGE_METER_ENABLED): every call tells its usage the tokens it read, wrote, thought
 * and read from a cache, beside the billed total, which is counted exactly as before. The SDK is
 * stubbed; the client memoizes at module scope, so each case imports a fresh module.
 */
const generateContent = vi.fn();
const generateContentStream = vi.fn();
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent, generateContentStream };
  },
  Modality: { TEXT: "TEXT", IMAGE: "IMAGE" },
}));

async function fresh() {
  vi.resetModules();
  return import("./gemini");
}

function recording(): AiUsage & { calls: Array<{ tokens: ModelTokens | number; model: string; lost: boolean }> } {
  const u = {
    calls: [] as Array<{ tokens: ModelTokens | number; model: string; lost: boolean }>,
    check: async () => null,
    recordModel: async (tokens: ModelTokens | number, model: string, o?: { lost?: boolean }) => {
      u.calls.push({ tokens, model, lost: o?.lost === true });
    },
    recordSearches: async () => undefined,
    recordImages: async () => undefined,
  };
  return u;
}

const USAGE = { promptTokenCount: 900, toolUsePromptTokenCount: 100, candidatesTokenCount: 200, thoughtsTokenCount: 50, cachedContentTokenCount: 300, totalTokenCount: 1250 };

beforeEach(() => {
  generateContent.mockReset();
  generateContentStream.mockReset();
  vi.stubEnv("GEMINI_API_KEY", "test-key-not-a-real-one");
  vi.stubEnv("GOOGLE_GENAI_USE_VERTEXAI", "false");
});
afterEach(() => vi.unstubAllEnvs());

describe("token kinds", () => {
  it("splits a response's tokens into input, output, thinking and cached, keeping the billed total", async () => {
    const { tokensOf } = await fresh();
    expect(tokensOf({ usageMetadata: USAGE })).toEqual({ total: 1250, input: 1000, output: 200, thinking: 50, cached: 300 });
    // Input, output and thinking add up to the total; cached is inside input.
    const t = tokensOf({ usageMetadata: USAGE });
    expect(t.input + t.output + t.thinking).toBe(t.total);
    // The total is the one Google bills, even when a kind is missing from the response.
    expect(tokensOf({ usageMetadata: { totalTokenCount: 321 } })).toEqual({ total: 321, input: 0, output: 0, thinking: 0, cached: 0 });
    expect(tokensOf({})).toEqual({ total: 0, input: 0, output: 0, thinking: 0, cached: 0 });
    expect(tokensOf(null)).toEqual({ total: 0, input: 0, output: 0, thinking: 0, cached: 0 });
    expect(tokensOf({ usageMetadata: { totalTokenCount: -4, promptTokenCount: 10.7 } })).toMatchObject({ total: 0, input: 10 });
  });

  it("tells the usage each kind a call used, by model", async () => {
    generateContent.mockResolvedValue({ text: "ok", usageMetadata: USAGE });
    const { generateText, generateTextWithDeadline } = await fresh();
    const usage = recording();
    await generateText("write", { usage });
    await generateTextWithDeadline("write", { timeoutMs: 1000, usage });
    expect(usage.calls).toHaveLength(2);
    for (const c of usage.calls) {
      expect(c.tokens).toEqual({ total: 1250, input: 1000, output: 200, thinking: 50, cached: 300 });
      expect(c.lost).toBe(false);
    }
  });

  it("counts a stream once, from its last chunk's usage, and a failed call as lost", async () => {
    async function* chunks() {
      yield { text: "Hel", usageMetadata: { promptTokenCount: 900, totalTokenCount: 900 } };
      yield { text: "lo", usageMetadata: USAGE };
    }
    generateContentStream.mockResolvedValue(chunks());
    const { generateTextStream } = await fresh();
    const usage = recording();
    let text = "";
    for await (const t of generateTextStream("write", { usage })) text += t;
    expect(text).toBe("Hello");
    expect(usage.calls).toEqual([{ tokens: { total: 1250, input: 1000, output: 200, thinking: 50, cached: 300 }, model: expect.any(String), lost: false }]);

    const quiet = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    generateContent.mockRejectedValue(new Error("UNAVAILABLE"));
    const { generateText } = await fresh();
    const failed = recording();
    expect(await generateText("write", { usage: failed })).toBeNull();
    expect(failed.calls).toEqual([{ tokens: 0, model: expect.any(String), lost: true }]);
    quiet.mockRestore();
  });
});
