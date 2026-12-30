import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { START_WORDS } from "@/lib/signupLinks/words";
import { SITE_PAGE_WORDS } from "@/lib/sites/words";

/**
 * Starting with an idea (Work task 81, IDEA_START_ENABLED) on the help pages: what becomes of a
 * founder's sentence, the welcome they still get, and what research reads when there is no website.
 * A server switch, so each case loads the modules afresh.
 */
const ORIGIN = "https://app.example.com";
/** The hub, Get set up, has no slug. */
const HUB = "";
const PAGES = ["start-your-brand", "signup-links", "brand-map", HUB, "make-a-page"];
const EDITOR = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"];

async function load(on: boolean, more: Record<string, string> = {}) {
  vi.resetModules();
  const names = ["NEXT_PUBLIC_HELP_PAGES_ENABLED", "SIGNUP_LINKS_ENABLED", "ONBOARDING_ENABLED", "NEXT_ACTION_CARD_ENABLED", ...EDITOR];
  for (const name of names) vi.stubEnv(name, "true");
  vi.stubEnv("IDEA_START_ENABLED", on ? "true" : "");
  for (const [name, value] of Object.entries(more)) vi.stubEnv(name, value);
  const { helpPageMarkdown } = await import("./agentFiles");
  return (slug: string) => helpPageMarkdown(slug, ORIGIN)!;
}

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the help on starting with an idea", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("off: no page speaks of it", async () => {
    const md = await load(false);
    for (const slug of PAGES) {
      expect(md(slug), slug).not.toContain(START_WORDS.idea);
      expect(md(slug), slug).not.toMatch(/your sentence|pages you made here|started your brand/i);
    }
  });

  it("on: Start your brand says what becomes of the sentence, and that the page waits", async () => {
    const md = (await load(true))("start-your-brand");
    for (const words of [START_WORDS.idea, "up to 240 characters", "## Your first idea", SITE_PAGE_WORDS.edit, SITE_PAGE_WORDS.publish, "none of your plan's AI credits", "The page is a draft until you publish it"]) expect(md, words).toContain(words);
    expect(md).toContain(`[your first idea](${ORIGIN}/help/start-your-brand.md)`);
  });

  it("on: the other pages say what changes on theirs", async () => {
    const md = await load(true);
    expect(md("signup-links")).toContain("You don't see what they typed");
    expect(md("make-a-page")).toContain("or with the sentence you typed as you [started your brand]");
    const map = md("brand-map");
    expect(map).toContain("## With no website");
    expect(map).toContain("Your account has no website domain, so research read the pages you made here instead.");
    // The same pages as research reads (src/lib/brandMap/madeHere.ts).
    expect(map).toContain("It reads the draft of a page you haven't published, or published with only a name on it, unless Vizzy wrote that draft.");
    expect(map).toContain("No website? Say what you make on your page.");
    const hub = md(HUB);
    expect(hub).toContain("never gets it. The idea made from your sentence as you named your brand doesn't count.");
    expect(hub).toContain("the first step opens that page");
  });

  it("on: the sections the pages link to are there", async () => {
    await load(true);
    const { HELP_BODIES } = await import("@/components/help/bodies");
    const html = (slug: string) => renderToStaticMarkup(HELP_BODIES[slug]!({}));
    const all = PAGES.map(html).join("");
    for (const [slug, section] of [["start-your-brand", "idea"], ["brand-map", "no-website"]] as const) {
      expect(all).toContain(`/help/${slug}#${section}`);
      expect(html(slug)).toContain(`id="${section}"`);
    }
  });

  it("links Start your brand only while that page is served", async () => {
    // The page on sign-up links comes and goes with it.
    const others = PAGES.filter((slug) => slug !== "start-your-brand" && slug !== "signup-links");
    const linked = (md: (slug: string) => string) => others.filter((slug) => md(slug).includes("/help/start-your-brand"));
    expect(linked(await load(true))).toContain("make-a-page");
    expect(linked(await load(true, { SIGNUP_LINKS_ENABLED: "" }))).toEqual([]);
  });

  it("needs the page editor, as the question does", async () => {
    const md = await load(true, { SITES_EDITOR_ENABLED: "" });
    expect(md("start-your-brand")).not.toContain(START_WORDS.idea);
    expect(md("brand-map")).not.toContain("With no website");
  });

  it("keeps house style", async () => {
    const [on, off] = [await load(true), await load(false)];
    for (const slug of PAGES) {
      expect(dashesIn(on(slug)), slug).toEqual([]);
      expect(aiTellsIn(on(slug)).sort(), slug).toEqual(aiTellsIn(off(slug)).sort());
    }
  });
});
