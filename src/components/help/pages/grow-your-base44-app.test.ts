import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BASE44_SECRET } from "@/lib/connect/base44Code";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpPage, isHelpPageShown } from "@/lib/help/pages";
import GrowYourBase44AppHelp from "./grow-your-base44-app";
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
    for (const label of [BASE44_WORDS.builtLabel, BASE44_WORDS.builtBase44, BASE44_WORDS.stepsTitle, BASE44_WORDS.copyTitle, BASE44_WORDS.next, BASE44_WORDS.card.title]) {
      expect(text, label).toContain(label);
    }
    for (const r of BASE44_WORDS.rows) expect(text, r.title).toContain(r.title);
    expect(text).toContain(`\`${BASE44_SECRET}\``);
    expect(text).toContain("Never paste the secret into Base44's chat.");
  });

  it("explains the waitlist only while page components are on", () => {
    expect(md(() => GrowYourBase44AppHelp())).toContain("## Put your waitlist in your app");
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "false");
    expect(md(() => GrowYourBase44AppHelp())).not.toContain("## Put your waitlist in your app");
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
  });

  it("is linked from Connect your product and Put your waitlist on any page only while the switch is on", () => {
    expect(md(() => ConnectYourProductHelp())).toContain("/help/grow-your-base44-app.md");
    expect(md(() => WaitlistOnAnyPageHelp())).toContain("/help/grow-your-base44-app.md");
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    expect(md(() => ConnectYourProductHelp())).not.toContain("grow-your-base44-app");
    expect(md(() => WaitlistOnAnyPageHelp())).not.toContain("grow-your-base44-app");
  });
});
