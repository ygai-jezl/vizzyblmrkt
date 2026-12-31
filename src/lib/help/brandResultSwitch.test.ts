import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { oneNumberOn } from "@/lib/results/testing/on";

/**
 * See what moved (BRAND_RESULT_ENABLED, Work task 82): a page of its own, and where Write and schedule
 * and Brand map send people for what moved to Insights with it. A server switch, so the How to button
 * and the drawer get it from the admin shell. Each case loads the modules afresh.
 */
const ORIGIN = "https://app.example.com";
async function load(on: boolean, also: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_BRAND_STRATEGY_ENABLED", "true");
  vi.stubEnv("LINK_TAGS_ENABLED", "true");
  if (on) oneNumberOn();
  for (const [name, value] of Object.entries(also)) vi.stubEnv(name, value);
  const [pages, places, agent, drawer, { HELP_BODIES }, { docToMarkdown }, route, md] = await Promise.all([
    import("./pages"),
    import("./places"),
    import("./agentFiles"),
    import("@/components/help/HowToDrawer"),
    import("@/components/help/bodies"),
    import("@/lib/developers/markdown"),
    import("@/app/help/see-what-moved/page"),
    import("@/app/help/see-what-moved.md/route"),
  ]);
  const text = (slug: string, props = {}) => docToMarkdown(HELP_BODIES[slug]!(props), ORIGIN);
  return { ...pages, ...places, ...agent, ...drawer, text, route, md };
}
const words = (await import("@/lib/results/words")).RESULT_WORDS;
const { LINK_TAGS_WORDS } = await import("@/lib/linkTags/words");

describe("the See what moved help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("off: no page anywhere, nor while the Insights page the number is picked on is off", async () => {
    for (const [on, also] of [[false, {}], [true, { NEXT_PUBLIC_INSIGHTS_HUB_ENABLED: "" }]] as const) {
      const { shownHelpPages, helpLlmsTxt, route, md } = await load(on, also);
      expect(shownHelpPages().map((p) => p.slug)).not.toContain("see-what-moved");
      expect(helpLlmsTxt(ORIGIN)).not.toContain("see-what-moved");
      expect(md.GET().status).toBe(404);
      expect(() => route.default()).toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
      vi.unstubAllEnvs();
    }
  });

  it("on: listed after Write and schedule, and served as a page and as Markdown", async () => {
    const { shownHelpPages, helpLlmsTxt, route, md } = await load(true);
    const slugs = shownHelpPages().map((p) => p.slug);
    expect(slugs.indexOf("see-what-moved")).toBe(slugs.indexOf("write-and-schedule") + 1);
    expect(helpLlmsTxt(ORIGIN)).toContain(`${ORIGIN}/help/see-what-moved.md`);
    expect(md.GET().status).toBe(200);
    expect(route.default()).toBeTruthy();
  });

  it("How to on Insights › Overview opens it only while it is on, and the shell hands both the switch", async () => {
    const { helpFor, drawerBodyProps } = await load(true);
    for (const at of ["/admin/analytics", "/admin/analytics/"]) {
      expect(helpFor(at, { brandResult: true })).toBe("/help/see-what-moved");
      expect(helpFor(at)).toBe("/help");
    }
    expect(helpFor("/admin/analytics/content", { brandResult: true })).toBe("/help");
    expect(drawerBodyProps(null).brandResult).toBe(false);
    expect(drawerBodyProps({ brandResult: true } as never).brandResult).toBe(true);
    const layout = readFileSync(join(process.cwd(), "src/app/admin/layout.tsx"), "utf8");
    expect(layout).toContain("const brandResult = isBrandResultEnabled();");
    expect(layout.match(/ brandResult=\{brandResult\}/g)).toHaveLength(2);
  });

  it("Write and schedule says where the box to tag links went, Brand map where the number is picked, and Investor updates who isn't in it", async () => {
    const { text } = await load(true);
    const link = `[See what moved](${ORIGIN}/help/see-what-moved.md)`;
    // On the server each page reads the switch itself; the drawer passes it.
    for (const write of [text("write-and-schedule"), text("write-and-schedule", { brandResult: true })]) {
      expect(write).toContain(`The box is with the question **${words.pickTitle}** Once you have a number, press **${words.change}** to get back to it (${link}).`);
      expect(write).toContain("their sign-up counts, without the name. Your number's week can still count it for the post, when the form is on the very next page of the same site.");
      expect([...dashesIn(write), ...aiTellsIn(write)]).toEqual([]);
    }
    expect(text("investor-updates")).toContain(`They aren't customers, so they are never in your one number's sign-ups (${link}).`);
    expect(text("brand-map")).toContain(`press **Edit** to say the goal. It starts from what you told Vizzy you want first. **${words.goalKnow}** is the one number you pick on Insights (${link}).`);
    vi.unstubAllEnvs();
    const off = (await load(false)).text;
    for (const props of [{}, { brandResult: false }]) {
      expect(off("write-and-schedule", props)).toContain(`an admin ticks **${LINK_TAGS_WORDS.toggle}**. From then on YouGrow adds a tag`);
      expect(off("write-and-schedule", props)).not.toContain("Your number's week");
      expect(off("brand-map", props)).toContain("press **Edit** to say the goal and how you'll know. It starts from what you told Vizzy you want first.");
      for (const slug of ["write-and-schedule", "brand-map", "investor-updates"]) expect(off(slug, props), slug).not.toContain("see-what-moved");
    }
  });

  it("Connected data says that Stripe's payments are read each week for it and kept, and what stopping sharing does", async () => {
    const weekly = "YouGrow reads each week's by itself and keeps its total until you disconnect Stripe";
    const sharing = "If you stop either, no new week is counted, and everyone still sees the weeks you have on Insights until you disconnect the tool.";
    // The page tells of every tool there is, on this copy or not, as it does for decks.
    const { text } = await load(true);
    for (const page of [text("connected-data"), text("connected-data", { brandResult: true })]) {
      expect(page).toContain(`${weekly} ([See what moved](${ORIGIN}/help/see-what-moved.md)).`);
      expect(page).toContain(sharing);
      expect([...dashesIn(page), ...aiTellsIn(page)]).toEqual([]);
    }
    vi.unstubAllEnvs();
    const off = (await load(false)).text;
    for (const props of [{}, { brandResult: false }]) {
      for (const never of [weekly, sharing, "see-what-moved"]) expect(off("connected-data", props)).not.toContain(never);
    }
  });

  it("says only what this copy has: the box to tag links, and the quarter's goal", async () => {
    const all = (await load(true)).text("see-what-moved");
    expect(all).toContain(`Tick **${LINK_TAGS_WORDS.toggle}**.`);
    expect(all).toContain("someone signed up on the page a tagged link in it opened or the next one after it");
    const right = "Your number is right. They may have come another way, or later.";
    const clicks = "For something in your app, turn on **Track clicks** in the Settings of the journeys you send.";
    expect(all).toContain(`${right} For sign-ups, tick **${LINK_TAGS_WORDS.toggle}** if it isn't ticked, so new posts can show who they brought. ${clicks}`);
    // Never that something brought nobody.
    expect(all).toContain(`So **${words.noneTraced}** means YouGrow saw nobody come from it, never that nobody did.`);
    expect(all).toContain(`shows it as **${words.goalKnow}**`);
    vi.unstubAllEnvs();
    const { text } = await load(true, { NEXT_PUBLIC_BRAND_STRATEGY_ENABLED: "", LINK_TAGS_ENABLED: "" });
    const less = text("see-what-moved");
    expect(less).not.toContain(LINK_TAGS_WORDS.toggle);
    expect(less).toContain("someone signed up on the article, or straight from it. Posts and emails have no count.");
    expect(less).toContain(`${right} For sign-ups, only an article can show who it brought. ${clicks}`);
    expect(less).toContain(`So **${words.noneTraced}** means YouGrow saw nobody come from it, never that nobody did.`);
    expect(less).not.toMatch(/tagged/i);
    expect(less).not.toContain("quarter's goal");
    // The drawer can't read a server switch, so it is told.
    expect(text("see-what-moved", { linkTags: true })).toContain(LINK_TAGS_WORDS.toggle);
  });

  it("tells of something done on their site only where this copy reads it, and how to get it into the list", async () => {
    const GA = "Google Analytics 4";
    const site = { CONNECTORS_ENABLED: "true", CONNECTOR_GA4_ENABLED: "true", CONNECTOR_GA4_ACTIONS_ENABLED: "true" };
    const missing = "Is what you want missing from your site's list? In Google Analytics, open **Admin** and press **Events** under **Data display**.";
    const weekly = "YouGrow asks Google Analytics about each week by itself and keeps its total until you disconnect it or change its property";
    const changed = "If you press **Change property** on Google Analytics 4, the weeks counted from the old property are deleted, and the next one is counted from the new.";
    const on = await load(true, site);
    for (const page of [on.text("see-what-moved"), on.text("see-what-moved", { siteActions: true })]) {
      expect(page).toContain(`Choose **${words.signups}**, **${words.payments}**, **${words.site}** or **${words.app}**.`);
      expect(page).toContain(missing);
      expect(page).toContain(`**${words.site}**: it was done by someone whose last link to your site was a tagged one you posted or sent, or in a visit that began on your article.`);
      expect(page).toContain("A post that links only to a page on YouGrow has no count, because your Google Analytics isn't on that page. Each time it was done counts.");
      expect(page).toContain(changed);
      expect(page).toContain(`For sign-ups and your site, tick **${LINK_TAGS_WORDS.toggle}**`);
      for (const said of [words.nothingMarked, words.notMarkedNow, words.inexact, words.numberIn, words.notTraced, words.inexactTrace]) expect(page).toContain(said(GA));
      expect([...dashesIn(page), ...aiTellsIn(page)]).toEqual([]);
    }
    expect(on.text("connected-data")).toContain(`${weekly} ([See what moved](${ORIGIN}/help/see-what-moved.md)).`);
    vi.unstubAllEnvs();
    // With no tagged links only an article can bring it.
    const untagged = (await load(true, { ...site, LINK_TAGS_ENABLED: "" })).text("see-what-moved");
    expect(untagged).toContain(`**${words.site}**: it was done in a visit that began on your article. Posts and emails have no count. Each time it was done counts.`);
    expect(untagged).toContain("For sign-ups and your site, only an article can show who it brought.");
    expect(untagged).not.toMatch(/tagged/i);
    vi.unstubAllEnvs();
    // Its own switch does nothing without Google Analytics, nor without a number to pick.
    for (const [number, also] of [[true, {}], [true, { ...site, CONNECTOR_GA4_ENABLED: "" }], [false, site]] as const) {
      const { text } = await load(number, also);
      if (number) expect(text("see-what-moved")).toContain(`Choose **${words.signups}**, **${words.payments}** or **${words.app}**.`);
      if (number) for (const never of [words.site, GA, missing, "Change property"]) expect(text("see-what-moved")).not.toContain(never);
      expect(text("connected-data")).not.toContain(weekly);
      vi.unstubAllEnvs();
    }
  });
});
