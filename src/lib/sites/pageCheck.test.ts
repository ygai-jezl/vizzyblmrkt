import { afterEach, describe, expect, it, vi } from "vitest";
import { carriesWaitlist, checkPage, readPage } from "./pageCheck";

// Connect a page's check: only a brand's own pages are read, and their words are never kept.

const ORIGINS = ["https://fernhill.example"];
const KEY = "ygp_abcdefghijklmnopqrstuvwx";
const base = { url: "https://fernhill.example/plants/", campaignId: "spring", pageKeyId: KEY, allowedOrigins: ORIGINS };

describe("checkPage", () => {
  it("calls a page on a domain the brand hasn't verified not verified, without reading it", async () => {
    const read = vi.fn(async () => "<html></html>");
    expect(await checkPage({ ...base, url: "https://elsewhere.example/" }, read)).toBe("not_verified");
    expect(await checkPage({ ...base, url: "https://www.fernhill.example/" }, read)).toBe("not_verified");
    expect(read).not.toHaveBeenCalled();
  });

  it("is live when the page names the page key or carries the embed", async () => {
    expect(await checkPage(base, async () => `<yg-waitlist key="${KEY}"></yg-waitlist>`)).toBe("live");
    expect(await checkPage(base, async () => `<div data-vizzybl-campaign="spring"></div>`)).toBe("live");
    expect(await checkPage(base, async () => `<iframe src="https://app.example/embed/spring"></iframe>`)).toBe("live");
  });

  it("is not seen yet when the page loads without the waitlist, and unreachable when it can't be read", async () => {
    expect(await checkPage(base, async () => `<div id="root"></div>`)).toBe("not_seen");
    expect(await checkPage(base, async () => null)).toBe("unreachable");
    expect(await checkPage({ ...base, url: "not a url" }, async () => "")).toBe("unreachable");
  });

  it("doesn't take another launch's embed or key for this one", () => {
    expect(carriesWaitlist(`<div data-vizzybl-campaign="autumn"></div>`, "spring", KEY)).toBe(false);
    expect(carriesWaitlist(`<yg-waitlist key="ygp_zzzzzzzzzzzzzzzzzzzzzzzz">`, "spring", KEY)).toBe(false);
    expect(carriesWaitlist(`<yg-waitlist key="${KEY}">`, "spring", null)).toBe(false);
  });
});

describe("readPage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("refuses plain http and private addresses before any request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const any = ["http://fernhill.example", "https://127.0.0.1", "https://localhost", "https://[::1]"];
    expect(await readPage("http://fernhill.example/", any)).toBeNull();
    expect(await readPage("https://127.0.0.1/", any)).toBeNull();
    expect(await readPage("https://localhost/", any)).toBeNull();
    expect(await readPage("https://[::1]/", any)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("never follows a redirect off the brand's own origins", async () => {
    const fetchMock = vi.fn(async (url: URL | string) =>
      String(url) === "https://fernhill.example/go" ? new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } }) : new Response("<html></html>", { headers: { "content-type": "text/html" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await readPage("https://fernhill.example/go", ORIGINS)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readPage("https://fernhill.example/page", ORIGINS)).toBe("<html></html>");
  });
});
