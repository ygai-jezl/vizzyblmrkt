import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HELP_BODIES } from "@/components/help/bodies";
import { docToMarkdown } from "@/lib/developers/markdown";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import {
  CARD_WORDS,
  CREATE_WORDS,
  GENERATE_AGAIN_NOTE,
  ISSUE_GAP_WORDS,
  ISSUES_WORDS,
  LAUNCH_WORDS,
  PRODUCT_WORDS,
  SETTINGS_WORDS,
  THIS_WEEK_WORDS,
  issueSendError,
  newsletterError,
} from "@/lib/newsletter/words";
import { ISSUE_CLIPPINGS_MAX } from "@/lib/newsletter/clippings";
import { WHATS_NEW_WORDS } from "@/lib/whatsNew/words";
import { broadcastErrorText } from "@/lib/email/broadcastErrors";
import { MAILCHIMP_CONNECT_ON } from "@/lib/mailchimp/testing/connectOn";

/**
 * Write and schedule says how to make the brand's one newsletter and set it up only while
 * NEWSLETTER_ONE_PER_BRAND_ENABLED is on (a server switch: /help and its Markdown copies read it),
 * and Programmes and knowledge points there. Off, both pages read as before.
 */

const ORIGIN = "https://app.example.com";
const CARD = readFileSync(join(process.cwd(), "src/components/admin/newsletter/NewsletterCard.tsx"), "utf8");
const SETTINGS = readFileSync(join(process.cwd(), "src/components/admin/newsletter/NewsletterSettings.tsx"), "utf8");
const THIS_WEEK = readFileSync(join(process.cwd(), "src/components/admin/newsletter/ThisWeek.tsx"), "utf8");
const md = (slug: string) => docToMarkdown(HELP_BODIES[slug]!({}), ORIGIN);

// Each case renders whole help bodies, which can take several seconds on a busy machine.
describe("the one newsletter on the help pages", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("on: says how to make it, pick it, set who gets it and why lists start unticked, in the screens' words", () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    const text = md("write-and-schedule");
    expect(text).toContain("## Your newsletter");
    expect(text).toContain(`press **${CARD_WORDS.makeButton}**`);
    expect(text).toContain(`**${CARD_WORDS.pickTitle}**`);
    expect(text).toContain(`Under **${SETTINGS_WORDS.whoTitle}**, tick the sign-up lists`);
    expect(text).toContain("Lists start unticked.");
    expect(text).toContain("Someone on two lists gets one copy");
    expect(text).toContain(`the **Drafts** tab is called **${ISSUES_WORDS.title}**. It lists every issue, and **${ISSUES_WORDS.newDraft}** there starts any other draft`);
    expect(text).toContain(newsletterError("newsletter_exists"));
    // Without the Mailchimp row there is nothing to connect, so the page asks whoever runs this YouGrow.
    expect(text).toContain(SETTINGS_WORDS.countsMailchimpMissing);
    expect(text).not.toContain(SETTINGS_WORDS.countsNoMailchimp);
    for (const [name, value] of Object.entries(MAILCHIMP_CONNECT_ON)) vi.stubEnv(name, value);
    const connectable = md("write-and-schedule");
    expect(connectable).toContain(SETTINGS_WORDS.countsNoMailchimp);
    expect(connectable).toContain(broadcastErrorText("mailchimp_config:not_connected"));
    expect(connectable).toContain(broadcastErrorText("stop_catch_up:unreadable"));
    expect(connectable).toContain(broadcastErrorText("send_unconfirmed", "newsletter"));
    for (const line of connectable.split("\n")) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
    expect(connectable).toContain("[Connect Mailchimp](https://app.example.com/help/connected-accounts.md)");
    vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "");
    // The screens show the same words the page quotes.
    expect(CARD).toContain("CARD_WORDS.makeButton");
    expect(CARD).toContain("CARD_WORDS.pickTitle");
    expect(SETTINGS).toContain("SETTINGS_WORDS.whoTitle");
    expect(SETTINGS).toContain("SETTINGS_WORDS.countsNoMailchimp");
    expect(SETTINGS).toContain("SETTINGS_WORDS.countsMailchimpMissing");

    const programmes = md("programmes-and-knowledge");
    expect(programmes).toContain("Your newsletter is a programme too");
    expect(programmes).toContain("[Your newsletter](https://app.example.com/help/write-and-schedule.md)");
    expect(programmes).not.toContain("&quot;Weekly newsletter&quot;");

    for (const line of [...text.split("\n"), ...programmes.split("\n")]) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("on: says how to send this week's issue, who may, and what each new message means", () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    const text = md("write-and-schedule");
    expect(text).toContain("## Send this week's issue");
    expect(text).toContain(`Press **${CARD_WORDS.write}**`);
    expect(text).toContain(`press **${THIS_WEEK_WORDS.schedule}**`);
    expect(text).toContain(`**${THIS_WEEK_WORDS.cancel}**`);
    expect(text).toContain("Only a brand admin can send or schedule it.");
    // Where the opening comes from, and the number of clippings the code really reads.
    expect(text).toContain(`uses up to ${ISSUE_CLIPPINGS_MAX} clippings with words in them`);
    expect(text).toContain("YouGrow doesn't make up a topic");
    expect(text).toContain(`under **${THIS_WEEK_WORDS.sectionsIn}**`);
    expect(THIS_WEEK).toContain("W.sectionsOut");
    for (const quoted of [
      broadcastErrorText("newsletter_no_lists"),
      broadcastErrorText("newsletter_nobody"),
      broadcastErrorText("newsletter_missing"),
      issueSendError("issue_not_ready"),
      issueSendError("already_sent"),
      THIS_WEEK_WORDS.memberOnly,
      ISSUE_GAP_WORDS.opening_no_clippings,
      ISSUE_GAP_WORDS.from_blog_none_live,
      ISSUE_GAP_WORDS.link_left_out,
      ISSUE_GAP_WORDS.not_rewritten,
      GENERATE_AGAIN_NOTE,
    ]) {
      expect(text).toContain(quoted);
    }
    // This week shows the words the page quotes.
    for (const key of ["THIS_WEEK_WORDS as W", "W.sendNow", "W.schedule", "W.cancel", "W.memberOnly", "issueSendError", "CARD_WORDS.write"]) {
      expect(THIS_WEEK, key).toContain(key);
    }

    const whatsNew = md("whats-new-from-pull-requests");
    expect(whatsNew).toContain(`Open your newsletter's **${THIS_WEEK_WORDS.tab}** tab`);
    expect(whatsNew).toContain(THIS_WEEK_WORDS.whatsNewNote);
    expect(whatsNew).toContain("[Your newsletter](https://app.example.com/help/write-and-schedule.md)");

    const trouble = md("troubleshooting");
    expect(trouble).toContain("## My newsletter's issue didn't send");
    expect(trouble).toContain(broadcastErrorText("newsletter_no_lists"));

    for (const line of [...text.split("\n"), ...whatsNew.split("\n"), ...trouble.split("\n")]) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("on: Create, a launch's End step, a product and Vizzy point to the newsletter", () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("LAUNCH_SITE_SIGNUPS_ENABLED", "true");
    const write = md("write-and-schedule");
    expect(write).toContain(CREATE_WORDS.elsewhere("Acme weekly"));
    expect(write).toContain(`**${LAUNCH_WORDS.addTo("Acme weekly")}**`);
    expect(write).toContain(LAUNCH_WORDS.listed("Acme weekly"));
    expect(write).toContain(LAUNCH_WORDS.notListed("Acme weekly"));
    expect(write).toContain(`**${LAUNCH_WORDS.subscribeTo("Acme weekly")}**`);
    expect(write).not.toContain(LAUNCH_WORDS.addToWeekly);
    expect(write).toContain("Who gets our newsletter?");
    expect(write).toContain("A newsletter Vizzy drafts goes into your newsletter.");

    const whatsNew = md("whats-new-from-pull-requests");
    expect(whatsNew).toContain(PRODUCT_WORDS.goesInto("Acme weekly", "What's new"));
    expect(whatsNew).toContain(PRODUCT_WORDS.notTicked("Acme weekly"));
    expect(whatsNew).toContain(LAUNCH_WORDS.whatsNewMoved("Acme weekly"));
    expect(whatsNew).not.toContain(WHATS_NEW_WORDS.intoNewsletter);
    expect(whatsNew).not.toContain("the Weekly page");

    const launch = md("launch-and-waitlist");
    expect(launch).toContain("Then tick its list in your newsletter's Settings.");
    expect(launch).toContain("Which products go into your newsletter is chosen in its Settings");

    const site = md("newsletter-from-your-site");
    expect(site).toContain(`**${LAUNCH_WORDS.addTo("Acme weekly")}**`);
    expect(site).toContain(SETTINGS_WORDS.siteSignups);

    const product = md("connect-your-product");
    expect(product).toContain("Your newsletter's Settings choose which products go in, and the section's heading.");

    for (const line of [write, whatsNew, launch, site, product].flatMap((t) => t.split("\n"))) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("off: a launch's product is not what the newsletter takes, and the old words stay", () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("LAUNCH_SITE_SIGNUPS_ENABLED", "true");
    const whatsNew = md("whats-new-from-pull-requests");
    expect(whatsNew).toContain(WHATS_NEW_WORDS.intoNewsletter);
    expect(whatsNew).toContain("The newsletter itself takes What's new from the product picked when you write it");
    expect(whatsNew).not.toContain("That newsletter takes What's new from the product the waitlist was handed off to");
    expect(whatsNew).not.toContain(PRODUCT_WORDS.notTicked("Acme weekly"));

    const launch = md("launch-and-waitlist");
    expect(launch).toContain("is picked when you write it");
    expect(launch).not.toContain("Its weekly newsletter takes What's new from that product");
    expect(launch).not.toContain("Then tick its list in your newsletter's Settings.");

    const write = md("write-and-schedule");
    expect(write).toContain(`**${LAUNCH_WORDS.addToWeekly}**`);
    expect(write).not.toContain(CREATE_WORDS.elsewhere("Acme weekly"));
    expect(md("newsletter-from-your-site")).toContain(`**${LAUNCH_WORDS.addToWeekly}**`);
    expect(md("connect-your-product")).not.toContain("Your newsletter's Settings choose");
  });

  it("off: neither page mentions it", () => {
    const text = md("write-and-schedule");
    expect(text).not.toContain("Your newsletter");
    expect(text).not.toContain(CARD_WORDS.makeButton);
    expect(text).not.toContain(newsletterError("newsletter_exists"));
    expect(md("programmes-and-knowledge")).not.toContain("Your newsletter is a programme too");
    expect(text).not.toContain("Send this week's issue");
    expect(text).not.toContain(broadcastErrorText("newsletter_no_lists"));
    expect(md("whats-new-from-pull-requests")).not.toContain(THIS_WEEK_WORDS.whatsNewNote);
    expect(md("whats-new-from-pull-requests")).toContain("Send this week's newsletter");
    expect(md("troubleshooting")).not.toContain("My newsletter's issue didn't send");
  });
});
