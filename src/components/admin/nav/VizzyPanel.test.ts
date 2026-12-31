// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VIZZY_PANEL_WORDS as W } from "@/lib/nav/vizzyPanelWords";
import { VizzyPanel } from "./VizzyPanel";
import { DEFAULT_SIZE, type VizzySize } from "./vizzyPanelSize";

// The Ask Vizzy panel in a real DOM. Off: today's 380px panel. With VIZZY_PANEL_SIZES_ENABLED: the
// edge (drag, keys, double click), Split screen, Full screen, Side panel and Exit full screen, a
// narrow window going straight to full screen, and the roomy conversation in split screen and full
// screen. The room beside the sidebar is 1440 less the 256px sidebar: 1184px.

vi.mock("../chat/ChatPill", () => ({ ChatPill: () => createElement("textarea", { "data-vizzy-input": "" }) }));
vi.mock("../chat/MessageThread", () => ({ MessageThread: (p: { compact?: boolean }) => createElement("div", { "data-thread": p.compact ? "compact" : "roomy" }) }));

let shell: Record<string, unknown> | null = null;
let path = "/admin/work";
vi.mock("./ShellProvider", () => ({ useShell: () => shell }));
vi.mock("next/navigation", () => ({ usePathname: () => path }));

const setOpen = vi.fn();
let saved: VizzySize[] = [];

function Harness({ sizes, start }: { sizes: boolean; start: VizzySize }) {
  const [size, setSize] = useState(start);
  shell = {
    vizzyOpen: true,
    setVizzyOpen: setOpen,
    page: "Work",
    ask: vi.fn(),
    chat: { exchange: [{ id: "1" }], isThinking: false, currentThought: null, toolStatus: null, isLoading: false, mode: "ask", setMode: vi.fn(), sendMessage: vi.fn() },
    personInContext: false,
    personBrief: false,
    ideaWords: false,
    workVizzy: false,
    vizzySizes: sizes,
    vizzySize: size,
    setVizzySize: (next: VizzySize) => {
      saved.push(next);
      setSize(next);
    },
  };
  return createElement("div", { style: { display: "flex" } }, createElement("div", { "data-yg-page-column": "" }), createElement(VizzyPanel));
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function render(sizes: boolean, start: VizzySize = DEFAULT_SIZE) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(Harness, { sizes, start })));
  return host;
}

const panel = () => host!.querySelector<HTMLElement>("aside")!;
const edge = () => host!.querySelector<HTMLElement>("[data-yg-vizzy-edge]");
const sizeButton = (which: string) => host!.querySelector<HTMLButtonElement>(`[data-yg-vizzy-size="${which}"]`);
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
};
const key = async (el: HTMLElement, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
const pointer = async (target: EventTarget, type: string, clientX: number) =>
  act(async () => void target.dispatchEvent(new PointerEvent(type, { pointerId: 7, button: 0, clientX, bubbles: true })));

describe("the Ask Vizzy panel's sizes", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    path = "/admin/work";
    saved = [];
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    // The room is measured from the window's right edge.
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1440 });
    Element.prototype.scrollIntoView = vi.fn();
    // The page column starts at the sidebar's right; the panel ends at the window's right.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute("data-yg-page-column")) return { left: 256, right: 1060, width: 804, top: 0, bottom: 900, height: 900, x: 256, y: 0, toJSON: () => ({}) } as DOMRect;
      if (this.tagName === "ASIDE") {
        const split = this.getAttribute("data-yg-vizzy-mode") === "split" && !this.style.width;
        const w = split ? 592 : parseInt(this.style.width || this.style.getPropertyValue("--yg-vizzy-w") || "380", 10);
        // A panel wider than the room overflows past the window's right edge, as in a browser.
        const left = Math.max(256, 1440 - w);
        return { left, right: left + w, width: w, top: 0, bottom: 900, height: 900, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return { left: 0, right: 0, width: 0, top: 0, bottom: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
  });

  afterEach(async () => {
    await act(async () => root?.unmount());
    host?.remove();
    shell = null;
    vi.restoreAllMocks();
  });

  it("is today's panel with the switch off: 380px, no edge, only the close button", async () => {
    await render(false);
    expect(panel().className).toBe("sticky top-0 flex h-screen w-[380px] shrink-0 flex-col border-l border-shell-line bg-shell-side text-shell-ink");
    expect(panel().hasAttribute("style")).toBe(false);
    expect(panel().hasAttribute("data-yg-vizzy-mode")).toBe(false);
    expect(edge()).toBeNull();
    expect([...panel().querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Close Vizzy"]);
    expect(host!.querySelector("[data-thread]")?.getAttribute("data-thread")).toBe("compact");
  });

  it("brings the end of a conversation into view in its own box, never by moving the page behind it", async () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1234);
    await render(true);
    expect(host!.querySelector("[data-thread]")!.parentElement!.scrollTop).toBe(1234);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("opens as a side panel at the kept width, with the edge and Split screen", async () => {
    await render(true, { mode: "side", width: 512 });
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("side");
    expect(panel().style.getPropertyValue("--yg-vizzy-w")).toBe("512px");
    expect(edge()?.getAttribute("aria-label")).toBe(W.edge);
    expect(edge()?.getAttribute("title")).toBe(W.edgeHint);
    expect(edge()?.getAttribute("aria-valuemax")).toBe(String(1184 - 400));
    expect(sizeButton("split")?.getAttribute("aria-label")).toBe(W.split);
    expect(host!.querySelector("[data-thread]")?.getAttribute("data-thread")).toBe("compact");
  });

  it("goes to split screen, then full screen, back to split screen and to the side panel", async () => {
    await render(true);
    await click(sizeButton("split"));
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("split");
    expect(panel().className.split(" ")).toContain("flex-1");
    expect(sizeButton("full")?.textContent).toBe(W.full);
    expect(sizeButton("side")?.textContent).toBe(W.side);
    expect(host!.querySelector("[data-thread]")?.getAttribute("data-thread")).toBe("roomy");

    await click(sizeButton("full"));
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("full");
    expect(edge()).toBeNull();
    expect(panel().className.split(" ")).not.toContain("border-l");
    expect(sizeButton("exit")?.textContent).toBe(W.exitFull);

    await click(sizeButton("exit"));
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("split");
    await click(sizeButton("side"));
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("side");
    expect(saved.map((s) => s.mode)).toEqual(["split", "full", "split", "side"]);
    expect(saved.every((s) => s.width === 380)).toBe(true);
  });

  it("goes straight to full screen from Split screen on a narrow window", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    await render(true);
    await click(sizeButton("split"));
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("full");
  });

  it("widens and narrows from the keyboard, and Enter toggles split screen", async () => {
    await render(true);
    await key(edge()!, "ArrowLeft");
    expect(saved.at(-1)).toEqual({ mode: "side", width: 412 });
    await key(edge()!, "ArrowRight");
    expect(saved.at(-1)).toEqual({ mode: "side", width: 380 });
    await key(edge()!, "End");
    expect(saved.at(-1)).toEqual({ mode: "side", width: 784 });
    await key(edge()!, "Home");
    expect(saved.at(-1)).toEqual({ mode: "side", width: 320 });
    await key(edge()!, "Enter");
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("split");
    await key(edge()!, "Enter");
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("side");
  });

  it("toggles split screen on a double click of the edge, the clicks before it changing nothing", async () => {
    const doubleClick = async () => {
      for (let i = 0; i < 2; i++) {
        await pointer(edge()!, "pointerdown", 1060);
        await pointer(window, "pointerup", 1060);
      }
      await act(async () => void edge()!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    };
    await render(true, { mode: "side", width: 500 });
    await doubleClick();
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("split");
    await doubleClick();
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("side");
    expect(saved).toEqual([
      { mode: "split", width: 500 },
      { mode: "side", width: 500 },
    ]);
  });

  it("saves nothing for a click on the edge, or a wobble under 3px", async () => {
    await render(true, { mode: "split", width: 500 });
    await pointer(edge()!, "pointerdown", 848);
    await pointer(window, "pointermove", 850);
    await pointer(window, "pointerup", 850);
    expect(saved).toEqual([]);
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("split");
    expect(panel().style.width).toBe("");
  });

  it("opens a width kept from a bigger screen at the widest this window allows", async () => {
    await render(true, { mode: "side", width: 1900 });
    expect(panel().style.getPropertyValue("--yg-vizzy-w")).toBe(`${1184 - 400}px`);
  });

  it("keeps the focus on the size buttons as they change", async () => {
    await render(true);
    sizeButton("split")!.focus();
    await click(sizeButton("split"));
    expect(document.activeElement).toBe(sizeButton("full"));
    await click(sizeButton("full"));
    expect(document.activeElement).toBe(sizeButton("exit"));
  });

  it("keeps what was typed in the chat box through every size", async () => {
    await render(true);
    const box = host!.querySelector<HTMLTextAreaElement>("[data-vizzy-input]")!;
    box.value = "a question half written";
    for (const which of ["split", "full", "exit", "side"]) {
      await click(sizeButton(which));
      expect(host!.querySelector("[data-vizzy-input]")).toBe(box);
    }
    expect(box.value).toBe("a question half written");
  });

  it("moves the focus to Exit full screen when Enter on the edge gives full screen on a narrow window", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    await render(true);
    edge()!.focus();
    await key(edge()!, "Enter");
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("full");
    expect(document.activeElement).toBe(sizeButton("exit"));
  });

  it("keeps the width a drag lets go at, without saving on every move", async () => {
    await render(true);
    await pointer(edge()!, "pointerdown", 1060);
    await pointer(window, "pointermove", 1000);
    await pointer(window, "pointermove", 900);
    expect(panel().style.width).toBe("540px");
    expect(saved).toEqual([]);
    await pointer(window, "pointerup", 900);
    expect(saved).toEqual([{ mode: "side", width: 540 }]);
    expect(panel().style.width).toBe("");
    expect(panel().style.getPropertyValue("--yg-vizzy-w")).toBe("540px");
  });

  it("lets go into full screen once dragged past the widest side panel", async () => {
    await render(true);
    await pointer(edge()!, "pointerdown", 1060);
    await pointer(window, "pointermove", 300);
    expect(host!.querySelector("[data-yg-vizzy-let-go]")?.textContent).toBe(W.letGo);
    expect(panel().style.width).toBe("784px");
    await pointer(window, "pointerup", 300);
    expect(saved).toEqual([{ mode: "full", width: 380 }]);
    expect(panel().getAttribute("data-yg-vizzy-mode")).toBe("full");
    expect(host!.querySelector("[data-yg-vizzy-let-go]")).toBeNull();
  });

  it("puts the width back on Escape during a drag", async () => {
    await render(true);
    await pointer(edge()!, "pointerdown", 1060);
    await pointer(window, "pointermove", 900);
    expect(panel().style.width).toBe("540px");
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(panel().style.width).toBe("");
    await pointer(window, "pointerup", 900);
    expect(saved).toEqual([]);
    expect(panel().style.getPropertyValue("--yg-vizzy-w")).toBe("380px");
  });

  it("can be dragged out of split screen to a side panel width", async () => {
    await render(true, { mode: "split", width: 380 });
    expect(Math.round(panel().getBoundingClientRect().width)).toBe(592);
    await pointer(edge()!, "pointerdown", 848);
    await pointer(window, "pointermove", 1000);
    // flex: none, which jsdom writes out in full.
    expect(panel().style.flex).toBe("0 0 auto");
    await pointer(window, "pointerup", 1000);
    expect(saved).toEqual([{ mode: "side", width: 440 }]);
    expect(panel().style.flex).toBe("");
  });

  it("still never shows on Home", async () => {
    path = "/admin";
    await render(true, { mode: "full", width: 380 });
    expect(host!.querySelector("aside")).toBeNull();
  });
});
