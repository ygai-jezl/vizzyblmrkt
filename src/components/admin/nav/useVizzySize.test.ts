// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVizzySize } from "./useVizzySize";
import { DEFAULT_SIZE, SIZE_KEY, type VizzySize } from "./vizzyPanelSize";

// The shell's hold on the Ask Vizzy panel's size (VIZZY_PANEL_SIZES_ENABLED): this browser's size
// after the first paint, kept when it changes, split screen after a page change from full screen,
// and nothing read or written while the switch is off.

let seen: { size: VizzySize; set: (next: VizzySize) => void } | null = null;

function Probe({ enabled, pathname }: { enabled: boolean; pathname: string }) {
  const [size, set] = useVizzySize(enabled, pathname);
  seen = { size, set };
  return null;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function render(enabled: boolean, pathname: string) {
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(createElement(Probe, { enabled, pathname })));
}

describe("the shell's Vizzy panel size", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
  });

  afterEach(async () => {
    await act(async () => root?.unmount());
    host?.remove();
    root = null;
    host = null;
    seen = null;
    vi.restoreAllMocks();
  });

  it("opens at this browser's size once mounted", async () => {
    window.localStorage.setItem(SIZE_KEY, JSON.stringify({ mode: "split", width: 600 }));
    await render(true, "/admin/work");
    expect(seen!.size).toEqual({ mode: "split", width: 600 });
  });

  it("keeps a change on this browser, with full screen kept as split screen", async () => {
    await render(true, "/admin/work");
    await act(async () => seen!.set({ mode: "side", width: 520 }));
    expect(seen!.size).toEqual({ mode: "side", width: 520 });
    expect(JSON.parse(window.localStorage.getItem(SIZE_KEY)!)).toEqual({ mode: "side", width: 520 });
    await act(async () => seen!.set({ mode: "full", width: 520 }));
    expect(seen!.size.mode).toBe("full");
    expect(JSON.parse(window.localStorage.getItem(SIZE_KEY)!)).toEqual({ mode: "split", width: 520 });
  });

  it("gives split screen after a page change from full screen, and leaves the side panel and split screen alone", async () => {
    await render(true, "/admin/work");
    await act(async () => seen!.set({ mode: "full", width: 480 }));
    await render(true, "/admin/work");
    expect(seen!.size.mode).toBe("full");
    await render(true, "/admin/crm");
    expect(seen!.size).toEqual({ mode: "split", width: 480 });
    await render(true, "/admin/work");
    expect(seen!.size.mode).toBe("split");
    await act(async () => seen!.set({ mode: "side", width: 480 }));
    await render(true, "/admin/crm");
    expect(seen!.size.mode).toBe("side");
  });

  it("never reads or writes storage while the switch is off", async () => {
    window.localStorage.setItem(SIZE_KEY, JSON.stringify({ mode: "split", width: 600 }));
    const read = vi.spyOn(Storage.prototype, "getItem");
    const write = vi.spyOn(Storage.prototype, "setItem");
    await render(false, "/admin/work");
    expect(seen!.size).toEqual(DEFAULT_SIZE);
    await act(async () => seen!.set({ mode: "side", width: 500 }));
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});
