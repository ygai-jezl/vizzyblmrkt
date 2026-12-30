// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { sendVisitBeacon } from "@/lib/analytics/viewBeacon";
import { pageAround } from "./pageAround";

// An embedded form on Fern Lane's own site, which is on another address than YouGrow. Made up.
const PAGE = "https://fernlane.example/suppers/may";
const SITE = "https://fernlane.example/";
/** The form's own address as the loader makes it, and what the browser says of the page around it. */
function framed(page: string | null, referrer: string): void {
  window.history.replaceState({}, "", `/embed/spring?type=WIDGET_1${page === null ? "" : `&page=${encodeURIComponent(page)}`}`);
  Object.defineProperty(document, "referrer", { value: referrer, configurable: true });
}
afterEach(() => {
  framed(null, "");
  vi.unstubAllGlobals();
});

it("is the page the loader names, of the site the browser says it is on", () => {
  framed(PAGE, SITE);
  expect(pageAround()).toBe(PAGE);
  // A site that asks browsers to say nothing still has our code on it, which does.
  framed(PAGE, "");
  expect(pageAround()).toBe(PAGE);
});

it("is still that page once somebody has changed the form's language, which opens the frame again from itself", () => {
  framed(PAGE, `${window.location.origin}/embed/spring?type=WIDGET_1`);
  expect(pageAround()).toBe(PAGE);
});

it("is what the browser says when the address names another site", () => {
  framed(PAGE, "https://elsewhere.example/");
  expect(pageAround()).toBe("https://elsewhere.example/");
});

it("is what the browser says where a page puts the frame there itself, with no loader", () => {
  framed(null, SITE);
  expect(pageAround()).toBe(SITE);
  framed(null, "");
  expect(pageAround()).toBeUndefined();
  for (const odd of ["not an address", "javascript:alert(1)", "file:///Users/fern/index.html"]) {
    framed(odd, SITE);
    expect(pageAround(), odd).toBe(SITE);
    framed(odd, "");
    expect(pageAround(), odd).toBeUndefined();
  }
});

it("leaves out what follows the question mark, whoever put it there and however much the browser says", () => {
  framed(`${PAGE}?email=maya@example.com#top`, SITE);
  expect(pageAround()).toBe(PAGE);
  framed(PAGE, `${PAGE}?email=maya@example.com`);
  expect(pageAround()).toBe(PAGE);
});

it("goes with a visit to the embed, and a visit to the hosted page keeps where they came from", () => {
  const sent: Array<Record<string, unknown>> = [];
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0" });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body)) as Record<string, unknown>), new Response(null, { status: 204 })));
  framed(PAGE, SITE);
  sendVisitBeacon("spring", "embed");
  framed(PAGE, "https://www.google.com/");
  sendVisitBeacon("spring", "hosted");
  // Its own address says nothing of where they came from, whatever somebody put there.
  framed(PAGE, "");
  sendVisitBeacon("spring", "hosted");
  expect(sent.map((s) => [s.kind, s.ref])).toEqual([["embed", PAGE], ["hosted", "https://www.google.com/"], ["hosted", undefined]]);
});
