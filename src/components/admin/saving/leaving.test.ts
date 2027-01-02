// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mayLeave, mayLeaveBrand, useAskToStay } from "./leaving";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the router hears of. Like Next's, it starts to listen after leaving.ts has, and draws what the address says. */
const routed: string[] = [];
window.addEventListener("popstate", () => routed.push(location.pathname));

const Asks = ({ why }: { why: string | null }) => (useAskToStay(why !== null, why), null);
let root: Root;
/** A page with these reasons to ask. */
const page = (...why: (string | null)[]) => act(async () => root.render(createElement("div", null, ...why.map((one, i): ReactNode => createElement(Asks, { key: i, why: one })))));
/** Back, as the browser does it: in its own time, and the next picture drawn. */
const back = async () => {
  history.back();
  await new Promise((done) => setTimeout(done, 5));
  await new Promise((done) => requestAnimationFrame(done));
};
const confirm = vi.fn();

beforeEach(() => {
  routed.length = 0;
  confirm.mockReset().mockReturnValue(false);
  vi.stubGlobal("confirm", confirm);
  vi.stubGlobal("scrollTo", vi.fn());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  history.pushState({ at: "before" }, "", "/before");
  history.pushState({ at: "release" }, "", "/release?a=1");
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Back and Forward", () => {
  it("ask first, and after a no the address is this page's again, and the router never hears of it", async () => {
    Object.assign(window, { scrollX: 0, scrollY: 1200 });
    await page("Leave the news?");
    for (const time of [1, 2]) {
      await back();
      expect([location.pathname + location.search, history.state, routed, confirm.mock.calls.length]).toEqual(["/release?a=1", { at: "release" }, [], time]);
      // The browser scrolls to where they were on the other page, after everybody has heard.
      expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 1200, behavior: "instant" });
    }
    confirm.mockReturnValue(true);
    await back();
    expect([location.pathname, routed, confirm.mock.calls.length]).toEqual(["/before", ["/before"], 3]);
  });

  it("ask nothing within the page, or with nothing to lose", async () => {
    await page("Leave the news?");
    history.pushState({ at: "a place on it" }, "", "/release?a=1#there");
    await back();
    expect([location.hash, routed]).toEqual(["", ["/release"]]);
    await page(null);
    await back();
    expect([routed, confirm.mock.calls]).toEqual([["/release", "/before"], []]);
  });

  it("are asked about once after a no, whatever reasons a page has, and for each of them on the way out", async () => {
    await page("Leave the news?", "Leave the contact?");
    await back();
    expect([routed, confirm.mock.calls]).toEqual([[], [["Leave the news?"]]]);
    confirm.mockReset().mockReturnValue(true);
    await back();
    expect([routed, confirm.mock.calls]).toEqual([["/before"], [["Leave the news?"], ["Leave the contact?"]]]);
  });
});

describe("the root layout", () => {
  it("loads what listens for Back with the first page, before the router listens", () => {
    expect(readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8")).toContain("<AsksFirst />");
  });
});

describe("a link", () => {
  it("is asked about before anything else hears of the click", async () => {
    const pressed = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    await act(async () => root.render(createElement("div", null, createElement(Asks, { why: "Leave the news?" }), createElement("a", { href: "/content", onClick: pressed }, "Content"), createElement("a", { href: "#there", onClick: pressed }, "There"))));
    const [away, there] = [...document.querySelectorAll("a")];
    const click = (on: Element) => act(async () => void on.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    await click(away!);
    expect([pressed.mock.calls.length, confirm.mock.calls.length]).toEqual([0, 1]);
    await click(there!);
    expect([pressed.mock.calls.length, confirm.mock.calls.length]).toEqual([1, 1]);
    confirm.mockReturnValue(true);
    await click(away!);
    expect([pressed.mock.calls.length, confirm.mock.calls.length]).toEqual([2, 2]);
  });
});

describe("what isn't asked about", () => {
  const click = (on: Element) => act(async () => void on.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  const unload = () => {
    const going = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(going);
    return going.defaultPrevented;
  };
  const Saves = ({ why }: { why: string }) => (useAskToStay(true, why), null);
  const hear = (e: { preventDefault(): void }) => e.preventDefault();

  it("is a link that opens beside the page, or one that isn't to a page", async () => {
    const link = (href: string) => createElement("a", { key: href, href, onClick: hear }, href);
    await act(async () => root.render(createElement("div", null, createElement(Asks, { why: "Leave the news?" }), link("mailto:hello@example.com"), createElement("aside", { "aria-label": "How to" }, link("/help/brand"), link("/developers/api"), link("/content")))));
    const links = [...document.querySelectorAll("a")];
    for (const one of links.slice(0, 3)) await click(one);
    expect(confirm.mock.calls.length).toBe(0);
    await click(links[3]!);
    expect(confirm.mock.calls.length).toBe(1);
  });

  it("is a link in How to, when that page is drawn before the click gets here", async () => {
    await page("Leave the news?");
    const aside = document.body.appendChild(Object.assign(document.createElement("aside"), { innerHTML: '<a href="/help/brand">Brand</a>' }));
    aside.setAttribute("aria-label", "How to");
    // React hears of a click before this does in the app, and has taken the old page away by now.
    window.addEventListener("click", () => aside.replaceChildren(), { capture: true, once: true });
    await click(aside.firstElementChild!);
    aside.remove();
    expect(confirm.mock.calls.length).toBe(0);
  });

  it("is the same thing twice, when the link they said yes to loads a whole page", async () => {
    await act(async () => root.render(createElement("div", null, createElement(Saves, { why: "Leave the news?" }), createElement("a", { href: "/login", onClick: hear }, "Sign in"), createElement("button", null, "Write on"))));
    expect(unload()).toBe(true);
    confirm.mockReturnValue(true);
    await click(document.querySelector("a")!);
    expect(unload()).toBe(false);
    // They're still here after all.
    await click(document.querySelector("button")!);
    expect(unload()).toBe(true);
  });
});

describe("what takes somebody to another page without a link", () => {
  it("asks first, unless it is this page or there is nothing to lose", async () => {
    expect(mayLeave("/content")).toBe(true);
    await page("Leave the news?", "Leave the contact?");
    expect([mayLeave("/release?a=1#there"), mayLeave("?a=1"), confirm.mock.calls.length]).toEqual([true, true, 0]);
    expect([mayLeave("/content"), mayLeave("/release"), confirm.mock.calls]).toEqual([false, false, [["Leave the news?"], ["Leave the news?"]]]);
    confirm.mockReset().mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect([mayLeave("/content"), confirm.mock.calls.length]).toEqual([false, 2]);
    confirm.mockReturnValue(true);
    expect(mayLeave("/content")).toBe(true);
  });
});

describe("signing out, or another brand", () => {
  const Saves = ({ going, leavingBrand }: { going: string | null; leavingBrand: string | null }) => (useAskToStay(true, going, leavingBrand), null);

  it("is asked about for every reason there is, and for one that only counts there", async () => {
    expect(mayLeaveBrand()).toBe(true);
    await page("Leave the news?");
    expect([mayLeaveBrand(), confirm.mock.calls]).toEqual([false, [["Leave the news?"]]]);
    confirm.mockReset().mockReturnValue(false);
    await act(async () => root.render(createElement(Saves, { going: null, leavingBrand: "It isn't saved yet. Leave?" })));
    expect([mayLeave("/content"), mayLeaveBrand(), confirm.mock.calls]).toEqual([true, false, [["It isn't saved yet. Leave?"]]]);
    confirm.mockReturnValue(true);
    expect(mayLeaveBrand()).toBe(true);
    await act(async () => root.render(createElement(Saves, { going: null, leavingBrand: null })));
    expect([mayLeaveBrand(), confirm.mock.calls.length]).toEqual([true, 2]);
  });
});
