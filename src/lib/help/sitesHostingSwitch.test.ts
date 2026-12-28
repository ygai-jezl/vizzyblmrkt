import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawerBodyProps } from "@/components/help/HowToDrawer";
import BuildInAntigravityHelp from "@/components/help/pages/build-in-antigravity";
import BuildInYourEditorHelp from "@/components/help/pages/build-in-your-editor";
import PublishABuiltPageHelp from "@/components/help/pages/publish-a-built-page";
import { HOSTING_TOOL_LINES, SAVE_PAGE_MESSAGES } from "@/components/help/SavePageHelp";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { helpPage, isHelpPageShown } from "@/lib/help/pages";
import { BUILT_CARD_WORDS, LIMITS_LINE } from "@/lib/sites/built/words";
import { HOSTING_TOOLS } from "@/lib/sites/mcp/hosting";

/**
 * Saving a page to YouGrow (SITES_HOSTING_ENABLED, Work task 28) on the two pages about building in
 * an editor: the section, its tools and its messages, shown only while hosting is on. A server
 * switch, so the How to drawer gets it from the admin shell (sitesHosting).
 */
const PAGES = { editor: BuildInYourEditorHelp, antigravity: BuildInAntigravityHelp };
const html = (body: unknown, props: Record<string, unknown>) => renderToStaticMarkup(createElement(body as never, props));
const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

describe("the hosting help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's sitesHosting, off when there is no shell", () => {
    expect(drawerBodyProps(null).sitesHosting).toBe(false);
    expect(drawerBodyProps({ sitesHosting: true } as never).sitesHosting).toBe(true);
  });

  it.each(Object.entries(PAGES))("%s: says how to save a page, the tools and the messages while on, and nothing of it while off", (_name, body) => {
    const on = html(body, { ideaWords: true, sitesHosting: true });
    expect(on).toContain('id="save"');
    for (const words of [BUILT_CARD_WORDS.title, BUILT_CARD_WORDS.seeAll, BUILT_CARD_WORDS.askLabel, ...Object.values(BUILT_CARD_WORDS.results).filter((r) => r !== "Passed")]) expect(on, words).toContain(`<strong>${words}</strong>`);
    expect(on).toContain(esc(LIMITS_LINE));
    for (const [message] of SAVE_PAGE_MESSAGES) expect(on, message).toContain(esc(message));
    for (const t of HOSTING_TOOLS) expect(on).toContain(t.name);
    const off = html(body, { ideaWords: true, sitesHosting: false });
    for (const words of ['id="save"', "save_page_draft", "check_page", BUILT_CARD_WORDS.title]) expect(off, words).not.toContain(words);
  });

  it("names the tools as the server does, and keeps to house style", () => {
    expect(HOSTING_TOOL_LINES.map((t) => [t.name, t.kind])).toEqual(HOSTING_TOOLS.map((t) => [t.name, t.kind]));
    const on = html(BuildInYourEditorHelp, { ideaWords: true, sitesHosting: true });
    const section = on.slice(on.indexOf('id="save"'), on.indexOf('id="live"')).replace(/<[^>]+>/g, " ");
    expect(dashesIn(section)).toEqual([]);
    expect(aiTellsIn(section)).toEqual([]);
  });

  it("lists Publish a page you built only once there is an address to publish at, and points there then", () => {
    const page = helpPage("publish-a-built-page")!;
    const link = 'href="/help/publish-a-built-page"';
    for (const k of ["SITES_HOSTING_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_MCP_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"]) vi.stubEnv(k, "true");
    vi.stubEnv("SITES_PAGES_HOST", "");
    expect(isHelpPageShown(page)).toBe(false);
    expect(html(BuildInYourEditorHelp, { sitesHosting: true })).not.toContain(link);
    vi.stubEnv("SITES_PAGES_HOST", "pages.example.com");
    expect(isHelpPageShown(page)).toBe(true);
    expect(html(BuildInYourEditorHelp, { sitesHosting: true })).toContain(link);
    vi.stubEnv("SITES_HOSTING_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
  });

  it("names the card's own buttons on Publish a page you built", () => {
    const out = html(PublishABuiltPageHelp, { ideaWords: true });
    for (const words of [BUILT_CARD_WORDS.title, BUILT_CARD_WORDS.address, BUILT_CARD_WORDS.addressSave, BUILT_CARD_WORDS.preview, BUILT_CARD_WORDS.previewClose, BUILT_CARD_WORDS.publish, BUILT_CARD_WORDS.restore, BUILT_CARD_WORDS.offline, BUILT_CARD_WORDS.tryAgain]) expect(out, words).toContain(`<strong>${esc(words)}</strong>`);
    const text = out.replace(/<[^>]+>/g, " ");
    expect(aiTellsIn(text)).toEqual([]);
    expect(text).not.toMatch(/[{}]/);
  });
});
