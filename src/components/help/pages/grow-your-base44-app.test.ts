import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BASE44_SECRET } from "@/lib/connect/base44Code";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpPage, isHelpPageShown } from "@/lib/help/pages";
import { kitFiles } from "@/lib/sites/mcp/pageKit";
import GrowYourBase44AppHelp, { BASE44_PART, BASE44_SCRIPT } from "./grow-your-base44-app";
import ConnectYourProductHelp from "./connect-your-product";
import WaitlistOnAnyPageHelp from "./waitlist-on-any-page";

// Grow your Base44 app (Work task 34, BASE44_CONNECT_ENABLED): shown only with the switch on, in the
// screens' own words, and the pages beside it link to it only then.

const md = (body: () => unknown) => docToMarkdown(body() as Parameters<typeof docToMarkdown>[0], "https://app.example.com");

beforeEach(() => {
  for (const k of ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Grow your Base44 app", () => {
  it("is listed only while Built with Base44 is on", () => {
    const page = helpPage("grow-your-base44-app")!;
    expect(page).toMatchObject({ path: "/help/grow-your-base44-app", group: "product", onlyWhen: "base44" });
    expect(isHelpPageShown(page)).toBe(true);
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
  });

  it("quotes the wizard's and Home's words, and keeps the secret out of the chat", () => {
    const text = md(() => GrowYourBase44AppHelp());
    const C = BASE44_WORDS.connect;
    for (const label of [
      BASE44_WORDS.beta,
      BASE44_WORDS.builtLabel,
      BASE44_WORDS.builtBase44,
      BASE44_WORDS.stepsTitle,
      BASE44_WORDS.copyButton,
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
      BASE44_WORDS.card.title,
    ]) {
      expect(text, label).toContain(label);
    }
    expect(text).toContain(`\`${BASE44_SECRET}\``);
    expect(text).toContain("Never paste the secret into Base44's chat.");
    // In the order the step shows them: the prompt, then the secret, then publish.
    expect(text.indexOf(C.prompt.title)).toBeLessThan(text.indexOf(C.secret.title));
    expect(text.indexOf(C.secret.title)).toBeLessThan(text.indexOf(C.publish.title));
  });

  it("walks the product's Base44 panel, with Settings pointing to it", () => {
    const text = md(() => GrowYourBase44AppHelp());
    const P = BASE44_WORDS.panel;
    expect(text).toContain(`## ${P.title}`);
    for (const label of [P.secret.title, P.secret.body, P.secret.makeNew, P.secret.oldWorks, P.openGuide]) expect(text, label).toContain(label);
    // Base44's AI key only with BASE44_MCP_ENABLED on.
    expect(text).not.toContain(P.ai.title);
  });

  it("says who gets which emails, how to update an app that's connected, and what to do before revoking", () => {
    const text = md(() => GrowYourBase44AppHelp());
    expect(text).toContain("Everyone gets the welcome and the getting started emails, whether or not they said yes to marketing email");
    const update = text.slice(text.indexOf("## Update an app you've already connected"), text.indexOf("## When your app sends"));
    expect(update).toContain(BASE44_WORDS.copyButton);
    // An app connected with the first prompts deletes accounts in the old order. Who gets which emails is the journey's.
    expect(update).toContain("Do people get the welcome and nothing after it? That's in your journey, not your app");
    expect(update).toContain("a call that failed could leave them in YouGrow");
    expect(update).toContain("Publish the app in Base44");
    // Deleting an account needs the key, so the code comes out first.
    expect(text).toContain("it erases them in YouGrow first. If that doesn't work, their account stays");
    expect(text).toContain("ask Base44's AI to take out the code that sends your users to YouGrow and erases them there, then publish");
    expect(BASE44_WORDS.panel.revoke).toContain("ask Base44's AI to take out the code that sends your users to YouGrow and erases them there, then publish");
    // The step can say connected after a try in the editor.
    expect(text).toContain("your live app sends people only after that");
  });

  it("explains the waitlist only while page components are on", () => {
    expect(md(() => GrowYourBase44AppHelp())).toContain("## Put your waitlist in your app");
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "false");
    expect(md(() => GrowYourBase44AppHelp())).not.toContain("## Put your waitlist in your app");
  });

  it("shows the waitlist as get_page_kit gives it for a Base44 app: the script in index.html, the part with page-key", () => {
    const kit = kitFiles("base44", { script: "https://your-yougrow-address/sites.js", pageKey: "ygp_...", lookCss: null });
    expect(kit.map((f) => f.code)).toEqual([BASE44_SCRIPT, BASE44_PART]);
    const text = md(() => GrowYourBase44AppHelp());
    expect(text).toContain(BASE44_PART);
    expect(text).not.toContain('<yg-waitlist key="');
  });

  it("walks a key for Base44's AI, after connecting, only with BASE44_MCP_ENABLED on, in the screen's own words", () => {
    const heading = `## ${BASE44_WORDS.connect.next.ai}`;
    expect(md(() => GrowYourBase44AppHelp())).not.toContain(heading);
    for (const k of ["BASE44_MCP_ENABLED", "SITES_MCP_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"]) vi.stubEnv(k, "true");
    const text = md(() => GrowYourBase44AppHelp());
    expect(text).toContain(heading);
    expect(text.indexOf(heading)).toBeGreaterThan(text.indexOf(`## ${BASE44_WORDS.panel.title}`));
    const W = BASE44_WORDS.ai;
    const { next } = BASE44_WORDS.connect;
    const P = BASE44_WORDS.panel.ai;
    for (const words of [next.title, next.setUp, P.title, P.body, P.setUp, W.keyTitle, W.makeKey, W.signIn, W.signInNote, W.shownOnce, W.addTitle, W.askTitle, W.prompt, W.askText, BASE44_WORDS.learn.from]) {
      expect(text, words).toContain(words);
    }
    expect(text).toContain("The key is not the app secret");
  });

  it("gives the tag step for a base44.app address only while page addresses are on, and the domain route otherwise", () => {
    const off = md(() => GrowYourBase44AppHelp());
    expect(off).toContain("connect your own domain to the app in Base44 first");
    expect(off).not.toContain(PAGE_ADDRESS_WORDS.copyTag);
    expect(md(() => WaitlistOnAnyPageHelp())).not.toContain("## Pages on an address you can't add DNS records to");
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    const on = md(() => GrowYourBase44AppHelp());
    for (const label of [PAGE_ADDRESS_WORDS.title, PAGE_ADDRESS_WORDS.add, PAGE_ADDRESS_WORDS.copyTag, PAGE_ADDRESS_WORDS.check, PAGE_ADDRESS_WORDS.states.proven]) expect(on, label).toContain(label);
    expect(on).toContain("/help/waitlist-on-any-page.md");
    const any = md(() => WaitlistOnAnyPageHelp());
    expect(any).toContain("## Pages on an address you can't add DNS records to");
    expect(any).toContain(PAGE_ADDRESS_WORDS.results.not_in_head);
    // Page addresses are in beta, open to every brand.
    expect(any).toContain(PAGE_ADDRESS_WORDS.beta);
  });

  it("is linked from Connect your product and Put your waitlist on any page only while the switch is on", () => {
    expect(md(() => ConnectYourProductHelp())).toContain("/help/grow-your-base44-app.md");
    expect(md(() => WaitlistOnAnyPageHelp())).toContain("/help/grow-your-base44-app.md");
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    expect(md(() => ConnectYourProductHelp())).not.toContain("grow-your-base44-app");
    expect(md(() => WaitlistOnAnyPageHelp())).not.toContain("grow-your-base44-app");
  });
});
