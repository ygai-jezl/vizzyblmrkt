import { beforeEach, describe, expect, it, vi } from "vitest";

// The crawl opens nothing on its own: every address goes through the guard (../ssrf.ts), and the
// browser it may start is closed. The guard's own rules are in ../ssrf.test.ts.
const guard = vi.hoisted(() => ({ assertPublicUrl: vi.fn(), fetchHtml: vi.fn() }));
vi.mock("../ssrf", () => guard);
const browser = vi.hoisted(() => ({ renderPage: vi.fn(), closeBrowser: vi.fn() }));
vi.mock("../render", () => browser);
const { crawlAndCollect } = await import("./web");

const page = (links = "") => `<title>t</title><main>${"Bread, baked at five every morning. ".repeat(10)}${links}</main>`;

beforeEach(() => {
  vi.clearAllMocks();
  guard.assertPublicUrl.mockImplementation(async (raw: string) => new URL(raw));
  browser.renderPage.mockResolvedValue(null);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(page(), { headers: { "content-type": "text/html" } })));
});

describe("crawlAndCollect", () => {
  it("opens the start address and its links through the guard, and nothing another way", async () => {
    guard.fetchHtml.mockImplementation(async (url: string) => page(url.endsWith("/") ? `<a href="/about">a</a><a href="https://elsewhere.example/">b</a>` : ""));
    const { pages } = await crawlAndCollect({ sourceUri: "https://site.example/", maxPages: 5 });
    expect(guard.fetchHtml.mock.calls.map(([url]) => url)).toEqual(["https://site.example/", "https://site.example/about"]);
    expect(pages.map((p) => p.url)).toEqual(["https://site.example/", "https://site.example/about"]);
    expect(fetch).not.toHaveBeenCalled();
    expect(browser.closeBrowser).toHaveBeenCalledTimes(1);
  });

  it("opens nothing when the start address is refused", async () => {
    guard.assertPublicUrl.mockRejectedValue(new Error("host_private"));
    await expect(crawlAndCollect({ sourceUri: "https://inside.example/", maxPages: 5 })).rejects.toThrow("host_private");
    expect(guard.fetchHtml).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
