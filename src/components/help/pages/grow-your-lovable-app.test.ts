import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOVABLE } from "@/lib/connect/builders/lovable";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { lovableHeadCode } from "@/lib/connect/lovableCode";
import { LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { buildLovablePrompt } from "@/lib/connect/lovablePrompt";
import { LOVABLE_WORDS } from "@/lib/connect/lovableWords";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpPage, isHelpPageShown, nextHelpPage } from "@/lib/help/pages";
import { kitFiles } from "@/lib/sites/mcp/pageKit";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import ConnectYourProductHelp from "./connect-your-product";
import GrowYourBase44AppHelp from "./grow-your-base44-app";
import GrowYourLovableAppHelp, { LOVABLE_PART, LOVABLE_SCRIPT } from "./grow-your-lovable-app";
import WaitlistOnAnyPageHelp from "./waitlist-on-any-page";

// Grow your Lovable app (Work task 85, LOVABLE_CONNECT_ENABLED): shown only with the switch on, in the
// screens' own words, and the pages beside it name Lovable only then.

const md = (body: () => unknown) => docToMarkdown(body() as Parameters<typeof docToMarkdown>[0], "https://app.example.com");

beforeEach(() => {
  for (const k of ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Grow your Lovable app", () => {
  it("is listed only while Built with Lovable is on, after Base44's page", () => {
    const page = helpPage("grow-your-lovable-app")!;
    expect(page).toMatchObject({ path: "/help/grow-your-lovable-app", group: "product", onlyWhen: "lovable" });
    expect(isHelpPageShown(page)).toBe(true);
    expect(nextHelpPage("grow-your-base44-app")?.slug).toBe("grow-your-lovable-app");
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
    expect(nextHelpPage("grow-your-base44-app")?.slug).toBe("invite-your-waitlist");
  });

  it("quotes the steps' and Home's words, in the order they show, and keeps the secret out of the chat", () => {
    const text = md(() => GrowYourLovableAppHelp());
    const C = LOVABLE_WORDS.connect;
    for (const label of [
      LOVABLE_WORDS.beta,
      BUILT_WORDS.label,
      LOVABLE.label,
      LOVABLE_WORDS.stepsTitle,
      C.prompt.title,
      C.secret.title,
      C.secret.copyName,
      C.secret.copySecret,
      C.secret.show,
      C.publish.title,
      C.publish.connectedTitle,
      C.publish.wrongTitle,
      C.details,
      C.done,
      LOVABLE_WORDS.noPrompt,
      LOVABLE_WORDS.card.title,
      LOVABLE_WORDS.card.waitlist.title,
      LOVABLE_WORDS.card.signups.title,
      LOVABLE_WORDS.card.welcome.title,
    ]) {
      expect(text, label).toContain(label);
    }
    expect(text).toContain(`\`${LOVABLE_SECRET}\``);
    expect(text).toContain("Never paste the secret into a message in Lovable's chat");
    expect(text.indexOf(C.prompt.title)).toBeLessThan(text.indexOf(C.secret.title));
    expect(text.indexOf(C.secret.title)).toBeLessThan(text.indexOf(C.publish.title));
  });

  it("walks the product's Lovable panel, and Built with for a product already connected", () => {
    const text = md(() => GrowYourLovableAppHelp());
    const P = LOVABLE_WORDS.panel;
    expect(text).toContain(`## ${P.title}`);
    for (const label of [P.secret.title, P.secret.body, P.secret.makeNew, P.secret.oldWorks, P.openGuide, BUILT_WORDS.setting.label]) expect(text, label).toContain(label);
  });

  it("keeps the same product, and its journeys, for an app moved here that YouGrow already knew", () => {
    const text = md(() => GrowYourLovableAppHelp());
    // Said before the first step, which would make a second product with everyone in YouGrow twice.
    const connect = text.slice(text.indexOf("## Connect your Lovable app"), text.indexOf("**Connect a product**"));
    expect(connect).toMatch(/YouGrow already knew it there\? Don't connect it again\. Start at \[Moved your app to Lovable\?\]/);
    const moved = text.slice(text.indexOf("## Moved your app to Lovable?"), text.indexOf("## When your app sends"));
    for (const part of ["keep the same product, so its journeys carry on", `choose **Lovable** under **${BUILT_WORDS.setting.label}**`, "sends the people you moved by their old user ids", "stop there", "give it the one your old app uses", "put the new one in both apps"]) expect(moved, part).toContain(part);
    // The links change last: until the Lovable app is live they would lead nowhere.
    expect(moved.indexOf("turn the old app off")).toBeGreaterThan(-1);
    expect(moved.indexOf("**Allowed link domains**")).toBeGreaterThan(moved.indexOf("turn the old app off"));
    expect(moved).not.toMatch(/revoke|pause/i);
  });

  it("says to add the app's steps before a journey, then to have the app send them, before anyone is told to do what they've done", () => {
    const text = md(() => GrowYourLovableAppHelp());
    const steps = text.slice(text.indexOf("## Your app's getting started steps"), text.indexOf("## Moved your app to Lovable?"));
    expect(steps).toContain("**Catalog** tab before you build a journey: without them, the 7-day journey can't be published");
    expect(steps).toContain("Copy the prompt again from the **Integration guide**");
    expect(steps).toContain("Until your app sends them, YouGrow takes every step as not done");
    // The part it names is there once the catalog has a step, and only then: the first prompt pasted had none.
    const prompt = (list: Array<{ id: string; label: string; completion: string; how: null; per: null }>) =>
      buildLovablePrompt({ productName: "Fernhill", keyId: "ygk_fernhill", origin: "https://app.example.com", docs: false, steps: list, facts: [], proposed: { steps: false, facts: false } });
    const part = steps.match(/only its (.+?) part is new/)![1]!;
    expect(prompt([{ id: "first_plant", label: "Add your first plant", completion: "", how: null, per: null }])).toMatch(new RegExp(`^#### \\d+\\. ${part}$`, "m"));
    expect(prompt([])).not.toContain(part);
  });

  it("says who gets more than the welcome, and to test with an address that is sent", () => {
    const text = md(() => GrowYourLovableAppHelp());
    expect(text).toContain("Someone who hasn't said yes to marketing email gets the welcome and nothing after it");
    expect(text).toContain("made up ones at `example.com` are never sent");
    expect(LOVABLE_WORDS.connect.publish.body).toContain("one at example.com isn't sent");
  });

  it("explains the waitlist only while page components are on, with the script and part the guide gives", () => {
    const text = md(() => GrowYourLovableAppHelp());
    expect(text).toContain("## Put your waitlist in your app");
    expect(LOVABLE_SCRIPT).toBe(lovableHeadCode("older", { script: "https://your-yougrow-address/sites.js" }));
    expect(LOVABLE_PART).toBe(kitFiles("react", { script: "", pageKey: "ygp_...", lookCss: null })[1]!.code);
    for (const code of [LOVABLE_SCRIPT, LOVABLE_PART]) expect(text).toContain(code);
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "false");
    expect(md(() => GrowYourLovableAppHelp())).not.toContain("## Put your waitlist in your app");
  });

  it("gives the tag step for a lovable.app address only while page addresses are on, and the domain route otherwise", () => {
    const off = md(() => GrowYourLovableAppHelp());
    expect(off).toContain("connect your own domain to the app in Lovable first");
    expect(off).not.toContain(PAGE_ADDRESS_WORDS.copyTag);
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    const on = md(() => GrowYourLovableAppHelp());
    for (const label of [PAGE_ADDRESS_WORDS.title, PAGE_ADDRESS_WORDS.add, PAGE_ADDRESS_WORDS.copyTag, PAGE_ADDRESS_WORDS.check, PAGE_ADDRESS_WORDS.states.proven]) expect(on, label).toContain(label);
  });

  it("keeps to the house style", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    const prose = md(() => GrowYourLovableAppHelp()).replace(/```[\s\S]*?```/g, "");
    for (const line of prose.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("the pages beside it", () => {
  const pages = { product: () => ConnectYourProductHelp(), anyPage: () => WaitlistOnAnyPageHelp(), base44: () => GrowYourBase44AppHelp() };

  it("point to it, and to Built with in Settings, while the switch is on", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    expect(md(pages.product)).toContain("/help/grow-your-lovable-app.md");
    expect(md(pages.product)).toContain(BUILT_WORDS.setting.label);
    expect(md(pages.anyPage)).toContain("/help/grow-your-lovable-app.md");
    expect(md(pages.anyPage)).toContain("yourapp.base44.app or yourapp.lovable.app");
    expect(md(pages.base44)).toContain(`Choose Base44 under ${BUILT_WORDS.setting.label} on its Settings tab.`);
  });

  it("say nothing of it with the switch off: only that a waitlist fits a Lovable page, as before", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    for (const [name, page] of Object.entries(pages)) {
      const text = md(page);
      expect(text, name).not.toMatch(/grow-your-lovable-app|lovable\.app/);
      expect(text, name).not.toContain(BUILT_WORDS.setting.label);
    }
    expect(md(pages.product)).not.toMatch(/Lovable/);
    expect(md(pages.base44)).not.toMatch(/Lovable/);
    expect(md(pages.base44)).toContain("Connect it again and choose Base44");
    expect(md(pages.anyPage).match(/Lovable/g)).toHaveLength(1);
  });
});
