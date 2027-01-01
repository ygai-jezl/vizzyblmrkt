import { describe, expect, it } from "vitest";
import { EMAIL_TYPE_HINT } from "@/components/admin/lifecycle/model";
import { HELP_BODIES } from "@/components/help/bodies";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";

/**
 * Who gets getting started emails, said one way everywhere: they're service emails, so they need no
 * yes to marketing. The class itself is held in src/lib/lifecycle/templates/emailClass.test.ts.
 */
const text = (slug: string) => docToMarkdown(HELP_BODIES[slug]!({}), "https://app.example.com");

describe("getting started emails in the help pages", () => {
  it("say they go to everyone who signs up, and that marketing needs a yes", () => {
    const journeys = text("onboarding-journeys");
    expect(journeys).toContain("These are all service emails, so they go to everyone who signs up, whether or not they agreed to marketing, until they unsubscribe");
    expect(journeys).toContain("Getting started emails go without it");
  });

  it("tell someone whose people get only the welcome what to change, and who gets it", () => {
    const all = text("troubleshooting");
    const section = all.slice(all.indexOf("## Only the welcome email arrives"));
    expect(section).toContain("Getting started emails don't need consent, but an older journey may still have them as marketing");
    expect(section).toMatch(/set its \*\*Type\*\* to \*\*Service\*\*/);
    expect(section).toContain("People already in the journey stay on their version");
  });

  it("never say that only the welcome goes without consent", () => {
    for (const slug of Object.keys(HELP_BODIES)) {
      expect(text(slug), slug).not.toMatch(/only the welcome email goes out|gets? the welcome and nothing after it:|the rest are marketing/i);
    }
  });

  it("match the line under Type in the journey editor, in the house style", () => {
    expect(EMAIL_TYPE_HINT).toMatch(/^Service .* doesn't need marketing consent\. Marketing .* goes only to people with it\.$/);
    expect(dashesIn(EMAIL_TYPE_HINT)).toEqual([]);
    expect(aiTellsIn(EMAIL_TYPE_HINT)).toEqual([]);
  });
});
