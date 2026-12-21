import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Vizzy and the data room (RAISE_ROOM_VIZZY_ENABLED) on the data room page. A server switch, so the How
 * to drawer gets it from the admin shell (roomVizzy), as roomChat does, and the page reads it itself on
 * the server. Each case loads the modules afresh.
 */
async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("RAISE_ROOM_VIZZY_ENABLED", on ? "true" : "false");
  const [bodies, drawer] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer")]);
  return { ...bodies, ...drawer };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the data room's Vizzy help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's roomVizzy, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).roomVizzy).toBe(false);
    expect(drawerBodyProps({ roomVizzy: true } as never).roomVizzy).toBe(true);
  });

  it("the page has the section and its message as the drawer is told", async () => {
    const { HELP_BODIES } = await load(false);
    const on = html(HELP_BODIES["data-room"] as never, { roomVizzy: true });
    expect(on).toContain('id="ask-vizzy"');
    expect(on).toContain("This item changed after Vizzy suggested it. Ask again.");
    const off = html(HELP_BODIES["data-room"] as never, { roomVizzy: false });
    expect(off).not.toContain('id="ask-vizzy"');
    expect(off).not.toContain("Vizzy suggested it");
  });

  it("on the server, the page reads the switch itself", async () => {
    expect(html((await load(true)).HELP_BODIES["data-room"] as never)).toContain('id="ask-vizzy"');
    expect(html((await load(false)).HELP_BODIES["data-room"] as never)).not.toContain('id="ask-vizzy"');
  });
});
