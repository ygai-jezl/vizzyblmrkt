import { afterEach, describe, expect, it, vi } from "vitest";
import { HELP_BODIES } from "@/components/help/bodies";
import { docToMarkdown } from "@/lib/developers/markdown";
import { aiTellsIn } from "@/lib/content/writingRules";
import { WORDING_WORDS } from "@/lib/consent/words";
import { DEFAULT_WORDING } from "@/lib/consent/wording";

/**
 * What people agree to (CONSENT_WORDING_ENABLED, piece F3): each page that explains it says so only
 * while it is on, so no page promises words, versions, the offers box or confirming by region that
 * the forms don't have. The switch is read on the server, so the pages take it as `consentWording`.
 */
const md = (slug: string, consentWording: boolean) =>
  docToMarkdown(
    HELP_BODIES[slug]!({ people: true, fields: true, timeline: true, consentRecord: true, consentCheck: true, consentWording, ideas: true, ideaWords: true }),
    "https://app.example.com",
  );

const LINES: Record<string, string[]> = {
  "launch-and-waitlist": ["## What people agree to", "starts ticked", WORDING_WORDS.ownWords, "never ticked for them"],
  "newsletter-from-your-site": ["## Say what they agree to", "consentVersion", WORDING_WORDS.ownFormNotSent],
  "connect-your-product": ["consentVersion", "signups.add"],
  "email-sending": ["## What people agree to", WORDING_WORDS.offersOn, WORDING_WORDS.versions, DEFAULT_WORDING[1]!.signup],
  "your-audience": [WORDING_WORDS.ownForm, "What they were shown"],
  "history-and-restore": ["What people agree to keeps every version"],
};

describe("the help for what people agree to", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("says what the words do while the switch is on", () => {
    vi.stubEnv("LAUNCH_SITE_SIGNUPS_ENABLED", "true");
    for (const [slug, lines] of Object.entries(LINES)) {
      const text = md(slug, true);
      for (const line of lines) expect(text, `${slug}: ${line}`).toContain(line);
      expect(aiTellsIn(text), slug).toEqual([]);
    }
  });

  it("says none of it while the switch is off", () => {
    vi.stubEnv("LAUNCH_SITE_SIGNUPS_ENABLED", "true");
    for (const [slug, lines] of Object.entries(LINES)) {
      const text = md(slug, false);
      for (const line of lines) expect(text, `${slug}: ${line}`).not.toContain(line);
      expect(text, slug).not.toContain("What people agree to");
    }
  });
});
