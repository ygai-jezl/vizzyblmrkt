import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOVABLE } from "@/lib/connect/builders/lovable";
import { BUILT_WORDS, proposedWords } from "@/lib/connect/builders/words";
import { lovableHeadCode } from "@/lib/connect/lovableCode";
import { LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { buildLovablePrompt } from "@/lib/connect/lovablePrompt";
import { LOVABLE_WORDS } from "@/lib/connect/lovableWords";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpPage, isHelpPageShown, nextHelpPage } from "@/lib/help/pages";
import { kitFiles } from "@/lib/sites/mcp/pageKit";
import { LOVABLE_PRODUCTS_WORDS, PRODUCTS_WORDS, SHARED_DAILY_CAP } from "@/lib/sites/mcp/words";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { connectLines, KEYS_PAGE_COPY } from "@/lib/work/keys/screenWords";
import ConnectAnAiAppHelp from "./connect-an-ai-app";
import ConnectYourProductHelp from "./connect-your-product";
import GrowYourBase44AppHelp from "./grow-your-base44-app";
import GrowYourLovableAppHelp, { LOVABLE_PART, LOVABLE_SCRIPT } from "./grow-your-lovable-app";
import WaitlistOnAnyPageHelp from "./waitlist-on-any-page";
import WorkKeysHelp from "./work-keys";

// Grow your Lovable app (Work task 85, LOVABLE_CONNECT_ENABLED): shown only with the switch on, in the
// screens' own words, and the pages beside it name Lovable only then.

const md = (body: () => unknown) => docToMarkdown(body() as Parameters<typeof docToMarkdown>[0], "https://app.example.com");
/** What a key for Lovable's AI needs, besides Built with Lovable and its own switch, and what lets other apps sign in. */
const SIGN_IN_ON = ["SITES_MCP_ENABLED", "MCP_SIGN_IN_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"];
const aiOn = () => [...SIGN_IN_ON, "LIFECYCLE_ENABLED", "LOVABLE_MCP_ENABLED"].forEach((k) => vi.stubEnv(k, "true"));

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

  it("says who gets which emails, and to test with an address that is sent", () => {
    const text = md(() => GrowYourLovableAppHelp());
    expect(text).toContain("Everyone gets the welcome and the getting started emails, whether or not they said yes to marketing email");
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

  it("walks making a key for Lovable's AI only with LOVABLE_MCP_ENABLED on, in the steps' own words and Lovable's form's", () => {
    const W = LOVABLE_WORDS.ai;
    const P = LOVABLE_WORDS.panel.ai;
    const N = LOVABLE_WORDS.connect.next;
    const TITLE = `## ${N.ai}`;
    SIGN_IN_ON.forEach((k) => vi.stubEnv(k, "true"));
    expect(md(() => GrowYourLovableAppHelp())).not.toContain(TITLE);
    expect(md(() => GrowYourLovableAppHelp())).not.toContain(P.title);
    aiOn();
    const text = md(() => GrowYourLovableAppHelp());
    const section = text.slice(text.indexOf(TITLE), text.indexOf("## Moved your app to Lovable?"));
    for (const said of [W.intro, W.signInNote, W.shownOnce, W.prompt]) expect(section).toContain(said);
    for (const label of [N.title, N.setUp, P.title, P.setUp, W.keyTitle, W.makeKey, W.signIn, W.copy, W.addTitle, "Connectors", "Add custom", "MCP server", "Authentication", "Add server", KEYS_PAGE_COPY.revoke, proposedWords(LOVABLE.label).from]) {
      expect(section, label).toContain(`**${label}**`);
    }
    // Every field Lovable's form asks for, as the settings under the key name it.
    const fields = connectLines("lovable", { mcp: "https://app.example.com/api/mcp/work", rest: "https://app.example.com/api/v2/work" }).settings!;
    for (const f of fields) if (f.label !== "Token") expect(section, f.label).toContain(`**${f.label}**`);
    for (const value of ["Bearer token or API key", "Only me"]) expect(fields.map((f) => f.value)).toContain(value);
    for (const value of ["Bearer token or API key", "Only me"]) expect(section).toContain(`**${value}**`);
    // In the order they're done: make the key, add it in Lovable, ask, review, then have the app send the steps.
    const at = [W.makeKey, "Add custom", "Add server", W.prompt, "**Add selected to the catalog**", "Get the YouGrow connect kit again"].map((w) => section.indexOf(w));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(section).toContain("New ones come ticked: untick what isn't right. Fill in **Your app's web address**, so the buttons in your emails have a link. Then press **Add selected to the catalog**. Nothing changes until you do.");
    // What it is held to, what it can't do on Free, how to stop it, and how to swap a key Lovable can't change.
    expect(section).toContain("It acts as you, in that brand only.");
    expect(section).toContain("On a plan whose keys only read, such as Free, or if you're not an admin, it can't propose.");
    expect(section).toContain("Your app keeps sending its sign ups.");
    expect(section).toMatch(/runs out after 90 days: Lovable has no way to change the key .+ press \*\*Disconnect\*\*, then add it again with the new key\./);
    // Nothing of the way it used to connect, but that it's gone.
    expect(section).not.toMatch(/OAuth|press \*\*Allow|ygs_/);
    expect(section).not.toContain(LOVABLE_SECRET);
  });

  it("says what to do about each thing Lovable's AI may pass on, only while a key can be made for it", () => {
    const { noProducts, noApp, codeMapWaiting, learning, dailyCap } = LOVABLE_PRODUCTS_WORDS;
    const table = () => {
      const text = md(() => GrowYourLovableAppHelp());
      return text.slice(text.indexOf("## If you see a message"));
    };
    for (const line of [noProducts, noApp, codeMapWaiting, learning, dailyCap]) expect(table(), line).not.toContain(line);
    aiOn();
    for (const line of [noProducts, noApp, codeMapWaiting, learning, dailyCap]) expect(table(), line).toContain(line);
  });

  it("keeps to the house style", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    aiOn();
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

  it("say Lovable's AI connects with a key and doesn't sign in, with a link to its steps, only while a key can be made", () => {
    const beside = { workKeys: () => WorkKeysHelp(), aiApp: () => ConnectAnAiAppHelp() };
    SIGN_IN_ON.forEach((k) => vi.stubEnv(k, "true"));
    for (const [name, page] of Object.entries(beside)) expect(md(page), name).not.toMatch(/lovable/i);
    aiOn();
    // Straight to its section, not the top of a long page.
    for (const [name, page] of Object.entries(beside)) {
      expect(md(page), name).toContain("(https://app.example.com/help/grow-your-lovable-app.md)");
      expect(renderToStaticMarkup(page()), name).toContain('href="/help/grow-your-lovable-app#lovable-ai"');
      expect(md(page), name).not.toMatch(/Lovable's AI signs in/);
    }
    expect(md(beside.workKeys)).toContain("Lovable's AI doesn't sign in: it connects with a key of its own.");
    expect(md(beside.aiApp)).toContain("Its AI connects with a key instead");
  });

  it("give a Lovable key's settings on Work keys beside Base44's, each only while it can be made", () => {
    SIGN_IN_ON.forEach((k) => vi.stubEnv(k, "true"));
    const shown = () => {
      const text = md(() => WorkKeysHelp());
      return (["base44", "lovable"] as const).map((app) => {
        const l = connectLines(app, { mcp: "https://your-yougrow-address/api/mcp/work", rest: "https://your-yougrow-address/api/v2/work" });
        return [text.includes(`For an app built with ${l.label}, pick ${l.label}.`), text.includes(l.lines.join("\n")), text.includes(l.note)];
      });
    };
    const [NO, YES] = [[false, false, false], [true, true, true]];
    expect(shown()).toEqual([NO, NO]);
    aiOn();
    expect(shown()).toEqual([NO, YES]);
    vi.stubEnv("BASE44_MCP_ENABLED", "true");
    expect(shown()).toEqual([YES, YES]);
    expect(md(() => WorkKeysHelp())).toContain(KEYS_PAGE_COPY.opensProductsLovable.replace(/^Products: /, ""));
  });

  it("quote the day's limit on proposals as Base44's AI hears it, which names neither once Lovable's shares it", () => {
    for (const k of [...SIGN_IN_ON, "BASE44_MCP_ENABLED"]) vi.stubEnv(k, "true");
    expect(md(pages.base44)).toContain(PRODUCTS_WORDS.dailyCap);
    aiOn();
    expect(md(pages.base44)).toContain(SHARED_DAILY_CAP);
    expect(md(pages.base44)).not.toContain(PRODUCTS_WORDS.dailyCap);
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
