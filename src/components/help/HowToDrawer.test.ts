import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ComponentType } from "react";
import { TURNED_DOWN_WORDS } from "@/lib/lifecycle/turnedDownWords";
import { SWITCH_NAMES } from "@/lib/switches/names";
import type { BuildersHelp, HelpBodyProps } from "@/lib/help/pages";
import { PAGE_REFUSALS } from "@/lib/oauth/words";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HELP_LOADERS } from "./loaders";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));

// The How to drawer renders in the browser, where server switches read off, so it tells each help
// body what the admin shell was given: with sharing and the join on, the drawer's pages say the same
// as /help does (Connectors 3).
describe("the How to drawer's help bodies", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("passes on sharing and the join from the shell", async () => {
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ sharing: false, join: false });
    expect(drawerBodyProps({ sharing: true, join: true } as never)).toMatchObject({ sharing: true, join: true });
  });

  it("passes on getting to know a new brand, and its voice, from the shell", async () => {
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ onboarding: false, onboardingVoice: false });
    expect(drawerBodyProps({ onboarding: true, onboardingVoice: true } as never)).toMatchObject({ onboarding: true, onboardingVoice: true });
  });

  describe("on app builders (Work task 85)", () => {
    // As in the browser: every server switch reads off.
    beforeEach(() => SWITCH_NAMES.forEach((name) => vi.stubEnv(name, "")));
    const page = async (slug: string, builders: BuildersHelp) => {
      const { drawerBodyProps } = await import("./HowToDrawer");
      const Body = (await HELP_LOADERS[slug]!()).default;
      return renderToStaticMarkup(createElement(Body, drawerBodyProps({ builders, sitesKeys: true, mcpSignIn: true } as never)));
    };
    const ALL = { on: { base44: true, lovable: true, n8n: true }, anyPage: true, tagAddresses: true, base44Ai: true, lovableAi: true };

    it("names each one that is on, as /help does", async () => {
      const { drawerBodyProps } = await import("./HowToDrawer");
      expect(drawerBodyProps(null)).toMatchObject({ builders: {} });
      for (const slug of ["connect-your-product", "waitlist-on-any-page"]) {
        const named = async (on: BuildersHelp["on"]) => {
          const html = await page(slug, { on });
          return ["/help/grow-your-base44-app", "/help/grow-your-lovable-app"].map((path) => html.includes(path));
        };
        expect(await named({ base44: true, lovable: true }), slug).toEqual([true, true]);
        expect(await named({ base44: true, lovable: false }), slug).toEqual([true, false]);
        expect(await named({ lovable: true }), slug).toEqual([false, true]);
        expect(await named(undefined), slug).toEqual([false, false]);
      }
      // n8n has no pages to put a waitlist on, so only Connect your product names it.
      const names = async (slug: string) => (await page(slug, { on: { n8n: true } })).includes("/help/connect-your-n8n-product");
      expect([await names("connect-your-product"), await names("waitlist-on-any-page")]).toEqual([true, false]);
    });

    it("shows the section each of their pages' links goes to", async () => {
      const slugs = ["connect-your-product", "waitlist-on-any-page", "grow-your-base44-app", "grow-your-lovable-app", "connect-your-n8n-product", "work-keys", "connect-an-ai-app"];
      const shown = Object.fromEntries(await Promise.all(slugs.map(async (slug) => [slug, await page(slug, ALL)] as const)));
      const links = slugs.flatMap((from) => [...shown[from]!.matchAll(/href="\/help\/([a-z0-9-]+)#([a-z0-9-]+)"/g)].map(([, to, id]) => ({ from, to: to!, id: id! })));
      const among = links.filter((l) => l.to in shown);
      for (const id of ["waitlist", "address", "domain", "base44-ai", "make-a-key", "lovable-ai", "connected-apps"]) expect(among.map((l) => l.id), id).toContain(id);
      for (const { from, to, id } of among) expect(shown[to], `${from} links to ${to}#${id}`).toContain(`id="${id}"`);
    });

    it("says how Lovable's AI connects only while the shell says it can", async () => {
      for (const slug of ["grow-your-lovable-app", "work-keys", "connect-an-ai-app"]) {
        expect(await page(slug, ALL), slug).toMatch(/lovable-ai/);
        expect(await page(slug, { ...ALL, lovableAi: false }), slug).not.toMatch(/lovable-ai|Lovable&#x27;s Connectors/);
      }
      // Its sign in is refused either way, and the pages that list sign in messages give the one its page shows.
      for (const slug of ["work-keys", "connect-an-ai-app"]) {
        const shown = async (b: BuildersHelp) => {
          const html = await page(slug, b);
          return [PAGE_REFUSALS.lovable_key, PAGE_REFUSALS.builder_off].map((line) => html.includes(line.replace(/'/g, "&#x27;")));
        };
        expect([await shown(ALL), await shown({ ...ALL, lovableAi: false })], slug).toEqual([[true, false], [false, true]]);
      }
    });

    it("is told by the one object the layout gives the shell, each part by its own switches", async () => {
      const { buildersHelp } = await import("@/lib/help/builders");
      expect(buildersHelp()).toEqual({ on: { base44: false, lovable: false, n8n: false }, anyPage: false, tagAddresses: false, base44Ai: false, lovableAi: false });
      for (const name of SWITCH_NAMES) vi.stubEnv(name, "true");
      expect(buildersHelp()).toEqual(ALL);
      vi.stubEnv("LOVABLE_CONNECT_ENABLED", "");
      expect(buildersHelp()).toEqual({ ...ALL, on: { base44: true, lovable: false, n8n: true }, lovableAi: false });
      vi.stubEnv("LOVABLE_CONNECT_ENABLED", "true");
      for (const need of ["LOVABLE_MCP_ENABLED", "LIFECYCLE_ENABLED"]) {
        vi.stubEnv(need, "");
        expect(buildersHelp().lovableAi, need).toBe(false);
        vi.stubEnv(need, "true");
      }
      vi.stubEnv("LOVABLE_MCP_ENABLED", "");
      expect(buildersHelp()).toEqual({ ...ALL, lovableAi: false });
      expect(readFileSync(join(process.cwd(), "src/app/admin/layout.tsx"), "utf8")).toContain("builders={buildersHelp()}");
    });
  });

  it("shows Tell Vizzy about your business on Get set up with the shell's value, as in the browser", async () => {
    vi.stubEnv("ONBOARDING_ENABLED", "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    const GetSetUp = (await import("./pages/get-set-up")).default as ComponentType<HelpBodyProps>;
    expect(renderToStaticMarkup(createElement(GetSetUp, drawerBodyProps({ onboarding: true } as never)))).toContain("Tell Vizzy about your business");
    expect(renderToStaticMarkup(createElement(GetSetUp, drawerBodyProps(null)))).not.toContain("Tell Vizzy about your business");
  });

  it("passes on Paste a list, and pasting into Ask Vizzy, from the shell", async () => {
    vi.stubEnv("RAISE_PASTE_ENABLED", "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ paste: false, vizzyPaste: false });
    expect(drawerBodyProps({ paste: true, vizzyPaste: true } as never)).toMatchObject({ paste: true, vizzyPaste: true });
    const Review = (await import("./pages/review-and-approvals")).default as ComponentType<HelpBodyProps>;
    expect(renderToStaticMarkup(createElement(Review, drawerBodyProps({ paste: true } as never)))).toContain("Pasted lists");
    expect(renderToStaticMarkup(createElement(Review, drawerBodyProps(null)))).not.toContain("Pasted lists");
  });

  it("passes on sign-up links from the shell, so Sign in and passwords says a founder can use one too", async () => {
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ signupLinks: false });
    const Passwords = (await import("./pages/sign-in-and-passwords")).default as ComponentType<HelpBodyProps>;
    expect(renderToStaticMarkup(createElement(Passwords, drawerBodyProps({ signupLinks: true } as never)))).toContain("/help/start-your-brand");
    expect(renderToStaticMarkup(createElement(Passwords, drawerBodyProps(null)))).not.toContain("sign-up link");
    expect(readFileSync(join(process.cwd(), "src/app/admin/layout.tsx"), "utf8")).toContain("signupLinks={isSignupLinksEnabled()}");
  });

  it("passes on starting with an idea from the shell, so Brand map says what research reads without a website", async () => {
    vi.stubEnv("IDEA_START_ENABLED", "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ ideaStart: false });
    const BrandMap = (await import("./pages/brand-map")).default as ComponentType<HelpBodyProps>;
    expect(renderToStaticMarkup(createElement(BrandMap, drawerBodyProps({ ideaStart: true } as never)))).toContain("With no website");
    expect(renderToStaticMarkup(createElement(BrandMap, drawerBodyProps(null)))).not.toContain("With no website");
    expect(readFileSync(join(process.cwd(), "src/app/admin/layout.tsx"), "utf8")).toContain("ideaStart={isIdeaStartEnabled()}");
  });

  it("passes on ideas and their words from the shell", async () => {
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ ideas: false, ideaWords: false });
    expect(drawerBodyProps({ ideas: true, ideaWords: true } as never)).toMatchObject({ ideas: true, ideaWords: true });
  });

  it("passes on Work and Vizzy's Work tools from the shell, so Work's help says what /help says", async () => {
    vi.stubEnv("WORK_ENABLED", "");
    vi.stubEnv("WORK_VIZZY_ENABLED", "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ work: false, workVizzy: false });
    const props = drawerBodyProps({ work: true, workVizzy: true } as never);
    expect(props).toMatchObject({ work: true, workVizzy: true });
    const Work = (await import("./pages/work")).default as ComponentType<HelpBodyProps>;
    const Review = (await import("./pages/review-and-approvals")).default as ComponentType<HelpBodyProps>;
    expect(renderToStaticMarkup(createElement(Work, props))).toContain("Tasks Vizzy suggests");
    expect(renderToStaticMarkup(createElement(Review, props))).toContain("Checks due today");
    const off = drawerBodyProps(null);
    expect(renderToStaticMarkup(createElement(Work, off))).not.toContain("Tasks Vizzy suggests");
    expect(renderToStaticMarkup(createElement(Review, off))).not.toContain("Checks due today");
  });

  it("passes on Work's delivery line from the shell, so Work's help and Connected accounts say what /help says", async () => {
    // As in the browser: the server switches read off.
    vi.stubEnv("WORK_ENABLED", "");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ workDelivery: false });
    const props = drawerBodyProps({ work: true, workDelivery: true } as never);
    expect(props).toMatchObject({ workDelivery: true });
    const Work = (await import("./pages/work")).default as ComponentType<HelpBodyProps>;
    const Accounts = (await import("./pages/connected-accounts")).default as ComponentType<HelpBodyProps>;
    expect(renderToStaticMarkup(createElement(Work, props))).toContain('id="delivery"');
    expect(renderToStaticMarkup(createElement(Accounts, props))).toContain("three more reads: pull requests, checks and commit statuses");
    const off = drawerBodyProps(null);
    expect(renderToStaticMarkup(createElement(Work, off))).not.toContain('id="delivery"');
    expect(renderToStaticMarkup(createElement(Accounts, off))).not.toContain("commit statuses");
  });

  it("passes on the Mailchimp row from the shell, so Connected accounts says how to connect it", async () => {
    // As in the browser: the server switch reads off.
    vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject({ mailchimpConnect: false });
    const props = drawerBodyProps({ mailchimpConnect: true } as never);
    const Accounts = (await import("./pages/connected-accounts")).default as ComponentType<HelpBodyProps>;
    expect(renderToStaticMarkup(createElement(Accounts, props))).toContain('id="mailchimp"');
    expect(renderToStaticMarkup(createElement(Accounts, drawerBodyProps(null)))).not.toContain("Mailchimp");
  });

  it("shows the shared connection sections of Connected data and Brands in your organisation with the shell's values on", async () => {
    // As in the browser: the server switches read off.
    vi.stubEnv("CONNECTORS_SHARING_ENABLED", "");
    vi.stubEnv("ORGANISATION_JOIN_ENABLED", "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    const props = drawerBodyProps({ sharing: true, join: true } as never);
    const ConnectedData = (await import("./pages/connected-data")).default as ComponentType<HelpBodyProps>;
    const OrganisationBrands = (await import("./pages/organisation-brands")).default as ComponentType<HelpBodyProps>;
    expect(renderToStaticMarkup(createElement(ConnectedData, props))).toContain("A part from your organisation");
    expect(renderToStaticMarkup(createElement(OrganisationBrands, props))).toContain("Its parts from your organisation stop at once");
    const off = drawerBodyProps(null);
    expect(renderToStaticMarkup(createElement(ConnectedData, off))).not.toContain("A part from your organisation");
  });

  /** What is learned and kept, each with the switch that is its own. */
  const LEARNING = {
    introLearning: "RAISE_INTRO_LEARNING_ENABLED",
    articleLearning: "BLOG_EDITS_LEARNING_ENABLED",
    whatsNewLearning: "WHATS_NEW_LEARNING_ENABLED",
    workLearning: "WORK_DRAFT_LEARNING_ENABLED",
    decisionLearning: "WORK_DECISION_LEARNING_ENABLED",
    angleLearning: "ANGLE_LEARNING_ENABLED",
    whatsNewPicksLearning: "WHATS_NEW_PICKS_LEARNING_ENABLED",
    kindLearning: "WORK_KIND_LEARNING_ENABLED",
    imagePicks: "IMAGE_PICKS_LEARNING_ENABLED",
    notesRemovedRest: "NOTES_REMOVED_REST_ENABLED",
    linesTurnedDown: "LIFECYCLE_PICKS_LEARNING_ENABLED",
    signalCutoffs: "SIGNAL_CUTOFF_LEARNING_ENABLED",
    refreshReasons: "REFRESH_REASON_LEARNING_ENABLED",
    quietAfter: "INVESTOR_QUIET_LEARNING_ENABLED",
  };
  const all = (on: boolean) => Object.fromEntries([...Object.keys(LEARNING), "draftsKept", "picksKept", "resultsKept"].map((k) => [k, on]));

  it("is told what this copy learns and keeps by the one object the layout gives the shell, each by its own switch", async () => {
    const { learningHelpProps } = await import("@/lib/help/learning");
    for (const name of SWITCH_NAMES) vi.stubEnv(name, "");
    expect(learningHelpProps()).toEqual(all(false));
    for (const name of SWITCH_NAMES) vi.stubEnv(name, "true");
    expect(learningHelpProps()).toEqual(all(true));
    for (const [prop, name] of Object.entries(LEARNING)) {
      vi.stubEnv(name, "");
      expect(learningHelpProps(), name).toEqual({ ...all(true), [prop]: false });
      vi.stubEnv(name, "true");
    }
    expect(readFileSync(join(process.cwd(), "src/app/admin/layout.tsx"), "utf8")).toContain("learning={learningHelpProps()}");
  });

  it("says on /help each place that learns by counting, or from decisions, only while its own switch is on, on every page that names it", async () => {
    const { HELP_BODIES } = await import("./bodies");
    const pages: Record<string, Array<keyof typeof HELP_BODIES>> = {
      kindLearning: ["what-yougrow-learned", "work"],
      imagePicks: ["what-yougrow-learned", "your-brand"],
      notesRemovedRest: ["what-yougrow-learned", "your-brand", "write-and-schedule"],
      linesTurnedDown: ["what-yougrow-learned", "review-and-approvals", "onboarding-journeys"],
      signalCutoffs: ["what-yougrow-learned", "review-and-approvals", "connected-data"],
      refreshReasons: ["what-yougrow-learned", "write-and-schedule", "brand-map"],
      quietAfter: ["what-yougrow-learned", "review-and-approvals", "investors-and-funding"],
      decisionLearning: ["what-yougrow-learned", "work"],
    };
    // As /help draws them: told nothing, each reads its switches.
    const page = (slug: string, props: Record<string, boolean> = {}) => renderToStaticMarkup(createElement(HELP_BODIES[slug] as ComponentType<HelpBodyProps>, props as HelpBodyProps));
    for (const name of SWITCH_NAMES) vi.stubEnv(name, "true");
    for (const [prop, slugs] of Object.entries(pages)) {
      const name = LEARNING[prop as keyof typeof LEARNING];
      for (const slug of slugs) {
        const on = page(slug);
        vi.stubEnv(name, "");
        const off = page(slug);
        vi.stubEnv(name, "true");
        expect(on, `${slug} with ${name} on`).not.toBe(off);
        expect(on === page(slug, { [prop]: true }), `${slug} with ${name} on`).toBe(true);
        expect(off === page(slug, { [prop]: false }), `${slug} with ${name} off`).toBe(true);
      }
    }
  });

  it("says in the drawer what is learned as /help says it, with every switch read as off in the browser", async () => {
    for (const name of SWITCH_NAMES) vi.stubEnv(name, "");
    const { drawerBodyProps } = await import("./HowToDrawer");
    expect(drawerBodyProps(null)).toMatchObject(all(false));
    const told = drawerBodyProps({ loops: true, learning: all(true) } as never);
    expect(told).toMatchObject(all(true));
    for (const prop of Object.keys(all(true))) expect(drawerBodyProps({ loops: true, learning: { ...all(true), [prop]: false } } as never), prop).toMatchObject({ ...all(true), [prop]: false });
    const Learned = (await import("./pages/what-yougrow-learned")).default as ComponentType<HelpBodyProps>;
    const Review = (await import("./pages/review-and-approvals")).default as ComponentType<HelpBodyProps>;
    const page = renderToStaticMarkup(createElement(Learned, told));
    for (const id of ["intros", "articles", "whats-new", "work", "work-decisions", "angles", "whats-new-ticks", "picks-counted", "drafts-kept", "picks-kept"]) expect(page, id).toContain(`id="${id}"`);
    expect(renderToStaticMarkup(createElement(Review, told))).toContain(TURNED_DOWN_WORDS.section);
    const off = drawerBodyProps({ loops: true } as never);
    expect(renderToStaticMarkup(createElement(Learned, off))).not.toContain('id="picks-counted"');
    expect(renderToStaticMarkup(createElement(Review, off))).not.toContain(TURNED_DOWN_WORDS.section);
  });
});
