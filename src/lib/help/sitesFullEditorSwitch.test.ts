import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The full editor (SITES_FULL_EDITOR_ENABLED, Work task 25) on Make a page: every block, arranging
 * the page, Tablet and their messages. A server switch, so the How to drawer gets it from the admin
 * shell (sitesFullEditor), as vizzySites does, and the page reads it itself on the server. Each case
 * loads the modules afresh.
 */
const SITES = ["SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"];

async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_AI_CREDITS_ENABLED", "true");
  for (const k of SITES) vi.stubEnv(k, "true");
  vi.stubEnv("SITES_FULL_EDITOR_ENABLED", on ? "true" : "false");
  const [bodies, drawer, words] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/sites/words")]);
  return { ...bodies, ...drawer, ...words };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));
const esc = (text: string) => text.replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the full editor help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's sitesFullEditor, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).sitesFullEditor).toBe(false);
    expect(drawerBodyProps({ sitesFullEditor: true } as never).sitesFullEditor).toBe(true);
  });

  it("Make a page has the blocks, arranging and Tablet, with their messages, as the drawer is told", async () => {
    const { HELP_BODIES, SITE_EDITOR_WORDS: W, CHECK_WORDS, PAGE_PICTURE_WORDS } = await load(false);
    const on = html(HELP_BODIES["make-a-page"] as never, { sitesFullEditor: true });
    expect(on).toContain('id="blocks"');
    expect(on).toContain('id="arrange"');
    for (const kind of ["problem", "how_it_works", "benefits", "image_band", "leaderboard", "status_check"] as const) expect(on).toContain(esc(W.blockLines[kind]));
    for (const word of [W.addTitle, W.moveUp, W.moveDown, W.hide, W.remove, W.showBlock, W.tablet]) expect(on).toContain(`<strong>${word}</strong>`);
    expect(on).toContain(esc(W.moved("How it works", 4, 8, "Waitlist")));
    expect(on).toContain(esc(CHECK_WORDS.leaderboardOff));
    expect(on).toContain(esc(W.leaderboardNone));
    // Page pictures and View a version, with the public line quoted before anyone copies.
    expect(on).toContain('id="pictures"');
    for (const word of [W.choosePicture, W.pickerUpload, W.pickerUse, W.pickerTakeOff, W.view, W.backToDraft]) expect(on).toContain(`<strong>${word}</strong>`);
    expect(on).toContain(esc(W.pickerPublic));
    expect(on).toContain(esc(W.viewingLine(2, "10 Dec", true)));
    for (const message of [PAGE_PICTURE_WORDS.inUse, PAGE_PICTURE_WORDS.limit, PAGE_PICTURE_WORDS.imageGone, W.restoreGone(1), W.viewFailed]) expect(on).toContain(esc(message));
    const off = html(HELP_BODIES["make-a-page"] as never, { sitesFullEditor: false });
    expect(off).not.toContain('id="blocks"');
    expect(off).not.toContain('id="arrange"');
    expect(off).not.toContain(W.tablet);
    expect(off).not.toContain(esc(CHECK_WORDS.leaderboardOff));
    expect(off).not.toContain('id="pictures"');
    expect(off).not.toContain(esc(PAGE_PICTURE_WORDS.inUse));
    expect(off).not.toContain(`<strong>${W.backToDraft}</strong>`);
  });

  it("with Vizzy too, says Vizzy writes the six blocks and keeps the person's arrangement", async () => {
    const { HELP_BODIES } = await load(false);
    expect(html(HELP_BODIES["make-a-page"] as never, { sitesFullEditor: true, vizzySites: true })).toContain("A whole draft from Vizzy keeps your order");
    expect(html(HELP_BODIES["make-a-page"] as never, { sitesFullEditor: false, vizzySites: true })).not.toContain("A whole draft from Vizzy keeps your order");
  });

  it("on the server, the page reads the switch itself", async () => {
    expect(html((await load(true)).HELP_BODIES["make-a-page"] as never)).toContain('id="arrange"');
    expect(html((await load(false)).HELP_BODIES["make-a-page"] as never)).not.toContain('id="arrange"');
  });
});
