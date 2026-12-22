import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The Ask Vizzy panel's sizes (VIZZY_PANEL_SIZES_ENABLED, Work task 38) on Get set up: how to make
 * the panel wider, in the panel's own words. A server switch, so the How to drawer gets it from the
 * admin shell (vizzySizes), and the page reads it itself on the server. Each case loads the modules
 * afresh.
 */
async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("VIZZY_PANEL_SIZES_ENABLED", on ? "true" : "false");
  const [bodies, drawer, words] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/nav/vizzyPanelWords")]);
  return { ...bodies, ...drawer, ...words };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));

describe("the Vizzy panel sizes help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's vizzySizes, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).vizzySizes).toBe(false);
    expect(drawerBodyProps({ vizzySizes: true } as never).vizzySizes).toBe(true);
  });

  it("Get set up names the panel's buttons as the panel does, only while it is on", async () => {
    const { HELP_BODIES, VIZZY_PANEL_WORDS: W } = await load(false);
    const on = html(HELP_BODIES[""] as never, { vizzySizes: true });
    for (const word of [W.split, W.full, W.exitFull]) expect(on).toContain(`<strong>${word}</strong>`);
    expect(on).toContain("left edge");
    const off = html(HELP_BODIES[""] as never, { vizzySizes: false });
    expect(off).not.toContain(W.split);
    expect(off).not.toContain("left edge");
  });

  it("on the server, the page reads the switch itself", async () => {
    expect(html((await load(true)).HELP_BODIES[""] as never)).toContain("left edge");
    expect(html((await load(false)).HELP_BODIES[""] as never)).not.toContain("left edge");
  });
});
