// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

// The brand switcher's Add Brand (Work task 81): only for the people who may add one. A founder's
// brand came from a sign-up link, and it is the one they have.
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }));
const leaving = vi.hoisted(() => ({ mayLeave: vi.fn((_to: string) => true), mayLeaveBrand: vi.fn(() => true) }));
vi.mock("./saving/leaving", () => leaving);
const { BrandSwitcher } = await import("./BrandSwitcher");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const buttons = () => [...document.querySelectorAll("button")];
const list = () => document.querySelector('[role="listbox"]')!;
const BIKES = { tenantId: "ten_tidewell", name: "Tidewell Bike Repairs", active: true };
async function open(canAddBrand: boolean, brands = [BIKES]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(BrandSwitcher, { brands, canAddBrand, collapsed: false })));
  await act(async () => buttons()[0]!.click());
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("the brand switcher", () => {
  it("offers Add Brand to the people who may add one", async () => {
    await open(true);
    expect([...list().querySelectorAll("button")].map((b) => b.getAttribute("role"))).toEqual(["option", null]);
    await act(async () => buttons().find((b) => b.textContent === "Add Brand")!.click());
    expect(push).toHaveBeenCalledWith("/admin/brands/new");
  });

  it("doesn't to anyone else, with no line left where it was", async () => {
    await open(false);
    expect([...list().querySelectorAll("button")].map((b) => b.getAttribute("role"))).toEqual(["option"]);
    expect(list().textContent).not.toContain("Add Brand");
    expect(list().querySelector(".border-t")).toBeNull();
  });

  it("goes to neither another brand nor a new one when they would rather keep what they haven't saved", async () => {
    const fetched = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetched);
    leaving.mayLeave.mockReturnValue(false);
    leaving.mayLeaveBrand.mockReturnValue(false);
    await open(true, [BIKES, { tenantId: "ten_wrenfold", name: "Wrenfold Cycles", active: false }]);
    await act(async () => buttons().find((b) => b.textContent?.includes("Wrenfold Cycles"))!.click());
    expect([leaving.mayLeaveBrand.mock.calls.length, fetched.mock.calls, list()]).toEqual([1, [], null]);
    await act(async () => buttons()[0]!.click());
    await act(async () => buttons().find((b) => b.textContent === "Add Brand")!.click());
    expect([leaving.mayLeave.mock.calls, push.mock.calls, list()]).toEqual([[["/admin/brands/new"]], [], null]);
    leaving.mayLeaveBrand.mockReturnValue(true);
    await act(async () => buttons()[0]!.click());
    await act(async () => buttons().find((b) => b.textContent?.includes("Wrenfold Cycles"))!.click());
    expect(fetched).toHaveBeenCalledOnce();
  });

  it("is told by the layout, from the admin lists, in both sidebars", () => {
    const layout = readFileSync(join(process.cwd(), "src/app/admin/layout.tsx"), "utf8");
    expect(layout).toContain("const canAddBrand = isOnAdminList(ctx);");
    expect(layout.match(/canAddBrand=\{canAddBrand\}/g)).toHaveLength(2);
  });
});
