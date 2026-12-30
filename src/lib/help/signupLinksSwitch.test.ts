import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { AUTH_MESSAGES } from "@/lib/auth/messages";
import { brandLine, SIGNUP_LINKS_WORDS, START_WORDS } from "@/lib/signupLinks/words";

/**
 * /help/signup-links and /help/start-your-brand (Work task 81) are listed and served only while
 * SIGNUP_LINKS_ENABLED is on, and so are the lines on Sign in and passwords that send a founder to
 * them. A server switch, so each case loads the modules afresh.
 */
const ORIGIN = "https://app.example.com";
const SLUGS = ["signup-links", "start-your-brand"];

async function load(on: boolean, plans = true) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_PLANS_ENABLED", plans ? "true" : "");
  vi.stubEnv("PASSWORD_SIGNIN_ENABLED", "true");
  vi.stubEnv("MANDRILL_API_KEY", "test-key-not-real");
  vi.stubEnv("SIGNUP_LINKS_ENABLED", on ? "true" : "");
  const [pages, agent, api, links, start, linksPage, startPage] = await Promise.all([
    import("./pages"),
    import("./agentFiles"),
    import("./agentApi"),
    import("@/app/help/signup-links.md/route"),
    import("@/app/help/start-your-brand.md/route"),
    import("@/app/help/signup-links/page"),
    import("@/app/help/start-your-brand/page"),
  ]);
  return { ...pages, ...agent, ...api, files: [links.GET, start.GET], html: [linksPage.default, startPage.default] };
}

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the help on sign-up links", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("off: neither page is listed, served or given to Vizzy, and nothing links to them", async () => {
    const { shownHelpPages, helpLlmsTxt, helpPageMarkdown, agentHelpPage, nextHelpPage, files, html } = await load(false);
    for (const slug of SLUGS) {
      expect(shownHelpPages().map((p) => p.slug)).not.toContain(slug);
      expect(helpLlmsTxt(ORIGIN)).not.toContain(slug);
      expect(agentHelpPage(slug, ORIGIN).status).toBe(404);
    }
    expect(files.map((GET) => GET().status)).toEqual([404, 404]);
    for (const Page of html) expect(() => Page()).toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
    expect(helpPageMarkdown("sign-in-and-passwords", ORIGIN)).not.toContain("sign-up link");
    expect(nextHelpPage("plan-and-usage")?.slug).toBe("sign-in-and-passwords");
  });

  it("on: listed for the people who run the copy, then for the founder, who reads on to signing in", async () => {
    const { shownHelpPages, helpLlmsTxt, agentHelpPage, nextHelpPage, files, html } = await load(true);
    const slugs = shownHelpPages().map((p) => p.slug);
    expect(slugs.slice(slugs.indexOf("signup-links"), slugs.indexOf("sign-in-and-passwords"))).toEqual(SLUGS);
    for (const slug of SLUGS) {
      expect(helpLlmsTxt(ORIGIN)).toContain(`${ORIGIN}/help/${slug}.md`);
      expect(agentHelpPage(slug, ORIGIN).status).toBe(200);
    }
    expect(files.map((GET) => GET().status)).toEqual([200, 200]);
    for (const Page of html) expect(Page()).toBeTruthy();
    expect(nextHelpPage("start-your-brand")?.slug).toBe("sign-in-and-passwords");
  });

  it("on: Sign in and passwords says a founder needs to be on no list", async () => {
    const { helpPageMarkdown } = await load(true);
    const md = helpPageMarkdown("sign-in-and-passwords", ORIGIN)!;
    expect(md).toContain("or a sign-up link to start a brand of your own");
    expect(md).toContain(`[Start your brand](${ORIGIN}/help/start-your-brand.md)`);
    expect(md).toContain("Were you sent a sign-up link? Open it again instead");
    // The code screen's own words there.
    expect(md).toContain(AUTH_MESSAGES.codeHelpLinks);
    expect(md).not.toContain(AUTH_MESSAGES.codeHelp);
  });

  it("on: says where signing in brings back somebody who stopped half way, and whose address and policy their emails have", async () => {
    const md = (await load(true)).helpPageMarkdown("start-your-brand", ORIGIN)!;
    expect(md).toContain("but only in the browser you first opened the link in");
    expect(md).toContain("answers to your emails go to this YouGrow's address, not to you");
  });

  it("on: neither says every copy can verify a founder's domain, which needs Mandrill", async () => {
    const { helpPageMarkdown } = await load(true);
    expect(helpPageMarkdown("start-your-brand", ORIGIN)).toContain("Not every YouGrow can verify a domain.");
    expect(helpPageMarkdown("signup-links", ORIGIN)).toContain("They can do that only on a copy that sends with Mandrill.");
  });

  it("say what the screens say, in house style", async () => {
    const { helpPageMarkdown } = await load(true);
    const [links, start] = SLUGS.map((slug) => helpPageMarkdown(slug, ORIGIN)!) as [string, string];
    const W = SIGNUP_LINKS_WORDS;
    for (const words of [W.title, W.newLink, W.name, W.places, W.days, W.make, W.copy, W.end, W.brands, W.stop, W.start, W.tryAgain, "5 unless you change it, and up to 50", "30, up to 90"]) expect(links, words).toContain(words);
    for (const words of [START_WORDS.title, START_WORDS.nameTitle, START_WORDS.brandName, START_WORDS.website, START_WORDS.region, START_WORDS.make, START_WORDS.haveBrand, "of at least 12 characters", "via YouGrow"]) expect(start, words).toContain(words);
    for (const md of [links, start]) {
      expect(dashesIn(md)).toEqual([]);
      expect(aiTellsIn(md)).toEqual([]);
    }
  });

  it("names what the list says of a brand as the list does", async () => {
    const { helpPageMarkdown } = await load(true);
    const now = "2027-01-09T12:00:00.000Z";
    const line = brandLine({ state: "open", madeAt: "2027-01-04T09:00:00.000Z", openedAt: now, stoppedAt: null, link: "Harbour expo" }, now);
    expect(line).toContain("Last opened today. Link: Harbour expo.");
    const md = helpPageMarkdown("signup-links", ORIGIN);
    expect(md).toContain("**Last opened**");
    expect(md).toContain("the name of its link");
  });

  it("sends a founder to Plan and usage only where there are plans", async () => {
    expect((await load(true)).helpPageMarkdown("start-your-brand", ORIGIN)).toContain("starts on the Free plan");
    expect((await load(true, false)).helpPageMarkdown("start-your-brand", ORIGIN)).not.toContain("plan-and-usage");
  });
});
