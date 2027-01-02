// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEEP_WORDS as W } from "@/lib/productScreens/words";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { KeepScreens } from "./KeepScreens";
import type { Taken } from "./taken";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Somebody at a made up yoga studio, with three pictures of its app to keep or bin. */
const forget = vi.fn(async (_key: string): Promise<string | null> => null);
const taken = (key: string, title: string, more: Partial<Taken> = {}): Taken => ({ key, brandId: "ten_A", title, src: `blob:${key}`, file: new Blob([key], { type: "image/png" }), density: 2, forget: () => forget(key), ...more });
const THREE = [taken("a", "Timetable / This week"), taken("b", "Bookings", { densityGuessed: true }), taken("c", "Takings", { note: "2 covered" })];

/** What was sent to Brand, and how it answers. */
let sent: Record<string, string>[];
let answer: (form: FormData) => Response;
const kept = vi.fn();
let root: Root;
/** Takes one more picture. */
let take: (picture: Taken) => void;

function Page({ pictures: first }: { pictures: readonly Taken[] }) {
  const [pictures, setPictures] = useState(first);
  take = (picture) => setPictures((now) => [...now, picture]);
  return createElement(KeepScreens, { pictures, onKept: kept, onGone: (key) => setPictures((now) => now.filter((p) => p.key !== key)) });
}

beforeEach(async () => {
  sent = [];
  answer = (form) => Response.json({ asset: { id: (form.get("file") as File).name } as BrandAsset });
  vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string>; body?: FormData }) => {
    if (!init.body) return url === "/waiting/d" ? new Response("d", { headers: { "content-type": "image/png" } }) : new Response(null, { status: 404 });
    expect([url, init.headers]).toEqual(["/api/admin/brand-kit/assets/upload", { "x-for-brand": "ten_A" }]);
    sent.push(Object.fromEntries([...init.body].map(([name, value]) => [name, value instanceof File ? `${value.name} (${value.type})` : value])));
    return answer(init.body);
  });
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main")!);
  await act(async () => root.render(createElement(Page, { pictures: THREE })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const box = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const tick = (label: string) => act(async () => box(label).click());
const main = () => [...document.querySelectorAll("button")].at(-1)!;
const press = () => act(async () => main().click());
const write = (label: string, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(label), text);
    box(label).dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("keeping or binning what was taken", () => {
  it("sends Brand the ones kept, with what was said of them, and nothing of the ones binned", async () => {
    expect(main().textContent).toBe("Keep all 3");
    await tick(W.one("Bookings"));
    await write(`${W.shows}: Takings`, " This month's takings ");
    await act(async () => [...document.querySelectorAll("label")].find((l) => l.textContent!.startsWith(W.madeUp))!.querySelector("input")!.click());
    expect(main().textContent).toBe("Keep 2 and bin 1");
    await press();

    const about = { category: "screenshot", private: "true", madeUp: "true", density: "2", densitySure: "true" };
    expect(sent).toEqual([
      { file: "Timetable This week (image/png)", shows: "", ...about },
      { file: "Takings (image/png)", shows: "This month's takings", ...about },
    ]);
    expect(kept.mock.calls.map(([asset]) => asset.id)).toEqual(["Timetable This week", "Takings"]);
    expect(forget.mock.calls.flat()).toEqual(["b", "a", "c"]);
    expect(document.querySelector('[role="status"]')!.textContent).toBe(W.kept(2));
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });

  it("says a screen's sharpness is a guess when it is one", async () => {
    await tick(W.one("Timetable / This week"));
    await tick(W.one("Takings"));
    await press();
    expect(sent).toMatchObject([{ density: "2" }]);
    expect(sent[0]).not.toHaveProperty("densitySure");
  });

  it("keeps hold of one Brand didn't take, says why, and takes it the next time", async () => {
    answer = (form) => ((form.get("file") as File).name === "Bookings" ? Response.json({ message: "You can store up to 100 screenshots." }, { status: 409 }) : Response.json({ asset: { id: "ok" } }));
    await press();
    expect([document.querySelectorAll("img").length, document.querySelector('[role="alert"]')!.textContent, main().textContent]).toEqual([1, "You can store up to 100 screenshots.", "Keep it"]);
    expect(forget.mock.calls.flat()).toEqual(["a", "c"]);
    answer = () => Response.json({ asset: { id: "ok" } });
    await press();
    expect([document.querySelectorAll("img").length, document.querySelector('[role="alert"]')]).toEqual([0, null]);
  });

  it("fetches one that waits on the server, and says so when it has gone", async () => {
    await act(async () => root.render(createElement(Page, { key: "links", pictures: [taken("d", "Home", { file: undefined, src: "/waiting/d" }), taken("e", "Prices", { file: undefined, src: "/waiting/e" })] })));
    await press();
    expect(sent.map(({ file }) => file)).toEqual(["Home (image/png)"]);
    expect([document.querySelectorAll("img").length, document.querySelector('[role="alert"]')!.textContent]).toEqual([1, W.cantOpen]);
  });

  it("keeps showing one that couldn't be binned, and says why", async () => {
    forget.mockImplementationOnce(async () => W.notBinned);
    await tick(W.one("Bookings"));
    await press();
    expect([document.querySelectorAll("img").length, document.querySelector('[role="alert"]')!.textContent, main().textContent]).toEqual([1, W.notBinned, "Bin it"]);
    await press();
    expect([document.querySelectorAll("img").length, forget.mock.calls.flat()]).toEqual([0, ["b", "a", "c", "b"]]);
  });

  it("says made up of the ones it was ticked for, and not of the next ones", async () => {
    const madeUp = () => [...document.querySelectorAll("label")].find((l) => l.textContent!.startsWith(W.madeUp))!.querySelector("input")!;
    answer = (form) => ((form.get("file") as File).name === "Bookings" ? new Response(null, { status: 500 }) : Response.json({ asset: { id: "ok" } }));
    await act(async () => madeUp().click());
    await press();
    // One of them is still here to keep.
    expect(madeUp().checked).toBe(true);
    answer = () => Response.json({ asset: { id: "ok" } });
    await press();
    expect(sent.map((form) => form.madeUp)).toEqual(Array(4).fill("true"));
    await act(async () => take(taken("f", "Members")));
    expect(madeUp().checked).toBe(false);
  });

  it("can bin them all, and stores nothing", async () => {
    for (const { title } of THREE) await tick(W.one(title));
    expect(main().textContent).toBe("Bin all 3");
    await press();
    expect([sent, forget.mock.calls.flat(), document.querySelector('[role="status"]')!.textContent]).toEqual([[], ["a", "b", "c"], ""]);
  });
});
