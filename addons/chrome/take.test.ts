import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { take } from "./take.js";
import { WORDS } from "./words.js";

// What it does when a page won't hold still, or somebody goes elsewhere. What it covers is checked on a
// real page in a real Chrome (check/run.mjs), as no page has a shape here.
const COVER = { left: 10, top: 10, right: 90, bottom: 30, shade: 200 };
const page = { ready: true, held: [] as boolean[], covers: [COVER], uncovered: 0, notes: [] as string[] };
const tabs = { now: {} as { active?: boolean; windowId?: number; url?: string } | null, after: undefined as object | null | undefined, pictures: 0, fails: false };
/** What the picture shows at a spot. */
let dot = (_x: number, _y: number) => [200, 200, 200];

beforeEach(() => {
  Object.assign(page, { ready: true, held: [], covers: [COVER], uncovered: 0, notes: [] });
  Object.assign(tabs, { now: { active: true, windowId: 1, url: "https://stillpoint.example/members" }, after: undefined, pictures: 0, fails: false });
  dot = () => [200, 200, 200];
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  vi.stubGlobal("yougrowCover", {
    cover: () => ({ ready: page.ready, title: "Members", width: 100, covers: page.covers, notes: page.notes }),
    held: () => page.held.shift() ?? true,
    uncover: () => void page.uncovered++,
  });
  vi.stubGlobal("chrome", {
    tabs: {
      get: async () => (tabs.pictures && tabs.after !== undefined ? tabs.after : tabs.now),
      captureVisibleTab: async () => {
        tabs.pictures++;
        if (tabs.fails) throw new Error("The tab is gone.");
        return "data:image/png;base64,AAAA";
      },
    },
    scripting: { executeScript: vi.fn(async ({ func }: { func?: () => unknown }) => [{ result: await func?.() }]) },
  });
  vi.stubGlobal("createImageBitmap", async () => ({ width: 200, height: 100 }));
  vi.stubGlobal("OffscreenCanvas", class {
    getContext = () => ({ drawImage: () => {}, getImageData: (x: number, y: number) => ({ data: dot(x, y) }) });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const taken = async () => {
  const out = take(7);
  await vi.advanceTimersByTimeAsync(5_000);
  return out as Promise<{ picture?: object; say?: string }>;
};

it("takes one, says how sharp it is, and puts the page back", async () => {
  page.notes = ["frame"];
  expect(await taken()).toEqual({ picture: { src: "data:image/png;base64,AAAA", title: "Members", density: 2, notes: [WORDS.notes.frame] } });
  expect([tabs.pictures, page.uncovered]).toEqual([1, 1]);
});

it("tries again when the page moved, and no more than three times", async () => {
  page.held = [false, false, true];
  expect(await taken()).toHaveProperty("picture");
  expect([tabs.pictures, page.uncovered]).toEqual([3, 3]);
  Object.assign(page, { held: [false, false, false, true], uncovered: 0 });
  expect(await taken()).toEqual({ say: WORDS.keepsMoving });
  expect([tabs.pictures, page.uncovered]).toEqual([6, 3]);
});

it("takes the page somebody asked for, and not one they went to between two tries", async () => {
  page.held = [false, true];
  const out = take(7);
  await vi.advanceTimersByTimeAsync(100);
  tabs.now = { ...tabs.now, url: "https://stillpoint.example/maya" };
  await vi.advanceTimersByTimeAsync(5_000);
  expect([await out, tabs.pictures, page.uncovered]).toEqual([{ say: WORDS.moved }, 1, 1]);
});

it("never answers with a picture where a cover isn't plain to see", async () => {
  // A letter that shows through at one spot, a cover that isn't there, and one that's only half there.
  for (const shows of [(x: number) => (x > 100 && x < 110 ? [255, 0, 255] : [200, 200, 200]), () => [255, 255, 255], (x: number) => (x > 100 ? [255, 255, 255] : [200, 200, 200])]) {
    dot = shows;
    expect(await taken()).toEqual({ say: WORDS.keepsMoving });
  }
  // A screen's own colours can shift a grey a little.
  dot = () => [209, 208, 210];
  expect(await taken()).toHaveProperty("picture");
});

it("says so when somebody went elsewhere, or Chrome says no", async () => {
  tabs.now = { active: false };
  expect(await taken()).toEqual({ say: WORDS.moved });
  tabs.now = null;
  expect(await taken()).toEqual({ say: WORDS.moved });
  expect(tabs.pictures).toBe(0);
  tabs.now = { active: true, windowId: 1, url: "https://stillpoint.example/members" };
  for (const after of [null, { active: false, windowId: 1, url: tabs.now.url }, { active: true, windowId: 1, url: "https://stillpoint.example/maya" }, { active: true, windowId: 2, url: tabs.now.url }]) {
    Object.assign(tabs, { after, pictures: 0 });
    expect(await taken()).toEqual({ say: WORDS.moved });
  }
  Object.assign(tabs, { after: undefined, fails: true });
  expect(await taken()).toEqual({ say: WORDS.failed });
  vi.mocked((globalThis as unknown as { chrome: { scripting: { executeScript: ReturnType<typeof vi.fn> } } }).chrome.scripting.executeScript).mockRejectedValue(new Error("Cannot access a chrome:// URL"));
  expect(await taken()).toEqual({ say: WORDS.notAllowed });
});

it("takes nothing when the covers never reached the screen", async () => {
  page.ready = false;
  expect(await taken()).toEqual({ say: WORDS.keepsMoving });
  expect([tabs.pictures, page.uncovered]).toEqual([0, 3]);
});
