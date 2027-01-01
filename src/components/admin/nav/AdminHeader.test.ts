// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The bar above every admin page: How to opens the page about where you are, as this copy's switches have it. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const h = vi.hoisted(() => ({ path: "/admin/analytics", opened: vi.fn(() => true), shell: null as { pressReleases: boolean } | null }));
vi.mock("next/navigation", () => ({ usePathname: () => h.path }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("@/components/help/openHowTo", () => ({ openHowTo: h.opened }));
vi.mock("./ThemeSwitch", () => ({ ThemeSwitch: () => null }));
vi.mock("./ShellProvider", () => ({ useShell: () => h.shell }));
const { AdminHeader } = await import("./AdminHeader");

/** Presses How to, with what the shell hands the header. */
async function howTo(props: Omit<Parameters<typeof AdminHeader>[0], "names"> = {}): Promise<unknown> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(AdminHeader, { names: { launches: {}, workspaces: {} }, ...props })));
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "How to")!.click());
  await act(async () => root.unmount());
  host.remove();
  return h.opened.mock.calls.at(-1);
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_SETUP_GUIDE_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_INSIGHTS_HUB_ENABLED", "true");
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  h.path = "/admin/analytics";
  h.shell = null;
});

describe("How to", () => {
  it("opens See what moved on Insights once a brand can have its one number there, and the list of guides until then", async () => {
    expect(await howTo({ brandResult: true })).toEqual(["/help/see-what-moved"]);
    expect(await howTo()).toEqual(["/help"]);
    h.path = "/admin/approvals";
    expect(await howTo({ brandResult: true })).toEqual(["/help/review-and-approvals"]);
  });

  it("opens a press release's own guide only while press releases are on for the copy", async () => {
    h.path = "/admin/workspace/ws_1/create/plan_1/release";
    for (const [pressReleases, guide] of [[true, "/help/write-a-press-release"], [false, "/help/write-and-schedule#write"]] as const) {
      h.shell = { pressReleases };
      expect(await howTo()).toEqual([guide]);
    }
  });

  it("opens Show Vizzy your product on Brand › Screenshots once a brand can, and Your brand until then", async () => {
    h.path = "/admin/brand-kit/screenshots";
    expect(await howTo({ showProduct: true })).toEqual(["/help/show-vizzy-your-product"]);
    expect(await howTo()).toEqual(["/help/your-brand"]);
  });
});
