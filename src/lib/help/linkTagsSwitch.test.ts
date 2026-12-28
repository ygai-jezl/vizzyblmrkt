import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * Tag the links in what I send (LINK_TAGS_ENABLED, Work task 82) on Write and schedule and Email
 * sending: which links get a tag, what it holds and what a row on Insights means. A server switch,
 * so the How to drawer gets it from the admin shell (linkTags), and the pages read it themselves on
 * the server. Each case loads the modules afresh.
 */
async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("LINK_TAGS_ENABLED", on ? "true" : "");
  const [bodies, drawer, words] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/linkTags/words")]);
  const page = (slug: string, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(bodies.HELP_BODIES[slug] as never, props));
  return { ...drawer, ...words, page };
}
const PAGES = ["write-and-schedule", "email-sending"];
const text = (h: string) => h.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("the link tags help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's linkTags, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).linkTags).toBe(false);
    expect(drawerBodyProps({ linkTags: true } as never).linkTags).toBe(true);
    expect(readFileSync(join(process.cwd(), "src/app/admin/layout.tsx"), "utf8")).toContain("linkTags={isLinkTagsEnabled()}");
  });

  it("both pages have their section, in the screen's own words, and neither says a word of it while off", async () => {
    const { page, LINK_TAGS_WORDS: W } = await load(false);
    for (const slug of PAGES) {
      const on = page(slug, { linkTags: true });
      expect(on, slug).toContain('id="link-tags"');
      expect(on, slug).toContain(`<strong>${W.toggle}</strong>`);
      expect([...dashesIn(text(on)), ...aiTellsIn(text(on))], slug).toEqual([]);
      const off = page(slug, { linkTags: false });
      expect(off, slug).not.toContain("link-tags");
      expect(off, slug).not.toContain(W.toggle);
    }
    const write = text(page("write-and-schedule", { linkTags: true }));
    for (const m of [W.noMatch, W.unnamed, W.unread]) expect(write).toContain(`"${m}"`);
    expect(write).toContain("Link to the page with your sign-up form");
    // A connected app counts by where it is, never by the services it may link to (addressesOf in load.ts).
    expect(write).toContain("its sign-up link and its endpoints, when they are on its Allowed link domains. A domain on that list doesn't count by itself,");
    // The pages it connected count while page addresses are on (tagVerify.ts), and are only named then.
    expect(write).toContain("your website, your YouGrow page and your connected apps.");
    for (const on of ["SITES_PAGE_KEYS_ENABLED", "SITES_TAG_VERIFY_ENABLED"]) vi.stubEnv(on, "true");
    expect(text(page("write-and-schedule", { linkTags: true }))).toContain("your YouGrow page, the page addresses you connected and your connected apps.");
    // So do pages published from an editor at the brand's own address, once this copy has one to give.
    for (const on of ["SITES_HOSTING_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_LOOKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_MCP_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"]) vi.stubEnv(on, "true");
    expect(text(page("write-and-schedule", { linkTags: true }))).not.toContain("from your editor and your connected apps.");
    vi.stubEnv("SITES_PAGES_HOST", "pages.example.com");
    expect(text(page("write-and-schedule", { linkTags: true }))).toContain("the page addresses you connected, the pages you published from your editor and your connected apps.");
    // A site key's sign-ups have no field for a tag (siteSignupContract.ts), and the page says so where they are on.
    expect(write).not.toContain("can't send the tag yet");
    vi.stubEnv("LAUNCH_SITE_SIGNUPS_ENABLED", "true");
    expect(text(page("write-and-schedule", { linkTags: true }))).toContain("A form you built yourself with a site key can't send the tag yet, so its sign-ups have no name either.");
    expect(page("email-sending", { linkTags: true })).toContain('href="/help/write-and-schedule#link-tags"');
  });

  it("on the server, each page reads the switch itself", async () => {
    const on = await load(true);
    for (const slug of PAGES) expect(on.page(slug), slug).toContain('id="link-tags"');
    const off = await load(false);
    for (const slug of PAGES) expect(off.page(slug), slug).not.toContain('id="link-tags"');
  });
});
