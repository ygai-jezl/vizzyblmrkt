// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { generateReferralToken } from "@/lib/waitlist/identifiers";
import { EMBED_ATTR } from "@/lib/widget/snippet";
import { GET } from "./route";

// The loader on Fern Lane's own page. It reads what the page's address says, since the frame can't.
const APP = "https://app.example";
const loader = await GET().text();

/** Runs the loader on the page as it is, as its script tag does. `kept`: what the browser says the page was opened at, if it does. */
function script(kept: string | null = null): void {
  document.head.innerHTML = `<script src="${APP}/embed.js" async></script>`;
  document.body.innerHTML = "";
  new Function("performance", loader)({ getEntriesByType: (kind: string) => (kind === "navigation" && kept !== null ? [{ name: kept }] : []) });
}
/** Opens a page of the site that has the script. */
function open(address: string, kept: string | null = null): void {
  window.history.replaceState({}, "", address);
  script(kept);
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
const MAYA = "K7M2P9QXA";
const SAM = "ABC234DEF";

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

  it("says no page for one the browser made itself, whose address is no page of the site", () => {
    const made = new URL("blob:https://fernlane.example/0b6f8f0e-6c0a-4c55-9d0f-1f2f3a4b5c6d");
    document.body.innerHTML = `<div ${EMBED_ATTR.campaign}="spring"></div>`;
    new Function("location", loader)({ href: made.href, origin: made.origin, pathname: made.pathname, search: "", hash: "" });
    const url = new URL(document.querySelector("iframe")!.src);
    expect(url.searchParams.get("page")).toBeNull();
    expect(url.pathname).toBe("/embed/spring");
  });

  it("passes on the friend's code and the tags on the page's address", () => {
    open(`/?ref=${MAYA}&${TAGS}`);
    expect(said(formAt())).toEqual({ ref: MAYA, ...CAME_BY });
  });

  it("still does once somebody has gone on inside the site, where the address says neither", () => {
    open(`/?ref=${MAYA}&${TAGS}`);
    const url = formAt("/join");
    expect(said(url)).toEqual({ ref: MAYA, ...CAME_BY });
    expect(url.searchParams.get("page")).toBe(`${window.location.origin}/join`);
  });

  it("goes by the address they are at now when it says one of its own, and never mixes two links' tags", () => {
    open(`/?ref=${MAYA}&${TAGS}`);
    expect(said(formAt(`/join?ref=${SAM}&utm_source=flyer`))).toEqual({ ref: SAM, utm_source: "flyer" });
  });

  it("still does when the site adds the script only on the form's own page, or adds it again there", () => {
    // The browser keeps the address the page was opened at, whatever the site's router has done to it since.
    const kept = `${window.location.origin}/?ref=${MAYA}&${TAGS}`;
    open("/join", kept);
    expect(said(formAt())).toEqual({ ref: MAYA, ...CAME_BY });
    script(kept);
    expect(said(formAt("/join/now"))).toEqual({ ref: MAYA, ...CAME_BY });
    // A browser that says something else there has the address at the time, as one that keeps none does.
    open(`/?ref=${SAM}`, "document");
    expect(said(formAt("/join"))).toEqual({ ref: SAM });
  });

  it("knows every code we make, and takes a site's own ?ref= for none", () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateReferralToken();
      open(`/?ref=${code}`);
      expect(said(formAt()), code).toEqual({ ref: code });
    }
    for (const other of ["producthunt", "betalist", "newsletter", "nav", "k7m2p9qxa", "K7M2P9QX", "K7M2P9QXAB", "INSTAGRAM", "https://news.example/a", "a".repeat(65), "%3Cb%3E", ""]) {
      open(`/?ref=${other}`);
      expect(said(formAt()), other).toEqual({});
    }
  });

  it("never lets the site's own ?ref= hide a friend's code", () => {
    open(`/?ref=${MAYA}`);
    expect(said(formAt("/join?ref=hero"))).toEqual({ ref: MAYA });
    open(`/?ref=producthunt&ref=${MAYA}`);
    expect(said(formAt())).toEqual({ ref: MAYA });
  });

  it("finds the code behind the # in links people already share", () => {
    for (const link of [`/#join?ref=${MAYA}`, `/early-access?plan=pro#waitlist&ref=${MAYA}`, `/#/join?tab=1&ref=${MAYA}`]) {
      open(link);
      expect(said(formAt()), link).toEqual({ ref: MAYA });
    }
  });

  it("puts the code the site set itself first, unless it is none", () => {
    open(`/?ref=${MAYA}`);
    expect(said(formAt(null, `${EMBED_ATTR.ref}="${SAM}"`))).toEqual({ ref: SAM });
    expect(said(formAt(null, `${EMBED_ATTR.ref}=" ${SAM} "`))).toEqual({ ref: SAM });
    expect(said(formAt(null, `${EMBED_ATTR.ref}="{{ page.ref }}"`))).toEqual({ ref: MAYA });
  });

  it("cuts a tag longer than a sign-up takes, never in the middle of a character", () => {
    open(`/?utm_source=facebook&utm_content=${"x".repeat(500)}&utm_term=${"y".repeat(199)}%F0%9F%8C%BF`);
    expect(said(formAt())).toEqual({ utm_source: "facebook", utm_content: "x".repeat(200), utm_term: "y".repeat(199) });
  });
});
