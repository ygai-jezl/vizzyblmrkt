// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { EMBED_ATTR } from "@/lib/widget/snippet";
import { GET } from "./route";

// The loader on Fern Lane's own page. It reads what the page's address says, since the frame can't.
const APP = "https://app.example";
const loader = await GET().text();

/** Opens a page of the site, and runs the loader there. */
function open(address: string): void {
  window.history.replaceState({}, "", address);
  document.head.innerHTML = `<script src="${APP}/embed.js" async></script>`;
  document.body.innerHTML = "";
  new Function(loader)();
}
/** Goes to a page inside the site, as a router's link does, and draws the form there. */
function formAt(address: string | null = null, attributes = ""): URL {
  if (address) window.history.pushState({}, "", address);
  document.body.innerHTML = `<div ${EMBED_ATTR.campaign}="spring" ${attributes}></div>`;
  (window as unknown as { Vizzybl: { mount(): void } }).Vizzybl.mount();
  return new URL(document.querySelector("iframe")!.src);
}
const said = (url: URL) => Object.fromEntries([...url.searchParams].filter(([k]) => k === "ref" || k.startsWith("utm_")));
const TAGS = "utm_source=linkedin&utm_medium=social&utm_campaign=may&utm_content=yg-7k2m9qab";
const CAME_BY = { utm_source: "linkedin", utm_medium: "social", utm_campaign: "may", utm_content: "yg-7k2m9qab" };

beforeEach(() => open("/"));

describe("the loader", () => {
  it("puts the form on the page, on the address it was served from", () => {
    const url = formAt();
    expect(`${url.origin}${url.pathname}`).toBe(`${APP}/embed/spring`);
    expect(said(url)).toEqual({});
  });

  it("says which page the form is on, without what follows the question mark", () => {
    expect(formAt("/suppers/may?email=maya@example.com#top").searchParams.get("page")).toBe(`${window.location.origin}/suppers/may`);
    // One too long to be counted by is left out, and the browser still says the site.
    expect(formAt(`/${"a".repeat(600)}`).searchParams.get("page")).toBeNull();
  });

  it("passes on the friend's code and the tags on the page's address", () => {
    open(`/?ref=k7m2p9qxa&${TAGS}`);
    expect(said(formAt())).toEqual({ ref: "k7m2p9qxa", ...CAME_BY });
  });

  it("still does once somebody has gone on inside the site, where the address says neither", () => {
    open(`/?ref=k7m2p9qxa&${TAGS}`);
    const url = formAt("/join");
    expect(said(url)).toEqual({ ref: "k7m2p9qxa", ...CAME_BY });
    expect(url.searchParams.get("page")).toBe(`${window.location.origin}/join`);
  });

  it("goes by the address they are at now when it says one of its own, and never mixes two links' tags", () => {
    open(`/?ref=k7m2p9qxa&${TAGS}`);
    expect(said(formAt("/join?ref=abc234def&utm_source=flyer"))).toEqual({ ref: "abc234def", utm_source: "flyer" });
  });

  it("puts the code the site set itself first, and passes on nothing that can't be a friend's code", () => {
    open("/?ref=k7m2p9qxa");
    expect(said(formAt(null, `${EMBED_ATTR.ref}="own12345"`))).toEqual({ ref: "own12345" });
    for (const other of ["https://news.example/a", "a".repeat(65), "%3Cb%3E", ""]) {
      open(`/?ref=${other}`);
      expect(said(formAt()), other).toEqual({});
    }
  });
});
