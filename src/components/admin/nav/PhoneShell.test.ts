// @vitest-environment jsdom
import { act, createElement, Fragment, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PHONE_WORDS } from "@/lib/nav/phoneWords";
import { PHONE_COVER } from "./PhoneShell";

// The admin shell on a phone (PHONE_LAYOUT_ENABLED), in a real DOM: the header, the sidebar, the
// page, Vizzy and How to as the layout puts them together. Off, or on a wider window, everything is
// as it was. On a phone each one opens over the page, and the page behind can't be reached.

vi.hoisted(() => {
  for (const name of ["NAV_V2", "NAV_V2_PHASE2", "NAV_V2_PHASE3", "THEME_SWITCH", "SETUP_GUIDE", "HELP_PAGES"]) process.env[`NEXT_PUBLIC_${name}_ENABLED`] = "true";
});

let path = "/admin/crm";
let goTo: (next: string) => void = () => {};
let pickBrand: (tenantId: string) => void = () => {};
let openDialog: () => void = () => {};
let shell: Record<string, unknown> | null = null;
/** VIZZY_PANEL_SIZES_ENABLED, and the size this browser keeps. */
let sizes = true;
let mode: "side" | "split" | "full" = "side";
const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => router }));
vi.mock("next/link", () => ({
  default: ({ href, children, onClick, ...rest }: { href: string; children: ReactNode; onClick?: (e: unknown) => void }) =>
    createElement("a", { href, ...rest, onClick: (e: { preventDefault(): void }) => (onClick?.(e), e.preventDefault()) }, children),
}));
vi.mock("./ShellProvider", () => ({ useShell: () => shell }));
vi.mock("../chat/MessageThread", () => ({
  MessageThread: () =>
    createElement(
      "div",
      null,
      createElement("a", { href: "/admin/crm?view=engaged", id: "answer-link", onClick: (e: { preventDefault(): void }) => e.preventDefault() }, "See them"),
      createElement("a", { href: "https://example.com", target: "_blank", id: "source-link", onClick: (e: { preventDefault(): void }) => e.preventDefault() }, "Source"),
    ),
}));
vi.mock("@/components/help/loaders", () => ({
  HELP_LOADERS: { "": async () => ({ default: () => createElement("div", null, createElement("a", { href: "/help/your-brand", id: "help-link" }, "Your brand"), createElement("a", { href: "#further", id: "further-link" }, "Further down"), createElement("a", { href: "/admin/crm?tab=lists", id: "app-link", onClick: (e: { preventDefault(): void }) => e.preventDefault() }, "People")) }) },
}));

const { AdminThemeRoot } = await import("./AdminThemeRoot");
const { AdminHeader } = await import("./AdminHeader");
const { SidebarV2 } = await import("./SidebarV2");
const { ShellPageColumn } = await import("./ShellPageColumn");
const { VizzyPanel } = await import("./VizzyPanel");
const { HowToDrawer } = await import("@/components/help/HowToDrawer");
const { openHowTo } = await import("@/components/help/openHowTo");

// jsdom has no window sizes: a fake one that tells its listeners.
let width = 390;
const listeners = new Set<() => void>();
const resize = async (to: number) => {
  width = to;
  await act(async () => listeners.forEach((hear) => hear()));
};

function Shell({ wrap }: { wrap: (children: ReactNode) => ReactElement }) {
  const [vizzyOpen, setVizzyOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [tenantId, setTenant] = useState("ten_acme");
  const [at, setAt] = useState(path);
  path = at;
  goTo = setAt;
  pickBrand = setTenant;
  openDialog = () => setDialog(true);
  shell = {
    vizzyOpen,
    setVizzyOpen,
    toggleVizzy: () => (path !== "/admin" ? setVizzyOpen((o) => !o) : document.querySelector<HTMLElement>("#home-chat")?.focus()),
    paletteOpen,
    setPaletteOpen,
    page: "People",
    ask: vi.fn(),
    chat: { exchange: [{ id: "1" }], isThinking: false, currentThought: null, toolStatus: null, isLoading: false, mode: "thinking", setMode: vi.fn(), sendMessage: vi.fn() },
    vizzySizes: sizes,
    vizzySize: { mode, width: 380 },
    setVizzySize: vi.fn(),
  };
  return wrap(
    createElement(
      Fragment,
      null,
      createElement(SidebarV2, {
        brands: ["Acme", "Bolt"].map((name) => ({ tenantId: `ten_${name.toLowerCase()}`, name, active: tenantId === `ten_${name.toLowerCase()}` })),
        canAddBrand: true,
        launches: [{ id: "beta", name: "Beta" }],
        archivedLaunches: [],
        ctx: { tenantId, region: "us", role: "admin" },
        email: "mia@example.com",
        people: true,
        ideas: true,
        work: true,
      }),
      createElement(
        ShellPageColumn,
        null,
        createElement(AdminHeader, { names: { launches: { beta: "Beta" }, workspaces: {} }, people: true, ideas: true }),
        createElement(
          "main",
          null,
          createElement("input", { id: "page-box" }),
          createElement("textarea", { id: "home-chat" }),
          // As the canvases have: a button of their own, which goes while Vizzy is open.
          vizzyOpen ? null : createElement("button", { id: "own-vizzy", onClick: () => setVizzyOpen(true) }, "Ask Vizzy"),
          dialog ? createElement("div", { role: "dialog", className: "fixed inset-0 z-50" }, createElement("button", { id: "dialog-save" }, "Save")) : null,
        ),
      ),
      createElement(VizzyPanel),
      createElement(HowToDrawer),
    ),
  );
}

let root: Root | null = null;
let host: HTMLDivElement;
async function render(phone = true) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(Shell, { wrap: (children) => createElement(AdminThemeRoot, { initial: "system", phone } as ComponentProps<typeof AdminThemeRoot>, children) })));
}

const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
/** A press moves the focus to a button before it clicks, but not in Safari, where it goes nowhere. */
let safari = false;
const pressOn = async (el: HTMLElement | null | undefined, init: MouseEventInit = {}) => {
  expect(el).toBeTruthy();
  if (safari) (document.activeElement as HTMLElement | null)?.blur();
  else el!.closest("button")?.focus();
  await act(async () => void el!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
};
const press = async (selector: string, init: MouseEventInit = {}) => {
  expect(find(selector), selector).not.toBeNull();
  await pressOn(find(selector), init);
};
const key = async (init: KeyboardEventInit, on: EventTarget = window) => act(async () => void on.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));
const go = async (to: string) => act(async () => goTo(to));
const menu = () => find("#yg-menu")!;
const has = (el: Element | null, name: string) => el!.className.split(/\s+/).includes(name);
const menuShown = () => !has(menu(), "max-md:invisible");
const column = () => find("header")!.parentElement!;
const behind = () => column().hasAttribute("inert");
const held = () => document.documentElement.style.overflow;
const vizzy = () => find('aside[aria-label="Ask Vizzy"]');
const howTo = () => find('aside[aria-label="How to"]');
const openMenu = () => press("[data-yg-menu-button]");
const inMenu = (words: string) => [...menu().querySelectorAll("button")].find((b) => b.textContent!.includes(words));
const headerHowTo = () => [...host.querySelectorAll<HTMLElement>("header button")].find((b) => b.textContent === "How to")!;

const focusIn = HTMLElement.prototype.focus;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  path = "/admin/crm";
  width = 390;
  sizes = true;
  mode = "side";
  safari = false;
  // As in a browser, and not in jsdom: what is covered or out of sight can't take the focus.
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    if (!this.closest("[inert]") && !(width < 768 && this.closest(".max-md\\:invisible"))) focusIn.call(this, options);
  };
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
  window.matchMedia = ((query: string) => {
    expect(query).toBe("(min-width: 768px)");
    return { get matches() { return width >= 768; }, addEventListener: (_: string, hear: () => void) => listeners.add(hear), removeEventListener: (_: string, hear: () => void) => listeners.delete(hear) };
  }) as never;
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as never;
  window.scrollTo = vi.fn() as never;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
  HTMLElement.prototype.focus = focusIn;
  expect(listeners.size).toBe(0);
  expect(held()).toBe("");
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the admin shell with the phone layout off", () => {
  it("has nothing of it, on a phone too, with Vizzy open or not", async () => {
    await render(false);
    const nothing = () => {
      for (const its of ["max-md:", "md:hidden", "data-phone", "data-yg-menu", "data-yg-vizzy-button", "data-yg-vizzy-close", 'id="yg-menu"']) expect(host.innerHTML, its).not.toContain(its);
    };
    nothing();
    await press('nav[aria-label="Main"] button[aria-pressed]');
    nothing();
    // Beside the page, as before: the chat box has the focus and the page can still be used.
    expect(document.activeElement).toBe(find("[data-vizzy-input]"));
    expect(behind()).toBe(false);
    await go("/admin/launches");
    expect(Boolean(vizzy())).toBe(true);
  });
});

describe("the menu on a phone", () => {
  it("waits out of sight, and opens over the page with the focus on Close menu", async () => {
    await render();
    expect(menuShown()).toBe(false);
    expect(find("[data-yg-menu-button]")!.getAttribute("aria-label")).toBe(PHONE_WORDS.menu);
    expect(find("[data-yg-menu-button]")!.getAttribute("aria-expanded")).toBe("false");
    expect(find("[data-yg-menu-button]")!.getAttribute("aria-controls")).toBe(menu().id);
    expect([behind(), held()]).toEqual([false, ""]);
    await openMenu();
    expect(menuShown()).toBe(true);
    expect(find("[data-yg-menu-button]")!.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(PHONE_WORDS.closeMenu);
    // The page behind holds still and can't be pressed or tabbed to.
    expect([behind(), held()]).toEqual([true, "hidden"]);
  });

  it("closes with its button, a press beside it or Escape, and the focus goes back to the menu button", async () => {
    await render();
    const ways = [
      () => press("[data-yg-menu-close]"),
      () => press("[data-yg-menu-beside]"),
      () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }))),
    ];
    for (const close of ways) {
      await openMenu();
      expect(menuShown()).toBe(true);
      await close();
      expect(menuShown()).toBe(false);
      expect(find("[data-yg-menu-beside]")).toBeNull();
      expect([behind(), held()]).toEqual([false, ""]);
      expect(document.activeElement).toBe(find("[data-yg-menu-button]"));
    }
  });

  it("leaves Escape to a list that is open inside it, and takes the next one", async () => {
    await render();
    await openMenu();
    const key = (name: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
    await press('#yg-menu [aria-haspopup="listbox"]');
    expect(find('#yg-menu [role="listbox"]')).not.toBeNull();
    await key("Escape");
    expect(find('#yg-menu [role="listbox"]')).toBeNull();
    expect(menuShown()).toBe(true);
    await key("Enter");
    expect(menuShown()).toBe(true);
    // In a browser the list is gone before the key gets as far as the window: the menu has to have asked first.
    await press('#yg-menu [aria-haspopup="listbox"]');
    const goneAtOnce = () => find('#yg-menu [aria-haspopup="listbox"]')!.setAttribute("aria-expanded", "false");
    document.addEventListener("keydown", goneAtOnce, { once: true });
    await key("Escape");
    expect(menuShown()).toBe(true);
    await key("Escape");
    expect(menuShown()).toBe(false);
  });

  it("closes when you follow a link, also to the page you are on, and stays for a link in a new tab", async () => {
    await render();
    await openMenu();
    await press('#yg-menu a[href="/admin/crm"]');
    expect(menuShown()).toBe(false);
    await openMenu();
    await press('#yg-menu a[href="/admin/launches"]', { metaKey: true });
    expect(menuShown()).toBe(true);
    await press('#yg-menu a[href="/admin/launches"]', { ctrlKey: true });
    expect(menuShown()).toBe(true);
    // However you got to another page (Open early, a brand), it is in view.
    await go("/admin/launches");
    expect(menuShown()).toBe(false);
    expect(behind()).toBe(false);
  });

  it("gives way to search, to Help and to Vizzy", async () => {
    await render();
    await openMenu();
    await pressOn(inMenu("Search or jump to"));
    expect(shell!.paletteOpen).toBe(true);
    expect(menuShown()).toBe(false);
    await act(async () => (shell!.setPaletteOpen as (open: boolean) => void)(false));

    // Opened with its keys, search takes over too: what you pick in it is then in view.
    await openMenu();
    await act(async () => (shell!.setPaletteOpen as (open: boolean) => void)(true));
    expect(menuShown()).toBe(false);

    await openMenu();
    await press('#yg-menu a[href="/help"]');
    expect(menuShown()).toBe(false);
    expect(Boolean(howTo())).toBe(true);
    expect(behind()).toBe(true);
    await press('[aria-label="Close How to"]');
    expect(behind()).toBe(false);

    await openMenu();
    await press('#yg-menu button[aria-pressed]');
    expect(menuShown()).toBe(false);
    expect(Boolean(vizzy())).toBe(true);
    expect([behind(), held()]).toEqual([true, "hidden"]);
  });

  it("on Home, Ask Vizzy goes to the chat on the page once it can be used again, however long that takes", async () => {
    path = "/admin";
    await render();
    // Vizzy is the page itself here, so the header has no button for it.
    expect(find("[data-yg-vizzy-button]")).toBeNull();
    await openMenu();
    // With no timers: one that guesses when the page is back can be too early in a browser.
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await press('#yg-menu button[aria-pressed]');
    vi.useRealTimers();
    expect(menuShown()).toBe(false);
    expect(behind()).toBe(false);
    expect(document.activeElement).toBe(find("#home-chat"));
    // Asked for once, not each time the page comes back.
    find<HTMLElement>("#page-box")!.focus();
    await openMenu();
    await press("[data-yg-menu-close]");
    expect(document.activeElement).toBe(find("[data-yg-menu-button]"));
    // Vizzy's keys do the same. Anywhere else the shell opens Vizzy by itself.
    for (const at of [{ metaKey: true }, { ctrlKey: true }]) {
      await openMenu();
      await key({ key: "j", ...at });
      expect(menuShown()).toBe(false);
      expect(document.activeElement).toBe(find("#home-chat"));
    }
    await openMenu();
    await key({ key: "j" });
    expect(menuShown()).toBe(true);
    // Anywhere else its keys are the shell's own, and the menu leaves them to it: asked twice, Vizzy would open and close.
    await press("[data-yg-menu-close]");
    await go("/admin/crm");
    await openMenu();
    await key({ key: "j", metaKey: true });
    expect(Boolean(vizzy())).toBe(false);
  });

  it("opens in full though the sidebar was folded to icons on a wider window, where it stays folded", async () => {
    await resize(1280);
    await render();
    await press('[aria-label="Collapse sidebar"]');
    expect(menu().textContent).not.toContain("Insights");
    await resize(390);
    await openMenu();
    expect(menu().textContent).toContain("Insights");
    // Folding is for beside the page.
    expect(has(find('[aria-label="Collapse sidebar"]'), "max-md:hidden")).toBe(true);
    await press("[data-yg-menu-close]");
    await resize(1280);
    expect(menu().textContent).not.toContain("Insights");
    await press('[aria-label="Expand sidebar"]');
    expect(menu().textContent).toContain("Insights");
  });

  it("scrolls as one under its top row on a short screen, from the top each time, and its list of brands by itself", async () => {
    await render();
    await openMenu();
    for (const name of ["max-md:overflow-y-auto", "max-md:overscroll-contain"]) expect(has(menu(), name), name).toBe(true);
    const sections = find('nav[aria-label="Main"]')!;
    // On a taller one only the sections do, so Settings and Sign out are in view as beside the page.
    for (const name of ["overflow-y-auto", "max-md:[@media(max-height:600px)]:flex-[1_0_auto]", "max-md:[@media(max-height:600px)]:overflow-visible"]) expect(has(sections, name), name).toBe(true);
    const top = find("[data-yg-menu-close]")!.parentElement!;
    for (const name of ["max-md:sticky", "max-md:top-0", "max-md:z-10", "max-md:bg-shell-side"]) expect(has(top, name), name).toBe(true);
    menu().scrollTop = 200;
    await press("[data-yg-menu-close]");
    await openMenu();
    expect(menu().scrollTop).toBe(0);
    await press('#yg-menu [aria-haspopup="listbox"]');
    const brands = find('#yg-menu [role="listbox"]')!;
    for (const name of ["max-h-[calc(100dvh-4.5rem)]", "overflow-y-auto"]) expect(has(brands, name), name).toBe(true);
  });

  it("closes when another brand is picked, and for Add Brand from the page it opens too", async () => {
    path = "/admin";
    await render();
    await openMenu();
    await act(async () => pickBrand("ten_bolt"));
    expect(menuShown()).toBe(false);
    expect([behind(), held()]).toEqual([false, ""]);

    await go("/admin/brands/new");
    await openMenu();
    await press('#yg-menu [aria-haspopup="listbox"]');
    await pressOn(inMenu("Add Brand"));
    expect(router.push).toHaveBeenCalledWith("/admin/brands/new");
    expect(menuShown()).toBe(false);
  });

  it("is gone when the window widens, and nothing stays held", async () => {
    await render();
    await openMenu();
    await resize(844);
    expect(menuShown()).toBe(false);
    expect([behind(), held()]).toEqual([false, ""]);
    await resize(390);
    expect(menuShown()).toBe(false);
  });

  it("holds the theme switch, which leaves the header", async () => {
    await render();
    const themeRow = (el: Element) => el.querySelector('[aria-label="Theme"]')!.parentElement!;
    expect(themeRow(find("header")!).className).toContain("max-md:hidden");
    expect(themeRow(menu()).className).toContain("md:hidden");
    expect(themeRow(menu()).textContent).toBe(PHONE_WORDS.theme);
  });
});

describe("the header on a phone", () => {
  it("keeps the last two crumbs, How to by name for a screen reader, and a button for Vizzy", async () => {
    path = "/admin/launches/beta/emails/broadcasts";
    await render();
    const crumbs = [...host.querySelectorAll('nav[aria-label="Breadcrumb"] li')];
    const shown = crumbs.filter((li) => !li.className.includes("max-md:hidden")).map((li) => li.textContent);
    expect(crumbs.length).toBeGreaterThan(2);
    expect(shown).toEqual(crumbs.slice(-2).map((li) => li.textContent));
    // Nothing points back at a crumb that isn't there.
    expect(crumbs.at(-2)!.querySelector("svg")!.getAttribute("class")).toContain("max-md:hidden");
    expect(crumbs.at(-1)!.querySelector("svg")!.getAttribute("class")).not.toContain("max-md:hidden");
    const how = [...host.querySelectorAll("header button")].find((b) => b.textContent === "How to")!;
    expect(how.querySelector("span")!.className).toBe("max-md:sr-only");
    await press("[data-yg-vizzy-button]");
    expect(Boolean(vizzy())).toBe(true);
  });
});

describe("Vizzy on a phone", () => {
  const open = () => press("[data-yg-vizzy-button]");

  it("opens over the page with no sizes, and the focus on Close so the keyboard stays down", async () => {
    await render();
    await open();
    expect(vizzy()!.className).toContain("max-md:fixed max-md:inset-0");
    expect(find("[data-yg-vizzy-edge]")).toBeNull();
    expect(find("[data-yg-vizzy-size]")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close Vizzy");
    expect([behind(), held()]).toEqual([true, "hidden"]);
    await press('[aria-label="Close Vizzy"]');
    expect(Boolean(vizzy())).toBe(false);
    expect([behind(), held()]).toEqual([false, ""]);
    expect(document.activeElement).toBe(find("[data-yg-vizzy-button]"));
  });

  it("covers it the same way when this browser keeps split screen or full screen for a wider window", async () => {
    for (mode of ["split", "full"] as const) {
      await render();
      await open();
      expect(vizzy()!.getAttribute("data-yg-vizzy-mode")).toBe("side");
      await press("[data-yg-vizzy-close]");
      expect([behind(), held(), has(column(), "hidden")]).toEqual([false, "", false]);
      await act(async () => root!.unmount());
      host.remove();
    }
    await render();
  });

  it("closes when you follow a link in an answer or go to another page, and stays for a source", async () => {
    await render();
    await open();
    await press("#source-link");
    expect(Boolean(vizzy())).toBe(true);
    await press("#answer-link");
    expect(Boolean(vizzy())).toBe(false);
    await open();
    await go("/admin/launches");
    expect(Boolean(vizzy())).toBe(false);
    expect(behind()).toBe(false);
  });

  const box = () => find<HTMLTextAreaElement>("[data-vizzy-input]")!;
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("keeps what you typed when you turn the phone, and is beside the page while it is on its side", async () => {
    await render();
    await open();
    await type("Who hasn't shared");
    await resize(844);
    expect(box().value).toBe("Who hasn't shared");
    expect([behind(), held()]).toEqual([false, ""]);
    expect(find("[data-yg-vizzy-size]")).not.toBeNull();
    await resize(390);
    expect(box().value).toBe("Who hasn't shared");
    expect([behind(), held()]).toEqual([true, "hidden"]);
  });

  it("keeps what you typed when you close it to see the page, until it is sent", async () => {
    await render();
    await open();
    await type("Who hasn't shared");
    await press('[aria-label="Close Vizzy"]');
    await go("/admin/launches");
    await open();
    expect(box().value).toBe("Who hasn't shared");
    await press('[title="Send"]');
    await press('[aria-label="Close Vizzy"]');
    await open();
    expect(box().value).toBe("");
  });

  it("is closed for good when you go back to Home, and doesn't come up over the next page", async () => {
    await render();
    await open();
    await go("/admin");
    expect(Boolean(vizzy())).toBe(false);
    expect(shell!.vizzyOpen).toBe(false);
  });
});

describe("How to on a phone", () => {
  it("opens over the page; a link into the app closes it, another help page doesn't", async () => {
    await render();
    await act(async () => void openHowTo("/help"));
    expect(howTo()!.className).toContain("max-md:fixed max-md:inset-0");
    expect([behind(), held()]).toEqual([true, "hidden"]);
    await press("#app-link");
    expect(Boolean(howTo())).toBe(false);
    await act(async () => void openHowTo("/help"));
    await press("#further-link");
    expect(Boolean(howTo())).toBe(true);
    await press("#help-link");
    expect(Boolean(howTo())).toBe(true);
    await go("/admin/launches");
    expect(Boolean(howTo())).toBe(false);
    expect([behind(), held()]).toEqual([false, ""]);
  });

  it("on Home stays when the window narrows, though Vizzy is open for the other pages", async () => {
    width = 1280;
    await render();
    await press('nav[aria-label="Main"] button[aria-pressed]');
    await go("/admin");
    expect([shell!.vizzyOpen, Boolean(vizzy())]).toEqual([true, false]);
    await act(async () => void openHowTo("/help"));
    await resize(390);
    expect(Boolean(howTo())).toBe(true);
    // Over the page now, it has the focus.
    expect(document.activeElement).toBe(find('[aria-label="Close How to"]'));
  });
});

describe("what a phone shows, which its classes decide", () => {
  // jsdom draws nothing, so these are the classes the walk in a real browser was right with.
  const layer = (el: HTMLElement) => Number(/(?:^|\s)(?:max-md:)?z-(\d+)/.exec(el.className)![1]);

  it("the shell says it is a phone's, for the header to stay and text boxes not to zoom", async () => {
    await render();
    expect(find(".yg-shell")!.hasAttribute("data-phone")).toBe(true);
  });

  it("Vizzy and How to cover the page and its header, and aren't printed; the menu covers all but a strip, dimmed", async () => {
    expect(PHONE_COVER).toBe("max-md:fixed max-md:inset-0 max-md:z-30 max-md:h-auto max-md:w-auto max-md:border-l-0 print:hidden");
    await render();
    await press("[data-yg-vizzy-button]");
    expect(vizzy()!.className).toContain(` ${PHONE_COVER}`);
    await press("[data-yg-vizzy-close]");
    await pressOn(headerHowTo());
    expect(howTo()!.className).toContain(` ${PHONE_COVER}`);
    expect(has(find('[aria-label="Close How to"]'), "max-md:h-10") && has(find('[aria-label="Close How to"]'), "max-md:w-10")).toBe(true);
    await press('[aria-label="Close How to"]');
    await openMenu();
    expect(menu().className).toContain("max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:h-auto max-md:w-[min(20rem,85vw)]");
    const beside = find("[data-yg-menu-beside]")!;
    expect(beside.className).toBe("fixed inset-0 z-40 bg-black/40 md:hidden");
    // On the same layer the later one is on top: the menu over what dims the page.
    expect(beside.compareDocumentPosition(menu()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(layer(find("header")!)).toBeLessThan(Number(/max-md:z-(\d+)/.exec(PHONE_COVER)![1]));
  });

  it("a dialog in the page never stays on top of what covers it, where it would look alive and not be", async () => {
    width = 844;
    await render();
    await press('nav[aria-label="Main"] button[aria-pressed]');
    await act(async () => openDialog());
    expect(has(column(), "isolate")).toBe(false);
    await resize(390);
    expect(find("#dialog-save")!.closest("[inert]")).toBe(column());
    expect(has(column(), "isolate")).toBe(true);
    await press("[data-yg-vizzy-close]");
    expect(has(column(), "isolate")).toBe(false);
    expect(find("#dialog-save")!.closest("[inert]")).toBeNull();
  });

  it("all of it works with Vizzy's panel sizes off", async () => {
    sizes = false;
    await render();
    expect(find("[data-yg-page-column]")).toBeNull();
    for (const [open, close] of [["[data-yg-menu-button]", "[data-yg-menu-close]"], ["[data-yg-vizzy-button]", "[data-yg-vizzy-close]"]] as const) {
      await press(open);
      expect([behind(), held(), has(column(), "isolate")]).toEqual([true, "hidden", true]);
      await press(close);
      expect([behind(), held(), has(column(), "isolate")]).toEqual([false, "", false]);
      expect(document.activeElement).toBe(find(open));
    }
  });
});

describe("one thing over the page at a time", () => {
  const keys = () => act(async () => (shell!.toggleVizzy as () => void)());

  it("Vizzy opened with its keys takes over from the menu and from How to, and closing it brings the page back", async () => {
    await render();
    await openMenu();
    await keys();
    expect(menuShown()).toBe(false);
    expect(Boolean(vizzy())).toBe(true);
    expect([behind(), held()]).toEqual([true, "hidden"]);
    await press("[data-yg-vizzy-close]");
    expect([behind(), held()]).toEqual([false, ""]);
    expect(document.activeElement).toBe(find("[data-yg-menu-button]"));

    await act(async () => void openHowTo("/help"));
    await keys();
    expect(Boolean(howTo())).toBe(false);
    expect(Boolean(vizzy())).toBe(true);
    expect(behind()).toBe(true);
    await press("[data-yg-vizzy-close]");
    expect([behind(), held()]).toEqual([false, ""]);
  });
});

describe.each(["Chrome", "Safari"])("where the focus goes when the page is back, in %s", (browser) => {
  beforeEach(() => {
    safari = browser === "Safari";
  });
  const at = () => document.activeElement;

  it("is what was pressed to open it, whether a press gives a button the focus or not", async () => {
    await render();
    await openMenu();
    expect(at()).toBe(find("[data-yg-menu-close]"));
    await press("[data-yg-menu-close]");
    expect(at()).toBe(find("[data-yg-menu-button]"));
    await press("[data-yg-vizzy-button]");
    expect(at()).toBe(find("[data-yg-vizzy-close]"));
    await press("[data-yg-vizzy-close]");
    expect(at()).toBe(find("[data-yg-vizzy-button]"));
    // A thumb lands on the icon in it.
    await press("[data-yg-menu-button] svg");
    await press("[data-yg-menu-close] svg");
    expect(at()).toBe(find("[data-yg-menu-button]"));
    await press("[data-yg-vizzy-button] svg");
    await press("[data-yg-vizzy-close] svg");
    expect(at()).toBe(find("[data-yg-vizzy-button]"));
    await pressOn(headerHowTo());
    expect(at()).toBe(find('[aria-label="Close How to"]'));
    await press('[aria-label="Close How to"]');
    expect(at()).toBe(headerHowTo());
  });

  it("is the menu's button for what was opened from the menu, which is gone", async () => {
    await render();
    for (const [open, close] of [['#yg-menu a[href="/help"]', '[aria-label="Close How to"]'], ["#yg-menu button[aria-pressed]", "[data-yg-vizzy-close]"]] as const) {
      await openMenu();
      await press(open);
      expect(menuShown()).toBe(false);
      expect(at()).toBe(find(close));
      await press(close);
      expect(at()).toBe(find("[data-yg-menu-button]"));
    }
  });

  it("is what opened the first, when Vizzy's keys took over from it", async () => {
    await render();
    await pressOn(headerHowTo());
    await key({ key: "j", metaKey: true }, document.activeElement!);
    await act(async () => (shell!.toggleVizzy as () => void)());
    expect(Boolean(howTo())).toBe(false);
    expect(at()).toBe(find("[data-yg-vizzy-close]"));
    await press("[data-yg-vizzy-close]");
    expect(at()).toBe(headerHowTo());
  });

  it("is the menu's button when what opened it has gone from the page", async () => {
    await render();
    await press("#own-vizzy");
    expect(find("#own-vizzy")).toBeNull();
    await press("[data-yg-vizzy-close]");
    expect(at()).toBe(find("[data-yg-menu-button]"));
  });

  it("is where you were typing when Vizzy was opened with its keys, and nowhere if you weren't", async () => {
    await render();
    const keys = async () => {
      await key({ key: "j", metaKey: true }, document.activeElement ?? document.body);
      await act(async () => (shell!.toggleVizzy as () => void)());
    };
    await press("[data-yg-vizzy-button]");
    await press("[data-yg-vizzy-close]");
    find("#page-box")!.focus();
    await keys();
    expect(at()).toBe(find("[data-yg-vizzy-close]"));
    await keys();
    expect(at()).toBe(find("#page-box"));
    find("#page-box")!.blur();
    await keys();
    await keys();
    expect(at()).toBe(document.body);
  });

  it("stays where something else took it", async () => {
    await render();
    await press("[data-yg-vizzy-button]");
    const elsewhere = host.appendChild(document.createElement("button"));
    elsewhere.focus();
    await go("/admin/launches");
    expect(Boolean(vizzy())).toBe(false);
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe("a wider window with the phone layout on", () => {
  beforeEach(() => {
    width = 1280;
  });

  it("has Vizzy and How to beside the page, as before", async () => {
    await render();
    await press('nav[aria-label="Main"] button[aria-pressed]');
    expect(document.activeElement).toBe(find("[data-vizzy-input]"));
    expect(find("[data-yg-vizzy-edge]")).not.toBeNull();
    expect(find("[data-yg-vizzy-size]")).not.toBeNull();
    await act(async () => void openHowTo("/help"));
    expect([behind(), held()]).toEqual([false, ""]);
    // Beside the page it doesn't take you from what you were typing.
    expect(document.activeElement).toBe(find("[data-vizzy-input]"));
    await press("#answer-link");
    await press("#app-link");
    await go("/admin/launches");
    expect(Boolean(vizzy())).toBe(true);
    expect(Boolean(howTo())).toBe(true);
    // In the other order too: there is room for both.
    await press('[aria-label="Close Vizzy"]');
    await press('nav[aria-label="Main"] button[aria-pressed]');
    expect(Boolean(vizzy())).toBe(true);
    expect(Boolean(howTo())).toBe(true);
  });
});
