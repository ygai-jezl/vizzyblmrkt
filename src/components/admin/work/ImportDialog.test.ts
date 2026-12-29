// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Which brand an import's rows are for: asked whenever the organisation has more than one, sent as picked. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work" }));
const { ImportDialog } = await import("./ImportDialog");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LUMEN = { id: "ten_lumen", name: "Lumen Notes" };
let container: HTMLDivElement;
let root: Root;
let sent: Array<Record<string, unknown>>;
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ message: "Not now." }), { status: 400, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const brandBox = () => dialog().querySelector<HTMLSelectElement>("select");
const setTo = (box: HTMLSelectElement | HTMLTextAreaElement, value: string, event: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box) as object, "value")!.set!.call(box, value);
    box.dispatchEvent(new Event(event, { bubbles: true }));
  });
const preview = async () => {
  await setTo(dialog().querySelector("textarea")!, "Task\nFix the door", "input");
  await act(async () => [...dialog().querySelectorAll("button")].find((b) => b.textContent === "Preview")!.click());
  await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const show = (wholeBusiness: boolean) => act(async () => root.render(createElement(ImportDialog, { start: "paste", brands: [LUMEN], wholeBusiness, onClose: () => {} })));

describe("whose rows an import's are", () => {
  it("asks while only one brand is open of an organisation that has more, and sends what was picked", async () => {
    await show(true);
    expect([...brandBox()!.options].map((o) => o.textContent)).toEqual(["Lumen Notes", "Whole business"]);
    await preview();
    await setTo(brandBox()!, LUMEN.id, "change");
    await preview();
    expect(sent.map((b) => b.brandId)).toEqual([null, LUMEN.id]);
  });

  it("asks nothing in an organisation with one brand", async () => {
    await show(false);
    expect(brandBox()).toBeNull();
    await preview();
    expect(sent.map((b) => "brandId" in b)).toEqual([false]);
  });
});
