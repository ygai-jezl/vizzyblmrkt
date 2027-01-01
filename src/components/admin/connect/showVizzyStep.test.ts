// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShowOptions } from "@/lib/productScreens/access";
import { KEEP_WORDS, SHOW_WORDS as W } from "@/lib/productScreens/words";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { SetupWizard } = await import("./SetupWizard");

const OPTIONS: ShowOptions = { brand: "Stillpoint", brandId: "ten_A", addon: null, links: false };
const SNIPPET = "Next: send your first event";
const close = vi.fn();
let root: Root;
const text = () => document.body.textContent ?? "";
const press = (label: string) => act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click());

/** Somebody connects a product, as far as the step that offers to learn it from its code. */
async function connect(show: ShowOptions | null) {
  await act(async () => root.render(createElement(SetupWizard, { open: true, kind: "custom", show, onClose: close, onCreated: () => {} })));
  const name = document.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Stillpoint");
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Create");
  await act(async () => document.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
  await press("Next");
}

beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string) => (url.endsWith("/upload") ? Response.json({ asset: { id: "a1" } }) : Response.json({ connection: { id: "con_1", keyId: "ygk_1" }, secret: "made-up" })));
  Object.assign(URL, { createObjectURL: () => "blob:1", revokeObjectURL: () => {} });
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("isn't there for a brand that may not show its product", async () => {
  await connect(null);
  await press("Skip — show the install snippet");
  expect([text().includes(W.recommended), text().includes(SNIPPET)]).toEqual([false, true]);
});

it("comes before the snippet, and can be skipped", async () => {
  await connect(OPTIONS);
  await press(W.skip);
  expect([text().includes(W.recommended), text().includes(W.why), text().includes(SNIPPET)]).toEqual([true, true, false]);
  await press(W.skip);
  expect(text()).toContain(SNIPPET);
});

it("asks before it closes on pictures nobody kept, and goes on once they are", async () => {
  await connect(OPTIONS);
  await press(W.skip);
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [new File(["1"], "Week.png", { type: "image/png" })] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  const ask = vi.fn(() => false);
  vi.stubGlobal("confirm", ask);
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await press(W.skip);
  expect([ask.mock.calls, close.mock.calls.length, text().includes(W.recommended)]).toEqual([[[W.leave(1)], [W.leave(1)]], 0, true]);
  await press(KEEP_WORDS.keep(1, 0));
  await press(W.next);
  expect([ask.mock.calls.length, text().includes(SNIPPET)]).toEqual([2, true]);
});
