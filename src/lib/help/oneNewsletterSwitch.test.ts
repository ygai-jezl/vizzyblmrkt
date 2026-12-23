import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HELP_BODIES } from "@/components/help/bodies";
import { docToMarkdown } from "@/lib/developers/markdown";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { CARD_WORDS, SETTINGS_WORDS, THIS_WEEK_WORDS, issueSendError, newsletterError } from "@/lib/newsletter/words";
import { broadcastErrorText } from "@/lib/email/broadcastErrors";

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
    expect(text).toContain("the **Drafts** tab is called **Issues**");
    expect(text).toContain(newsletterError("newsletter_exists"));
    expect(text).toContain(SETTINGS_WORDS.countsNoMailchimp);
    // The screens show the same words the page quotes.
    expect(CARD).toContain("CARD_WORDS.makeButton");
    expect(CARD).toContain("CARD_WORDS.pickTitle");
    expect(SETTINGS).toContain("SETTINGS_WORDS.whoTitle");
    expect(SETTINGS).toContain("SETTINGS_WORDS.countsNoMailchimp");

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
    for (const quoted of [
      broadcastErrorText("newsletter_no_lists"),
      broadcastErrorText("newsletter_nobody"),
      broadcastErrorText("newsletter_missing"),
      issueSendError("issue_not_ready"),
      issueSendError("already_sent"),
      THIS_WEEK_WORDS.memberOnly,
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
