// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAskToStay } from "@/components/admin/saving/leaving";
import type { ComingUpItem } from "./ComingUp";

// What in the shell takes somebody to another page without a link asks first, when something on this
// one would be lost: a place in \u2318K, and a section under Coming up. The rest of it is links, which
// leaving.ts hears by itself. Switching brands and signing out have their own tests beside them.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const h = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }, shell: { paletteOpen: true, setPaletteOpen: vi.fn(), setVizzyOpen: vi.fn(), ask: vi.fn() } }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/workspace/ws_1/create/plan_1/release", useRouter: () => h.router }));
vi.mock("./ShellProvider", () => ({ useShell: () => h.shell }));
vi.mock("./AdminThemeRoot", () => ({ useThemePortalContainer: () => null }));
vi.mock("./ComingUp", () => ({ ComingUp: ({ items, onOpen }: { items: ComingUpItem[]; onOpen: (item: ComingUpItem) => void }) => createElement("button", { id: "coming-up", onClick: () => onOpen(items.find((i) => i.key === "audience")!) }) }));
const { CommandPalette } = await import("./CommandPalette");
const { SidebarV2 } = await import("./SidebarV2");

const Unsaved = () => (useAskToStay(true, "Leave without it?"), null);
const confirm = vi.fn();
let root: Root;
const show = (it: ReactElement) => act(async () => root.render(createElement("div", null, createElement(Unsaved), it)));
const press = (on: Element) => act(async () => void on.dispatchEvent(new MouseEvent("click", { bubbles: true })));

beforeEach(() => {
  confirm.mockReset().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);
  vi.stubGlobal("fetch", async () => Response.json({}));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("what takes somebody elsewhere without a link", () => {
  it("in \u2318K closes it, and goes only after a yes", async () => {
    await show(createElement(CommandPalette, { launches: [], archivedLaunches: [], workspaces: [] }));
    const settings = [...document.querySelectorAll("[cmdk-item]")].find((i) => i.textContent === "Settings")!;
    await press(settings);
    expect([h.router.push.mock.calls, h.shell.setPaletteOpen.mock.calls]).toEqual([[], [[false]]]);
    await press(settings);
    expect([h.router.push.mock.calls, confirm.mock.calls.length]).toEqual([[["/admin/account"]], 2]);
  });

  it("under Coming up goes only after a yes", async () => {
    const why = { content: "", products: "", journeys: "", audience: "", insights: "" };
    await show(createElement(SidebarV2, { brands: [], canAddBrand: false, launches: [], archivedLaunches: [], ctx: { tenantId: "ten_wrenfold", region: "us", role: "admin" }, email: null, reveal: { shown: ["content"], why } } as never));
    await press(document.querySelector("#coming-up")!);
    expect(h.router.push).not.toHaveBeenCalled();
    await press(document.querySelector("#coming-up")!);
    expect([h.router.push.mock.calls, confirm.mock.calls.length]).toEqual([[["/admin/crm"]], 2]);
  });
});
