// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SCREENSHOT_WORDS as W } from "@/lib/carousel/words";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { BrandAssetLibrary } from "./BrandAssetLibrary";

// What Brand › Screenshots sends when somebody adds one or changes who may see it.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ticked: BrandAsset = { id: "a1", tenantId: "ten_A", category: "screenshot", filename: "f.png", mimeType: "image/png", title: "people.png", byteSize: 2048, createdAt: "2026-12-01T00:00:00.000Z", private: true, inImages: true };

let root: Root;
const sent = vi.fn();
const page = (forCarousels: boolean) => act(async () => root.render(createElement(BrandAssetLibrary, { category: "screenshot", initialAssets: [ticked], forCarousels })));
const press = (name: string) => act(async () => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent!.trim() === name)!.click());

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = createRoot(document.getElementById("app")!);
  sent.mockReset();
  vi.stubGlobal("fetch", async (_url: string, { method, body }: RequestInit) => {
    sent(method, typeof body === "string" ? JSON.parse(body) : Object.fromEntries((body as FormData).entries()));
    return Response.json({ message: W.notPrivate }, { status: 409 });
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("asks for a new one to be kept private only where it says so, and passes on that it couldn't be", async () => {
  for (const forCarousels of [true, false]) {
    await page(forCarousels);
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "till.png", { type: "image/png" })] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(sent.mock.lastCall![1].private).toBe(forCarousels ? "true" : undefined);
    expect(document.body.textContent).toContain(W.notPrivate);
  }
});

it("lets a brand that may no longer make carousels keep one out of images again, and change nothing else", async () => {
  await page(false);
  await press("Asset actions");
  await press(W.edit);
  const tick = document.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  expect([tick.checked, document.querySelectorAll("form textarea").length]).toEqual([true, 0]);
  await press("Save");
  expect(sent).toHaveBeenLastCalledWith("PATCH", { title: "people.png" });
  expect(document.body.textContent).not.toContain(W.notSaved);
  await act(async () => tick.click());
  await press("Save");
  expect(sent).toHaveBeenLastCalledWith("PATCH", { title: "people.png", inImages: false });
  expect(document.body.textContent).toContain(W.notSaved);
});
