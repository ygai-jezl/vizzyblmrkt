import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSourcePage } from "./research";

/** The page the web answers with. */
const web = vi.hoisted(() => ({ page: "" }));
vi.mock("@/lib/security/ssrf", async (original) => ({
  ...(await original<typeof import("@/lib/security/ssrf")>()),
  safeFetch: async () => new Response(web.page, { headers: { "content-type": "text/html" } }),
}));
/** The time limit a test asks for; the real one when it asks for none. */
const limit = vi.hoisted(() => ({ ms: undefined as number | undefined }));
vi.mock("@/lib/security/timeLimit", async (original) => {
  const real = await original<typeof import("@/lib/security/timeLimit")>();
  return { ...real, withinTime: <T>(work: () => T, ms?: number) => real.withinTime(work, limit.ms ?? ms) };
});

describe("reading a source page", () => {
  afterEach(() => {
    limit.ms = undefined;
  });

  it("reads an ordinary page", async () => {
    web.page = `<html lang="en"><head><title>Tea by post</title></head><body><h1>Tea by post</h1><p>We ship the same day.</p></body></html>`;
    expect(await fetchSourcePage("https://tea.example/post")).toMatchObject({ url: "https://tea.example/post", title: "Tea by post", h1: "Tea by post", lang: "en" });
  });

  it("couldn't read a page made so badly that it would hold the server for minutes", async () => {
    web.page = "<meta ".repeat(130_000);
    limit.ms = 100;
    const began = performance.now();
    expect(await fetchSourcePage("https://tea.example/post")).toBeNull();
    expect(performance.now() - began).toBeLessThan(3_000);
  });
});
