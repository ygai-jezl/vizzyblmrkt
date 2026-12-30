import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMPETITOR_LIMITS } from "@/lib/types/competitor";
import { fetchFeed, fetchHtml, fetchSitemapFile, hadEnough, isChallenge, isWebPage, mayFetch, newSiteCost, robotsFor, type FetchDeps, type FetchedText } from "./fetch";

/** The time limit a test asks for; the real one when it asks for none. */
const limit = vi.hoisted(() => ({ ms: undefined as number | undefined }));
vi.mock("@/lib/security/timeLimit", async (original) => {
  const real = await original<typeof import("@/lib/security/timeLimit")>();
  return { ...real, withinTime: <T>(work: () => T, ms?: number) => real.withinTime(work, limit.ms ?? ms) };
});

const answer = (body: string | Buffer, status = 200, type = "application/xml"): FetchDeps =>
  ({ fetch: async () => new Response(body as unknown as BodyInit, { status, headers: { "content-type": type } }) }) as unknown as FetchDeps;
const words = (f: FetchedText) => f.text;

describe("fetching for Competitors", () => {
  it("reads a gzipped sitemap whatever the server calls it", async () => {
    const got = await fetchSitemapFile("https://a.example/s.xml.gz", words, answer(gzipSync("<urlset><url><loc>https://a.example/x</loc></url></urlset>"), 200, "application/octet-stream"));
    expect(got).toMatchObject({ ok: true, truncated: false });
    expect(got.ok && got.value).toContain("<loc>https://a.example/x</loc>");
  });

  it("says a file was cut when it is bigger than the cap, plain or unzipped", async () => {
    const big = "x".repeat(COMPETITOR_LIMITS.MAX_SITEMAP_BYTES + 10);
    expect(await fetchSitemapFile("https://a.example/s.xml", words, answer(big))).toMatchObject({ ok: true, truncated: true });
    expect(await fetchSitemapFile("https://a.example/s.xml.gz", words, answer(gzipSync(big)))).toMatchObject({ ok: true, truncated: true, value: "" });
  });

  it("turns statuses into reasons, and refuses a page that isn't HTML", async () => {
    expect(await fetchSitemapFile("https://a.example/s.xml", words, answer("", 404))).toEqual({ ok: false, reason: "not_found" });
    expect(await fetchSitemapFile("https://a.example/s.xml", words, answer("", 403))).toEqual({ ok: false, reason: "turned_away" });
    expect(await fetchSitemapFile("https://a.example/s.xml", words, answer("", 500))).toEqual({ ok: false, reason: "failed" });
    expect(await fetchHtml("https://a.example/news", words, answer("{}", 200, "application/json"))).toEqual({ ok: false, reason: "failed" });
    const throws = { fetch: async () => Promise.reject(new Error("host_blocked")) } as unknown as FetchDeps;
    expect(await fetchHtml("https://a.example/news", words, throws)).toEqual({ ok: false, reason: "failed" });
  });

  it("reads robots.txt: no file means no rules, a site we couldn't ask means keep out", async () => {
    const rules = await robotsFor("https://a.example", answer("User-agent: yougrowbot\nDisallow: /news/private\n", 200, "text/plain"));
    expect(mayFetch(rules, "https://a.example/news/a")).toBe(true);
    expect(mayFetch(rules, "https://a.example/news/private/x")).toBe(false);
    expect(mayFetch(await robotsFor("https://a.example", answer("", 404)), "https://a.example/news")).toBe(true);
    expect(mayFetch(await robotsFor("https://a.example", answer("<!doctype html><p>hi", 200, "text/html")), "https://a.example/news")).toBe(true);
    expect(mayFetch(await robotsFor("https://a.example", answer("", 503)), "https://a.example/news")).toBe(false);
    const everyone = await robotsFor("https://a.example", answer("User-agent: *\nDisallow: /\n", 200, "text/plain"));
    expect(mayFetch(everyone, "https://a.example/news")).toBe(false);
  });

  describe("reading what came back", () => {
    afterEach(() => {
      limit.ms = undefined;
      vi.restoreAllMocks();
    });

    it("hands a file to its reader with where it answered from and what its server calls it", async () => {
      const moved = {
        fetch: async () => Object.defineProperty(new Response("<p>Hello</p>", { headers: { "content-type": "text/html; charset=utf-8" } }), "url", { value: "https://www.a.example/blog/" }),
      } as unknown as FetchDeps;
      const seen: FetchedText[] = [];
      expect(await fetchHtml("https://a.example/blog", (f) => seen.push(f), moved)).toEqual({ ok: true, url: "https://www.a.example/blog/", truncated: false, value: 1 });
      expect(seen).toEqual([{ url: "https://www.a.example/blog/", text: "<p>Hello</p>", truncated: false, contentType: "text/html; charset=utf-8" }]);
    });

    it("never calls the reader for a file it couldn't fetch", async () => {
      const read = vi.fn();
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      for (const fetchOne of [fetchHtml, fetchFeed, fetchSitemapFile]) expect(await fetchOne("https://a.example/x", read, answer("", 500))).toEqual({ ok: false, reason: "failed" });
      expect(read).not.toHaveBeenCalled();
    });

    it("couldn't read a file that takes too long, or that its reader fails on, and says so by host only", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const stuck = (f: FetchedText) => f.text.replace(/<[^>]+>/g, "");
      const page = "<".repeat(900_000);
      const began = performance.now();
      limit.ms = 100;
      for (const fetchOne of [fetchHtml, fetchFeed, fetchSitemapFile]) {
        expect(await fetchOne("https://a.example/news?who=someone", stuck, answer(page, 200, "text/html"))).toEqual({ ok: false, reason: "too_slow" });
      }
      expect(performance.now() - began).toBeLessThan(3_000);
      const fails = () => {
        throw new RangeError("someone's page");
      };
      expect(await fetchHtml("https://a.example/news?who=someone", fails, answer("<p>", 200, "text/html"))).toEqual({ ok: false, reason: "failed" });
      const lines = warn.mock.calls.map((c) => String(c[0]));
      expect(lines).toEqual([
        ...Array(3).fill("[competitors] fetch a.example answered a file that takes too long to read"),
        "[competitors] fetch a.example answered a file we can't read (RangeError)",
      ]);
    });

    it("for a caller that adds up what one site costs: stops a file once however many addresses it answers at, and still reads every other", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const stuck = (f: FetchedText) => f.text.replace(/<[^>]+>/g, "").length;
      const pages: Record<string, string> = { a: "<".repeat(100_000), b: "<".repeat(100_000), c: "<".repeat(100_001), d: "<p>Hello</p>" };
      const deps: FetchDeps = { fetch: (async (url: string) => new Response(pages[url.at(-1)!], { headers: { "content-type": "text/html" } })) as unknown as FetchDeps["fetch"], cost: newSiteCost() };
      limit.ms = 50;
      expect(await fetchHtml("https://a.example/d", stuck, deps)).toMatchObject({ ok: true, value: 5 });
      expect(hadEnough(deps)).toBe(false);
      const got = await Promise.all(["a", "b", "c", "d"].map((p) => fetchHtml(`https://a.example/${p}`, stuck, deps)));
      expect(got.map((g) => (g.ok ? g.value : g.reason))).toEqual(["too_slow", "too_slow", "too_slow", 5]);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(hadEnough(deps)).toBe(true);
    });

    it("knows when files that are each read in time have together held the server as long as one may", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const deps: FetchDeps = { ...answer("<p>", 200, "text/html"), cost: newSiteCost() };
      let at = 0;
      vi.spyOn(performance, "now").mockImplementation(() => at);
      const takes = (ms: number) => () => {
        at += ms;
      };
      await fetchHtml("https://a.example/1", takes(1_400), deps);
      // One its reader fails on has held the server too.
      await fetchHtml("https://a.example/2", () => takes(1_500)() ?? (null as unknown as { x: { y: 1 } }).x.y, deps);
      // Waiting for an answer holds nothing.
      at += 60_000;
      expect(hadEnough(deps)).toBe(false);
      await fetchHtml("https://a.example/3", takes(100), deps);
      expect(deps.cost!.heldMs).toBe(3_000);
      expect(hadEnough(deps)).toBe(true);
      // Nobody adding up: never.
      expect(hadEnough(answer("<p>"))).toBe(false);
    });

    it("knows a web page by its server's word or its first tag", () => {
      expect(isWebPage({ contentType: "text/html; charset=utf-8", text: "" })).toBe(true);
      expect(isWebPage({ contentType: "application/xml", text: "\n <!DOCTYPE html><p>" })).toBe(true);
      expect(isWebPage({ contentType: "application/xml", text: "<urlset></urlset>" })).toBe(false);
    });
  });

  describe("a bot screen in front of the site", () => {
    afterEach(() => vi.restoreAllMocks());
    // SiteGround's challenge: a small page that sends the browser to its captcha.
    const sgcaptcha = `<html><head><meta http-equiv="refresh" content="0;/.well-known/sgcaptcha/?r=%2Fsitemap.xml&y=ipc:1"></head></html>`;

    it("is turned away, whether it refuses or answers with a challenge page where the file should be", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      expect(await fetchSitemapFile("https://a.example/sitemap.xml", words, answer(sgcaptcha, 202, "text/html"))).toEqual({ ok: false, reason: "turned_away" });
      expect(await fetchHtml("https://a.example/blog", words, answer(sgcaptcha, 200, "text/html"))).toEqual({ ok: false, reason: "turned_away" });
      const cloudflare = "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body></body></html>";
      expect(await fetchSitemapFile("https://a.example/sitemap.xml", words, answer(cloudflare, 503, "text/html"))).toEqual({ ok: false, reason: "turned_away" });
      // A 503 that is only a 503 is a failure, not a refusal.
      expect(await fetchSitemapFile("https://a.example/sitemap.xml", words, answer("<html><body>Down for maintenance</body></html>", 503, "text/html"))).toEqual({ ok: false, reason: "failed" });
      const robots = await robotsFor("https://a.example", answer(sgcaptcha, 202, "text/html"));
      expect(robots).toMatchObject({ reachable: false, turnedAway: true });
      expect(mayFetch(robots, "https://a.example/blog")).toBe(false);
    });

    it("doesn't mistake an ordinary page carrying a screen's script for a challenge", async () => {
      const script = `<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>`;
      const page = `<!doctype html><html><head>${script}</head><body>${"<p>A post about whitening.</p>".repeat(2000)}</body></html>`;
      expect(await fetchHtml("https://a.example/blog", words, answer(page, 200, "text/html"))).toMatchObject({ ok: true });
      // The same script on a page of a few bytes is the challenge itself.
      expect(isChallenge("https://a.example/blog", `<html><head>${script}</head></html>`, { bytes: 200 })).toBe(true);
      // A contact form's captcha is not a screen.
      expect(isChallenge("https://a.example/contact", `<div class="g-recaptcha"></div>`, { bytes: 200 })).toBe(false);
      // A web page where robots.txt should be (a site that answers every address) says so.
      expect(await robotsFor("https://a.example", answer("<!doctype html><p>Home</p>", 200, "text/html"))).toMatchObject({ reachable: true, turnedAway: false, html: true });
    });

    it("says why a fetch failed by host only, and stays quiet about files that aren't there", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await fetchSitemapFile("https://a.example/private/person@example.com/sitemap.xml", words, answer("", 403));
      await fetchSitemapFile("https://a.example/sitemap.xml", words, answer("", 404));
      await fetchSitemapFile("https://a.example/sitemap.xml", words, answer(sgcaptcha, 202, "text/html"));
      const throws = { fetch: async () => Promise.reject(new Error("host_blocked")) } as unknown as FetchDeps;
      await fetchHtml("https://a.example/news?who=someone", words, throws);
      const lines = warn.mock.calls.map((c) => String(c[0]));
      expect(lines).toEqual([
        "[competitors] fetch a.example answered 403 (turned away)",
        "[competitors] fetch a.example answered 202 with a challenge page (turned away)",
        "[competitors] fetch a.example answered host_blocked",
      ]);
      expect(lines.join(" ")).not.toMatch(/person|private|someone|sitemap/);
    });
  });
});
