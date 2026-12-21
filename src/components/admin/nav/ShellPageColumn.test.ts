// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShellPageColumn } from "./ShellPageColumn";
import type { VizzySize } from "./vizzyPanelSize";

// The header and page beside the sidebar: hidden only while Vizzy is open in full screen
// (VIZZY_PANEL_SIZES_ENABLED), and still mounted then; the plain column it always was otherwise.

let shell: { vizzySizes: boolean; vizzyOpen: boolean; vizzySize: VizzySize } | null = null;
let path = "/admin/work";
vi.mock("./ShellProvider", () => ({ useShell: () => shell }));
vi.mock("next/navigation", () => ({ usePathname: () => path }));

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function column(): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(ShellPageColumn, null, createElement("main", { id: "page" }, createElement("input", { defaultValue: "half typed" })))));
  return host.firstElementChild as HTMLElement;
}

describe("the page column beside Vizzy", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    path = "/admin/work";
  });

  afterEach(async () => {
    await act(async () => root?.unmount());
    host?.remove();
    shell = null;
  });

  it("is the plain column outside the shell and with the switch off", async () => {
    for (const s of [null, { vizzySizes: false, vizzyOpen: true, vizzySize: { mode: "full", width: 380 } as VizzySize }]) {
      shell = s;
      const el = await column();
      expect(el.outerHTML.startsWith('<div class="flex min-w-0 flex-1 flex-col"><main')).toBe(true);
      await act(async () => root?.unmount());
      host?.remove();
    }
  });

  it("keeps what was typed and the page's scroll from shown to full screen and back", async () => {
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as never;
    const scrolled = (y: number) => {
      Object.defineProperty(window, "scrollY", { configurable: true, value: y });
      window.dispatchEvent(new Event("scroll"));
    };
    shell = { vizzySizes: true, vizzyOpen: true, vizzySize: { mode: "split", width: 380 } };
    const el = await column();
    const input = el.querySelector<HTMLInputElement>("#page input")!;
    input.value = "typed since";
    scrolled(640);
    const draw = () => act(async () => root!.render(createElement(ShellPageColumn, null, createElement("main", { id: "page" }, createElement("input", { defaultValue: "half typed" })))));
    shell = { ...shell, vizzySize: { mode: "full", width: 380 } };
    await draw();
    expect(el.className.split(" ")).toContain("hidden");
    // Hidden, the page leaves nothing to scroll: that isn't kept.
    scrolled(0);
    shell = { ...shell, vizzySize: { mode: "split", width: 380 } };
    await draw();
    expect(el.className.split(" ")).not.toContain("hidden");
    expect(el.querySelector("#page input")).toBe(input);
    expect(input.value).toBe("typed since");
    expect(scrollTo).toHaveBeenCalledWith(0, 640);
  });

  it("leaves a new page at its top after full screen", async () => {
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as never;
    Object.defineProperty(window, "scrollY", { configurable: true, value: 300 });
    shell = { vizzySizes: true, vizzyOpen: true, vizzySize: { mode: "full", width: 380 } };
    await column();
    path = "/admin/crm";
    shell = { ...shell, vizzySize: { mode: "split", width: 380 } };
    await act(async () => root!.render(createElement(ShellPageColumn, null, createElement("main", { id: "page" }))));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("hides while Vizzy is open in full screen, keeping the page mounted", async () => {
    shell = { vizzySizes: true, vizzyOpen: true, vizzySize: { mode: "full", width: 380 } };
    const el = await column();
    expect(el.className.split(" ")).toContain("hidden");
    expect(el.hasAttribute("data-yg-page-column")).toBe(true);
    expect(el.querySelector<HTMLInputElement>("#page input")?.value).toBe("half typed");
  });

  it("shows in the side panel and split screen, when Vizzy is closed, and on Home and the welcome", async () => {
    const cases: Array<[boolean, VizzySize["mode"], string]> = [
      [true, "side", "/admin/work"],
      [true, "split", "/admin/work"],
      [false, "full", "/admin/work"],
      [true, "full", "/admin"],
      [true, "full", "/admin/welcome"],
    ];
    for (const [open, mode, at] of cases) {
      shell = { vizzySizes: true, vizzyOpen: open, vizzySize: { mode, width: 380 } };
      path = at;
      const el = await column();
      expect(el.className.split(" "), `${open} ${mode} ${at}`).not.toContain("hidden");
      expect(el.hasAttribute("data-yg-page-column")).toBe(true);
      await act(async () => root?.unmount());
      host?.remove();
    }
  });
});
