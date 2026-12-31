// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Box, Route, Users } from "lucide-react";
import { PHONE_WORDS } from "@/lib/nav/phoneWords";
import { COMING_UP_WORDS } from "@/lib/onboarding/words";
import type { ComingUpItem } from "./ComingUp";

// The sidebar's Coming up row and its menu, placed by the real Radix. jsdom draws nothing, so the
// boxes it asks for are given: the window, the row in the sidebar, and the menu's own size.
let container: HTMLElement | null = null;
vi.mock("./AdminThemeRoot", () => ({ useThemePortalContainer: () => container }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin" }));
const { ComingUp } = await import("./ComingUp");
const { PhoneShell } = await import("./PhoneShell");

const items: ComingUpItem[] = [
  { key: "products", label: "Products", href: "/admin/products", icon: Box, why: "When your app is ready to connect" },
  { key: "journeys", label: "Journeys", href: "/admin/lifecycle", icon: Route, why: "Once a product is connected" },
  { key: "audience", label: "People", href: "/admin/crm", icon: Users, why: "When your first people sign up" },
];

const box = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, toJSON() {} }) as DOMRect;
const size = { value: 0, configurable: true };
let root: Root | null = null;

/** The menu opened from a row at `top` in a sidebar as wide as this window's, and where Radix put it. */
async function openAt(window_: { width: number; height: number }, top: number, phone = true) {
  const narrow = window_.width < 768;
  const sidebar = narrow && phone ? Math.min(320, Math.round(window_.width * 0.85)) : 256;
  const menu = { width: Math.min(392, window_.width - 16), height: 260 };
  const isMenu = (e: Element) => e.hasAttribute("data-radix-popper-content-wrapper") || e.getAttribute("role") === "menu";
  vi.stubGlobal("innerWidth", window_.width);
  vi.stubGlobal("innerHeight", window_.height);
  Object.defineProperty(document.documentElement, "clientWidth", { ...size, value: window_.width });
  Object.defineProperty(document.documentElement, "clientHeight", { ...size, value: window_.height });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (isMenu(this)) return box(0, 0, menu.width, menu.height);
    if (this.matches('[aria-haspopup="menu"]')) return box(8, top, sidebar - 17, 40);
    return this === document.documentElement || this === document.body ? box(0, 0, window_.width, window_.height) : box(0, 0, 0, 0);
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return isMenu(this) ? menu.width : 0; });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return isMenu(this) ? menu.height : 0; });
  window.matchMedia = (() => ({ matches: !narrow, addEventListener() {}, removeEventListener() {} })) as never;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container.appendChild(document.createElement("div")));
  const row = createElement(ComingUp, { items, collapsed: false, mod: "⌘", rowClassName: "row", onOpen: () => {} });
  await act(async () => root!.render(createElement(PhoneShell, { enabled: phone } as ComponentProps<typeof PhoneShell>, row)));
  await act(async () => void document.querySelector('[aria-haspopup="menu"]')!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 })));
  await vi.waitFor(() => expect(document.querySelector<HTMLElement>("[data-radix-popper-content-wrapper]")?.style.transform).toMatch(/translate\(\d/));
  const [, x, y] = document.querySelector<HTMLElement>("[data-radix-popper-content-wrapper]")!.style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/)!.map(Number);
  const shown = document.querySelector<HTMLElement>('[role="menu"]')!;
  return { side: shown.dataset.side, left: x!, right: x! + menu.width, top: y!, bottom: y! + menu.height, shown };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Coming up in the menu on a phone", () => {
  it.each([[390, 844], [320, 568], [430, 932]])("opens inside a screen %i wide, under its row", async (width, height) => {
    const at = await openAt({ width, height }, 120);
    expect(at.side).toBe("bottom");
    expect([at.left >= 8, at.right <= width - 8, at.top >= 160, at.bottom <= height - 8]).toEqual([true, true, true, true]);
  });

  it("opens above a row near the foot of the screen, and scrolls by itself where it is taller than the room", async () => {
    const at = await openAt({ width: 390, height: 664 }, 560);
    expect(at.side).toBe("top");
    expect([at.top >= 8, at.bottom <= 560]).toEqual([true, true]);
    for (const name of ["max-h-[var(--radix-dropdown-menu-content-available-height)]", "overflow-y-auto"]) expect(at.shown.className.split(" "), name).toContain(name);
  });

  it("says how to find every section without naming keys a phone hasn't got", async () => {
    const { shown } = await openAt({ width: 390, height: 844 }, 120);
    expect(shown.textContent).toContain(`${PHONE_WORDS.search} ${COMING_UP_WORDS.foot}`);
    expect(shown.querySelector("kbd")).toBeNull();
  });
});

describe("Coming up as before", () => {
  it.each([["on a wider window", { width: 1280, height: 900 }, true], ["with the phone layout off", { width: 1280, height: 900 }, false]] as const)("beside its row, %s", async (_when, window_, phone) => {
    const { side, left, shown } = await openAt(window_, 420, phone);
    expect([side, left]).toEqual(["right", 255]);
    expect(shown.className).not.toContain("max-h-");
    expect(shown.querySelector("kbd")!.textContent).toBe("⌘K");
  });
});
