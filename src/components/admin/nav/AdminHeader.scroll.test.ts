// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The header stays at the top of the window. Next leaves the window where it is when the new page's
// top is still in it, which after a small scroll is behind the header.
let path = "/admin/crm";
vi.mock("next/navigation", () => ({ usePathname: () => path }));
const { AdminHeader } = await import("./AdminHeader");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const scrollTo = vi.fn();
const scrolled = (y: number) => Object.defineProperty(window, "scrollY", { configurable: true, value: y });
const show = (at: string) => {
  path = at;
  return act(async () => root.render(createElement(AdminHeader, { names: { launches: {}, workspaces: {} } })));
};
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  scrollTo.mockClear();
  window.scrollTo = scrollTo;
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("starts a page opened after a small scroll at its very top", async () => {
  scrolled(40);
  await show("/admin/crm");
  await show("/admin/work");
  expect(scrollTo.mock.calls).toEqual([[0, 0]]);
});

it("leaves the window alone further down, at the top, and when the page is only drawn again", async () => {
  scrolled(40);
  await show("/admin/crm");
  await show("/admin/crm");
  scrolled(400);
  await show("/admin/work");
  scrolled(0);
  await show("/admin/crm");
  expect(scrollTo).not.toHaveBeenCalled();
});
