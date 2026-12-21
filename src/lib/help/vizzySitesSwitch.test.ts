import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Vizzy writes an idea's page (VIZZY_SITES_ENABLED, Work task 24) on Make a page and Plan and usage. A
 * server switch, so the How to drawer gets it from the admin shell (vizzySites), as roomVizzy does,
 * and the pages read it themselves on the server. Each case loads the modules afresh.
 */
const SITES = ["SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"];

async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_AI_CREDITS_ENABLED", "true");
  for (const k of SITES) vi.stubEnv(k, "true");
  vi.stubEnv("VIZZY_SITES_ENABLED", on ? "true" : "false");
  const [bodies, drawer] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer")]);
  return { ...bodies, ...drawer };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the Vizzy writes pages help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's vizzySites, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).vizzySites).toBe(false);
    expect(drawerBodyProps({ vizzySites: true } as never).vizzySites).toBe(true);
  });

  it("Make a page has the sections and their messages as the drawer is told", async () => {
    const { HELP_BODIES } = await load(false);
    const on = html(HELP_BODIES["make-a-page"] as never, { vizzySites: true });
    expect(on).toContain('id="vizzy"');
    expect(on).toContain('id="vizzy-change"');
    expect(on).toContain("Vizzy changed this draft. Reload to see its change.");
    expect(on).toContain("a whole draft is 20, and one block is 2");
    // Selecting a block and asking, Fix with Vizzy, and what the ask box says when it can't ask.
    expect(on).toContain("Ask Vizzy about this block");
    expect(on).toContain("Fix with Vizzy");
    expect(on).toContain("Vizzy changed this draft. Undo takes it back.");
    expect(on).toContain("Your changes didn&#x27;t save, so Vizzy wasn&#x27;t asked. Try again in a moment.");
    expect(on).toContain("Someone else changed this draft. Reload, then ask again.");
    const off = html(HELP_BODIES["make-a-page"] as never, { vizzySites: false });
    expect(off).not.toContain('id="vizzy"');
    expect(off).not.toContain("Vizzy");
  });

  it("Plan and usage names the plans that include it, only while it is on", async () => {
    const { HELP_BODIES } = await load(false);
    expect(html(HELP_BODIES["plan-and-usage"] as never, { vizzySites: true })).toContain("on Self-hosted, Ultra and Enterprise");
    expect(html(HELP_BODIES["plan-and-usage"] as never, { vizzySites: false })).not.toContain("Vizzy writes pages");
  });

  it("on the server, the pages read the switch themselves", async () => {
    expect(html((await load(true)).HELP_BODIES["make-a-page"] as never)).toContain('id="vizzy"');
    expect(html((await load(false)).HELP_BODIES["make-a-page"] as never)).not.toContain('id="vizzy"');
  });
});
