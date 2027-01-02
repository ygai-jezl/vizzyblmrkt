// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAPTURE_WORDS, CHOOSE_WORDS } from "@/lib/carousel/words";
import { mayLeave, mayLeaveBrand } from "@/components/admin/saving/leaving";
import type { ShowOptions } from "@/lib/productScreens/access";
import type { WaitingScreen } from "@/lib/productScreens/sizes";
import { KEEP_WORDS, SHOW_WORDS as W } from "@/lib/productScreens/words";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { ShowVizzy } from "./ShowVizzy";
import { pageOf } from "./useLinkScreens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADDON = "abcdefghijklmnopabcdefghijklmnop";
/** What waits on the server, and what was asked of it. */
let waiting: WaitingScreen[];
let asked: string[];
/** The brand each request said its page is for. */
let whose: Set<unknown>;
/** How the server answers every look, when it can't. */
let fails: number | null;
let refuse: { status: number; error: string } | null;
/** How it answers every bin, when it can't. */
let stays: { status: number; error?: string } | null;
const kept = vi.fn();
const told = vi.fn();
let root: Root;

const show = async (options: Partial<ShowOptions> = {}) => {
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main")!);
  await act(async () => root.render(createElement(ShowVizzy, { options: { brand: "Stillpoint", brandId: "ten_A", addon: null, links: true, ...options }, onKept: kept, onWaiting: told })));
};
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;
const press = (label: string) => act(async () => button(label).click());
const seconds = (n: number) => act(async () => void (await vi.advanceTimersByTimeAsync(n * 1_000)));
const paste = async (url: string) => {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${W.linkLabel}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, url);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press(W.linkTake);
};
const read = (id: string, more: Partial<WaitingScreen> = {}): WaitingScreen => ({ id, url: "https://www.stillpoint.example/prices/", at: "2027-01-02T09:00:00Z", title: "", sizes: [], state: "taking", ...more });

beforeEach(() => {
  [waiting, asked, refuse, fails, stays, whose] = [[], [], null, null, null, new Set()];
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  vi.stubGlobal("fetch", async (url: string, { method = "GET", body, headers }: { method?: string; body?: BodyInit; headers?: Record<string, string> } = {}) => {
    whose.add(headers?.["x-for-brand"]);
    asked.push(`${method} ${url}${typeof body === "string" ? ` ${body}` : ""}`);
    if (url.endsWith("/upload")) return Response.json({ asset: { id: ((body as FormData).get("file") as File).name } as BrandAsset });
    if (method === "POST" && refuse) return Response.json({ error: refuse.error }, { status: refuse.status });
    if (method === "POST") {
      waiting = [read("r1"), ...waiting];
      return Response.json({ id: "r1", url: waiting[0]!.url });
    }
    if (method === "DELETE" && stays) return Response.json({ error: stays.error }, { status: stays.status });
    if (method === "GET" && fails) return new Response(null, { status: fails });
    return url === "/api/admin/screens" ? Response.json({ screens: waiting }) : new Response("png", { headers: { "content-type": "image/png" } });
  });
  Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${Math.random()}`), revokeObjectURL: vi.fn() });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the ways to show Vizzy your product", () => {
  it("are the ones this copy and this browser have", async () => {
    await show({ links: false });
    expect([text().includes(W.take), text().includes(W.link), text().includes(W.upload)]).toEqual([false, false, true]);
    expect(asked).toEqual([]);
    vi.stubGlobal("navigator", { userAgent: "Firefox", mediaDevices: { getDisplayMedia: () => {} } });
    await show({ addon: ADDON });
    // No add-on for this browser, so it offers what it can do.
    expect([text().includes(W.captureHint), !!button(CAPTURE_WORDS.open), text().includes(W.add), text().includes(W.link)]).toEqual([true, true, false, true]);
    vi.stubGlobal("chrome", {});
    await show({ addon: ADDON });
    expect([text().includes(W.takeHint), document.querySelector("a")?.getAttribute("href")]).toEqual([true, `https://chromewebstore.google.com/detail/${ADDON}`]);
    vi.stubGlobal("navigator", { userAgent: "Chrome Android Mobile" });
    await show({ addon: ADDON });
    expect(text()).not.toContain(W.take);
  });

  it("are the same on the server, whatever the browser has", () => {
    const html = renderToStaticMarkup(createElement(ShowVizzy, { options: { brand: "Stillpoint", brandId: "ten_A", addon: ADDON, links: true }, onKept: kept }));
    expect([html.includes(W.take), html.includes(W.upload)]).toEqual([false, true]);
  });
});

it("takes what the add-on sends, as sharp as it says, and keeps it", async () => {
  const hears: ((m: unknown) => void)[] = [];
  vi.stubGlobal("chrome", { runtime: { connect: () => ({ postMessage: () => {}, disconnect: () => {}, onDisconnect: { addListener: () => {} }, onMessage: { addListener: (hear: (m: unknown) => void) => hears.push(hear) } }) } });
  await show({ addon: ADDON, links: false });
  await act(async () => hears[0]!({ ready: true }));
  expect([text().includes(W.ready), text().includes(W.add)]).toEqual([true, false]);
  await act(async () => hears[0]!({ picture: { id: "p1", src: `data:image/png;base64,${btoa("one")}`, title: "Timetable", density: 2, notes: ["Part of it is covered."] } }));
  expect(text()).toContain("Timetable");
  expect(text()).toContain("Part of it is covered.");
  expect(told).toHaveBeenLastCalledWith(1);
  await press(KEEP_WORDS.keep(1, 0));
  expect(kept).toHaveBeenCalledWith({ id: "Timetable" });
  expect(told).toHaveBeenLastCalledWith(0);
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
});

it("adds the files somebody has, and lets go of them when it's closed", async () => {
  await show({ links: false });
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [new File(["1"], "Week.png", { type: "image/png" }), new File(["2"], "Shop.v2.jpg", { type: "image/jpeg" })] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect([...document.querySelectorAll("li img")].length).toBe(2);
  expect(text()).toContain("Shop.v2");
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect([leaving.defaultPrevented, told.mock.lastCall]).toEqual([true, [2]]);

  // A link to another page of YouGrow leaves them too, and the browser doesn't ask about those.
  const went = vi.fn();
  const agree = vi.spyOn(window, "confirm").mockReturnValue(false);
  const follow = (html: string) => {
    document.body.insertAdjacentHTML("beforeend", html);
    const link = document.body.lastElementChild as HTMLElement;
    link.addEventListener("click", (e) => (went(link.textContent), e.preventDefault()));
    link.querySelector("b")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  };
  follow('<a href="/admin/brand"><b>Brand</b></a>');
  expect([went.mock.calls.length, agree.mock.calls]).toEqual([0, [[W.leave(2)]]]);
  // So does what has no link: the search, going to another brand and signing out.
  expect([mayLeave("/admin/people"), mayLeaveBrand(), agree.mock.calls.length]).toEqual([false, false, 3]);
  agree.mockClear();
  follow('<a href="/help" target="_blank"><b>Help</b></a>');
  follow('<a href="#top"><b>Up</b></a>');
  follow('<a href="mailto:hello@example.com"><b>Write</b></a>');
  follow(`<a href="${location.href}"><b>Here</b></a>`);
  follow('<aside aria-label="How to"><a href="/help/brand"><b>Beside</b></a></aside>');
  expect([went.mock.calls.flat(), agree.mock.calls.length]).toEqual([["Help", "Up", "Write", "Here", "Beside"], 0]);
  agree.mockReturnValue(true);
  follow('<a href="/login"><b>Sign in</b></a>');
  expect(went).toHaveBeenLastCalledWith("Sign in");
  // The browser doesn't ask the same again when that link loads a whole page.
  const going = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(going);
  expect(going.defaultPrevented).toBe(false);
  await act(async () => root.render(null));
  follow('<a href="/admin"><b>Home</b></a>');
  expect([went.mock.lastCall, agree.mock.calls.length]).toEqual([["Home"], 1]);
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

describe("sharing a screen while others wait", () => {
  const upload = async (...names: string[]) => {
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { configurable: true, value: names.map((name) => new File([name], name, { type: "image/png" })) });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  const box = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const shareAndCancel = async () => {
    await press(CAPTURE_WORDS.open);
    expect(document.querySelector("video")).not.toBeNull();
    await press(CHOOSE_WORDS.cancel);
  };
  beforeEach(async () => {
    vi.stubGlobal("navigator", { userAgent: "Firefox", mediaDevices: { getDisplayMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [] }) } });
    await show({ links: false });
    await upload("Week.png", "Private.png");
  });

  it("keeps what was said of them, and the ones to bin", async () => {
    await act(async () => box(KEEP_WORDS.one("Private")).click());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(`${KEEP_WORDS.shows}: Week`), "This week's classes");
      box(`${KEEP_WORDS.shows}: Week`).dispatchEvent(new Event("input", { bubbles: true }));
    });
    await shareAndCancel();
    expect([!!button(KEEP_WORDS.keep(1, 1)), box(`${KEEP_WORDS.shows}: Week`).value]).toEqual([true, "This week's classes"]);
  });

  it("doesn't keep one twice", async () => {
    let arrive = () => {};
    const upload = globalThis.fetch;
    vi.stubGlobal("fetch", async (...sent: Parameters<typeof fetch>) => (await new Promise<void>((done) => (arrive = done)), upload(...sent)));
    await press(KEEP_WORDS.keep(2, 0));
    await shareAndCancel();
    expect(button(KEEP_WORDS.keeping(1, 2)).disabled).toBe(true);
    for (let i = 0; i < 2; i++) await act(async () => arrive());
    expect([kept.mock.calls.length, document.querySelectorAll("li img").length]).toEqual([2, 0]);
  });
});

describe("a link to a public page", () => {
  it("waits for its two pictures, and takes each off the server once it's dealt with", async () => {
    await show();
    await paste(" stillpoint.example/prices ");
    expect(asked).toEqual(["GET /api/admin/screens", 'POST /api/admin/screens {"url":"stillpoint.example/prices"}', "GET /api/admin/screens"]);
    expect(text()).toContain(W.linkTaking("stillpoint.example/prices"));
    await seconds(3);
    expect(asked.length).toBe(4);
    waiting = [read("r1", { state: "taken", title: "Prices", sizes: ["computer", "phone"] })];
    await seconds(3);
    expect([...document.querySelectorAll("li img")].map((img) => img.getAttribute("src"))).toEqual(["/api/admin/screens/r1/computer", "/api/admin/screens/r1/phone"]);
    expect([text().includes(W.onPhone("Prices")), text().includes(W.linkTaking("stillpoint.example/prices"))]).toEqual([true, false]);
    // Nothing is on its way any more, and a picture that waits there isn't lost by leaving.
    asked = [];
    await seconds(30);
    expect([asked, told.mock.calls.some(([n]) => n > 0)]).toEqual([[], false]);
    await act(async () => document.querySelector<HTMLInputElement>(`input[aria-label="${KEEP_WORDS.one(W.onPhone("Prices"))}"]`)!.click());
    await press(KEEP_WORDS.keep(1, 1));
    expect(asked.sort()).toEqual(["DELETE /api/admin/screens/r1/computer", "DELETE /api/admin/screens/r1/phone", "GET /api/admin/screens/r1/computer", "POST /api/admin/brand-kit/assets/upload"]);
    expect(document.querySelectorAll("li img").length).toBe(0);
    // Each says whose page this is, so nothing goes to a brand somebody switched to in another tab.
    expect([...whose]).toEqual(["ten_A"]);
  });

  it("is still looked for when the first look doesn't get through", async () => {
    await show();
    fails = 500;
    await paste("stillpoint.example/prices");
    expect(text()).toContain(W.linkTaking("stillpoint.example/prices"));
    fails = null;
    waiting = [read("r1", { state: "taken", title: "Prices", sizes: ["computer"] })];
    await seconds(3);
    expect(document.querySelectorAll("li img").length).toBe(1);
  });

  it("says so when looking doesn't get through, and looks again when asked", async () => {
    waiting = [read("r1")];
    fails = 500;
    await show();
    await seconds(54);
    expect([text().includes(W.cantLook), asked.length]).toEqual([false, 19]);
    for (let i = 0; i < 10; i++) await seconds(3);
    expect([text().includes(W.cantLook), asked.length]).toEqual([true, 20]);
    fails = null;
    await press(W.lookAgain);
    expect([text().includes(W.cantLook), text().includes(W.linkTaking("stillpoint.example/prices"))]).toEqual([false, true]);
  });

  it("stops looking when the browser is in another brand", async () => {
    fails = 409;
    await show();
    await seconds(30);
    expect([text().includes(KEEP_WORDS.otherBrand), asked.length]).toEqual([true, 1]);
  });

  it("goes by the newest look, whichever comes back last", async () => {
    await show();
    await paste("stillpoint.example/prices");
    const answers: (() => void)[] = [];
    const server = globalThis.fetch;
    vi.stubGlobal("fetch", async (...sent: Parameters<typeof fetch>) => {
      const answer = await server(...sent);
      await new Promise<void>((done) => answers.push(done));
      return answer;
    });
    await seconds(3);
    waiting = [read("r1", { state: "taken", title: "Prices", sizes: ["computer"] })];
    await seconds(3);
    await act(async () => answers[1]!());
    await act(async () => answers[0]!());
    expect([document.querySelectorAll("li img").length, text().includes(W.linkTaking("stillpoint.example/prices"))]).toEqual([1, false]);
  });

  it("shows a picture when every look takes longer than the wait between two", async () => {
    const server = globalThis.fetch;
    vi.stubGlobal("fetch", async (...sent: Parameters<typeof fetch>) => {
      const answer = await server(...sent);
      await new Promise((done) => setTimeout(done, 3_500));
      return answer;
    });
    waiting = [read("r1", { state: "taken", title: "Prices", sizes: ["computer"] })];
    await show();
    for (let i = 0; i < 4; i++) await seconds(3);
    expect(document.querySelectorAll("li img").length).toBe(1);
  });

  it("lists a page once, when a look finds it before its own answer is in", async () => {
    await show();
    await paste("stillpoint.example/prices");
    // The server answers with the page a look has already put on the list.
    waiting = [];
    await paste("stillpoint.example/prices");
    expect(text().split(W.linkTaking("stillpoint.example/prices")).length).toBe(2);
  });

  it.each([[{ status: 500 }, KEEP_WORDS.notBinned], [{ status: 409, error: "other_brand" }, KEEP_WORDS.otherBrand]])("is still there when it couldn't be binned: %o", async (answer, says) => {
    waiting = [read("r1", { state: "taken", title: "Prices", sizes: ["computer"] })];
    await show();
    await act(async () => document.querySelector<HTMLInputElement>(`input[aria-label="${KEEP_WORDS.one("Prices")}"]`)!.click());
    stays = answer;
    await press(KEEP_WORDS.keep(0, 1));
    expect([document.querySelector("[role=alert]")?.textContent, document.querySelectorAll("li img").length]).toEqual([says, 1]);
  });

  it.each([[500, KEEP_WORDS.notKept], [404, KEEP_WORDS.cantOpen], [409, KEEP_WORDS.otherBrand]])("isn't called gone unless it is: %s", async (status, says) => {
    waiting = [read("r1", { state: "taken", title: "Prices", sizes: ["computer"] })];
    await show();
    fails = status;
    await press(KEEP_WORDS.keep(1, 0));
    expect([document.querySelector("[role=alert]")?.textContent, kept.mock.calls.length, document.querySelectorAll("li img").length]).toEqual([says, 0, 1]);
  });

  it("shows the ones from before, and says why there is none", async () => {
    waiting = [read("r1", { state: "failed", problem: "refused" }), read("r2", { state: "failed", problem: "cant_open", url: "https://stillpoint.example/" }), read("r3", { state: "taken", sizes: ["computer"] }), read("r4", { state: "failed", problem: "no_answer", url: "https://stillpoint.example/shop" })];
    await show();
    expect(text()).toContain(W.refused("stillpoint.example/prices"));
    expect(text()).toContain(W.cantOpen("stillpoint.example"));
    expect(text()).toContain(W.noAnswer("stillpoint.example/shop"));
    // A page with no name goes by its address.
    expect(text()).toContain("Keep this picture?");
    await press(W.clear);
    expect(text()).not.toContain(W.refused("stillpoint.example/prices"));
    expect(asked.at(-1)).toBe("DELETE /api/admin/screens/r1");
  });

  it.each([["bad_link", 400, W.badLink], ["too_many_waiting", 409, W.tooMany], ["rate_limited", 429, W.tooFast], ["other_brand", 409, KEEP_WORDS.otherBrand], ["not_started", 502, W.notStarted], ["something else", 500, W.notStarted]])("says so when it's turned down: %s", async (error, status, says) => {
    refuse = { status, error };
    await show();
    await paste("http://stillpoint.example");
    expect(document.querySelector("[role=alert]")?.textContent).toBe(says);
    // What they typed is still there to put right.
    expect(document.querySelector<HTMLInputElement>(`input[aria-label="${W.linkLabel}"]`)!.value).toBe("http://stillpoint.example");
  });

  it("is called what people call it", () => {
    expect(["https://www.stillpoint.example/", "https://stillpoint.example/prices?utm=1"].map(pageOf)).toEqual(["stillpoint.example", "stillpoint.example/prices"]);
  });
});
