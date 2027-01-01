import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { OFFER_COPY, OFFER_LINES } from "@/lib/ideas/offerWords";

/**
 * An idea that says what it is (Work task 87, IDEA_OFFER_ENABLED) on the help pages: how to say it, what
 * uses the lines and what happens to a word that needs proof. A server switch, so each case loads the
 * modules afresh.
 */
const ORIGIN = "https://app.example.com";
/** The hub, Get set up, has no slug. */
const HUB = "";
const PAGES = ["launch-and-waitlist", "start-your-brand", "brand-map", HUB];
const STARTED = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "IDEA_START_ENABLED", "SIGNUP_LINKS_ENABLED"];

async function load(on: boolean, more: Record<string, string> = {}) {
  vi.resetModules();
  for (const name of ["NEXT_PUBLIC_HELP_PAGES_ENABLED", "LAUNCH_IDEAS_ENABLED", ...STARTED]) vi.stubEnv(name, "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", on ? "true" : "");
  for (const [name, value] of Object.entries(more)) vi.stubEnv(name, value);
  const { helpPageMarkdown } = await import("./agentFiles");
  return (slug: string) => helpPageMarkdown(slug, ORIGIN)!;
}

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the help on saying what an idea is", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("off: no page speaks of it, and who it's for is still picked in Settings", async () => {
    const md = await load(false);
    for (const slug of PAGES) {
      for (const words of [OFFER_COPY.read, "Say what it is", "needs proof", "need proof", "Run a shop or a service?", "Whose stake"]) expect(md(slug), `${slug}: ${words}`).not.toContain(words);
    }
    expect(md("launch-and-waitlist")).toContain("## Say who it's for");
  });

  it("on: says how to say it, line by line, and what proof is for", async () => {
    const md = (await load(true))("launch-and-waitlist");
    for (const words of [
      "## Say what it is",
      OFFER_COPY.ask,
      OFFER_COPY.askEg,
      OFFER_COPY.read,
      OFFER_COPY.byHand,
      ...Object.values(OFFER_LINES),
      "up to 4 steps after the waitlist",
      OFFER_COPY.proofHave,
      OFFER_COPY.proofNone,
      "This isn't legal advice.",
      "whose **Status** is Testing, Validated or Launched, and at most the 5 changed last",
      OFFER_COPY.notRead,
      OFFER_COPY.used,
      OFFER_COPY.notLooked,
      "Your launch is made, but the rest didn't save. Try again, or add it on its Overview.",
    ]) expect(md, words).toContain(words);
  });

  it("on: sends nobody to Settings for who it's for, which left it, and keeps the section others link to", async () => {
    const page = await load(true);
    const md = page("launch-and-waitlist");
    expect(md).not.toContain("## Say who it's for");
    expect(md).toContain("## Pick another tone");
    const { HELP_BODIES } = await import("@/components/help/bodies");
    expect(renderToStaticMarkup(HELP_BODIES["launch-and-waitlist"]!({}))).toContain('id="who-its-for"');
  });

  it("on: the other pages say what changes on theirs", async () => {
    const md = await load(true);
    expect(md("start-your-brand")).toContain("Your sentence is also kept as **What it is** on the launch's Overview.");
    expect(md("brand-map")).toContain("**Personal** is for someone buying for themselves or their home");
    expect(md(HUB)).toContain("Run a shop or a service?");
  });

  it("on: the section the pages link to is there", async () => {
    await load(true);
    const { HELP_BODIES } = await import("@/components/help/bodies");
    const html = (slug: string) => renderToStaticMarkup(HELP_BODIES[slug]!({}));
    for (const slug of ["launch-and-waitlist", "start-your-brand", HUB]) expect(html(slug), slug).toContain("/help/launch-and-waitlist#what-it-is");
    expect(html("launch-and-waitlist")).toContain('id="what-it-is"');
  });

  it("on: says what to do when a piece was written without the ideas, and only then", async () => {
    const { POST_GAP_WORDS } = await import("@/lib/content/create/postGapWords");
    expect((await load(true))("write-and-schedule")).toContain(POST_GAP_WORDS.ideas_unread);
    expect((await load(false))("write-and-schedule")).not.toContain(POST_GAP_WORDS.ideas_unread);
    const { OUTLINE_WITHOUT_IDEAS } = await import("@/lib/content/blog/outlineView");
    expect((await load(true))("write-and-schedule")).toContain(OUTLINE_WITHOUT_IDEAS);
    expect((await load(false))("write-and-schedule")).not.toContain(OUTLINE_WITHOUT_IDEAS);
  });

  it("needs ideas, as the lines do", async () => {
    const md = await load(true, { LAUNCH_IDEAS_ENABLED: "" });
    expect(md("launch-and-waitlist")).not.toContain("Say what it is");
    expect(md("brand-map")).not.toContain("Whose stake");
  });

  it("keeps house style", async () => {
    const [on, off] = [await load(true), await load(false)];
    for (const slug of PAGES) {
      expect(dashesIn(on(slug)), slug).toEqual([]);
      expect(aiTellsIn(on(slug)).sort(), slug).toEqual(aiTellsIn(off(slug)).sort());
    }
  });
});
