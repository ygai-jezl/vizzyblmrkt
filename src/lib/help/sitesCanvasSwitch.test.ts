import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The page canvas (SITES_CANVAS_ENABLED, Work task 25) on Make a page: where it opens, its sizes,
 * zoom, the look, Edit by hand and the way back, and with Vizzy, asking about a block. A server
 * switch, so the How to drawer gets it from the admin shell (sitesCanvas), and the page reads it
 * itself on the server. Each case loads the modules afresh.
 */
const SITES = ["SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"];

async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_AI_CREDITS_ENABLED", "true");
  for (const k of SITES) vi.stubEnv(k, "true");
  vi.stubEnv("SITES_CANVAS_ENABLED", on ? "true" : "false");
  const [bodies, drawer, words] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/sites/words")]);
  return { ...bodies, ...drawer, ...words };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));
const esc = (text: string) => text.replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

describe("the page canvas help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's sitesCanvas, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).sitesCanvas).toBe(false);
    expect(drawerBodyProps({ sitesCanvas: true } as never).sitesCanvas).toBe(true);
  });

  it("Make a page says where the canvas opens and what is on it, as the drawer is told", async () => {
    const { HELP_BODIES, SITE_CANVAS_WORDS: C } = await load(false);
    const on = html(HELP_BODIES["make-a-page"] as never, { sitesCanvas: true });
    expect(on).toContain('id="canvas"');
    for (const word of [C.open, C.zoomOut, C.zoomIn, C.fit, C.look, C.editByHand]) expect(on).toContain(`<strong>${word}</strong>`);
    expect(on).toContain("Escape");
    // Asking about a block is Vizzy's, so it shows only with Vizzy.
    expect(on).not.toContain(esc(C.adopted));
    const withVizzy = html(HELP_BODIES["make-a-page"] as never, { sitesCanvas: true, vizzySites: true });
    expect(withVizzy).toContain(esc(C.adopted));
    expect(withVizzy).toContain(esc(C.waiting));
    // Comparing a plan's looks is Vizzy's too.
    expect(on).not.toContain(`<strong>${C.openLooks}</strong>`);
    expect(withVizzy).toContain(`<strong>${C.openLooks}</strong>`);
    const off = html(HELP_BODIES["make-a-page"] as never, { sitesCanvas: false, vizzySites: true });
    expect(off).not.toContain('id="canvas"');
    expect(off).not.toContain(C.editByHand);
  });

  it("on the server, the page reads the switch itself", async () => {
    expect(html((await load(true)).HELP_BODIES["make-a-page"] as never)).toContain('id="canvas"');
    expect(html((await load(false)).HELP_BODIES["make-a-page"] as never)).not.toContain('id="canvas"');
  });
});
