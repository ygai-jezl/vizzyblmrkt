import { afterEach, describe, it, expect, vi } from "vitest";
import type { AiUsage } from "@/lib/agents/gemini";
import type { Homepage } from "./homepage";
import { extractBrandImageUrl, extractPaletteFromDomain } from "./paletteFromWebsite";

const mocks = vi.hoisted(() => ({ page: null as Homepage | null, generate: vi.fn(async (_prompt: string): Promise<string | null> => null) }));
vi.mock("./homepage", () => ({ fetchHomepage: async () => mocks.page }));
vi.mock("@/lib/agents/gemini", async (original) => ({ ...(await original<typeof import("@/lib/agents/gemini")>()), generateText: (prompt: string) => mocks.generate(prompt) }));
/** The time limit a test asks for; the real one when it asks for none. */
const limit = vi.hoisted(() => ({ ms: undefined as number | undefined }));
vi.mock("@/lib/security/timeLimit", async (original) => {
  const real = await original<typeof import("@/lib/security/timeLimit")>();
  return {
    ...real,
    withinTime: <T>(work: () => T, ms?: number) => real.withinTime(work, limit.ms ?? ms),
    withinTimeOr: <T, F>(work: () => T, otherwise: F, what: string, ms?: number) => real.withinTimeOr(work, otherwise, what, limit.ms ?? ms),
  };
});

describe("extractPaletteFromDomain", () => {
  const usage = {} as AiUsage;
  const answer = JSON.stringify({ palette: [{ hex: "#123456", label: "Tea" }] });
  afterEach(() => {
    limit.ms = undefined;
    vi.restoreAllMocks();
    mocks.generate.mockReset();
  });

  it("asks with the page's own colours and words", async () => {
    mocks.page = { html: "<style>a{color:#123456}</style>", text: "Fernhill sells tea.", baseUrl: "https://example.com/" };
    mocks.generate.mockResolvedValue(answer);
    expect(await extractPaletteFromDomain("example.com", { usage })).toMatchObject([{ hex: "#123456" }]);
    expect(mocks.generate.mock.calls[0]![0]).toContain("#123456");
    expect(mocks.generate.mock.calls[0]![0]).toContain("Fernhill sells tea.");
  });

  it("asks with the words alone when the page's markup would hold the server for minutes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.page = { html: "<meta ".repeat(400_000), text: "Fernhill sells tea.", baseUrl: "https://example.com/" };
    mocks.generate.mockResolvedValue(answer);
    limit.ms = 100;
    expect(await extractPaletteFromDomain("example.com", { usage })).toMatchObject([{ hex: "#123456" }]);
    expect(mocks.generate.mock.calls[0]![0]).toContain("(none found)");
    expect(mocks.generate.mock.calls[0]![0]).toContain("Fernhill sells tea.");
  });
});

describe("extractBrandImageUrl", () => {
  const base = "https://example.com/";

  it("prefers og:image over icon links", () => {
    const html = `
      <link rel="icon" href="/favicon.ico">
      <meta property="og:image" content="https://cdn.example.com/brand.png">`;
    expect(extractBrandImageUrl(html, base)).toBe("https://cdn.example.com/brand.png");
  });

  it("resolves a relative apple-touch-icon against the base URL", () => {
    const html = `<link rel="apple-touch-icon" href="/icons/touch.png">`;
    expect(extractBrandImageUrl(html, base)).toBe("https://example.com/icons/touch.png");
  });

  it("also matches name=twitter:image", () => {
    const html = `<meta name="twitter:image" content="https://example.com/tw.png">`;
    expect(extractBrandImageUrl(html, base)).toBe("https://example.com/tw.png");
  });

  it("skips non-https candidates and falls through to the next", () => {
    const html = `
      <meta property="og:image" content="http://insecure.example.com/x.png">
      <link rel="icon" href="https://example.com/ok.png">`;
    expect(extractBrandImageUrl(html, base)).toBe("https://example.com/ok.png");
  });

  it("returns null when there is no usable image", () => {
    expect(extractBrandImageUrl("<p>nothing</p>", base)).toBeNull();
    expect(
      extractBrandImageUrl(`<meta property="og:image" content="http://only-http.example/x.png">`, base),
    ).toBeNull();
  });
});
